from __future__ import annotations

import asyncio
import json
import logging
import socket
import time
from pathlib import Path

from bioversee_pi.agent.drivers import read_sensor, set_actuator
from bioversee_pi.agent.remote_shell import RemoteShellManager
from bioversee_pi.agent.service_sync import (
    activate_remote_service_unit,
    probe_unit_runtime,
    write_remote_service_unit,
)
from bioversee_pi.config import (
    DEFAULT_SUPABASE_ANON_KEY,
    DEFAULT_SUPABASE_URL,
    AppSettings,
    detect_lan_ip,
    detect_service_user,
    load_local_config,
)
from bioversee_pi.devices import DevicesError, pi_ingest
from bioversee_pi.version import display_version

log = logging.getLogger("bioversee.agent")

# Local membrane, UV, and thermal hardware safety limits (enforced even offline).
TMP_MAX_KPA = 55.0
MIN_SAFE_LEVEL = 0.05
MIN_SAFE_WATER_PCT = 5.0
MAX_SAFE_TEMP_C = 60.0


def _apply_safety_interlocks(
    name: str,
    desired_on: bool,
    desired_level: float | None,
    latest_readings: dict[str, float],
) -> tuple[bool, float | None]:
    """Protect UV lamp on dry tank, membrane against over-TMP, and heaters against overheat."""
    level = latest_readings.get("level")
    water_pct = latest_readings.get("water_level")
    dry_tank = (level is not None and level <= MIN_SAFE_LEVEL) or (
        water_pct is not None and water_pct <= MIN_SAFE_WATER_PCT
    )
    if dry_tank:
        if name in (
            "uvLamp",
            "uvIntensity",
            "permeatePump",
            "recircPump",
            "switchJacketPump",
            "rotor",
        ):
            if desired_on:
                log.warning(
                    "Safety interlock: forcing %s OFF (dry/low tank level=%s water_level=%s)",
                    name,
                    level,
                    water_pct,
                )
            return False, (0.0 if desired_level is not None else None)

    tmp = latest_readings.get("tmp")
    if tmp is not None and tmp >= TMP_MAX_KPA and name == "permeatePump" and desired_on:
        log.warning(
            "Safety interlock: pausing permeatePump (TMP=%.1f kPa >= %.1f)",
            tmp,
            TMP_MAX_KPA,
        )
        return False, None

    temp = latest_readings.get("temperature")
    if temp is not None and temp >= MAX_SAFE_TEMP_C and name == "switchJacketPump" and desired_on:
        log.warning(
            "Safety interlock: forcing switchJacketPump OFF (temp=%.1f°C >= %.1f)",
            temp,
            MAX_SAFE_TEMP_C,
        )
        return False, None

    return desired_on, desired_level


# Back-compat alias
_apply_pmr_safety_interlocks = _apply_safety_interlocks


async def _sync_controller_metadata(settings: AppSettings, cfg) -> None:
    if not cfg.api_key:
        return
    runtime = probe_unit_runtime(cfg.active_agent_unit)
    live_host = socket.gethostname()
    lan_ip = detect_lan_ip()
    patch = {
        "controller": {
            **cfg.controller.model_dump(exclude_none=True),
            "host": live_host or cfg.controller.host,
            **({"lan_ip": lan_ip} if lan_ip else {}),
            "service": {
                "unit": runtime["unit"],
                "user": detect_service_user(),
                "runtime_state": runtime["runtime_state"],
                "runtime_enabled": runtime["runtime_enabled"],
            },
        },
        "pi": {
            "wiring": [w.model_dump(exclude_none=True) for w in cfg.wiring if w.confirmed],
            "agent_version": display_version(),
            "hostname": live_host,
            **({"lan_ip": lan_ip} if lan_ip else {}),
        },
    }
    try:
        await pi_ingest(
            settings,
            cfg.api_key,
            {"action": "config", "config": patch},
        )
    except DevicesError as exc:
        log.debug("Controller metadata sync skipped: %s", exc)


