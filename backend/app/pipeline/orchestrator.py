import logging
import shutil
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from ..config import get_settings
from ..db import session_scope
from ..jobs import update
from ..models import Clip, Job, Project, Transcript, now
from ..storage import get_storage
from ..usage import charge, clips_allowed, plan
from . import captions, highlights, media, reframe, render, signals, stream, transcribe
from . import effects as fx

log = logging.getLogger("clipforge.pipeline")


def _work(project_id: str) -> Path:
    p = get_settings().work_dir / project_id
    p.mkdir(parents=True, exist_ok=True)
    return p


def local_source(project: Project) -> Path:
    if not project.source_key:
        raise media.MediaError("The source video has been deleted (retention policy). Upload it again to re-render.")
    st = get_storage()
    lp = st.local_path(project.source_key)
    if lp:
        return lp
    ext = Path(project.source_key).suffix
    return st.fetch(project.source_key, _work(project.id) / f"source{ext}")


def _transcribe(job_id: str, project: Project, src: Path, work: Path) -> tuple[list[dict], str, str, bool]:
    """Returns (segments, language, provider, is_demo)."""
    s = get_settings()
    st = get_storage()
    if project.captions_key:
        update(job_id, stage="transcribing", progress=8, message="Reading your caption file")
        cap_path = st.local_path(project.captions_key) or st.fetch(project.captions_key, work / Path(project.captions_key).name)
        segs = transcribe.parse_caption_file(cap_path)
        return segs, project.language if project.language != "auto" else "en", "captions-file", False

    want_whisper = s.transcriber in ("auto", "faster-whisper")
    if want_whisper and transcribe.whisper_installed():  # retry the load each job in case it failed earlier
        update(job_id, stage="extracting_audio", progress=5, message="Extracting audio")
        wav = media.extract_audio(src, work / "audio.wav")
        update(job_id, stage="transcribing", progress=8,
               message=f"Loading speech model ({s.whisper_model}). The first run downloads it (~0.5 GB), which can take a few minutes")
        try:
            segs, lang, model_name = transcribe.transcribe_whisper(
                wav, project.language, project.duration_s,
                lambda f: update(job_id, progress=8 + 32 * f, message=f"Transcribing… {int(f * 100)}%"),
                lambda m: update(job_id, message=m),
            )
            return segs, lang, f"faster-whisper:{model_name}", False
        except transcribe.TranscriptionUnavailable as e:
            if s.transcriber == "faster-whisper":
                raise
            log.warning("%s — falling back to DEMO transcript", e)
    elif s.transcriber == "faster-whisper":
        raise RuntimeError("faster-whisper is not installed. pip install -r requirements-ai.txt")

    update(job_id, stage="transcribing", progress=20, message="DEMO MODE: speech model unavailable, using placeholder transcript")
    return transcribe.transcribe_mock(project.duration_s), "en", "mock", True


