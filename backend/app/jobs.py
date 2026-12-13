"""Background job dispatch.

If CELERY_BROKER_URL is set, jobs go to Celery (see worker.py). Otherwise they run in an
in-process thread pool, which is enough for local development and small single-node installs.
Progress lives in the `jobs` table either way, so the UI polls the same endpoint.
"""

import logging
import traceback
from concurrent.futures import ThreadPoolExecutor

from .config import get_settings
from .db import session_scope
from .models import Job, now

log = logging.getLogger("clipforge.jobs")
_pool: ThreadPoolExecutor | None = None


def _get_pool() -> ThreadPoolExecutor:
    global _pool
    if _pool is None:
        _pool = ThreadPoolExecutor(max_workers=get_settings().thread_workers, thread_name_prefix="cf-job")
    return _pool


def update(job_id: str, *, stage: str | None = None, progress: float | None = None, message: str | None = None) -> None:
    with session_scope() as db:
        j = db.get(Job, job_id)
        if not j:
            return
        if stage is not None:
            j.stage = stage
        if progress is not None:
            j.progress = max(0.0, min(100.0, progress))
        if message is not None:
            j.message = message
        if j.status == "queued":
            j.status = "running"


def run_job(job_id: str) -> None:
    from .pipeline import orchestrator

    try:
        with session_scope() as db:
            j = db.get(Job, job_id)
            if not j:
                return
            j.status = "running"
            kind = j.kind
        if kind == "process":
            orchestrator.process_project(job_id)
        elif kind == "render":
            orchestrator.render_clip_job(job_id)
        elif kind == "download":
            from .pipeline import downloader

            downloader.run_download(job_id)
        elif kind == "setup_downloader":
            from .pipeline import downloader

            downloader.run_setup(job_id)
        else:
            raise ValueError(f"unknown job kind {kind}")
        with session_scope() as db:
            j = db.get(Job, job_id)
            j.status, j.progress, j.stage, j.finished_at = "done", 100, "done", now()
    except Exception as e:  # noqa: BLE001
        log.error("job %s failed: %s", job_id, traceback.format_exc())
        with session_scope() as db:
            j = db.get(Job, job_id)
            if j:
                j.status, j.error, j.finished_at = "failed", str(e)[:2000], now()
        try:
            from .pipeline import orchestrator

            orchestrator.mark_failed(job_id, str(e))
        except Exception:  # noqa: BLE001
            log.exception("mark_failed failed")


def enqueue(job_id: str) -> None:
    if get_settings().celery_broker_url:
        from .worker import run_job_task

        run_job_task.delay(job_id)
    else:
        _get_pool().submit(run_job, job_id)
