import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..deps import current_user
from ..models import User
from ..schemas import LoginIn, RegisterIn, SettingsIn, user_out
from ..security import COOKIE_NAME, create_token, hash_password, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_session(resp: Response, user: User) -> None:
    s = get_settings()
    resp.set_cookie(COOKIE_NAME, create_token(user.id), httponly=True, samesite="lax", secure=s.cookie_secure,
                    max_age=s.access_token_minutes * 60, path="/")


@router.post("/register")
def register(body: RegisterIn, response: Response, db: Session = Depends(get_db)):
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "An account with this email already exists.")
    first_user = (db.scalar(select(func.count(User.id))) or 0) == 0
    user = User(email=email, name=body.name.strip() or email.split("@")[0], password_hash=hash_password(body.password),
                is_admin=first_user or email in get_settings().admin_email_set)
    db.add(user)
    db.commit()
    _set_session(response, user)
    return user_out(user)


@router.post("/login")
def login(body: LoginIn, response: Response, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(401, "Incorrect email or password.")
    _set_session(response, user)
    return user_out(user)


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


@router.patch("/me")
def update_me(body: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    user = db.merge(user)
    if body.name is not None:
        user.name = body.name.strip()
    if body.auto_delete_sources is not None:
        user.auto_delete_sources = body.auto_delete_sources
    if body.new_password:
        if user.password_hash and not verify_password(body.current_password or "", user.password_hash):
            raise HTTPException(400, "Current password is incorrect.")
        user.password_hash = hash_password(body.new_password)
    db.commit()
    return user_out(user)


@router.put("/me/preferences")
def set_preferences(body: dict, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Save personalisation (first-run wizard and Settings → Personalization)."""
    from ..models import Template
    from ..pipeline import captions
    from ..preferences import normalize
    from ..usage import premium_allowed

    user = db.merge(user)
    merged = {**(user.preferences or {}), **(body or {})}
    prefs = normalize(merged)
    preset = captions.PRESETS.get(prefs["caption_preset"], {})
    if preset.get("premium") and not premium_allowed(db, user):
        raise HTTPException(402, f"The {prefs['caption_preset']} template is not included in the free plan.")
    if prefs["template_id"]:
        tpl = db.get(Template, prefs["template_id"])
        if tpl is None or tpl.user_id != user.id:
            raise HTTPException(404, "Template not found.")
    user.preferences = prefs
    db.commit()
    return user_out(user)


@router.delete("/me")
def delete_me(response: Response, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from ..storage import get_storage

    user = db.merge(user)
    st = get_storage()
    for p in user.projects:
        st.delete_prefix(f"projects/{p.id}")
    st.delete_prefix(f"downloads/{user.id}")
    db.delete(user)
    db.commit()
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


# ----------------------------------------------------------------- Google OAuth (optional)

GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo"


def _redirect_uri() -> str:
    return get_settings().frontend_url.rstrip("/") + "/api/auth/google/callback"


@router.get("/google/login")
def google_login():
    s = get_settings()
    if not s.google_client_id:
        raise HTTPException(404, "Google sign-in is not configured on this server.")
    state = secrets.token_urlsafe(24)
    q = urlencode({"client_id": s.google_client_id, "redirect_uri": _redirect_uri(), "response_type": "code",
                   "scope": "openid email profile", "state": state, "prompt": "select_account"})
    r = RedirectResponse(f"{GOOGLE_AUTH}?{q}")
    r.set_cookie("cf_oauth_state", state, httponly=True, samesite="lax", max_age=600, secure=s.cookie_secure)
    return r


@router.get("/google/callback")
def google_callback(request: Request, code: str = "", state: str = "", db: Session = Depends(get_db)):
    s = get_settings()
    front = s.frontend_url.rstrip("/")
    if not code or state != request.cookies.get("cf_oauth_state"):
        return RedirectResponse(f"{front}/login?error=oauth_state")
    with httpx.Client(timeout=20) as c:
        tok = c.post(GOOGLE_TOKEN, data={"code": code, "client_id": s.google_client_id, "client_secret": s.google_client_secret,
                                         "redirect_uri": _redirect_uri(), "grant_type": "authorization_code"})
        if tok.status_code != 200:
            return RedirectResponse(f"{front}/login?error=oauth_token")
        info = c.get(GOOGLE_USERINFO, headers={"Authorization": f"Bearer {tok.json()['access_token']}"}).json()
    if not info.get("email_verified") or not info.get("email"):
        return RedirectResponse(f"{front}/login?error=oauth_email")
    email = info["email"].lower()
    user = db.scalar(select(User).where((User.google_sub == info["sub"]) | (User.email == email)))
    if not user:
        first = (db.scalar(select(func.count(User.id))) or 0) == 0
        user = User(email=email, name=info.get("name", ""), google_sub=info["sub"], is_admin=first or email in s.admin_email_set)
        db.add(user)
    elif not user.google_sub:
        user.google_sub = info["sub"]
    db.commit()
    r = RedirectResponse(f"{front}/dashboard")
    _set_session(r, user)
    r.delete_cookie("cf_oauth_state")
    return r
