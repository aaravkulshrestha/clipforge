import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import update

from .config import get_settings
from .db import init_db, session_scope
from .models import Clip, Job, Project
from .retention import start_background_sweeper
from .routers import auth, clips, downloads, misc, projects, templates

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
settings = get_settings()

@asynccontextmanager
async def lifespan(_app):
    _startup()
    yield


class UploadSpaceGuard:
    """Refuse a big upload up front, with a clear message, when the disk can't hold it.

    Otherwise the web server runs out of space while buffering the body and FastAPI can only say
    "There was an error parsing the body". Added before CORS so CORS still wraps the error reply.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["method"] in ("POST", "PUT") and scope["path"].startswith("/api/projects"):
            try:
                n = int(dict(scope["headers"]).get(b"content-length", b"0") or 0)
            except ValueError:
                n = 0
            if n > 20 * 1024 * 1024:
                from fastapi.responses import JSONResponse

                from .storage import upload_space_problem

                problem = upload_space_problem(n)
                if problem:
                    await JSONResponse({"detail": problem}, status_code=507)(scope, receive, send)
                    return
        await self.app(scope, receive, send)


app = FastAPI(title="Clip Farm API", lifespan=lifespan, version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.add_middleware(UploadSpaceGuard)
app.add_middleware(
    CORSMiddleware, allow_origins=[settings.frontend_url], allow_credentials=True,
    allow_origin_regex=None if settings.environment == "production" else r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"], allow_headers=["*"],
)

for r in (auth.router, projects.router, clips.router, misc.router, downloads.router, templates.router):
    app.include_router(r, prefix="/api")


def _clean_stale_uploads(max_age_s: float = 3600) -> None:
    """Remove half-saved uploads left by requests that died (crash, restart, disk full)."""
    import time

    d = settings.work_dir / "uploads"
    if not d.is_dir():
        return
    for f in d.iterdir():
        try:
            if f.is_file() and time.time() - f.stat().st_mtime > max_age_s:
                f.unlink()
        except OSError:
            pass


def _startup() -> None:
    init_db()
    _clean_stale_uploads()
    if not settings.celery_broker_url:
        # In thread mode, jobs die with the process: mark interrupted ones failed so users can retry.
        with session_scope() as db:
            db.execute(update(Job).where(Job.status.in_(["queued", "running"])).values(status="failed", error="Server restarted during processing. Please retry."))
            db.execute(update(Project).where(Project.status.in_(["queued", "processing"])).values(status="failed", error="Server restarted during processing. Please retry."))
            db.execute(update(Clip).where(Clip.status == "rendering").values(status="failed", error="Server restarted during rendering. Please retry."))
    start_background_sweeper()
    if not settings.celery_broker_url:
        import threading

        from .pipeline import transcribe

        threading.Thread(target=transcribe.preload, daemon=True, name="cf-whisper-preload").start()
    if settings.secret_key.startswith("change-me") and settings.environment == "production":
        raise RuntimeError("Set SECRET_KEY in production.")