def process_project(job_id: str) -> None:
    with session_scope() as db:
        job = db.get(Job, job_id)
        project = db.get(Project, job.project_id)
        project.status, project.error = "processing", None
        pid, uid = project.id, project.user_id
        cfg = plan(db)
        max_h = cfg.export_max_height
    work = _work(pid)

    with session_scope() as db:
        project = db.get(Project, pid)
        src = local_source(project)
        duration = project.duration_s
        # engagement signals (vocal energy, scene cuts) are measured on the CPU while the GPU transcribes
        with ThreadPoolExecutor(1) as pool:
            sig_f = pool.submit(signals.compute, src, work, duration)
            segs, lang, provider, demo = _transcribe(job_id, project, src, work)
            try:
                sig = sig_f.result()
            except Exception:  # noqa: BLE001
                log.warning("engagement signals unavailable", exc_info=True)
                sig = signals.Signals(duration=duration)
        db.query(Transcript).filter(Transcript.project_id == pid).delete()
        db.add(Transcript(project_id=pid, language=lang, text=" ".join(s["text"] for s in segs), segments=segs))
        project.transcript_provider = provider
        project.is_demo = demo
        if project.language == "auto":
            project.language = lang

    update(job_id, stage="detecting_highlights", progress=42, message="Finding the strongest moments")
    with session_scope() as db:
        project = db.get(Project, pid)
        user = project.user
        k = clips_allowed(db, user, project.max_clips)
        if k == 0:
            raise RuntimeError("You've used all free clips for this month. Limits reset on the 1st.")
        log.info("highlight detection: requested=%s allowed=%s preset=%s-%ss", project.max_clips, k, project.clip_min_s, project.clip_max_s)
        is_stream = project.content_type == "stream"
        found, hp = highlights.detect(segs, project.clip_min_s, project.clip_max_s, k, project.duration_s, sig, project.language,
                                      profile="stream" if is_stream else "talk")
        if not found:
            raise RuntimeError("No suitable moments found. Try a shorter clip duration or a video with more speech.")
        project.highlight_provider = hp
        for c in list(project.clips):
            db.delete(c)
        db.flush()
        from ..models import Template
        from ..preferences import clip_defaults, normalize as norm_prefs

        tid = norm_prefs(user.preferences)["template_id"]
        tpl = db.get(Template, tid) if tid else None
        d = clip_defaults(user.preferences, tpl.settings if tpl is not None and tpl.user_id == user.id else None)
        if is_stream:
            d = stream_defaults(d)
        for i, h in enumerate(found):
            if project.duration_s:
                h["end"] = min(h["end"], round(project.duration_s, 3))
            db.add(Clip(project_id=pid, idx=i, start_s=h["start"], end_s=h["end"], title=h["title"], hook=h["hook"],
                        reason=h["reason"], caption=h["caption"], score=h["score"], score_breakdown=h["breakdown"],
                        caption_style=dict(d["caption_style"]), captions_enabled=d["captions_enabled"],
                        crop_mode=d["crop_mode"], aspect=d["aspect"], effects=dict(d["effects"]), status="pending",
                        stream_layout=dict(d["stream_layout"]) if d.get("stream_layout") else None))
        minutes = 0.0 if project.minutes_charged else round(project.duration_s / 60, 2)
        charge(db, uid, minutes=minutes, clips=len(found))
        project.minutes_charged = project.minutes_charged or minutes

    with session_scope() as db:
        clip_ids = [c.id for c in db.get(Project, pid).clips]
    n = len(clip_ids)
    for i, cid in enumerate(clip_ids):
        base = 50 + 50 * i / n
        update(job_id, stage="rendering", progress=base, message=f"Rendering clip {i + 1} of {n}")
        try:
            render_one(cid, max_h, lambda f, b=base: update(job_id, progress=b + 50 / n * f))
        except Exception as e:  # noqa: BLE001 — one bad clip shouldn't kill the project
            log.exception("clip %s failed", cid)
            with session_scope() as db:
                c = db.get(Clip, cid)
                c.status, c.error = "failed", str(e)[:1000]

    with session_scope() as db:
        project = db.get(Project, pid)
        project.status = "ready"
        requested = project.max_clips
    note = "" if n >= requested else f" ({n} of {requested} requested: the video didn't have enough distinct speech for more)"
    update(job_id, message=f"Generated {n} clip{'s' if n != 1 else ''}{note}")
    (work / "audio.wav").unlink(missing_ok=True)


def stream_defaults(d: dict) -> dict:
    """New-clip settings for a stream project: facecam over gameplay, 9:16, captions on the split line."""
    style = dict(d["caption_style"])
    if style.get("position") != "bottom":  # "top" would cover the face; "middle" moves onto the seam
        style["position"] = "middle"
        style["y_offset"] = round(stream.DEFAULT_SPLIT * 100 - 50 + 4)  # just below the facecam
    return {**d, "crop_mode": "stream", "aspect": "9:16", "caption_style": style, "stream_layout": stream.normalize(None)}


