from __future__ import annotations

import logging

from typing import Any

import httpx

from bioversee_pi.auth import get_access_token, is_jwt_expired_error
from bioversee_pi.config import (
    AppSettings,
    ControllerProfile,
    WiringEntry,
    detect_lan_ip,
    detect_service_user,
    read_hardware_model,
    read_system_hostname,
)
from bioversee_pi.version import display_version

log = logging.getLogger("bioversee.devices")


class DevicesError(Exception):
    pass


async def _authed_headers(
    settings: AppSettings,
    *,
    force_refresh: bool = False,
) -> dict[str, str]:
    token = await get_access_token(settings, force_refresh=force_refresh)
    if not token:
        raise DevicesError("Not signed in — open Settings and sign in again")
    return {
        "apikey": settings.supabase_anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }


def _auth_error_message(res: httpx.Response) -> str:
    text = res.text
    if is_jwt_expired_error(text):
        return "Session expired — open Settings and sign in again, then retry Finish setup"
    return text


async def _post_rpc(
    settings: AppSettings,
    path: str,
    payload: dict[str, Any],
) -> httpx.Response:
    """POST a REST/RPC call, refreshing the JWT once if PostgREST says it expired."""
    base = settings.supabase_url.rstrip("/")
    headers = await _authed_headers(settings)
    async with httpx.AsyncClient(timeout=30.0) as client:
        res = await client.post(f"{base}{path}", headers=headers, json=payload)
        if res.status_code >= 400 and is_jwt_expired_error(res.text):
            headers = await _authed_headers(settings, force_refresh=True)
            res = await client.post(f"{base}{path}", headers=headers, json=payload)
        return res


def _extract_tag(config: Any) -> dict[str, str] | None:
    if not isinstance(config, dict):
        return None
    raw = config.get("tag")
    if isinstance(raw, str) and raw.strip():
        return {"full": raw.strip().upper()}
    if isinstance(raw, dict):
        full = str(raw.get("full") or "").strip().upper()
        service = str(raw.get("service") or "").strip()
        if full:
            return {"full": full, **({"service": service} if service else {})}
    return None


async def list_accessible_devices(settings: AppSettings) -> list[dict[str, Any]]:
    headers = await _authed_headers(settings)
    base = settings.supabase_url.rstrip("/")
    user_id = await _user_id(settings, headers)

    async with httpx.AsyncClient(timeout=30.0) as client:
        members = await client.get(
            f"{base}/rest/v1/device_members",
            headers={**headers, "Accept": "application/json"},
            params={"select": "device_id,role", "user_id": f"eq.{user_id}"},
        )
        if members.status_code >= 400:
            raise DevicesError(members.text)

        memberships = members.json()
        if not memberships:
            return []

        id_list = ",".join(str(m["device_id"]) for m in memberships)
        devices_res = await client.get(
            f"{base}/rest/v1/devices",
            headers={**headers, "Accept": "application/json"},
            params={
                "select": "id,owner_id,plant_id,type,name,config,created_at,updated_at",
                "id": f"in.({id_list})",
                "order": "created_at.asc",
            },
        )
        if devices_res.status_code >= 400:
            raise DevicesError(devices_res.text)

        rows = devices_res.json()
        plant_ids = sorted({str(r["plant_id"]) for r in rows if r.get("plant_id")})
        plant_names: dict[str, str] = {}
        if plant_ids:
            plants_res = await client.get(
                f"{base}/rest/v1/plants",
                headers={**headers, "Accept": "application/json"},
                params={
                    "select": "id,name",
                    "id": f"in.({','.join(plant_ids)})",
                },
            )
            if plants_res.status_code < 400:
                for p in plants_res.json():
                    plant_names[str(p["id"])] = str(p.get("name") or "")

    role_by_id = {m["device_id"]: m["role"] for m in memberships}
    out: list[dict[str, Any]] = []
    for row in rows:
        if row.get("type") == "pipe_fitting":
            continue
        role = role_by_id.get(row["id"], "viewer")
        if role not in ("owner", "admin", "operator"):
            continue
        pid = row.get("plant_id")
        cfg = row.get("config") if isinstance(row.get("config"), dict) else {}
        out.append(
            {
                **row,
                "role": role,
                "plant_name": plant_names.get(str(pid), "") if pid else "",
                "tag": _extract_tag(cfg),
            }
        )
    return out


async def _user_id(settings: AppSettings, headers: dict[str, str]) -> str:
    base = settings.supabase_url.rstrip("/")
    async with httpx.AsyncClient(timeout=30.0) as client:
        res = await client.get(
            f"{base}/auth/v1/user",
            headers={
                "apikey": settings.supabase_anon_key,
                "Authorization": headers["Authorization"],
            },
        )
    if res.status_code >= 400:
        raise DevicesError("Could not resolve user")
    return str(res.json()["id"])