async def _handle_remote_service_spec(
    settings: AppSettings,
    api_key: str,
    service_spec: dict | None,
    last_revision: int,
) -> int:
    if not isinstance(service_spec, dict):
        return last_revision
    rev = service_spec.get("revision")
    applied = service_spec.get("applied_revision") or 0
    if not isinstance(rev, int) or rev <= applied or rev <= last_revision:
        return last_revision
    if not service_spec.get("desired_action"):
        return last_revision

    result = write_remote_service_unit(service_spec)
    # Report write result BEFORE activating/restarting so cloud sees acknowledgment even if self-restarting.
    report = {
        "controller": {
            "service": {
                "applied_revision": result["applied_revision"],
                "applied_at": result["applied_at"],
                "runtime_state": result["runtime_state"],
                "runtime_enabled": result["runtime_enabled"],
                "apply_error": result["apply_error"],
            }
        }
    }
    try:
        await pi_ingest(settings, api_key, {"action": "config", "config": report})
    except DevicesError as exc:
        log.warning("Could not report service deploy status: %s", exc)

    if result.get("ok") and result.get("activate_deferred"):
        ok, act_err = activate_remote_service_unit(str(result["unit"]))
        if not ok and act_err:
            try:
                await pi_ingest(
                    settings,
                    api_key,
                    {
                        "action": "config",
                        "config": {
                            "controller": {
                                "service": {
                                    "runtime_state": "failed",
                                    "apply_error": act_err,
                                }
                            }
                        },
                    },
                )
            except DevicesError:
                pass
    return rev


