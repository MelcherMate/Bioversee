"""Headless CLI pairing utility for KUNBUS RevPi PLCs & SSH-only Raspberry Pis.

`bioversee-pair token` finishes an install started from the website's PLC
wizard: the one-time token signs in, the user picks plant and device in the
shell, and the controller is paired with the settings chosen on the website.
"""

from __future__ import annotations

import argparse
import asyncio
import getpass as getpass_mod
import os
import pwd
import secrets
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from urllib.parse import urlencode

import tomli_w

from bioversee_pi import auth
from bioversee_pi.config import (
    DEFAULT_SUPABASE_ANON_KEY,
    DEFAULT_SUPABASE_URL,
    SYSTEM_ENV_FILE,
    AppSettings,
    ControllerProfile,
    LocalConfig,
    bootstrap_env_from_system,
    default_controller_profile,
    detect_lan_ip,
    detect_service_user,
    load_local_config,
    read_hardware_model,
    read_system_hostname,
)
from bioversee_pi.agent.realtime_bridge import _open_websocket, _ws_url_from_supabase
from bioversee_pi.devices import (
    DevicesError,
    close_ingest_client,
    list_accessible_devices,
    mint_device_key,
    pi_ingest,
    pi_install,
)
from bioversee_pi.version import display_version


def _target_config_path_for_user(username: str) -> tuple[Path, int | None, int | None]:
    if "BIOVERSEE_CONFIG_DIR" in os.environ:
        return Path(os.environ["BIOVERSEE_CONFIG_DIR"]) / "config.toml", None, None
    try:
        pw = pwd.getpwnam(username)
        return Path(pw.pw_dir) / ".config" / "bioversee" / "config.toml", pw.pw_uid, pw.pw_gid
    except KeyError:
        return Path.home() / ".config" / "bioversee" / "config.toml", None, None


def _write_config_for_user(cfg: LocalConfig, username: str) -> Path:
    cfg_path, uid, gid = _target_config_path_for_user(username)
    cfg_dir = cfg_path.parent
    cfg_dir.mkdir(parents=True, exist_ok=True)

    raw_payload: dict[str, Any] = {
        "device_id": cfg.device_id,
        "device_name": cfg.device_name,
        "device_type": cfg.device_type,
        "api_key": cfg.api_key,
        "credential_id": cfg.credential_id,
        "supabase_url": cfg.supabase_url,
        "supabase_anon_key": cfg.supabase_anon_key,
        "agent_enabled": True,
        "language": cfg.language or "en",
        "active_agent_unit": cfg.active_agent_unit or "bioversee-agent.service",
        "agent_service_ready": True,
        "controller": cfg.controller.model_dump(exclude_none=True),
        "agent_services": [
            {
                **s.model_dump(exclude={"wiring"}, exclude_none=True),
                "wiring": [w.model_dump(exclude_none=True) for w in s.wiring],
            }
            for s in cfg.agent_services
        ],
        "wiring": [w.model_dump(exclude_none=True) for w in cfg.wiring],
    }
    payload = {k: v for k, v in raw_payload.items() if v is not None}
    with cfg_path.open("wb") as fh:
        tomli_w.dump(payload, fh)
    try:
        os.chmod(cfg_path, 0o600)
    except OSError:
        pass
    if uid is not None and gid is not None and hasattr(os, "geteuid") and os.geteuid() == 0:
        try:
            os.chown(cfg_dir.parent, uid, gid)
        except OSError:
            pass
        try:
            os.chown(cfg_dir, uid, gid)
            os.chown(cfg_path, uid, gid)
        except OSError:
            pass
    return cfg_path