async def create_device(
    settings: AppSettings,
    *,
    name: str,
    device_type: str = "bioreactor",
    plant_id: str | None = None,
) -> dict[str, Any]:
    """Create a named device owned by the signed-in user (RPC create_my_device)."""
    trimmed = (name or "").strip()
    if not trimmed:
        raise DevicesError("Device name is required")
    payload: dict[str, Any] = {
        "p_type": device_type,
        "p_name": trimmed,
        "p_member_emails": [],
        "p_member_role": "viewer",
    }
    if plant_id:
        payload["p_plant_id"] = plant_id
    res = await _post_rpc(settings, "/rest/v1/rpc/create_my_device", payload)
    if res.status_code >= 400:
        raise DevicesError(_auth_error_message(res))
    device_id = res.json()
    if isinstance(device_id, dict):
        device_id = device_id.get("id") or device_id.get("create_my_device")
    if not device_id:
        raise DevicesError("create_my_device returned no device id")
    return {
        "id": str(device_id),
        "name": trimmed,
        "type": device_type,
        "role": "owner",
        "plant_id": plant_id,
    }


async def mint_device_key(
    settings: AppSettings,
    device_id: str,
    label: str | None = None,
) -> dict[str, Any]:
    resolved_label = (label or "").strip() or read_system_hostname() or "Raspberry Pi"
    headers = await _authed_headers(settings)
    url = f"{settings.supabase_url.rstrip('/')}{settings.mint_path}"
    async with httpx.AsyncClient(timeout=30.0) as client:
        res = await client.post(
            url,
            headers={
                **headers,
                "apikey": settings.supabase_anon_key,
            },
            json={"device_id": device_id, "label": resolved_label},
        )
        if res.status_code == 404:
            res = await client.post(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/rpc/mint_device_credential",
                headers=headers,
                json={"p_device_id": device_id, "p_label": resolved_label},
            )
            if res.status_code >= 400:
                raise DevicesError(res.text)
            data = res.json()
            if isinstance(data, dict) and data.get("api_key"):
                return data
            raise DevicesError("Unexpected mint response")
        if res.status_code >= 400:
            raise DevicesError(res.text)
        data = res.json()
        if not data.get("ok", True) and not data.get("api_key"):
            raise DevicesError(str(data.get("error") or data))
        return data


async def update_device_pi_wiring(
    settings: AppSettings,
    device_id: str,
    wiring: list[WiringEntry],
    controller: ControllerProfile | None = None,
) -> dict[str, Any]:
    live_host = read_system_hostname()
    lan_ip = detect_lan_ip()
    svc_user = detect_service_user()
    hw_model = read_hardware_model()
    patch: dict[str, Any] = {
        "pi": {
            "wiring": [w.model_dump(exclude_none=True) for w in wiring if w.confirmed],
            "agent_version": display_version(),
            "hostname": live_host,
            "user": svc_user,
            **({"model": hw_model} if hw_model else {}),
            **({"lan_ip": lan_ip} if lan_ip else {}),
        }
    }
    if controller is not None:
        ctrl_dump = controller.model_dump(exclude_none=True)
        if live_host and not ctrl_dump.get("host"):
            ctrl_dump["host"] = live_host
        if lan_ip:
            ctrl_dump["lan_ip"] = lan_ip
        patch["controller"] = ctrl_dump
    res = await _post_rpc(
        settings,
        "/rest/v1/rpc/update_my_device_config",
        {"p_device_id": device_id, "p_config": patch},
    )
    if res.status_code >= 400:
        raise DevicesError(_auth_error_message(res))
    return res.json() if res.content else {}


async def update_device_controller(
    settings: AppSettings,
    device_id: str,
    controller: ControllerProfile,
) -> dict[str, Any]:
    headers = await _authed_headers(settings)
    base = settings.supabase_url.rstrip("/")
    patch = {"controller": controller.model_dump(exclude_none=True)}
    async with httpx.AsyncClient(timeout=30.0) as client:
        res = await client.post(
            f"{base}/rest/v1/rpc/update_my_device_config",
            headers=headers,
            json={"p_device_id": device_id, "p_config": patch},
        )
    if res.status_code >= 400:
        raise DevicesError(res.text)
    return res.json() if res.content else {}


_INGEST_CLIENT: httpx.AsyncClient | None = None


