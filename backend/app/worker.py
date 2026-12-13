"""Celery worker entry point.

Run with:  celery -A app.worker worker --loglevel=info --concurrency=2
           celery -A app.worker beat   (for periodic retention cleanup)
"""

from celery import Celery
from celery.signals import worker_ready

from .config import get_settings
from .db import init_db

settings = get_settings()
celery_app = Celery("clipforge", broker=settings.celery_broker_url, backend=None)
celery_app.conf.update(task_acks_late=True, worker_prefetch_multiplier=1)
celery_app.conf.beat_schedule = {
    "retention-sweep": {"task": "clipforge.retention", "schedule": 1800.0},
}

init_db()
celery = celery_app  # `celery -A app.worker` looks for this name


@worker_ready.connect
def _preload_model(**_):
    import threading

    from .pipeline import transcribe

    threading.Thread(target=transcribe.preload, daemon=True).start()


@celery_app.task(name="clipforge.run_job")
def run_job_task(job_id: str) -> None:
    from .jobs import run_job

    run_job(job_id)


@celery_app.task(name="clipforge.retention")
def retention_task() -> int:
    from .retention import sweep

    return sweep()