def _restart_agent_service(unit: str) -> tuple[bool, str]:
    if shutil.which("systemctl") is None or not Path("/etc/systemd/system").is_dir():
        return False, "systemctl not available on this host (config saved; run bioversee-agent manually)"

    privileged = Path("/opt/bioversee-pi/bin/bioversee-privileged")
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        subprocess.run(["systemctl", "daemon-reload"], check=False)
        res = subprocess.run(
            ["systemctl", "enable", "--now", unit],
            check=False,
            capture_output=True,
            text=True,
        )
        subprocess.run(["systemctl", "restart", unit], check=False)
        state = subprocess.run(
            ["systemctl", "is-active", unit],
            check=False,
            capture_output=True,
            text=True,
        )
        active = (state.stdout or "").strip() or "unknown"
        return res.returncode == 0, f"{unit} ({active})"

    if privileged.is_file():
        subprocess.run(["sudo", "-n", str(privileged), "enable-now", unit], check=False)
        res = subprocess.run(
            ["sudo", "-n", str(privileged), "restart-agents"],
            check=False,
            capture_output=True,
            text=True,
        )
        if res.returncode == 0:
            return True, f"{unit} restarted"

    return False, f"Run `sudo systemctl restart {unit}` to activate"


async def _pair_async(args: argparse.Namespace) -> int:
    bootstrap_env_from_system()
    api_key = (args.key or "").strip()
    if not api_key.startswith("bvpi_") or len(api_key) < 20:
        print("Error: --key must be a valid Bioversee device key starting with 'bvpi_'", file=sys.stderr)
        return 2

    cfg = load_local_config()
    settings = AppSettings()
    supabase_url = (
        args.supabase_url or cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL
    ).strip()
    anon_key = (
        args.anon_key or cfg.supabase_anon_key or settings.supabase_anon_key or DEFAULT_SUPABASE_ANON_KEY
    ).strip()
    settings.supabase_url = supabase_url
    settings.supabase_anon_key = anon_key

    try:
        try:
            info = await pi_ingest(settings, api_key, {"action": "handshake"})
        except DevicesError as exc:
            if "Unknown action" in str(exc):
                info = await pi_ingest(settings, api_key, {"action": "actuators"})
            else:
                raise

        device_id = str(info.get("device_id") or args.device_id or "").strip()
        if not device_id:
            print("Error: pi-ingest did not return a device_id for this key.", file=sys.stderr)
            return 1

        device_name = str(info.get("device_name") or args.name or cfg.device_name or "Controller").strip()
        device_type = str(info.get("device_type") or cfg.device_type or "bioreactor").strip()

        profile: ControllerProfile = default_controller_profile()
        if args.platform:
            profile.platform = args.platform
        # Settings chosen in the website wizard win over auto-detection.
        modules = getattr(args, "modules", None)
        if modules:
            profile.modules = [str(m) for m in modules]
        protocol = getattr(args, "protocol", None)
        if protocol:
            profile.protocol = str(protocol)
        if args.host:
            profile.host = args.host.strip()
        elif not profile.host:
            profile.host = read_system_hostname()
        if args.poll_ms:
            profile.poll_ms = max(250, int(args.poll_ms))

        cfg.device_id = device_id
        cfg.device_name = device_name
        cfg.device_type = device_type
        cfg.api_key = api_key
        cfg.supabase_url = supabase_url
        cfg.supabase_anon_key = anon_key
        cfg.controller = profile
        cfg.agent_enabled = True
        cfg.agent_service_ready = True

        svc_user = args.user or detect_service_user()
        cfg_path = _write_config_for_user(cfg, svc_user)

        if hasattr(os, "geteuid") and os.geteuid() == 0:
            try:
                SYSTEM_ENV_FILE.parent.mkdir(parents=True, exist_ok=True)
                SYSTEM_ENV_FILE.write_text(
                    f"BIOVERSEE_SUPABASE_URL={supabase_url}\n"
                    f"BIOVERSEE_SUPABASE_ANON_KEY={anon_key}\n"
                    "BIOVERSEE_WIZARD_HOST=127.0.0.1\n"
                    "BIOVERSEE_WIZARD_PORT=8787\n",
                    encoding="utf-8",
                )
                os.chmod(SYSTEM_ENV_FILE, 0o644)
            except OSError:
                pass

        live_host = profile.host or read_system_hostname()
        lan_ip = detect_lan_ip()
        hw_model = read_hardware_model()
        await pi_ingest(
            settings,
            api_key,
            {
                "action": "config",
                "config": {
                    "controller": {
                        **profile.model_dump(exclude_none=True),
                        "host": live_host,
                        **({"lan_ip": lan_ip} if lan_ip else {}),
                        "service": {"user": svc_user},
                    },
                    "pi": {
                        "agent_version": display_version(),
                        "hostname": live_host,
                        "user": svc_user,
                        **({"model": hw_model} if hw_model else {}),
                        **({"lan_ip": lan_ip} if lan_ip else {}),
                    },
                },
            },
        )

        print(f"✓ Paired {live_host} ({profile.platform}) → {device_name} [{device_id}]")
        print(f"✓ Saved credentials to {cfg_path} (user: {svc_user})")
        if not args.no_restart:
            ok, msg = _restart_agent_service(cfg.active_agent_unit or "bioversee-agent.service")
            prefix = "✓" if ok else "•"
            print(f"{prefix} Bridge service: {msg}")
        return 0
    except DevicesError as exc:
        print(f"Pairing failed: {exc}", file=sys.stderr)
        return 1
    finally:
        await close_ingest_client()


