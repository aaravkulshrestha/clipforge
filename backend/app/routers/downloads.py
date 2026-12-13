"""YouTube → MP4 downloader endpoints. Independent of projects/clips."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..deps import current_user
from ..jobs import enqueue
from ..models import Job, User
from ..pipeline import downloader
from .projects import parse_youtube_id, serve_key

router = APIRouter(prefix="/downloads", tags=["downloads"])


class DownloadIn(BaseModel):
    url: str = Field(min_length=5, max_length=500)
    quality: str = "best"


def _own(job_id: str, db: Session, user: User) -> Job:
    j = db.get(Job, job_id)
    if not j or j.user_id != user.id or j.kind != "download":
        raise HTTPException(404, "Download not found")
    return j


@router.get("/status")
def downloader_status(user: User = Depends(current_user)):
    return downloader.status()


@router.post("/setup")
def setup_downloader(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Install yt-dlp and a JS runtime from inside the app (admins only; it changes the server)."""
    if not user.is_admin:
        raise HTTPException(403, "Only an admin can install components on the server.")
    if not get_settings().youtube_downloader:
        raise HTTPException(403, "The YouTube downloader is turned off on this server.")
    active = db.scalar(select(Job).where(Job.kind == "setup_downloader", Job.status.in_(["queued", "running"])))
    if active:
        return {"job_id": active.id, "status": active.status, "message": active.message, "progress": active.progress}
    j = Job(user_id=user.id, kind="setup_downloader", message="Waiting for a worker")
    db.add(j)
    db.commit()
    enqueue(j.id)
    return {"job_id": j.id, "status": j.status, "message": j.message, "progress": 0}


@router.get("/setup/{job_id}")
def setup_status(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = db.get(Job, job_id)
    if not j or j.kind != "setup_downloader":
        raise HTTPException(404, "Not found")
    return {"job_id": j.id, "status": j.status, "message": j.message, "progress": j.progress, "error": j.error}


@router.get("")
def list_downloads(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Job).where(Job.user_id == user.id, Job.kind == "download").order_by(desc(Job.created_at)).limit(50))
    return [downloader.describe(j) for j in rows]


@router.post("")
def start_download(body: DownloadIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not get_settings().youtube_downloader:
        raise HTTPException(403, "The YouTube downloader is turned off on this server.")
    vid = parse_youtube_id(body.url)
    if not vid:
        raise HTTPException(400, "Paste a link to a single YouTube video (youtube.com/watch?v=…, youtu.be/…, or /shorts/…).")
    if body.quality not in downloader.QUALITIES:
        raise HTTPException(400, "Unknown quality.")
    st = downloader.status()
    if st["problems"]:
        raise HTTPException(503, " ".join(st["problems"]))
    active = db.scalar(select(Job).where(Job.user_id == user.id, Job.kind == "download", Job.source_url == f"https://www.youtube.com/watch?v={vid}",
                                         Job.status.in_(["queued", "running"])))
    if active:
        raise HTTPException(409, "That video is already downloading.")
    j = Job(user_id=user.id, kind="download", source_url=f"https://www.youtube.com/watch?v={vid}",
            options={"quality": body.quality, "video_id": vid, "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"},
            message="Waiting for a worker")
    db.add(j)
    db.commit()
    enqueue(j.id)
    return downloader.describe(j)


@router.get("/{job_id}")
def get_download(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return downloader.describe(_own(job_id, db, user))


@router.get("/{job_id}/file")
def download_file(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = _own(job_id, db, user)
    if not j.output_key:
        raise HTTPException(404, "The file isn't ready yet.")
    return serve_key(j.output_key, j.output_name or "video.mp4", "video/mp4", download=True)


@router.delete("/{job_id}")
def delete_download(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = _own(job_id, db, user)
    if j.status in ("queued", "running"):
        raise HTTPException(409, "Wait for the download to finish before deleting it.")
    downloader.cleanup(j)
    db.delete(j)
    db.commit()
    return {"ok": True}
