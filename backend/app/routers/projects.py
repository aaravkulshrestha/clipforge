import errno
import re
import shutil
import uuid
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..deps import current_user, owned_project
from ..jobs import enqueue
from ..models import Clip, Job, Project, User, now
from ..pipeline import media
from ..schemas import ProcessIn, ProjectPatch, job_out, project_out
from ..storage import get_storage
from ..usage import check_minutes, plan, quota

router = APIRouter(tags=["projects"])

ALLOWED_EXT = {".mp4", ".mov", ".webm", ".m4v"}
CAPTION_EXT = {".srt", ".vtt"}
YT_RE = re.compile(r"(?:youtube\.com/(?:watch\?(?:.*&)?v=|shorts/|embed/|live/)|youtu\.be/)([A-Za-z0-9_-]{11})")
LANGS = {"auto", "en", "hi", "es", "fr", "de", "pt", "it", "ja", "ko", "zh", "ar", "ru", "bn", "ta", "te", "mr", "gu", "ur", "id", "tr", "nl"}


def parse_youtube_id(url: str) -> str | None:
    m = YT_RE.search(url or "")
    return m.group(1) if m else None


def _iso_duration(d: str) -> float:
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", d or "")
    if not m:
        return 0
    dd, h, mi, s = (int(x or 0) for x in m.groups())
    return dd * 86400 + h * 3600 + mi * 60 + s


@router.get("/youtube/metadata")
def youtube_metadata(url: str, user: User = Depends(current_user)):
    """Public metadata only (oEmbed / Data API). Clip Farm never downloads YouTube media."""
    vid = parse_youtube_id(url)
    if not vid:
        raise HTTPException(400, "That doesn't look like a YouTube video URL.")
    out = {"video_id": vid, "url": f"https://www.youtube.com/watch?v={vid}", "title": None, "author": None,
           "thumbnail_url": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg", "duration_s": None}
    try:
        with httpx.Client(timeout=8) as c:
            r = c.get("https://www.youtube.com/oembed", params={"url": out["url"], "format": "json"})
            if r.status_code == 200:
                j = r.json()
                out.update(title=j.get("title"), author=j.get("author_name"), thumbnail_url=j.get("thumbnail_url") or out["thumbnail_url"])
            elif r.status_code in (401, 403, 404):
                raise HTTPException(404, "Video not found, private, or embedding is disabled.")
            key = get_settings().youtube_api_key
            if key:
                r2 = c.get("https://www.googleapis.com/youtube/v3/videos", params={"id": vid, "part": "contentDetails", "key": key})
                items = r2.json().get("items", []) if r2.status_code == 200 else []
                if items:
                    out["duration_s"] = _iso_duration(items[0]["contentDetails"]["duration"])
    except httpx.HTTPError:
        out["note"] = "Could not reach YouTube for metadata."
    return out


@router.get("/stats")
def stats(user: User = Depends(current_user), db: Session = Depends(get_db)):
    n_projects = db.scalar(select(func.count(Project.id)).where(Project.user_id == user.id)) or 0
    n_processed = db.scalar(select(func.count(Project.id)).where(Project.user_id == user.id, Project.status == "ready")) or 0
    n_clips = db.scalar(select(func.count(Clip.id)).join(Project).where(Project.user_id == user.id)) or 0
    minutes = db.scalar(select(func.coalesce(func.sum(Project.minutes_charged), 0)).where(Project.user_id == user.id)) or 0
    return {"projects": n_projects, "videos_processed": n_processed, "clips_generated": n_clips,
            "minutes_processed": round(float(minutes), 1), "quota": quota(db, user)}


@router.get("/projects")
def list_projects(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Project).where(Project.user_id == user.id).order_by(desc(Project.created_at))).all()
    return [project_out(p) for p in rows]


DISK_FULL = HTTPException(507, "The server ran out of disk space while saving your video. Free up space on the server's drive and try again.")


async def _save_upload(upload: UploadFile, dest: Path, max_bytes: int) -> int:
    dest.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    try:
        with dest.open("wb") as f:
            while chunk := await upload.read(1024 * 1024):
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(413, f"File is larger than the {max_bytes // (1024 * 1024)} MB limit.")
                f.write(chunk)
    except BaseException as e:
        dest.unlink(missing_ok=True)  # never leave a partial copy behind (they used to pile up and fill the disk)
        if isinstance(e, OSError) and e.errno == errno.ENOSPC:
            raise DISK_FULL from e
        raise
    return size