def _get_ingest_client() -> httpx.AsyncClient:
    global _INGEST_CLIENT
    if _INGEST_CLIENT is None or _INGEST_CLIENT.is_closed:
        _INGEST_CLIENT = httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, connect=6.0),
            limits=httpx.Limits(
                max_keepalive_connections=6,
                max_connections=12,
                keepalive_expiry=60.0,
            ),
        )
    return _INGEST_CLIENT


async def close_ingest_client() -> None:
    global _INGEST_CLIENT
    if _INGEST_CLIENT is not None and not _INGEST_CLIENT.is_closed:
        await _INGEST_CLIENT.aclose()
    _INGEST_CLIENT = None


async def pi_install(
    settings: AppSettings,
    token: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Call the pi-install function with a one-time install token (bvinst_…).

    `{"action": "list"}` returns the token owner's plants and devices;
    `{"action": "pair", "device_id": …}` mints the device key and uses the token up.
    """
    url = f"{settings.supabase_url.rstrip('/')}{settings.install_path}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=8.0)) as client:
            res = await client.post(
                url,
                headers={
                    "X-Install-Token": token,
                    "apikey": settings.supabase_anon_key,
                    "Content-Type": "application/json",
                },
                json=payload,
            )
    except httpx.TransportError as exc:
        raise DevicesError(f"Could not reach Bioversee: {exc}") from exc
    try:
        data = res.json()
    except ValueError:
        data = None
    if res.status_code >= 400 or not isinstance(data, dict) or not data.get("ok", False):
        message = data.get("error") if isinstance(data, dict) else None
        raise DevicesError(str(message or res.text or f"HTTP {res.status_code}"))
    return data


class PlanConflict(DevicesError):
    """The wiring was changed on the website since it was loaded here."""

    def __init__(self, plan: dict[str, Any] | None) -> None:
        super().__init__("The wiring was changed on the website. Reload it and try again.")
        self.plan = plan


async def plan_get(settings: AppSettings, api_key: str) -> dict[str, Any] | None:
    """The wiring plan of this controller as stored in the cloud (None: no plan yet).

    An older pi-ingest without `plan_get` still returns the device config on
    `actuators`; the plan is `config.plc_plan` there, so reading never depends
    on the newest function being deployed.
    """
    try:
        data = await pi_ingest(settings, api_key, {"action": "plan_get"})
    except DevicesError as exc:
        if "Unknown action" not in str(exc):
            raise
        log.info("pi-ingest has no plan_get; reading the plan from the device config")
        data = await pi_ingest(settings, api_key, {"action": "actuators"})
        config = data.get("config")
        plan = config.get("plc_plan") if isinstance(config, dict) else None
        return plan if isinstance(plan, dict) else None
    plan = data.get("plan")
    return plan if isinstance(plan, dict) else None


async def plan_set(
    settings: AppSettings,
    api_key: str,
    plan: dict[str, Any],
    base_revision: int,
) -> dict[str, Any]:
    """Save a plan edited here. Raises PlanConflict when the cloud has a newer revision."""
    url = f"{settings.supabase_url.rstrip('/')}{settings.ingest_path}"
    client = _get_ingest_client()
    try:
        res = await client.post(
            url,
            headers={"X-Device-Key": api_key, "Content-Type": "application/json"},
            json={"action": "plan_set", "plan": plan, "base_revision": base_revision},
        )
    except httpx.TransportError as exc:
        await close_ingest_client()
        raise DevicesError(f"Could not reach Bioversee: {exc}") from exc
    try:
        data = res.json()
    except ValueError:
        data = {}
    if res.status_code == 409 and isinstance(data, dict) and data.get("error") == "plan_conflict":
        current = data.get("plan")
        raise PlanConflict(current if isinstance(current, dict) else None)
    if res.status_code >= 400 or not isinstance(data, dict) or not data.get("ok", False):
        message = data.get("error") if isinstance(data, dict) else None
        raise DevicesError(str(message or res.text or f"HTTP {res.status_code}"))
    saved = data.get("plan")
    return saved if isinstance(saved, dict) else plan


async def pi_ingest(
    settings: AppSettings,
    api_key: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    url = f"{settings.supabase_url.rstrip('/')}{settings.ingest_path}"
    client = _get_ingest_client()
    try:
        res = await client.post(
            url,
            headers={
                "X-Device-Key": api_key,
                "Content-Type": "application/json",
            },
            json=payload,
        )
    except httpx.TransportError as exc:
        await close_ingest_client()
        raise DevicesError(f"Transport error talking to pi-ingest: {exc}") from exc
    if res.status_code >= 400:
        raise DevicesError(res.text)
    data = res.json()
    if not data.get("ok", True):
        raise DevicesError(str(data.get("error") or data))
    return data