def render_one(clip_id: str, max_h: int, on_progress=None, redetect: bool = True) -> None:
    st = get_storage()
    with session_scope() as db:
        clip = db.get(Clip, clip_id)
        project = clip.project
        clip.status, clip.error = "rendering", None
        src = local_source(project)
        info = {"w": project.width, "h": project.height, "has_audio": True}
        segs = project.transcript.segments if project.transcript else []
        words = clip.words_override if clip.words_override is not None else captions.clip_words(segs, clip.start_s, clip.end_s)
        data = {k: getattr(clip, k) for k in ("start_s", "end_s", "crop_mode", "crop_x", "aspect", "volume",
                                               "captions_enabled", "caption_style", "project_id", "id", "stream_layout")}
        data["effects"] = fx.normalize(clip.effects, clip.end_s - clip.start_s)
    try:
        info["has_audio"] = media.probe(src)["has_audio"]
    except media.MediaError:
        pass
    work = _work(data["project_id"]) / data["id"]
    work.mkdir(parents=True, exist_ok=True)

    kfs = data["effects"]["keyframes"]
    layout = None
    if data["crop_mode"] == "stream":
        data["aspect"] = "9:16"
        layout = stream.normalize(data["stream_layout"], info["w"], info["h"])
        if layout["auto"]:  # find the facecam for this clip's time range (user-placed boxes are kept)
            layout["cam"] = stream.detect(src, data["start_s"], data["end_s"], info["w"], info["h"], layout["split"])
            layout["game_x"] = stream.best_game_x(layout["cam"], info["w"], info["h"], layout["split"])
    mode = "manual" if (data["crop_x"] is not None or kfs) and data["crop_mode"] not in ("blur", "stream") else data["crop_mode"]
    if layout is not None:
        mode = "blur"  # placeholder plan; replaced below when there is a facecam
    plan_ = reframe.plan_crop(src, data["start_s"], data["end_s"], info["w"], info["h"], data["aspect"],
                              mode=mode, manual_center=(data["crop_x"] if data["crop_x"] is not None else 0.5) if mode == "manual" else None)
    if kfs and plan_.mode == "manual" and plan_.crop_w < info["w"]:
        # user-set pan keyframes: centre fraction → crop-left pixels, linearly interpolated by sendcmd
        max_x = info["w"] - plan_.crop_w
        plan_.keyframes = [(t, max(0.0, min(max_x, x * info["w"] - plan_.crop_w / 2))) for t, x in kfs]
        if plan_.keyframes[0][0] > 0:
            plan_.keyframes.insert(0, (0.0, plan_.keyframes[0][1]))
    if layout is not None and layout["cam"]:
        plan_ = reframe.CropPlan(mode="stream", stream=layout, src=(info["w"], info["h"]))
    plan_.src = (info["w"], info["h"])  # the renderer sizes its upscale sharpening from this
    crop_path = None
    # AI framing (face tracking or smart crop) → keep its path so the live preview can show it
    if plan_.mode in ("face", "center") and plan_.keyframes and info["w"]:
        crop_path = [[round(data["start_s"] + t, 3), round((x + plan_.crop_w / 2) / info["w"], 4)] for t, x in plan_.keyframes]
    out_w, out_h = render.output_size(data["aspect"], max_h)
    ass = None
    if data["captions_enabled"] and words:
        ass = work / "captions.ass"
        ass.write_text(captions.build_ass(fx.retime_words(words, data["effects"]["speed"]), data["caption_style"], out_w, out_h), encoding="utf-8")
    cap_out = work / "captioned.mp4" if ass else None
    clean_out = work / "clean.mp4"
    render.render(src, data["start_s"], data["end_s"], plan_, out_w, out_h, cap_out, clean_out, ass,
                  volume=data["volume"], has_audio=info["has_audio"], work=work, on_progress=on_progress,
                  effects=data["effects"])
    thumb = media.thumbnail(cap_out or clean_out, work / "thumb.jpg", at=min(1.0, fx.output_duration(data["effects"], data["end_s"] - data["start_s"]) / 2), width=360)

    prefix = f"projects/{data['project_id']}/clips/{data['id']}"
    stamp = time.time_ns() // 1_000_000  # ms: unique per render, used as the cache-busting version
    keys = {
        "clean": st.put_file(clean_out, f"{prefix}/clean-{stamp}.mp4"),
        "thumb": st.put_file(thumb, f"{prefix}/thumb-{stamp}.jpg"),
        "cap": st.put_file(cap_out, f"{prefix}/captioned-{stamp}.mp4") if cap_out else None,
    }
    with session_scope() as db:
        clip = db.get(Clip, clip_id)
        for old in (clip.output_key, clip.output_clean_key, clip.thumbnail_key):
            if old:
                try:
                    st.delete(old)
                except Exception:  # noqa: BLE001
                    pass
        clip.output_key, clip.output_clean_key, clip.thumbnail_key = keys["cap"], keys["clean"], keys["thumb"]
        clip.output_width, clip.output_height = out_w, out_h
        clip.status, clip.rendered_at = "ready", now()
        clip.crop_path = crop_path
        if layout is not None:
            clip.stream_layout = layout  # what was used (and found), so the editor shows the facecam box
        elif plan_.mode in ("face", "blur") and data["crop_x"] is None:
            clip.crop_mode = plan_.mode if data["crop_mode"] != "center" else "center"
    shutil.rmtree(work, ignore_errors=True)


def render_clip_job(job_id: str) -> None:
    with session_scope() as db:
        job = db.get(Job, job_id)
        cid = job.clip_id
        max_h = plan(db).export_max_height
    update(job_id, stage="rendering", progress=5, message="Rendering clip")
    render_one(cid, max_h, lambda f: update(job_id, progress=5 + 95 * f))


def mark_failed(job_id: str, err: str) -> None:
    with session_scope() as db:
        job = db.get(Job, job_id)
        if not job:
            return
        if job.kind == "process" and job.project_id:
            p = db.get(Project, job.project_id)
            if p:
                p.status, p.error = "failed", err[:2000]
        if job.kind == "render" and job.clip_id:
            c = db.get(Clip, job.clip_id)
            if c:
                c.status, c.error = "failed", err[:1000]