async def _attach_source(project: Project, file: UploadFile, db: Session, user: User) -> None:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(400, "Unsupported file type. Upload an MP4, MOV or WebM video.")
    cfg = plan(db)
    s = get_settings()
    max_mb = s.max_upload_mb_hard if (user.is_admin or s.dev_unlimited) else min(cfg.max_upload_mb, s.max_upload_mb_hard)
    tmp = s.work_dir / "uploads" / f"{uuid.uuid4().hex}{ext}"
    await _save_upload(file, tmp, max_mb * 1024 * 1024)
    await file.close()  # drop the web server's temporary copy now, not at the end of the request
    thumb = tmp.with_suffix(".jpg")
    try:
        try:
            info = media.probe(tmp)
        except media.MediaError as e:
            raise HTTPException(400, str(e)) from e
        if info["duration"] < 5:
            raise HTTPException(400, "Video is too short. Upload at least 5 seconds of footage.")
        if not (user.is_admin or s.dev_unlimited) and info["duration"] > cfg.max_source_minutes * 60:
            raise HTTPException(400, f"Video is longer than the {cfg.max_source_minutes}-minute limit.")
        st = get_storage()
        try:
            media.thumbnail(tmp, thumb, at=min(info["duration"] * 0.1, 10))
            project.thumb_key = st.put_file(thumb, f"projects/{project.id}/thumb.jpg")
        except media.MediaError:
            pass
        key = f"projects/{project.id}/source{ext}"
        try:
            st.move_file(tmp, key)  # a rename on the same drive: no second full-size copy
        except OSError as e:
            if e.errno == errno.ENOSPC:
                raise DISK_FULL from e
            raise
    finally:
        tmp.unlink(missing_ok=True)
        thumb.unlink(missing_ok=True)
    project.source_key, project.source_filename = key, (file.filename or "video")[:300]
    project.duration_s, project.width, project.height, project.fps = info["duration"], info["width"], info["height"], info["fps"]
    project.source_deleted_at = None
    project.minutes_charged = 0
    if project.title in ("", "Untitled project"):
        project.title = Path(file.filename or "Untitled").stem[:300]


async def _attach_captions(project: Project, file: UploadFile) -> None:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in CAPTION_EXT:
        raise HTTPException(400, "Caption file must be .srt or .vtt")
    s = get_settings()
    tmp = s.work_dir / "uploads" / f"{uuid.uuid4().hex}{ext}"
    await _save_upload(file, tmp, 5 * 1024 * 1024)
    from ..pipeline.transcribe import parse_caption_file

    try:
        parse_caption_file(tmp)
    except ValueError as e:
        tmp.unlink(missing_ok=True)
        raise HTTPException(400, str(e)) from e
    project.captions_key = get_storage().put_file(tmp, f"projects/{project.id}/captions{ext}")
    tmp.unlink(missing_ok=True)


def _durations(preset: str | None) -> tuple[int, int]:
    return {"15-30": (15, 30), "30-45": (30, 45), "45-60": (45, 60), "60-90": (60, 90)}.get(preset or "30-60", (30, 60))


@router.post("/projects")
async def create_project(
    title: str = Form(""), youtube_url: str = Form(""), language: str = Form("auto"),
    duration_preset: str = Form("30-45"), max_clips: int = Form(6), content_type: str = Form("talk"),
    file: UploadFile | None = File(None), captions: UploadFile | None = File(None),
    user: User = Depends(current_user), db: Session = Depends(get_db),
):
    if not file and not youtube_url:
        raise HTTPException(400, "Upload a video file or paste a YouTube URL.")
    if language not in LANGS:
        raise HTTPException(400, "Unsupported language.")
    if content_type not in ("talk", "stream"):
        raise HTTPException(400, "content_type must be talk or stream.")
    mn, mx = _durations(duration_preset)
    p = Project(user_id=user.id, title=title.strip()[:300] or "Untitled project", language=language,
                clip_min_s=mn, clip_max_s=mx, max_clips=max(1, min(12, max_clips)), content_type=content_type)
    if youtube_url:
        vid = parse_youtube_id(youtube_url)
        if not vid:
            raise HTTPException(400, "That doesn't look like a YouTube video URL.")
        p.youtube_url, p.youtube_video_id = f"https://www.youtube.com/watch?v={vid}", vid
        p.thumbnail_url = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        p.source_type = "youtube_meta"
    db.add(p)
    db.flush()
    try:
        if file:
            await _attach_source(p, file, db, user)
            p.source_type = "upload" if not youtube_url else "youtube_meta+upload"
        if captions and captions.filename:
            await _attach_captions(p, captions)
    except HTTPException:
        db.rollback()
        raise
    db.commit()
    return project_out(p, with_clips=True)


