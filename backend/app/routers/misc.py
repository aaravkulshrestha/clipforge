from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..deps import admin_user, current_user
from ..models import Clip, CopyrightReport, Job, PlanSettings, Project, User
from ..pipeline import highlights, media, transcribe
from ..retention import sweep
from ..schemas import CopyrightReportIn, PlanSettingsIn, job_out
from ..usage import period_now, plan

router = APIRouter()


@router.get("/health")
def health():
    return {"ok": True}


@router.get("/capabilities")
def capabilities():
    s = get_settings()
    whisper = transcribe.whisper_available() and s.transcriber != "mock"
    ms = transcribe.model_status()
    return {
        "whisper": ms,
        "ffmpeg": bool(media.find_tool("ffmpeg") and media.find_tool("ffprobe")),
        "transcriber": f"faster-whisper:{s.whisper_model}" if whisper else "mock",
        "transcriber_multilingual": f"faster-whisper:{s.whisper_multilingual_model}" if whisper and s.whisper_multilingual_model else None,
        "transcription_demo": not whisper,
        "highlights": f"llm:{s.llm_model}" if highlights.llm_configured() else "heuristic",
        "google_auth": bool(s.google_client_id),
        "jobs": "celery" if s.celery_broker_url else "threads",
        "storage": s.storage_backend,
        "dev_unlimited": s.dev_unlimited,
    }


@router.get("/jobs/{job_id}")
def get_job(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = db.get(Job, job_id)
    if not j or j.user_id != user.id:
        raise HTTPException(404, "Job not found")
    return job_out(j)


@router.get("/jobs")
def list_jobs(project_id: str | None = None, limit: int = 30, user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = select(Job).where(Job.user_id == user.id)
    if project_id:
        q = q.where(Job.project_id == project_id)
    return [job_out(j) for j in db.scalars(q.order_by(desc(Job.created_at)).limit(min(100, limit)))]


@router.post("/legal/copyright-report")
def copyright_report(body: CopyrightReportIn, db: Session = Depends(get_db)):
    if not body.good_faith:
        raise HTTPException(400, "Please confirm the good-faith statement.")
    r = CopyrightReport(**body.model_dump())
    db.add(r)
    db.commit()
    return {"ok": True, "reference": f"CR-{r.id:05d}"}


# ------------------------------------------------------------------ admin

def _plan_out(p: PlanSettings) -> dict:
    return {k: getattr(p, k) for k in ("monthly_minutes", "monthly_clips", "max_upload_mb", "max_source_minutes",
                                       "export_max_height", "retention_hours", "premium_templates_free")}


@router.get("/admin/settings")
def admin_get_settings(_: User = Depends(admin_user), db: Session = Depends(get_db)):
    return _plan_out(plan(db))


@router.put("/admin/settings")
def admin_put_settings(body: PlanSettingsIn, _: User = Depends(admin_user), db: Session = Depends(get_db)):
    p = plan(db)
    for k, v in body.model_dump().items():
        setattr(p, k, v)
    db.commit()
    return _plan_out(p)


@router.get("/admin/overview")
def admin_overview(_: User = Depends(admin_user), db: Session = Depends(get_db)):
    from ..models import UsagePeriod

    users = db.scalars(select(User).order_by(desc(User.created_at)).limit(200)).all()
    per = period_now()
    usage = {u.user_id: u for u in db.scalars(select(UsagePeriod).where(UsagePeriod.period == per))}
    counts = dict(db.execute(select(Project.user_id, func.count(Project.id)).group_by(Project.user_id)).all())
    return {
        "totals": {
            "users": db.scalar(select(func.count(User.id))),
            "projects": db.scalar(select(func.count(Project.id))),
            "clips": db.scalar(select(func.count(Clip.id))),
            "jobs_running": db.scalar(select(func.count(Job.id)).where(Job.status.in_(["queued", "running"]))),
            "jobs_failed": db.scalar(select(func.count(Job.id)).where(Job.status == "failed")),
        },
        "users": [{"id": u.id, "email": u.email, "name": u.name, "is_admin": u.is_admin,
                   "created_at": u.created_at.isoformat(), "projects": counts.get(u.id, 0),
                   "minutes_used": round(usage[u.id].minutes_used, 1) if u.id in usage else 0,
                   "clips_used": usage[u.id].clips_used if u.id in usage else 0} for u in users],
        "reports": [{"id": r.id, "reference": f"CR-{r.id:05d}", "reporter_name": r.reporter_name, "reporter_email": r.reporter_email,
                     "work_description": r.work_description, "infringing_reference": r.infringing_reference,
                     "status": r.status, "created_at": r.created_at.isoformat()}
                    for r in db.scalars(select(CopyrightReport).order_by(desc(CopyrightReport.created_at)).limit(100))],
        "recent_jobs": [job_out(j) for j in db.scalars(select(Job).order_by(desc(Job.created_at)).limit(20))],
    }


@router.post("/admin/users/{user_id}/admin")
def admin_toggle(user_id: str, make_admin: bool, me: User = Depends(admin_user), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404)
    if u.id == me.id and not make_admin:
        raise HTTPException(400, "You can't remove your own admin role.")
    u.is_admin = make_admin
    db.commit()
    return {"ok": True}


@router.post("/admin/reports/{report_id}")
def admin_report_status(report_id: int, status: str, _: User = Depends(admin_user), db: Session = Depends(get_db)):
    r = db.get(CopyrightReport, report_id)
    if not r or status not in ("open", "reviewing", "actioned", "rejected"):
        raise HTTPException(400)
    r.status = status
    db.commit()
    return {"ok": True}


@router.post("/admin/cleanup")
def admin_cleanup(_: User = Depends(admin_user)):
    return {"deleted_sources": sweep()}
