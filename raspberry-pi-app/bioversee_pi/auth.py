from __future__ import annotations

import base64
import json
import time
from typing import Any

import httpx

from bioversee_pi.config import AppSettings, clear_session, load_session, save_session


class AuthError(Exception):
    pass


def _auth_url(settings: AppSettings, path: str) -> str:
    base = settings.supabase_url.rstrip("/")
    return f"{base}/auth/v1{path}"


def _normalize_expires_at(
    expires_at: Any,
    expires_in: Any = None,
    *,
    access_token: str | None = None,
) -> int | None:
    """Return unix seconds when the access token expires."""
    if isinstance(expires_at, (int, float)):
        return int(expires_at)
    if isinstance(expires_at, str):
        text = expires_at.strip()
        if text.isdigit():
            return int(text)
        # ISO-8601 from some OAuth callbacks
        try:
            from datetime import datetime

            return int(datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp())
        except ValueError:
            pass
    if expires_in is not None:
        try:
            return int(time.time()) + int(expires_in)
        except (TypeError, ValueError):
            pass
    if access_token and access_token.count(".") >= 2:
        try:
            payload_b64 = access_token.split(".")[1]
            pad = "=" * (-len(payload_b64) % 4)
            payload = json.loads(base64.urlsafe_b64decode(payload_b64 + pad))
            exp = payload.get("exp")
            if isinstance(exp, (int, float)):
                return int(exp)
        except Exception:  # noqa: BLE001
            return None
    return None


def _persist_tokens(data: dict[str, Any], *, email: str | None = None) -> dict[str, Any]:
    session = load_session()
    access = data.get("access_token")
    refresh = data.get("refresh_token") or session.get("refresh_token")
    expires_at = _normalize_expires_at(
        data.get("expires_at"),
        data.get("expires_in"),
        access_token=str(access) if access else None,
    )
    saved = {
        "access_token": access,
        "refresh_token": refresh,
        "expires_at": expires_at,
        "expires_in": data.get("expires_in"),
        "user": data.get("user") or session.get("user") or {},
        "email": email if email is not None else session.get("email"),
    }
    save_session(saved)
    return saved


def _needs_refresh(session: dict[str, Any], *, skew_s: int = 90) -> bool:
    token = session.get("access_token")
    if not token:
        return True
    expires_at = _normalize_expires_at(
        session.get("expires_at"),
        session.get("expires_in"),
        access_token=str(token),
    )
    if expires_at is None:
        # Can't tell — use the token and refresh on the first 401 instead.
        return False
    return time.time() >= (expires_at - skew_s)


async def sign_in(settings: AppSettings, email: str, password: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=30.0) as client:
        res = await client.post(
            _auth_url(settings, "/token?grant_type=password"),
            headers={
                "apikey": settings.supabase_anon_key,
                "Content-Type": "application/json",
            },
            json={"email": email, "password": password},
        )
    if res.status_code >= 400:
        detail = res.json() if res.headers.get("content-type", "").startswith("application/json") else {}
        raise AuthError(detail.get("error_description") or detail.get("msg") or res.text)
    data = res.json()
    _persist_tokens(data, email=email)
    return data


async def sign_up(settings: AppSettings, email: str, password: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=30.0) as client:
        res = await client.post(
            _auth_url(settings, "/signup"),
            headers={
                "apikey": settings.supabase_anon_key,
                "Content-Type": "application/json",
            },
            json={"email": email, "password": password},
        )
    if res.status_code >= 400:
        detail = res.json() if res.headers.get("content-type", "").startswith("application/json") else {}
        raise AuthError(detail.get("msg") or detail.get("error_description") or res.text)
    data = res.json()
    # Some projects require email confirmation — session may be empty.
    if data.get("access_token"):
        _persist_tokens(data, email=email)
    return data


async def refresh_session(settings: AppSettings) -> dict[str, Any] | None:
    session = load_session()
    refresh = session.get("refresh_token")
    if not refresh:
        return None
    async with httpx.AsyncClient(timeout=30.0) as client:
        res = await client.post(
            _auth_url(settings, "/token?grant_type=refresh_token"),
            headers={
                "apikey": settings.supabase_anon_key,
                "Content-Type": "application/json",
            },
            json={"refresh_token": refresh},
        )
    if res.status_code >= 400:
        # Only drop the session when the refresh token itself is rejected.
        try:
            detail = res.json()
        except Exception:  # noqa: BLE001
            detail = {}
        msg = str(detail.get("error_description") or detail.get("msg") or res.text).lower()
        if res.status_code in (400, 401) or "invalid" in msg or "expired" in msg:
            clear_session()
        return None
    data = res.json()
    return _persist_tokens(data, email=session.get("email"))


async def get_access_token(
    settings: AppSettings,
    *,
    force_refresh: bool = False,
) -> str | None:
    session = load_session()
    if force_refresh or _needs_refresh(session):
        refreshed = await refresh_session(settings)
        if refreshed and refreshed.get("access_token"):
            return str(refreshed["access_token"])
        if force_refresh:
            return None
        session = load_session()
    token = session.get("access_token")
    return str(token) if token else None


def accept_browser_session(
    *,
    access_token: str,
    refresh_token: str = "",
    expires_at: str | int | float | None = None,
    email: str = "",
) -> None:
    """Persist tokens returned from the in-app OAuth webview callback."""
    if not access_token:
        raise AuthError("Missing access token")
    _persist_tokens(
        {
            "access_token": access_token,
            "refresh_token": refresh_token or "",
            "expires_at": expires_at,
            "user": {"email": email} if email else {},
        },
        email=email or None,
    )


def logout() -> None:
    clear_session()


def current_user_email() -> str | None:
    session = load_session()
    email = session.get("email")
    if email:
        return str(email)
    user = session.get("user") or {}
    return user.get("email")


def is_jwt_expired_error(payload: str | bytes | dict[str, Any] | None) -> bool:
    text = ""
    if isinstance(payload, dict):
        text = json.dumps(payload)
    elif payload is not None:
        text = payload.decode("utf-8", errors="replace") if isinstance(payload, bytes) else str(payload)
    lowered = text.lower()
    return "jwt expired" in lowered or "pgrst303" in lowered or '"code":"pgrst303"' in lowered
