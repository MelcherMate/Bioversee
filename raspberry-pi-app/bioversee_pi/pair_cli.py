"""Headless CLI pairing utility for KUNBUS RevPi PLCs & SSH-only Raspberry Pis."""

from __future__ import annotations

import argparse
import asyncio
import os
import pwd
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import tomli_w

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
from bioversee_pi.devices import DevicesError, close_ingest_client, pi_ingest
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
            print(f"✓ Cloud API (pi-ingest)       : reachable (live ticket secret: {'ready' if has_sec else 'missing plc_live_realtime.sql'})")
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


def main(argv: list[str] | None = None) -> None:
    raw_args = list(sys.argv[1:] if argv is None else argv)
    if raw_args and raw_args[0] in ("status", "doctor"):
        raise SystemExit(asyncio.run(_status_or_doctor(doctor=(raw_args[0] == "doctor"))))
    if raw_args and raw_args[0] == "signin":
        raw_args = raw_args[1:]

    parser = argparse.ArgumentParser(
        prog="bioversee-pair",
        description="Link a Raspberry Pi or KUNBUS RevPi PLC with Bioversee Remote Shell & Live I/O (like rpi-connect).",
    )
    parser.add_argument("--key", "--auth-key", dest="key", required=True, help="Device auth key minted from Bioversee (bvpi_...)")
    parser.add_argument("--device-id", default=None, help="Optional fallback device UUID")
    parser.add_argument("--name", default=None, help="Optional display name override")
    parser.add_argument("--host", default=None, help="Optional hostname label override")
    parser.add_argument(
        "--platform",
        choices=["raspberry_pi", "revpi_connect", "revpi_core", "revpi_compact", "plc_modbus"],
        default=None,
        help="Override auto-detected hardware platform",
    )
    parser.add_argument("--poll-ms", type=int, default=None, help="Durable DB flush interval in ms (default 2500)")
    parser.add_argument("--user", default=None, help="Service Linux user owning config.toml")
    parser.add_argument("--supabase-url", default=None, help="Override Supabase project URL")
    parser.add_argument("--anon-key", default=None, help="Override Supabase publishable anon key")
    parser.add_argument("--no-restart", action="store_true", help="Do not restart bioversee-agent.service")
    args = parser.parse_args(argv)
    raise SystemExit(asyncio.run(_pair_async(args)))


if __name__ == "__main__":
    main()
