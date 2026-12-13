"""Custom templates: save a clip's look and reuse it (editor, whole projects, or as the default for new clips)."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from .. import templates as T
from ..db import get_db
from ..deps import current_user, owned_project
from ..jobs import enqueue
from ..models import Job, Template, User
from ..preferences import normalize as norm_prefs
from ..schemas import clip_out
from ..usage import premium_allowed

router = APIRouter(prefix="/templates", tags=["templates"])


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    caption_style: dict
    captions_enabled: bool = True
    grade: dict | None = None  # look / brightness / contrast / saturation; None = leave clips' colour alone
    aspect: str | None = None
    framing: str | None = None


class TemplatePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    caption_style: dict | None = None
    captions_enabled: bool | None = None
    grade: dict | None = None
    aspect: str | None = None
    framing: str | None = None
    # PATCH can't tell "leave alone" from "remove" with None, so optional parts are removed explicitly
    clear: list[str] = []


class ApplyIn(BaseModel):
    project_id: str
    render: bool = True


def _owned(template_id: str, db: Session, user: User) -> Template:
    t = db.get(Template, template_id)
    if t is None or t.user_id != user.id:
        raise HTTPException(404, "Template not found.")
    return t


def _check_premium(settings: dict, db: Session, user: User) -> None:
    if T.is_premium(settings) and not premium_allowed(db, user):
        raise HTTPException(402, f"Templates based on the {settings['caption_style']['preset']} style are not included in the free plan.")


@router.get("")
def list_templates(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Template).where(Template.user_id == user.id).order_by(desc(Template.created_at))).all()
    return [T.out(t) for t in rows]


@router.post("")
def create_template(body: TemplateIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = db.scalar(select(func.count(Template.id)).where(Template.user_id == user.id)) or 0
    if n >= T.MAX_PER_USER:
        raise HTTPException(400, f"You can keep up to {T.MAX_PER_USER} templates. Delete one to save another.")
    settings = T.normalize(body.model_dump(exclude={"name"}))
    _check_premium(settings, db, user)
    t = Template(user_id=user.id, name=body.name.strip(), settings=settings)
    db.add(t)
    db.commit()
    return T.out(t)


@router.patch("/{template_id}")
def update_template(template_id: str, body: TemplatePatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _owned(template_id, db, user)
    cur = T.normalize(t.settings)
    for k in ("caption_style", "captions_enabled", "grade", "aspect", "framing"):
        v = getattr(body, k)
        if v is not None:
            cur[k] = v
    for k in body.clear:
        if k in ("grade", "aspect", "framing"):
            cur[k] = None
    settings = T.normalize(cur)
    _check_premium(settings, db, user)
    if body.name is not None:
        t.name = body.name.strip()
    t.settings = settings
    db.commit()
    return T.out(t)


@router.delete("/{template_id}")
def delete_template(template_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _owned(template_id, db, user)
    user = db.merge(user)
    prefs = norm_prefs(user.preferences) if user.preferences is not None else None
    if prefs and prefs["template_id"] == t.id:
        user.preferences = {**prefs, "template_id": None}  # it was the default for new clips
    db.delete(t)
    db.commit()
    return {"ok": True}


@router.post("/{template_id}/apply")
def apply_to_project(template_id: str, body: ApplyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Apply a template to every clip in a project and (by default) re-render them."""
    t = _owned(template_id, db, user)
    settings = T.normalize(t.settings)
    _check_premium(settings, db, user)
    p = owned_project(body.project_id, db, user)
    if p.status in ("queued", "processing"):
        raise HTTPException(409, "Wait for the project to finish processing.")
    if any(c.status == "rendering" for c in p.clips):
        raise HTTPException(409, "Some clips are still rendering. Try again when they finish.")
    render = body.render and bool(p.source_key)
    jobs = []
    for c in p.clips:
        T.apply_to_clip(c, settings)
        if render:
            c.status = "rendering"
            j = Job(user_id=user.id, project_id=p.id, clip_id=c.id, kind="render", message="Waiting for a worker")
            db.add(j)
            jobs.append(j)
    db.commit()
    for j in jobs:
        enqueue(j.id)
    return {"updated": len(p.clips), "rendering": len(jobs), "clips": [clip_out(c) for c in p.clips]}
