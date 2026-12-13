from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import PlanSettings, UsagePeriod, User


def period_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


def plan(db: Session) -> PlanSettings:
    p = db.get(PlanSettings, 1)
    if p is None:
        p = PlanSettings(id=1)
        db.add(p)
        db.flush()
    return p


def usage_row(db: Session, user_id: str) -> UsagePeriod:
    per = period_now()
    row = db.scalar(select(UsagePeriod).where(UsagePeriod.user_id == user_id, UsagePeriod.period == per))
    if row is None:
        row = UsagePeriod(user_id=user_id, period=per, minutes_used=0, clips_used=0)
        db.add(row)
        db.flush()
    return row


def unlimited(user: User) -> bool:
    return get_settings().dev_unlimited or user.is_admin


def premium_allowed(db: Session, user: User) -> bool:
    """Whether this user may use premium caption presets."""
    return plan(db).premium_templates_free or unlimited(user)


def quota(db: Session, user: User) -> dict:
    p = plan(db)
    u = usage_row(db, user.id)
    unl = unlimited(user)
    return {
        "period": u.period,
        "unlimited": unl,
        "minutes_limit": p.monthly_minutes,
        "minutes_used": round(u.minutes_used, 1),
        "minutes_remaining": None if unl else max(0.0, round(p.monthly_minutes - u.minutes_used, 1)),
        "clips_limit": p.monthly_clips,
        "clips_used": u.clips_used,
        "clips_remaining": None if unl else max(0, p.monthly_clips - u.clips_used),
    }


def check_minutes(db: Session, user: User, minutes: float) -> None:
    if unlimited(user):
        return
    q = quota(db, user)
    if minutes > q["minutes_remaining"] + 1e-6:
        raise HTTPException(
            402,
            f"This video needs {minutes:.1f} processing minutes but you have "
            f"{q['minutes_remaining']:.1f} left this month.",
        )


def clips_allowed(db: Session, user: User, wanted: int) -> int:
    if unlimited(user):
        return wanted
    return max(0, min(wanted, quota(db, user)["clips_remaining"]))


def charge(db: Session, user_id: str, minutes: float = 0, clips: int = 0) -> None:
    u = usage_row(db, user_id)
    u.minutes_used += minutes
    u.clips_used += clips