async def run_loop(poll_seconds: float = 5.0) -> None:
    settings = AppSettings()
    cfg = load_local_config()
    settings.supabase_url = (cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL).strip()
    settings.supabase_anon_key = (
        cfg.supabase_anon_key or settings.supabase_anon_key or DEFAULT_SUPABASE_ANON_KEY
    ).strip()

    standby_logged = False
    while not (cfg.api_key and cfg.device_id):
        if not standby_logged:
            log.info(
                "Website bridge active in standby (no device paired yet in %s)",
                Path.home() / ".config" / "bioversee" / "config.toml",
            )
            standby_logged = True
        await asyncio.sleep(3.0)
        cfg = load_local_config()
        settings.supabase_url = (
            cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL
        ).strip()
        settings.supabase_anon_key = (
            cfg.supabase_anon_key or settings.supabase_anon_key or DEFAULT_SUPABASE_ANON_KEY
        ).strip()

    log.info(
        "Agent started for device %s (%s) on %s — %s",
        cfg.device_id,
        cfg.device_name,
        cfg.controller.platform,
        display_version(),
    )
    last_switches: dict[str, bool] = {}
    last_sliders: dict[str, float] = {}
    last_meta_digest: str = ""
    last_service_rev: int = 0
    shell = RemoteShellManager()
    last_sensor_push_mono: float = 0.0
    last_term_hb_mono: float = 0.0

    while True:
        cfg = load_local_config()
        if not cfg.api_key or not cfg.device_id:
            await asyncio.sleep(3.0)
            continue
        settings.supabase_url = cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL
        settings.supabase_anon_key = (
            cfg.supabase_anon_key or settings.supabase_anon_key or DEFAULT_SUPABASE_ANON_KEY
        )
        cycle_s = max(0.25, (cfg.controller.poll_ms or int(poll_seconds * 1000)) / 1000.0)
        now_mono = time.monotonic()

        meta_digest = json.dumps(
            {
                "controller": cfg.controller.model_dump(exclude_none=True),
                "live_host": socket.gethostname(),
                "wiring": [w.model_dump(exclude_none=True) for w in cfg.wiring if w.confirmed],
                "active_unit": cfg.active_agent_unit,
            },
            sort_keys=True,
        )
        if meta_digest != last_meta_digest:
            await _sync_controller_metadata(settings, cfg)
            last_meta_digest = meta_digest

        readings = []
        latest_readings: dict[str, float] = {}
        if now_mono - last_sensor_push_mono >= cycle_s:
            for wire in cfg.wiring:
                if wire.role != "sensor" or not wire.confirmed:
                    continue
                try:
                    value = read_sensor(wire)
                except Exception as exc:  # noqa: BLE001
                    log.warning("Sensor %s read failed: %s", wire.name, exc)
                    continue
                if value is None:
                    continue
                latest_readings[wire.name] = value
                readings.append({"name": wire.name, "value": value})

            last_sensor_push_mono = now_mono
            if readings:
                try:
                    await pi_ingest(
                        settings,
                        cfg.api_key,  # type: ignore[arg-type]
                        {"action": "sensors", "readings": readings},
                    )
                    log.debug("Pushed %s readings", len(readings))
                except DevicesError as exc:
                    log.warning("Ingest sensors failed: %s", exc)

        try:
            actuators = await pi_ingest(
                settings,
                cfg.api_key,  # type: ignore[arg-type]
                {"action": "actuators"},
            )
        except DevicesError as exc:
            log.warning("Fetch actuators failed: %s", exc)
            actuators = {}

        has_inline_svc = isinstance(actuators, dict) and "controller_service" in actuators
        has_inline_term = isinstance(actuators, dict) and "terminal_req" in actuators
        remote_service_spec = actuators.get("controller_service") if has_inline_svc else None
        terminal_req = actuators.get("terminal_req") if has_inline_term else None

        # Hydrate once from cloud before pushing our first terminal_state so history/last_seq persist
        if shell.last_seq is None:
            try:
                init_res = await pi_ingest(
                    settings,
                    cfg.api_key,  # type: ignore[arg-type]
                    {"action": "config", "config": {}},
                )
                init_cfg = init_res.get("config") if isinstance(init_res, dict) else None
                if isinstance(init_cfg, dict):
                    shell.hydrate_from_cloud(
                        init_cfg.get("terminal_state"),
                        init_cfg.get("terminal_req"),
                    )
                    if not has_inline_term:
                        terminal_req = init_cfg.get("terminal_req")
                    if not has_inline_svc:
                        ctrl_obj = init_cfg.get("controller")
                        if isinstance(ctrl_obj, dict):
                            remote_service_spec = ctrl_obj.get("service")
            except DevicesError as exc:
                log.debug("Initial terminal hydration skipped: %s", exc)

        # Remote PLC / Pi Web Shell sync (works with both updated & legacy pi-ingest)
        if not has_inline_term or (time.monotonic() - last_term_hb_mono >= 14.0):
            try:
                cfg_res = await pi_ingest(
                    settings,
                    cfg.api_key,  # type: ignore[arg-type]
                    {
                        "action": "config",
                        "config": {
                            "terminal_state": shell.state_payload(cfg.controller.platform)
                        },
                    },
                )
                last_term_hb_mono = time.monotonic()
                merged_cfg = cfg_res.get("config") if isinstance(cfg_res, dict) else None
                if isinstance(merged_cfg, dict):
                    shell.hydrate_from_cloud(
                        merged_cfg.get("terminal_state"),
                        merged_cfg.get("terminal_req"),
                    )
                    if not has_inline_term:
                        terminal_req = merged_cfg.get("terminal_req")
                    if not has_inline_svc:
                        ctrl_obj = merged_cfg.get("controller")
                        if isinstance(ctrl_obj, dict):
                            remote_service_spec = ctrl_obj.get("service")
            except DevicesError as exc:
                log.debug("Terminal heartbeat sync skipped: %s", exc)

        last_service_rev = await _handle_remote_service_spec(
            settings,
            cfg.api_key,  # type: ignore[arg-type]
            remote_service_spec,
            last_service_rev,
        )

        try:
            term_changed = await shell.step(
                terminal_req if isinstance(terminal_req, dict) else None
            )
            if term_changed:
                await pi_ingest(
                    settings,
                    cfg.api_key,  # type: ignore[arg-type]
                    {
                        "action": "config",
                        "config": {
                            "terminal_state": shell.state_payload(cfg.controller.platform)
                        },
                    },
                )
                last_term_hb_mono = time.monotonic()
        except Exception as exc:  # noqa: BLE001
            log.warning("Remote shell step error: %s", exc)

        switches = actuators.get("switches") or {}
        sliders = actuators.get("sliders") or {}

        for wire in cfg.wiring:
            if wire.role != "actuator" or not wire.confirmed:
                continue
            if wire.name in switches:
                desired, _ = _apply_safety_interlocks(
                    wire.name, bool(switches[wire.name]), None, latest_readings
                )
                if last_switches.get(wire.name) != desired:
                    set_actuator(wire, on=desired, level=None)
                    last_switches[wire.name] = desired
            elif wire.name in sliders:
                raw_level = float(sliders[wire.name])
                safe_on, safe_level = _apply_safety_interlocks(
                    wire.name, raw_level > 0, raw_level, latest_readings
                )
                effective_level = safe_level if safe_level is not None else 0.0
                if last_sliders.get(wire.name) != effective_level:
                    set_actuator(wire, on=safe_on, level=effective_level)
                    last_sliders[wire.name] = effective_level

        interactive_shell = shell.is_running or shell.is_session_active(
            terminal_req if isinstance(terminal_req, dict) else None
        )
        await asyncio.sleep(0.55 if interactive_shell else cycle_s)


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    try:
        asyncio.run(run_loop())
    except KeyboardInterrupt:
        log.info("Agent stopped")


if __name__ == "__main__":
    main()
