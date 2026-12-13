"""Deletes uploaded source videos (and work files) after the admin-configured retention window.

Rendered clips are kept until the user deletes the project; sources are the large, sensitive files.
Users who turned off auto-delete in settings keep their sources.
"""

import logging
import shutil
import threading
import time
from datetime import timedelta

from sqlalchemy import select

from .config import get_settings
from .db import session_scope
from .models import Project, User, now
from .storage import get_storage
from .usage import plan

log = logging.getLogger("clipforge.retention")


def sweep() -> int:
    count = 0
    st = get_storage()
    with session_scope() as db:
        hours = plan(db).retention_hours
        if hours <= 0:
            return 0
        cutoff = now() - timedelta(hours=hours)
        rows = db.scalars(
            select(Project)
            .join(User)
            .where(
                Project.source_key.is_not(None),
                Project.source_deleted_at.is_(None),
                Project.status.in_(["ready", "failed"]),
                Project.updated_at < cutoff,
                User.auto_delete_sources.is_(True),
            )
        ).all()
        for p in rows:
            try:
                st.delete(p.source_key)
            except Exception:  # noqa: BLE001
                log.exception("delete source failed for %s", p.id)
            shutil.rmtree(get_settings().work_dir / p.id, ignore_errors=True)
            p.source_key = None
            p.source_deleted_at = now()
            count += 1
    if count:
        log.info("retention sweep removed %d source files", count)
    return count


def start_background_sweeper(interval_s: int = 1800) -> None:
    if get_settings().celery_broker_url:
        return  # celery beat handles it

    def loop():
        while True:
            try:
                sweep()
            except Exception:  # noqa: BLE001
                log.exception("sweep failed")
            time.sleep(interval_s)

    threading.Thread(target=loop, daemon=True, name="cf-retention").start()
