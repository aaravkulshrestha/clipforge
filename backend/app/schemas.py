from pydantic import BaseModel, EmailStr, Field, field_validator

from .models import Clip, Job, Project, User
from .pipeline import effects as _fx
from .pipeline import stream as _stream


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(default="", max_length=120)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class SettingsIn(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    auto_delete_sources: bool | None = None
    current_password: str | None = None
    new_password: str | None = Field(default=None, min_length=8, max_length=128)


class ProcessIn(BaseModel):
    rights_confirmed: bool
    clip_min_s: int | None = Field(default=None, ge=5, le=180)
    clip_max_s: int | None = Field(default=None, ge=10, le=180)
    max_clips: int | None = Field(default=None, ge=1, le=20)
    language: str | None = None
    content_type: str | None = Field(default=None, pattern="^(talk|stream)$")


class SplitIn(BaseModel):
    at_s: float = Field(ge=0)


class ProjectPatch(BaseModel):
    title: str | None = Field(default=None, max_length=300)


class WordIn(BaseModel):
    w: str
    s: float
    e: float


class ClipPatch(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    caption: str | None = None
    start_s: float | None = Field(default=None, ge=0)
    end_s: float | None = Field(default=None, ge=0)
    crop_mode: str | None = None
    crop_x: float | None = Field(default=None, ge=0, le=1)
    clear_crop_x: bool = False
    aspect: str | None = None
    volume: float | None = Field(default=None, ge=0, le=3)
    captions_enabled: bool | None = None
    caption_style: dict | None = None
    words: list[WordIn] | None = None
    reset_words: bool = False
    effects: dict | None = None
    stream_layout: dict | None = None

    @field_validator("crop_mode")
    @classmethod
    def _cm(cls, v):
        if v is not None and v not in ("face", "center", "blur", "stream"):
            raise ValueError("crop_mode must be face, center, blur or stream")
        return v

    @field_validator("aspect")
    @classmethod
    def _asp(cls, v):
        if v is not None and v not in ("9:16", "1:1", "4:5"):
            raise ValueError("aspect must be 9:16, 1:1 or 4:5")
        return v


class PlanSettingsIn(BaseModel):
    monthly_minutes: int = Field(ge=0, le=100000)
    monthly_clips: int = Field(ge=0, le=100000)
    max_upload_mb: int = Field(ge=1, le=20000)
    max_source_minutes: int = Field(ge=1, le=1000)
    export_max_height: int = Field(ge=480, le=3840)
    retention_hours: int = Field(ge=0, le=24 * 365)
    premium_templates_free: bool


class CopyrightReportIn(BaseModel):
    reporter_name: str = Field(min_length=2, max_length=200)
    reporter_email: EmailStr
    work_description: str = Field(min_length=10, max_length=5000)
    infringing_reference: str = Field(min_length=3, max_length=5000)
    good_faith: bool


def user_out(u: User) -> dict:
    from .preferences import normalize as _norm_prefs

    return {"id": u.id, "email": u.email, "name": u.name, "is_admin": u.is_admin,
            "auto_delete_sources": u.auto_delete_sources, "has_password": bool(u.password_hash),
            "created_at": u.created_at.isoformat(),
            "onboarded": u.preferences is not None, "preferences": _norm_prefs(u.preferences)}


def _render_version(c: Clip) -> int:
    """Changes on every render. Taken from the stamp in the output file name (ms), so it's immune to
    timezone handling of naive SQLite datetimes and to two renders landing in the same second."""
    import re

    m = re.search(r"-(\d{10,})\.mp4$", c.output_key or c.output_clean_key or "")
    if m:
        return int(m.group(1))
    return int(c.rendered_at.timestamp()) if c.rendered_at else 0


def _iso(d):
    return d.isoformat() if d else None


def clip_out(c: Clip) -> dict:
    return {
        "id": c.id, "project_id": c.project_id, "idx": c.idx, "start_s": c.start_s, "end_s": c.end_s,
        "duration_s": round(c.end_s - c.start_s, 2), "title": c.title, "hook": c.hook, "reason": c.reason,
        "caption": c.caption, "score": c.score, "score_breakdown": c.score_breakdown or {},
        "crop_mode": c.crop_mode, "crop_x": c.crop_x, "stream_layout": _stream.normalize(c.stream_layout), "crop_path": c.crop_path, "effects": _fx.normalize(c.effects), "aspect": c.aspect, "volume": c.volume,
        "captions_enabled": c.captions_enabled, "caption_style": c.caption_style or {},
        "words_overridden": c.words_override is not None, "status": c.status, "error": c.error,
        "has_captioned": bool(c.output_key), "has_clean": bool(c.output_clean_key),
        "output_width": c.output_width, "output_height": c.output_height,
        "rendered_at": _iso(c.rendered_at), "version": _render_version(c),
    }


def project_out(p: Project, with_clips: bool = False) -> dict:
    d = {
        "id": p.id, "title": p.title, "source_type": p.source_type, "youtube_url": p.youtube_url,
        "thumbnail_url": p.thumbnail_url, "has_thumb": bool(p.thumb_key), "source_filename": p.source_filename,
        "has_source": bool(p.source_key), "has_captions_file": bool(p.captions_key),
        "duration_s": p.duration_s, "width": p.width, "height": p.height, "fps": p.fps, "language": p.language,
        "clip_min_s": p.clip_min_s, "clip_max_s": p.clip_max_s, "max_clips": p.max_clips, "status": p.status,
        "content_type": p.content_type or "talk",
        "error": p.error, "rights_confirmed_at": _iso(p.rights_confirmed_at),
        "transcript_provider": p.transcript_provider, "highlight_provider": p.highlight_provider,
        "is_demo": p.is_demo, "source_deleted_at": _iso(p.source_deleted_at), "clip_count": len(p.clips),
        "created_at": _iso(p.created_at), "updated_at": _iso(p.updated_at),
    }
    if with_clips:
        d["clips"] = [clip_out(c) for c in p.clips]
    return d


def job_out(j: Job) -> dict:
    return {"id": j.id, "kind": j.kind, "project_id": j.project_id, "clip_id": j.clip_id, "status": j.status,
            "stage": j.stage, "progress": round(j.progress, 1), "message": j.message, "error": j.error,
            "created_at": _iso(j.created_at), "finished_at": _iso(j.finished_at)}