async def _status_or_doctor(doctor: bool = False) -> int:
    bootstrap_env_from_system()
    cfg = load_local_config()
    settings = AppSettings()
    supabase_url = (cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL).strip()
    anon_key = (cfg.supabase_anon_key or settings.supabase_anon_key or DEFAULT_SUPABASE_ANON_KEY).strip()
    settings.supabase_url = supabase_url
    settings.supabase_anon_key = anon_key

    host = read_system_hostname()
    user = detect_service_user()
    model = read_hardware_model() or cfg.controller.platform
    paired = bool(cfg.api_key and cfg.device_id)

    print(f"Host          : {user}@{host} ({model})")
    print(f"Paired        : {'yes' if paired else 'no'}")
    if paired:
        print(f"Linked device : {cfg.device_name or 'Device'} [{cfg.device_id}]")
    print(f"Remote shell  : {'allowed (PTY live over WebSocket)' if paired else 'waiting for pairing'}")

    if not doctor:
        return 0 if paired else 1

    print("\n--- Bioversee Connect Diagnostics ---")
    try:
        if paired and cfg.api_key:
            hs = await pi_ingest(settings, cfg.api_key, {"action": "handshake"})
            has_sec = bool(hs.get("live_secret"))
            print(f"✓ Cloud API (pi-ingest)       : reachable (live ticket secret: {'ready' if has_sec else 'missing supabase/changes/plc_live_realtime.sql'})")
        else:
            print("• Cloud API (pi-ingest)       : skipped (not paired yet — run `bioversee-pair --key bvpi_...`)")
    except Exception as exc:  # noqa: BLE001
        print(f"✗ Cloud API (pi-ingest)       : FAILED ({exc})")
    finally:
        await close_ingest_client()

    try:
        ws_url = _ws_url_from_supabase(supabase_url, anon_key)
        ws = await _open_websocket(ws_url)
        await ws.close()
        print("✓ Realtime WebSocket server   : reachable")
    except Exception as exc:  # noqa: BLE001
        print(f"✗ Realtime WebSocket server   : FAILED ({exc})")
        return 1
    return 0


def _prompt(text: str) -> str:
    try:
        return input(text).strip()
    except EOFError:
        return ""


def _settings_from_env() -> AppSettings:
    bootstrap_env_from_system()
    cfg = load_local_config()
    settings = AppSettings()
    settings.supabase_url = (
        cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL
    ).strip()
    settings.supabase_anon_key = (
        cfg.supabase_anon_key or settings.supabase_anon_key or DEFAULT_SUPABASE_ANON_KEY
    ).strip()
    return settings


async def _sign_in_email(settings: AppSettings) -> None:
    email = _prompt("Bioversee email: ")
    if not email:
        raise SystemExit("Email required")
    password = getpass_mod.getpass("Password: ")
    if not password:
        raise SystemExit("Password required")
    await auth.sign_in(settings, email, password)
    print(f"✓ Signed in as {auth.current_user_email() or email}")