@router.get("/projects/{project_id}")
def get_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    d = project_out(p, with_clips=True)
    j = db.scalar(select(Job).where(Job.project_id == p.id, Job.kind == "process").order_by(desc(Job.created_at)))
    d["latest_job"] = job_out(j) if j else None
    return d


@router.patch("/projects/{project_id}")
def patch_project(project_id: str, body: ProjectPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    if body.title is not None:
        p.title = body.title.strip() or p.title
    db.commit()
    return project_out(p)


@router.post("/projects/{project_id}/source")
async def upload_source(project_id: str, file: UploadFile = File(...), captions: UploadFile | None = File(None),
                        user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    if p.status in ("queued", "processing"):
        raise HTTPException(409, "Project is processing.")
    await _attach_source(p, file, db, user)
    if captions and captions.filename:
        await _attach_captions(p, captions)
    db.commit()
    return project_out(p, with_clips=True)


@router.post("/projects/{project_id}/captions")
async def upload_captions(project_id: str, captions: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    await _attach_captions(p, captions)
    db.commit()
    return project_out(p)


@router.delete("/projects/{project_id}")
def delete_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    if p.status in ("queued", "processing"):
        raise HTTPException(409, "Wait for processing to finish before deleting.")
    get_storage().delete_prefix(f"projects/{p.id}")
    shutil.rmtree(get_settings().work_dir / p.id, ignore_errors=True)
    db.delete(p)
    db.commit()
    return {"ok": True}


@router.post("/projects/{project_id}/process")
def process(project_id: str, body: ProcessIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    if not body.rights_confirmed:
        raise HTTPException(400, "You must confirm you own or are authorised to use this video.")
    if not p.source_key:
        raise HTTPException(400, "Upload the video file first. Clip Farm does not download from YouTube.")
    if p.status in ("queued", "processing"):
        raise HTTPException(409, "This project is already processing.")
    if body.language:
        if body.language not in LANGS:
            raise HTTPException(400, "Unsupported language.")
        p.language = body.language
    if body.clip_min_s:
        p.clip_min_s = body.clip_min_s
    if body.clip_max_s:
        p.clip_max_s = body.clip_max_s
    if p.clip_max_s <= p.clip_min_s:
        raise HTTPException(400, "Maximum clip length must be greater than the minimum.")
    if body.max_clips:
        p.max_clips = body.max_clips
    if body.content_type:
        p.content_type = body.content_type
    if not p.minutes_charged:
        check_minutes(db, user, p.duration_s / 60)
    q = quota(db, user)
    if not q["unlimited"] and q["clips_remaining"] == 0:
        raise HTTPException(402, "You've used all free clips for this month.")
    p.rights_confirmed_at = now()
    p.rights_ip = (request.client.host if request.client else None)
    p.status, p.error = "queued", None
    job = Job(user_id=user.id, project_id=p.id, kind="process", message="Waiting for a worker")
    db.add(job)
    db.commit()
    enqueue(job.id)
    return job_out(job)


@router.get("/projects/{project_id}/transcript")
def transcript(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    if not p.transcript:
        raise HTTPException(404, "No transcript yet.")
    return {"language": p.transcript.language, "provider": p.transcript_provider, "is_demo": p.is_demo,
            "segments": p.transcript.segments}


def serve_key(key: str | None, filename: str | None = None, media_type: str | None = None, download: bool = False):
    if not key:
        raise HTTPException(404, "File not available.")
    st = get_storage()
    lp = st.local_path(key)
    if lp:
        return FileResponse(lp, media_type=media_type, filename=filename if download else None,
                            content_disposition_type="attachment" if download else "inline")
    url = st.presigned_url(key, filename if download else None)
    if not url:
        raise HTTPException(404, "File not available.")
    return RedirectResponse(url)


@router.get("/projects/{project_id}/source")
def source(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    return serve_key(p.source_key)


@router.get("/projects/{project_id}/thumb")
def project_thumb(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = owned_project(project_id, db, user)
    if p.thumb_key:
        return serve_key(p.thumb_key, media_type="image/jpeg")
    if p.thumbnail_url:
        return RedirectResponse(p.thumbnail_url)
    raise HTTPException(404)
