"""Remove Bioversee from this controller when the website asks for it.

Before the website deletes a plant, its owner can have the plant's controllers
uninstall Bioversee. The website writes

    config.pi.remove = {"id", "requested_at", "expires_at"}

on the controller's device. The agent confirms with

    config.pi.remove_status = {"id", "state": "removing" | "failed", "at", "error"?}

and starts `bioversee-privileged uninstall-start`, which runs the uninstall in
its own systemd unit: stopping bioversee-agent ends everything in the agent's
cgroup, the agent included, so the agent can't run the uninstall itself.

The confirmation goes out first. If it can't be sent, nothing is removed and
the next sync tries again; once the plant is deleted the key stops working and
the request is never carried out.
"""

from __future__ import annotations

import asyncio
import logging
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable

from bioversee_pi.config import AppSettings, detect_service_user
from bioversee_pi.devices import DevicesError, pi_ingest

log = logging.getLogger("bioversee.remove")

# A request is carried out only while it is this fresh, so a request that was
# left behind (a cancelled delete) can't remove Bioversee days later.
MAX_AGE = timedelta(minutes=15)
# Tolerated clock difference between the browser and the controller.
CLOCK_SKEW = timedelta(minutes=5)


def _parse_time(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def pending_request(
    config: dict[str, Any], handled_id: str | None, now: datetime
) -> str | None:
    """The id of a removal request this agent still has to carry out, or None."""
    pi = config.get("pi") if isinstance(config, dict) else None
    req = pi.get("remove") if isinstance(pi, dict) else None
    if not isinstance(req, dict) or req.get("cancelled"):
        return None
    req_id = str(req.get("id") or "").strip()
    if not req_id or req_id == handled_id:
        return None
    status = pi.get("remove_status")
    if isinstance(status, dict) and str(status.get("id") or "") == req_id:
        return None  # answered already (by this agent before a restart)
    requested = _parse_time(req.get("requested_at"))
    if requested is None or requested > now + CLOCK_SKEW or now - requested > MAX_AGE:
        return None
    expires = _parse_time(req.get("expires_at"))
    if expires is not None and now > expires + CLOCK_SKEW:
        return None
    return req_id


def start_removal(settings: AppSettings) -> tuple[bool, str]:
    """Start the uninstall in its own systemd unit. Returns (ok, unit name or error)."""
    helper = Path(settings.install_prefix) / "bin" / "bioversee-privileged"
    if not helper.is_file():
        return False, f"{helper} is missing (Bioversee was not set up with the installer)"
    try:
        res = subprocess.run(
            ["sudo", "-n", str(helper), "uninstall-start", detect_service_user(), str(Path.home())],
            check=False,
            capture_output=True,
            text=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, str(exc)
    if res.returncode != 0:
        detail = (res.stderr or res.stdout or "").strip() or f"exit code {res.returncode}"
        return False, detail[-300:]
    return True, (res.stdout or "").strip()


Ingest = Callable[[AppSettings, str, dict[str, Any]], Awaitable[dict[str, Any]]]


async def handle_remove_request(
    settings: AppSettings,
    api_key: str,
    config: dict[str, Any],
    handled_id: str | None,
    *,
    now: datetime | None = None,
    start: Callable[[AppSettings], tuple[bool, str]] = start_removal,
    ingest: Ingest = pi_ingest,
) -> str | None:
    """Carry out a new removal request. Returns the id of the last handled one."""
    now = now or datetime.now(timezone.utc)
    req_id = pending_request(config, handled_id, now)
    if req_id is None:
        return handled_id

    def status(state: str, **extra: Any) -> dict[str, Any]:
        entry = {"id": req_id, "state": state, "at": datetime.now(timezone.utc).isoformat(), **extra}
        return {"action": "config", "config": {"pi": {"remove_status": entry}}}

    log.warning("The website asked to remove Bioversee from this controller (%s)", req_id)
    try:
        await ingest(settings, api_key, status("removing"))
    except DevicesError as exc:
        log.warning("Could not confirm the removal, trying again on the next sync: %s", exc)
        return handled_id

    ok, detail = await asyncio.to_thread(start, settings)
    if ok:
        log.warning("Removing Bioversee: %s", detail or "uninstall started")
        return req_id
    log.error("Could not remove Bioversee: %s", detail)
    try:
        await ingest(settings, api_key, status("failed", error=detail))
    except DevicesError as exc:
        log.warning("Could not report the failed removal: %s", exc)
    return req_id