def _sign_in_browser(settings: AppSettings) -> None:
    """Open /pi-login and wait for tokens on the local callback server."""
    from bioversee_pi.wizard.callback_server import CallbackServer

    state = secrets.token_urlsafe(24)
    done = threading.Event()
    result: dict[str, Any] = {}

    def on_complete(payload: dict[str, Any]) -> dict[str, Any]:
        if str(payload.get("state") or "") != state:
            raise RuntimeError("Login state mismatch — try again")
        access = str(payload.get("access_token") or "").strip()
        if not access:
            raise RuntimeError("Missing access token")
        auth.accept_browser_session(
            access_token=access,
            refresh_token=str(payload.get("refresh_token") or ""),
            expires_at=payload.get("expires_at"),
            email=str(payload.get("email") or ""),
        )
        result["email"] = auth.current_user_email()
        done.set()
        return {"ok": True, "email": result.get("email") or ""}

    server = CallbackServer(
        host="127.0.0.1",
        port=int(settings.wizard_port or 8787),
        on_complete=on_complete,
    )
    server.start()
    redirect = f"http://127.0.0.1:{server.port}/auth/callback"
    website = (settings.website_url or "https://www.bioversee.com").rstrip("/")
    login_url = f"{website}/pi-login?{urlencode({'redirect': redirect, 'state': state})}"

    print("\nOpen this URL in a browser and sign in:")
    print(f"  {login_url}")
    print(
        "\nIf you are on SSH from another computer, forward the callback port first:\n"
        f"  ssh -L {server.port}:127.0.0.1:{server.port} <user>@{read_system_hostname()}\n"
        "Then open the URL on that computer."
    )
    print("Waiting for sign-in (5 minutes)…")

    if not done.wait(timeout=300):
        server.stop()
        raise SystemExit("Timed out waiting for browser sign-in")
    server.stop()
    print(f"✓ Signed in as {result.get('email') or auth.current_user_email() or 'user'}")


async def _pick_device(settings: AppSettings) -> dict[str, Any]:
    devices = await list_accessible_devices(settings)
    eligible = [d for d in devices if d.get("role") in ("owner", "admin")]
    if not eligible:
        print(
            "No admin devices found. Create a controller/device on bioversee.com first, "
            "then run this again.",
            file=sys.stderr,
        )
        raise SystemExit(1)

    print("\nSelect a Bioversee device to pair with this Pi:\n")
    for idx, d in enumerate(eligible, start=1):
        plant = f" · {d['plant_name']}" if d.get("plant_name") else ""
        role = d.get("role") or "?"
        print(f"  {idx}. {d.get('name') or 'Device'} [{d.get('id')}] ({role}{plant})")

    while True:
        raw = _prompt(f"\nNumber (1–{len(eligible)}): ")
        if not raw.isdigit():
            print("Enter a number from the list.")
            continue
        choice = int(raw)
        if 1 <= choice <= len(eligible):
            return eligible[choice - 1]
        print("Out of range.")


async def _login_and_pair_async(
    *,
    host: str | None = None,
    platform: str | None = None,
    user: str | None = None,
    no_restart: bool = False,
) -> int:
    settings = _settings_from_env()
    print("Bioversee shell pairing")
    print("=======================")
    print("1) Email + password")
    print("2) Browser sign-in (pi-login — use SSH -L if remote)")
    print("3) Paste a device key (bvpi_…) from the website")
    mode = _prompt("Choice [1/2/3]: ") or "1"

    if mode == "3":
        key = _prompt("Device key (bvpi_…): ")
        args = SimpleNamespace(
            key=key,
            device_id=None,
            name=None,
            host=host,
            platform=platform,
            poll_ms=None,
            user=user,
            supabase_url=None,
            anon_key=None,
            no_restart=no_restart,
        )
        return await _pair_async(args)

    token = await auth.get_access_token(settings)
    if token and auth.current_user_email():
        reuse = _prompt(
            f"Already signed in as {auth.current_user_email()}. Continue? [Y/n]: "
        )
        if reuse.lower() in ("n", "no"):
            auth.logout()
            token = None

    if not token:
        if mode == "2":
            _sign_in_browser(settings)
        else:
            try:
                await _sign_in_email(settings)
            except auth.AuthError as exc:
                print(f"Sign-in failed: {exc}", file=sys.stderr)
                return 1

    try:
        device = await _pick_device(settings)
    except DevicesError as exc:
        print(f"Could not list devices: {exc}", file=sys.stderr)
        return 1

    device_id = str(device.get("id") or "")
    device_name = str(device.get("name") or "Controller")
    label = f"{read_system_hostname()} ({device_name})"
    print(f"\nMinting device credential for {device_name}…")
    try:
        minted = await mint_device_key(settings, device_id, label=label)
    except DevicesError as exc:
        print(f"Could not mint key: {exc}", file=sys.stderr)
        return 1

    api_key = str(minted.get("api_key") or "").strip()
    if not api_key.startswith("bvpi_"):
        print("Mint response missing api_key", file=sys.stderr)
        return 1

    args = SimpleNamespace(
        key=api_key,
        device_id=device_id,
        name=device_name,
        host=host,
        platform=platform,
        poll_ms=None,
        user=user,
        supabase_url=None,
        anon_key=None,
        no_restart=no_restart,
    )
    code = await _pair_async(args)
    if code == 0:
        print("\nNext on bioversee.com:")
        print("  • Controllers → confirm Online")
        print("  • Remote Shell for live Terminal / health checks")
        print("  • Controllers → .service to send unit files to this Pi")
    return code


