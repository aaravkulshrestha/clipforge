from fastapi import Cookie, Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from .db import get_db
from .models import Clip, Project, User
from .security import COOKIE_NAME, decode_token


def current_user(
    db: Session = Depends(get_db),
    cf_session: str | None = Cookie(default=None, alias=COOKIE_NAME),
    authorization: str | None = Header(default=None),
) -> User:
    token = cf_session
    if not token and authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:]
    uid = decode_token(token) if token else None
    user = db.get(User, uid) if uid else None
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    return user


def admin_user(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Admin only")
    return user


def owned_project(project_id: str, db: Session, user: User) -> Project:
    p = db.get(Project, project_id)
    if not p or p.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return p


def owned_clip(clip_id: str, db: Session, user: User) -> Clip:
    c = db.get(Clip, clip_id)
    if not c or c.project.user_id != user.id:
        raise HTTPException(404, "Clip not found")
    return c
