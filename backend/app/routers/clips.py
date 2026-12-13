from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import PlainTextResponse
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_user, owned_clip
from ..jobs import enqueue
from ..models import Clip, Job, User
from ..pipeline import captions
from ..pipeline import effects as fx
from ..pipeline import stream
from ..pipeline.media import safe_filename
from ..schemas import ClipPatch, SplitIn, clip_out, job_out
from ..usage import plan, unlimited
from .projects import serve_key

router = APIRouter(prefix="/clips", tags=["clips"])


@router.get("/presets")
def presets(user: User = Depends(current_user), db: Session = Depends(get_db)):
    free_premium = plan(db).premium_templates_free or unlimited(user)
    return [{**v, "locked": bool(v.get("premium")) and not free_premium} for v in captions.PRESETS.values()]


@router.get("/{clip_id}")
def get_clip(clip_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = owned_clip(clip_id, db, user)
    segs = c.project.transcript.segments if c.project.transcript else []
    words = c.words_override if c.words_override is not None else captions.clip_words(segs, c.start_s, c.end_s)
    # words in a padded window so the editor can extend trims and still show captions
    pad = 15.0
    context = captions.clip_words(segs, max(0, c.start_s - pad), min(c.project.duration_s or c.end_s + pad, c.end_s + pad))
    offset = max(0, c.start_s - pad)
    context = [{**w, "s": round(w["s"] + offset, 3), "e": round(w["e"] + offset, 3)} for w in context]
    job = db.scalar(select(Job).where(Job.clip_id == c.id).order_by(desc(Job.created_at)))
    return {**clip_out(c), "words": words, "context_words": context, "project_title": c.project.title,
            "project_duration_s": c.project.duration_s, "source_width": c.project.width, "source_height": c.project.height,
            "has_source": bool(c.project.source_key), "is_demo": c.project.is_demo,
            "latest_job": job_out(job) if job else None}


@router.patch("/{clip_id}")
def patch_clip(clip_id: str, body: ClipPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = owned_clip(clip_id, db, user)
    if c.status == "rendering":
        raise HTTPException(409, "Clip is rendering; try again in a moment.")
    dur = c.project.duration_s or 1e9
    st = body.start_s if body.start_s is not None else c.start_s
    en = body.end_s if body.end_s is not None else c.end_s
    st, en = max(0.0, st), min(dur, en)
    if en - st < 3:
        raise HTTPException(400, "Clip must be at least 3 seconds long.")
    if en - st > 180:
        raise HTTPException(400, "Clip can be at most 3 minutes long.")
    timing_changed = (st, en) != (c.start_s, c.end_s)
    old_start = c.start_s
    c.start_s, c.end_s = round(st, 3), round(en, 3)
    for f in ("title", "caption", "crop_mode", "aspect", "volume", "captions_enabled"):
        v = getattr(body, f)
        if v is not None:
            setattr(c, f, v)
    if body.clear_crop_x:
        c.crop_x = None
    elif body.crop_x is not None:
        c.crop_x = body.crop_x
    elif body.crop_mode is not None:
        c.crop_x = None  # switching mode drops the manual position
    if body.caption_style is not None:
        style = captions.resolve_style(body.caption_style)
        locked = style.get("premium") and not (plan(db).premium_templates_free or unlimited(user))
        if locked:
            raise HTTPException(402, f"The {style['preset']} template is not included in the free plan.")
        c.caption_style = style
    if body.stream_layout is not None:
        c.stream_layout = stream.normalize(body.stream_layout, c.project.width, c.project.height)
    if c.crop_mode == "stream":
        c.aspect = "9:16"  # the facecam + gameplay stack is built for vertical video
    if body.effects is not None:
        c.effects = fx.normalize(body.effects, c.end_s - c.start_s)
    elif timing_changed and c.effects and c.effects.get("keyframes"):
        shift = old_start - c.start_s
        c.effects = fx.normalize({**c.effects, "keyframes": [[t + shift, x] for t, x in c.effects["keyframes"]]}, c.end_s - c.start_s)
    if body.reset_words:
        c.words_override = None
    elif body.words is not None:
        c.words_override = [w.model_dump() for w in body.words]
    elif timing_changed and c.words_override is not None:
        c.words_override = None  # edited words were relative to the old in-point
    db.commit()
    return clip_out(c)


def _queue_render(c, user, db) -> dict:
    if not c.project.source_key:
        raise HTTPException(400, "The source video was deleted by the retention policy. Re-upload it on the project page to render again.")
    if c.status == "rendering":
        raise HTTPException(409, "Already rendering.")
    if c.status == "pending" and c.project.status in ("queued", "processing"):
        raise HTTPException(409, "This clip is still waiting for its first render. Try again when processing finishes.")
    c.status = "rendering"
    job = Job(user_id=user.id, project_id=c.project_id, clip_id=c.id, kind="render", message="Waiting for a worker")
    db.add(job)
    db.commit()
    enqueue(job.id)
    return job_out(job)


@router.post("/{clip_id}/render")
def render_clip(clip_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _queue_render(owned_clip(clip_id, db, user), user, db)


@router.post("/{clip_id}/split")
def split_clip(clip_id: str, body: SplitIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Split one clip into two at an absolute source time. Both halves keep the clip's settings and are re-rendered."""
    c = owned_clip(clip_id, db, user)
    if c.status == "rendering" or c.project.status in ("queued", "processing"):
        raise HTTPException(409, "Wait for rendering to finish before splitting.")
    if not c.project.source_key:
        raise HTTPException(400, "The source video was deleted by the retention policy. Re-upload it to split.")
    at = round(body.at_s, 3)
    if at < c.start_s + 2 or at > c.end_s - 2:
        raise HTTPException(400, "Split point must leave at least 2 seconds on each side.")
    left_words = right_words = None
    if c.words_override is not None:
        rel = at - c.start_s
        left_words = [w for w in c.words_override if w["s"] < rel]
        right_words = [{**w, "s": round(max(0.0, w["s"] - rel), 3), "e": round(w["e"] - rel, 3)} for w in c.words_override if w["e"] > rel]
    e = fx.normalize(c.effects, c.end_s - c.start_s)
    rel = at - c.start_s
    left_e = {**e, "keyframes": [k for k in e["keyframes"] if k[0] <= rel], "fade_out": 0.0}
    right_e = {**e, "keyframes": [[round(k[0] - rel, 3), k[1]] for k in e["keyframes"] if k[0] >= rel], "fade_in": 0.0}
    max_idx = max((x.idx for x in c.project.clips), default=-1)
    right = Clip(
        project_id=c.project_id, idx=max_idx + 1, start_s=at, end_s=c.end_s,
        title=f"{c.title} (part 2)"[:200], hook="", reason=c.reason, caption=c.caption, score=c.score, score_breakdown=c.score_breakdown,
        crop_mode=c.crop_mode, crop_x=c.crop_x, aspect=c.aspect, volume=c.volume, captions_enabled=c.captions_enabled,
        caption_style=c.caption_style, words_override=right_words, effects=right_e, status="pending",
        stream_layout=dict(c.stream_layout) if c.stream_layout else None,
    )
    c.end_s, c.words_override, c.effects = at, left_words, left_e
    if not c.title.endswith("(part 1)"):
        c.title = f"{c.title} (part 1)"[:200]
    db.add(right)
    db.flush()
    jobs = []
    for clip in (c, right):
        clip.status = "rendering"
        j = Job(user_id=user.id, project_id=c.project_id, clip_id=clip.id, kind="render", message="Waiting for a worker")
        db.add(j)
        jobs.append(j)
    db.commit()
    for j in jobs:
        enqueue(j.id)
    return {"left": clip_out(c), "right": clip_out(right)}


@router.post("/{clip_id}/regenerate")
def regenerate(clip_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Re-run AI framing + transcript captions for this clip.

    Only the AI-owned parts are reset (manual crop position, pan keyframes, edited caption words).
    Style, look/effects, aspect, trim and the user's framing *mode* (e.g. blur) are kept.
    """
    c = owned_clip(clip_id, db, user)
    # clearing the manual position hands framing back to the AI: "center" re-runs smart crop
    # (steady crop on the speaker), "face" re-runs tracking, blur stays blur
    c.crop_x, c.words_override = None, None
    if c.stream_layout:  # find the facecam again (the split and gameplay fit are the user's and stay)
        c.stream_layout = {**stream.normalize(c.stream_layout), "auto": True}
    if c.effects:
        c.effects = {**fx.normalize(c.effects), "keyframes": []}
    return _queue_render(c, user, db)


@router.post("/{clip_id}/detect-facecam")
def detect_facecam(clip_id: str, split: float | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Find the streamer's facecam in this clip right now (for the editor), without rendering or saving."""
    from ..pipeline.orchestrator import local_source

    c = owned_clip(clip_id, db, user)
    if not c.project.source_key:
        raise HTTPException(400, "The source video was deleted by the retention policy.")
    p = c.project
    lay = stream.normalize({**(c.stream_layout or {}), **({"split": split} if split else {})})
    cam = stream.detect(local_source(p), c.start_s, c.end_s, p.width, p.height, lay["split"])
    return {**lay, "cam": cam, "game_x": stream.best_game_x(cam, p.width, p.height, lay["split"]), "auto": True, "found": cam is not None}


@router.get("/{clip_id}/file")
def clip_file(clip_id: str, variant: str = "captioned", download: bool = False,
              user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = owned_clip(clip_id, db, user)
    base = safe_filename(c.title or f"clip-{c.idx + 1}")
    if variant == "thumb":
        return serve_key(c.thumbnail_key, media_type="image/jpeg")
    if variant == "clean":
        return serve_key(c.output_clean_key, f"{base}-clean.mp4", "video/mp4", download)
    return serve_key(c.output_key or c.output_clean_key, f"{base}.mp4", "video/mp4", download)


@router.get("/{clip_id}/captions.srt")
def clip_srt(clip_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = owned_clip(clip_id, db, user)
    segs = c.project.transcript.segments if c.project.transcript else []
    words = c.words_override if c.words_override is not None else captions.clip_words(segs, c.start_s, c.end_s)
    return PlainTextResponse(captions.to_srt(words), headers={
        "Content-Disposition": f'attachment; filename="{safe_filename(c.title or "clip")}.srt"'})