PLATFORM_CHOICES = ["raspberry_pi", "revpi_connect", "revpi_core", "revpi_compact", "plc_modbus"]


def _ask(text: str) -> str:
    """Read one answer; a closed stdin ends the setup instead of looping."""
    try:
        return input(text).strip()
    except EOFError:
        raise SystemExit(
            "\nNo terminal input. Run `sudo bioversee-pair token <token>` in a terminal."
        ) from None


def _choose(label: str, count: int, default: int) -> int:
    """1-based pick from a numbered list; Enter takes the default."""
    while True:
        raw = _ask(f"{label} [1–{count}, Enter = {default}]: ")
        if not raw:
            return default
        if raw.isdigit() and 1 <= int(raw) <= count:
            return int(raw)
        print("Enter a number from the list.")


def _type_label(device_type: str) -> str:
    return device_type.replace("_", " ").capitalize()


def _controller_summary(controller: dict[str, Any]) -> str:
    parts = [
        str(controller.get("unit_id") or "PLC"),
        str(controller.get("platform") or "auto-detected hardware"),
    ]
    modules = controller.get("modules")
    if isinstance(modules, list) and modules:
        parts.append(", ".join(str(m) for m in modules))
    return " · ".join(parts)


async def _token_pair_async(
    *,
    token: str,
    host: str | None = None,
    platform: str | None = None,
    user: str | None = None,
    no_restart: bool = False,
) -> int:
    token = (token or "").strip()
    if not token.startswith("bvinst_"):
        print(
            "Error: pass the install token from the website (bvinst_…), "
            "or create a new install command in the PLC wizard.",
            file=sys.stderr,
        )
        return 2
    settings = _settings_from_env()

    print("\nBioversee controller setup")
    print("==========================")
    try:
        info = await pi_install(settings, token, {"action": "list"})
    except DevicesError as exc:
        print(f"Sign-in with the install token failed: {exc}", file=sys.stderr)
        return 1

    email = str(info.get("user_email") or "")
    print(f"✓ Signed in{f' as {email}' if email else ''}")
    controller = info.get("controller") if isinstance(info.get("controller"), dict) else {}
    print(f"  Controller: {_controller_summary(controller)}")

    plants = [p for p in info.get("plants") or [] if isinstance(p, dict) and p.get("devices")]
    if not plants:
        print(
            "\nNo devices found in your plants. Add a device on bioversee.com, "
            "then create a new install command.",
            file=sys.stderr,
        )
        return 1

    suggested_plant = str(info.get("suggested_plant_id") or "")
    print("\nYour plants:")
    for idx, plant in enumerate(plants, start=1):
        mark = "  ← from the website" if str(plant.get("id")) == suggested_plant else ""
        count = len(plant.get("devices") or [])
        noun = "device" if count == 1 else "devices"
        print(f"  {idx}. {plant.get('name') or 'Plant'} ({count} {noun}){mark}")
    default_plant = next(
        (i for i, p in enumerate(plants, start=1) if str(p.get("id")) == suggested_plant), 1
    )
    plant = plants[_choose("Plant", len(plants), default_plant) - 1]

    devices = [d for d in plant.get("devices") or [] if isinstance(d, dict)]
    suggested_device = str(info.get("suggested_device_id") or "")
    print(f"\nDevices in {plant.get('name') or 'this plant'}:")
    for idx, d in enumerate(devices, start=1):
        label = d.get("tag") or d.get("name") or "Device"
        name = f" {d.get('name')}" if d.get("tag") and d.get("name") != d.get("tag") else ""
        state = "controller connected" if d.get("paired") else "no controller yet"
        print(f"  {idx}. {label}{name} · {_type_label(str(d.get('type') or ''))} ({state})")
    default_device = next(
        (i for i, d in enumerate(devices, start=1) if str(d.get("id")) == suggested_device),
        next((i for i, d in enumerate(devices, start=1) if not d.get("paired")), 1),
    )
    device = devices[_choose("Device", len(devices), default_device) - 1]
    device_label = str(device.get("tag") or device.get("name") or "Device")
    device_id = str(device.get("id") or "")
    website_targeted = bool(suggested_device) and device_id == suggested_device
    replace_hint = bool(info.get("replace")) or website_targeted
    pair_mode = "replace"

    if device.get("paired"):
        if website_targeted or replace_hint:
            # Hardware → reinstall for this device: replace the old key, no "add another".
            print(
                f"\n{device_label} already has a controller on the website.\n"
                "Replacing it with this Pi (the previous device key will stop working)."
            )
            pair_mode = "replace"
        else:
            choice = _ask(
                f"{device_label} already has a controller.\n"
                "  [Y] Replace it with this Pi (recommended — revokes the old key)\n"
                "  [a] Keep the old key and add this Pi as well\n"
                "  [N] Cancel\n"
                "Choice [Y/a/N]: "
            ).lower()
            if choice in ("", "y", "yes"):
                pair_mode = "replace"
            elif choice in ("a", "add"):
                pair_mode = "add"
            else:
                print("Nothing changed. Run the command again to pick another device.")
                return 1

    if pair_mode == "replace" and device.get("paired"):
        print(f"\nReplacing the controller on {device_label}…")
    else:
        print(f"\nConnecting this controller to {device_label}…")
    try:
        paired = await pi_install(
            settings,
            token,
            {
                "action": "pair",
                "device_id": device_id,
                "label": f"{read_system_hostname()} ({device_label})"[:80],
                "mode": pair_mode,
            },
        )
    except DevicesError as exc:
        print(f"Pairing failed: {exc}", file=sys.stderr)
        return 1

    api_key = str(paired.get("api_key") or "").strip()
    if not api_key.startswith("bvpi_"):
        print("Pairing failed: the server returned no device key.", file=sys.stderr)
        return 1
    revoked = paired.get("revoked")
    if isinstance(revoked, int) and revoked > 0:
        noun = "key" if revoked == 1 else "keys"
        print(f"✓ Revoked {revoked} previous controller {noun} for {device_label}")
    chosen = paired.get("controller") if isinstance(paired.get("controller"), dict) else controller
    poll = chosen.get("poll_ms")
    args = SimpleNamespace(
        key=api_key,
        device_id=str(paired.get("device_id") or device_id),
        name=str(paired.get("device_name") or device.get("name") or device_label),
        host=host,
        platform=platform or chosen.get("platform") or None,
        modules=chosen.get("modules") if isinstance(chosen.get("modules"), list) else None,
        protocol=chosen.get("protocol") or None,
        poll_ms=int(poll) if isinstance(poll, (int, float)) else None,
        user=user,
        supabase_url=None,
        anon_key=None,
        no_restart=no_restart,
    )
    code = await _pair_async(args)
    if code == 0:
        print("\nDone. Back on bioversee.com the PLC wizard shows this controller as connected.")
        print("Send the wiring from there; the Pi wiring app keeps working for manual wiring.")
    return code


def main(argv: list[str] | None = None) -> None:
    raw_args = list(sys.argv[1:] if argv is None else argv)
    if raw_args and raw_args[0] == "token":
        parser = argparse.ArgumentParser(
            prog="bioversee-pair token",
            description="Finish an install started in the website's PLC wizard.",
        )
        parser.add_argument(
            "token",
            nargs="?",
            default=os.environ.get("BIOVERSEE_INSTALL_TOKEN", ""),
            help="Install token (bvinst_…); defaults to $BIOVERSEE_INSTALL_TOKEN",
        )
        parser.add_argument("--host", default=None)
        parser.add_argument("--platform", choices=PLATFORM_CHOICES, default=None)
        parser.add_argument("--user", default=None)
        parser.add_argument("--no-restart", action="store_true")
        ns = parser.parse_args(raw_args[1:])
        raise SystemExit(
            asyncio.run(
                _token_pair_async(
                    token=ns.token,
                    host=ns.host,
                    platform=ns.platform,
                    user=ns.user,
                    no_restart=bool(ns.no_restart),
                )
            )
        )
    if raw_args and raw_args[0] in ("status", "doctor"):
        raise SystemExit(asyncio.run(_status_or_doctor(doctor=(raw_args[0] == "doctor"))))
    if raw_args and raw_args[0] in ("login", "interactive"):
        rest = raw_args[1:]
        parser = argparse.ArgumentParser(prog="bioversee-pair login")
        parser.add_argument("--host", default=None)
        parser.add_argument(
            "--platform",
            choices=PLATFORM_CHOICES,
            default=None,
        )
        parser.add_argument("--user", default=None)
        parser.add_argument("--no-restart", action="store_true")
        ns = parser.parse_args(rest)
        raise SystemExit(
            asyncio.run(
                _login_and_pair_async(
                    host=ns.host,
                    platform=ns.platform,
                    user=ns.user,
                    no_restart=bool(ns.no_restart),
                )
            )
        )
    if raw_args and raw_args[0] == "signin":
        raw_args = raw_args[1:]

    parser = argparse.ArgumentParser(
        prog="bioversee-pair",
        description=(
            "Link a Raspberry Pi or KUNBUS RevPi PLC with Bioversee Remote Shell & Live I/O. "
            "Use `bioversee-pair login` for interactive shell pairing, or --key for a minted bvpi_ key."
        ),
    )
    parser.add_argument(
        "--key",
        "--auth-key",
        dest="key",
        required=False,
        help="Device auth key minted from Bioversee (bvpi_...). Omit to run interactive login.",
    )
    parser.add_argument("--device-id", default=None, help="Optional fallback device UUID")
    parser.add_argument("--name", default=None, help="Optional display name override")
    parser.add_argument("--host", default=None, help="Optional hostname label override")
    parser.add_argument(
        "--platform",
        choices=PLATFORM_CHOICES,
        default=None,
        help="Override auto-detected hardware platform",
    )
    parser.add_argument("--poll-ms", type=int, default=None, help="Durable DB flush interval in ms (default 2500)")
    parser.add_argument("--user", default=None, help="Service Linux user owning config.toml")
    parser.add_argument("--supabase-url", default=None, help="Override Supabase project URL")
    parser.add_argument("--anon-key", default=None, help="Override Supabase publishable anon key")
    parser.add_argument("--no-restart", action="store_true", help="Do not restart bioversee-agent.service")
    args = parser.parse_args(raw_args)

    if not args.key:
        if sys.stdin.isatty() and sys.stdout.isatty():
            raise SystemExit(
                asyncio.run(
                    _login_and_pair_async(
                        host=args.host,
                        platform=args.platform,
                        user=args.user,
                        no_restart=bool(args.no_restart),
                    )
                )
            )
        print(
            "Error: --key is required in non-interactive mode. "
            "Run `bioversee-pair login` on a TTY, or pass --key bvpi_…",
            file=sys.stderr,
        )
        raise SystemExit(2)

    raise SystemExit(asyncio.run(_pair_async(args)))


if __name__ == "__main__":
    main()
