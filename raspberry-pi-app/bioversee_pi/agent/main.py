from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bioversee_pi.agent.drivers import (
    is_slow_sensor,
    read_actuator_actual,
    read_sensor,
    set_actuator,
)
from bioversee_pi.agent.offline_store import (
    DEFAULT_FLUSH_BATCH_SIZE,
    OfflinePolicy,
    OfflineStore,
    default_offline_db_path,
    extract_offline_policy,
    should_enter_failsafe,
)
from bioversee_pi.agent.plant_control import reactor_duty
from bioversee_pi.agent.plant_runner import PlantModeFlag, run_plant_loop
from bioversee_pi.agent.realtime_bridge import PlcRealtimeBridge
from bioversee_pi.agent.remote_remove import handle_remove_request
from bioversee_pi.agent.remote_shell import LivePtySession, RemoteShellManager
from bioversee_pi.agent.service_sync import (
    activate_remote_service_unit,
    probe_unit_runtime,
    write_remote_service_unit,
)
from bioversee_pi.config import (
    DEFAULT_SUPABASE_ANON_KEY,
    DEFAULT_SUPABASE_URL,
    AppSettings,
    LocalConfig,
    WiringEntry,
    bootstrap_env_from_system,
    detect_lan_ip,
    detect_service_user,
    load_local_config,
    read_hardware_model,
    read_system_hostname,
)
from bioversee_pi.devices import DevicesError, close_ingest_client, pi_ingest
from bioversee_pi.version import display_version

log = logging.getLogger("bioversee.agent")

# Local membrane, UV, and thermal hardware safety limits (enforced locally at 25 Hz, even offline).
TMP_MAX_KPA = 55.0
MIN_SAFE_LEVEL = 0.05
MIN_SAFE_WATER_PCT = 5.0
MAX_SAFE_TEMP_C = 60.0

LOCAL_SCAN_S = 0.04  # 25 Hz local PLC hardware scan (40 ms)
SLOW_SENSOR_S = 1.0  # 1 Hz background thread scan for blocking 1-Wire sysfs probes
LIVE_STREAM_HEARTBEAT_S = 0.25  # 4 Hz continuous pulse when viewers are active (plus <40ms edge push)

# Deadbands for instant Report-by-Exception WebSocket pushes
SENSOR_DEADBANDS: dict[str, float] = {
    "temperature": 0.03,
    "ph": 0.01,
    "water_level": 0.1,
    "level": 0.005,
    "tmp": 0.12,
    "pressure": 0.08,
    "uvIrradiance": 0.1,
    "turbidity": 0.15,
    "floatLevel": 0.5,
}


def evaluate_safety_interlocks(
    name: str,
    desired_on: bool,
    desired_level: float | None,
    latest_readings: dict[str, float],
) -> tuple[bool, float | None, str | None]:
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
            "jacketCirculation",
            "jacketHeating",
            "jacketCooling",
            "rotor",
        ):
            if desired_on or (desired_level is not None and desired_level > 0):
                return False, (0.0 if desired_level is not None else None), "dry_tank"

    tmp = latest_readings.get("tmp")
    if tmp is not None and tmp >= TMP_MAX_KPA and name == "permeatePump" and desired_on:
        return False, None, "over_tmp"

    temp = latest_readings.get("temperature")
    if (
        temp is not None
        and temp >= MAX_SAFE_TEMP_C
        and name in ("switchJacketPump", "switchWarmWaterPump", "jacketHeating")
        and desired_on
    ):
        return False, None, "overheat"

    return desired_on, desired_level, None


# Heat exchanger / Dosing pump outputs the agent switches itself in manual
# wiring: the website only stores the jacket and dose controls and setpoints.
# switchWarmWaterPump / switchColdWaterPump are the names older wirings used.
DERIVED_SWITCHES = (
    "jacketCirculation",
    "jacketHeating",
    "jacketCooling",
    "doseAcid",
    "doseBase",
    "switchWarmWaterPump",
    "switchColdWaterPump",
)


def derived_unit_switches(
    switches: dict[str, bool],
    sliders: dict[str, float],
    readings: dict[str, float],
) -> dict[str, bool]:
    """Heat / cool and acid / base outputs from the reactor's controls and probes."""
    me = "self"
    duty = reactor_duty(
        me,
        {me: switches},
        {me: sliders},
        {(me, k): v for k, v in readings.items()},
    )
    return {
        "jacketCirculation": duty.warm or duty.cold,
        "jacketHeating": duty.warm,
        "jacketCooling": duty.cold,
        "doseAcid": duty.acid,
        "doseBase": duty.base,
        "switchWarmWaterPump": duty.warm,
        "switchColdWaterPump": duty.cold,
    }


def _apply_safety_interlocks(
    name: str,
    desired_on: bool,
    desired_level: float | None,
    latest_readings: dict[str, float],
) -> tuple[bool, float | None]:
    safe_on, safe_level, _reason = evaluate_safety_interlocks(
        name, desired_on, desired_level, latest_readings
    )
    return safe_on, safe_level


# Back-compat alias
_apply_pmr_safety_interlocks = _apply_safety_interlocks


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _exceeded_deadband(name: str, prev: float | None, curr: float) -> bool:
    if prev is None:
        return True
    threshold = SENSOR_DEADBANDS.get(name, max(0.02, abs(prev) * 0.004))
    return abs(curr - prev) >= threshold


async def _sync_controller_metadata(settings: AppSettings, cfg: LocalConfig) -> None:
    if not cfg.api_key:
        return
    runtime = probe_unit_runtime(cfg.active_agent_unit)
    live_host = read_system_hostname()
    lan_ip = detect_lan_ip()
    svc_user = detect_service_user()
    hw_model = read_hardware_model()
    patch = {
        "controller": {
            **cfg.controller.model_dump(exclude_none=True),
            "host": live_host or cfg.controller.host,
            **({"lan_ip": lan_ip} if lan_ip else {}),
            "service": {
                "unit": runtime["unit"],
                "user": svc_user,
                "runtime_state": runtime["runtime_state"],
                "runtime_enabled": runtime["runtime_enabled"],
            },
        },
        "pi": {
            "wiring": [w.model_dump(exclude_none=True) for w in cfg.wiring if w.confirmed],
            "agent_version": display_version(),
            "hostname": live_host,
            "user": svc_user,
            **({"model": hw_model} if hw_model else {}),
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
    service_spec: dict[str, Any] | None,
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


async def run_loop(poll_seconds: float = 2.5) -> None:
    bootstrap_env_from_system()
    settings = AppSettings()
    cfg = load_local_config()
    settings.supabase_url = (
        cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL
    ).strip()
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
        await asyncio.sleep(2.0)
        cfg = load_local_config()
        settings.supabase_url = (
            cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL
        ).strip()
        settings.supabase_anon_key = (
            cfg.supabase_anon_key
            or settings.supabase_anon_key
            or DEFAULT_SUPABASE_ANON_KEY
        ).strip()

    log.info(
        "Live PLC agent started for device %s (%s) on %s — %s",
        cfg.device_id,
        cfg.device_name,
        cfg.controller.platform,
        display_version(),
    )

    # Closed-loop desired vs. actual hardware registers
    desired_switches: dict[str, bool] = {}
    desired_sliders: dict[str, float] = {}
    actual_switches: dict[str, bool] = {}
    actual_sliders: dict[str, float] = {}
    active_interlocks: dict[str, str] = {}
    latest_readings: dict[str, float] = {}
    reading_timestamps: dict[str, str] = {}
    last_broadcast_readings: dict[str, float] = {}
    last_broadcast_actual_sw: dict[str, bool] = {}
    last_broadcast_actual_sl: dict[str, float] = {}
    last_broadcast_interlocks: dict[str, str] = {}

    # Durable history buffer (flushed periodically to Postgres sensors table)
    pending_db_readings: dict[str, dict[str, Any]] = {}
    offline_store = OfflineStore(default_offline_db_path())
    offline_policy = OfflinePolicy()
    cloud_online = True
    last_cloud_ok_mono = time.monotonic()
    single_failsafe_active = False

    last_meta_digest = ""
    last_service_rev = 0
    # Last removal request from the website this agent carried out.
    last_remove_id: str | None = None
    supports_sync_action = True
    wake_db_event = asyncio.Event()

    shell = RemoteShellManager()
    # While a plant wiring plan is active, the plant runner owns every channel
    # and this loop must not scan or drive its own (single-device) wiring.
    plant_mode = PlantModeFlag()

    def live_wiring() -> list[WiringEntry]:
        return [] if plant_mode.active else cfg.wiring

    bridge_ref: dict[str, PlcRealtimeBridge | None] = {"bridge": None}

    async def emit_pty_event(event_name: str, payload: dict[str, Any]) -> None:
        b = bridge_ref["bridge"]
        if b is not None and b.is_connected:
            await b.broadcast(event_name, payload)

    pty_session = LivePtySession(emit_pty_event)

    def current_offline_report() -> dict[str, Any]:
        active_policy = plant_mode.policy if plant_mode.active else offline_policy
        holding = (
            plant_mode.holding_offline
            if plant_mode.active
            else (not cloud_online and not single_failsafe_active)
        )
        failsafe = (
            plant_mode.failsafe_active
            if plant_mode.active
            else single_failsafe_active
        )
        return offline_store.stats().to_report_dict(
            policy=active_policy,
            holding_offline=holding,
            failsafe_active=failsafe,
        )

    def build_plc_state_payload(seq_counter: int) -> dict[str, Any]:
        return {
            "seq": seq_counter,
            "plc_ts": int(time.time() * 1000),
            "iso_ts": _utc_iso(),
            "user": detect_service_user(),
            "hostname": read_system_hostname(),
            "model": read_hardware_model(),
            "lan_ip": detect_lan_ip(),
            "platform": cfg.controller.platform,
            "agent_version": display_version(),
            "pty_active": pty_session.is_alive,
            "sensors": dict(latest_readings),
            "sensor_ts": dict(reading_timestamps),
            "desired_switches": dict(desired_switches),
            "desired_sliders": dict(desired_sliders),
            "actual_switches": dict(actual_switches),
            "actual_sliders": dict(actual_sliders),
            "interlocks": dict(active_interlocks),
            "offline_buffer": current_offline_report(),
        }

    state_seq = 0

    async def broadcast_live_state() -> None:
        nonlocal state_seq
        b = bridge_ref["bridge"]
        if b is None or not b.is_connected:
            return
        state_seq += 1
        await b.broadcast("plc_state", build_plc_state_payload(state_seq))
        last_broadcast_readings.clear()
        last_broadcast_readings.update(latest_readings)
        last_broadcast_actual_sw.clear()
        last_broadcast_actual_sw.update(actual_switches)
        last_broadcast_actual_sl.clear()
        last_broadcast_actual_sl.update(actual_sliders)
        last_broadcast_interlocks.clear()
        last_broadcast_interlocks.update(active_interlocks)

    def apply_outputs_now(wires: list[WiringEntry]) -> bool:
        """Apply desired actuator states through safety interlocks and read back hardware state."""
        changed = False
        wire_by_name = {
            w.name: w for w in wires if w.role == "actuator" and w.confirmed
        }
        next_interlocks: dict[str, str] = {}

        # 1. Switches (both wired hardware & logical controller channels)
        derived = derived_unit_switches(desired_switches, desired_sliders, latest_readings)
        all_switch_names = set(desired_switches.keys()) | {
            n for n, w in wire_by_name.items() if w.driver != "digital_pwm" and "aio" not in w.driver.lower() and n in desired_switches
        } | {n for n in DERIVED_SWITCHES if n in wire_by_name}
        for name in all_switch_names:
            want = derived[name] if name in derived else bool(desired_switches.get(name, False))
            if single_failsafe_active:
                safe_on, reason = False, ("offline_failsafe" if want else None)
            else:
                safe_on, _, reason = evaluate_safety_interlocks(
                    name, want, None, latest_readings
                )
            if reason:
                next_interlocks[name] = reason
            wire = wire_by_name.get(name)
            if wire is not None:
                if actual_switches.get(name) != safe_on:
                    set_actuator(wire, on=safe_on, level=None)
                hw_val = read_actuator_actual(wire, is_slider=False)
                eff_actual = bool(hw_val) if isinstance(hw_val, bool) else safe_on
            else:
                eff_actual = safe_on
            if actual_switches.get(name) != eff_actual:
                actual_switches[name] = eff_actual
                changed = True

        # 2. Sliders
        for name, raw_val in list(desired_sliders.items()):
            want_lvl = float(raw_val)
            if single_failsafe_active:
                safe_on = False
                safe_lvl: float | None = 0.0
                reason = "offline_failsafe" if want_lvl > 0.0 else None
            else:
                safe_on, safe_lvl, reason = evaluate_safety_interlocks(
                    name, want_lvl > 0.0, want_lvl, latest_readings
                )
            if reason:
                next_interlocks[name] = reason
            eff_lvl = round(float(safe_lvl if (safe_on and safe_lvl is not None) else 0.0), 3)
            wire = wire_by_name.get(name)
            if wire is not None:
                if actual_sliders.get(name) != eff_lvl:
                    set_actuator(wire, on=safe_on, level=eff_lvl)
                hw_lvl = read_actuator_actual(wire, is_slider=True)
                readback = float(hw_lvl) if isinstance(hw_lvl, (int, float)) else eff_lvl
            else:
                readback = eff_lvl
            if actual_sliders.get(name) != readback:
                actual_sliders[name] = readback
                changed = True

        if next_interlocks != active_interlocks:
            active_interlocks.clear()
            active_interlocks.update(next_interlocks)
            changed = True

        return changed

    async def on_realtime_event(
        event: str, payload: dict[str, Any], role: str | None
    ) -> None:
        b = bridge_ref["bridge"]
        if event in ("__joined__", "__viewer_join__", "client_hello"):
            await broadcast_live_state()
            return

        if event == "client_ping":
            if b is not None and b.is_connected:
                await b.broadcast(
                    "plc_pong",
                    {
                        "client_ts": payload.get("client_ts"),
                        "ping_id": payload.get("ping_id"),
                        "plc_ts": int(time.time() * 1000),
                        "pty_active": pty_session.is_alive,
                    },
                )
            return

        if event == "db_wake":
            wake_db_event.set()
            return

        if event == "__need_live_secret__":
            # Signed frame arrived before this Pi cached live_secret — force an ingest refresh.
            nonlocal last_secret_retry_mono
            last_secret_retry_mono = 0.0
            wake_db_event.set()
            return

        if event == "actuator_cmd":
            if role not in ("owner", "admin", "operator"):
                return
            kind = payload.get("kind")
            name = payload.get("name")
            state = payload.get("state")
            cmd_id = payload.get("cmd_id")
            client_ts = payload.get("client_ts")
            if not isinstance(name, str) or not name:
                return

            if kind == "switch":
                desired_switches[name] = bool(state)
            elif kind == "slider" and isinstance(state, (int, float)):
                desired_sliders[name] = float(state)
            else:
                return

            if cfg.device_id:
                offline_store.save_single_snapshot(
                    str(cfg.device_id),
                    switches=desired_switches,
                    sliders=desired_sliders,
                    policy=offline_policy,
                )

            apply_outputs_now(live_wiring())
            actual_val = (
                actual_switches.get(name)
                if kind == "switch"
                else actual_sliders.get(name)
            )
            interlock_reason = active_interlocks.get(name)

            if b is not None and b.is_connected:
                await b.broadcast(
                    "io_ack",
                    {
                        "cmd_id": cmd_id,
                        "client_ts": client_ts,
                        "plc_ts": int(time.time() * 1000),
                        "kind": kind,
                        "name": name,
                        "desired": desired_switches.get(name)
                        if kind == "switch"
                        else desired_sliders.get(name),
                        "actual": actual_val,
                        "interlocked": interlock_reason is not None,
                        "interlock_reason": interlock_reason,
                    },
                )
            await broadcast_live_state()
            return

        # Real-time interactive PTY shell events (owner/admin only)
        if event.startswith("pty_"):
            if role not in ("owner", "admin"):
                return
            try:
                if event == "pty_open":
                    await pty_session.open_or_attach(
                        cols=int(payload.get("cols") or 100),
                        rows=int(payload.get("rows") or 28),
                        reset=bool(payload.get("reset", False)),
                        platform_id=cfg.controller.platform,
                    )
                elif event == "pty_input":
                    data = payload.get("data")
                    if isinstance(data, str) and data:
                        await pty_session.write_input(data)
                elif event == "pty_resize":
                    await pty_session.resize(
                        int(payload.get("cols") or 100),
                        int(payload.get("rows") or 28),
                    )
                elif event == "pty_signal":
                    sig = str(payload.get("sig") or "SIGINT")
                    await pty_session.send_signal(sig)
                elif event == "pty_close":
                    await pty_session.close(emit_exit=True)
            except Exception as exc:  # noqa: BLE001
                log.exception("PTY event %s failed: %s", event, exc)
                if b is not None and b.is_connected:
                    await b.broadcast(
                        "auth_error",
                        {
                            "event": event,
                            "reason": f"pty_error:{exc}",
                            "plc_ts": int(time.time() * 1000),
                        },
                    )

    # Perform initial handshake with pi-ingest to hydrate actuator states & live_secret
    live_secret: str | None = None
    try:
        try:
            hs = await pi_ingest(settings, cfg.api_key, {"action": "handshake"})  # type: ignore[arg-type]
        except DevicesError:
            supports_sync_action = False
            hs = await pi_ingest(settings, cfg.api_key, {"action": "actuators"})  # type: ignore[arg-type]
        if isinstance(hs, dict):
            if isinstance(hs.get("live_secret"), str):
                live_secret = hs["live_secret"]
            for k, v in (hs.get("switches") or {}).items():
                desired_switches[str(k)] = bool(v)
            for k, v in (hs.get("sliders") or {}).items():
                try:
                    desired_sliders[str(k)] = float(v)
                except (TypeError, ValueError):
                    pass
            init_cfg = hs.get("config")
            if isinstance(init_cfg, dict):
                extracted = extract_offline_policy(init_cfg)
                if extracted is not None:
                    offline_policy = extracted
                shell.hydrate_from_cloud(
                    init_cfg.get("terminal_state"),
                    init_cfg.get("terminal_req"),
                )
            cloud_online = True
            last_cloud_ok_mono = time.monotonic()
            offline_store.save_single_snapshot(
                str(cfg.device_id),
                switches=desired_switches,
                sliders=desired_sliders,
                policy=offline_policy,
            )
    except DevicesError as exc:
        cloud_online = False
        last_cloud_ok_mono = time.monotonic()
        cached_init = offline_store.load_single_snapshot(str(cfg.device_id))
        if cached_init is not None:
            cached_sw, cached_sl, cached_policy = cached_init
            offline_policy = cached_policy
            desired_switches.update(cached_sw)
            desired_sliders.update(cached_sl)
            log.info(
                "Initial cloud handshake offline (%s) — restored %d switches & %d sliders from local cache (policy=%s)",
                exc,
                len(cached_sw),
                len(cached_sl),
                offline_policy.mode,
            )
        else:
            log.warning("Initial cloud handshake deferred: %s", exc)

    apply_outputs_now(live_wiring())

    def presence_meta() -> dict[str, Any]:
        return {
            "role": "plc",
            "user": detect_service_user(),
            "hostname": read_system_hostname(),
            "model": read_hardware_model(),
            "lan_ip": detect_lan_ip(),
            "platform": cfg.controller.platform,
            "agent_version": display_version(),
            "live_auth": bool(bridge_ref["bridge"] and bridge_ref["bridge"].verifier.has_secret),
            "online_at": _utc_iso(),
        }

    bridge = PlcRealtimeBridge(
        supabase_url=settings.supabase_url,
        anon_key=settings.supabase_anon_key,
        device_id=str(cfg.device_id),
        live_secret=live_secret,
        presence_meta_fn=presence_meta,
        on_event=on_realtime_event,
    )
    bridge_ref["bridge"] = bridge
    bridge.start()

    last_cfg_reload_mono = 0.0
    last_slow_sensor_mono = 0.0
    last_live_hb_mono = 0.0
    last_db_sync_mono = 0.0
    last_secret_retry_mono = 0.0
    last_term_hb_mono = 0.0
    slow_sensor_task: asyncio.Task[list[tuple[str, float, str]]] | None = None

    async def _read_slow_sensors(wires: list[WiringEntry]) -> list[tuple[str, float, str]]:
        out: list[tuple[str, float, str]] = []
        for w in wires:
            try:
                val = await asyncio.to_thread(read_sensor, w)
            except Exception as exc:  # noqa: BLE001
                log.debug("Slow sensor %s read failed: %s", w.name, exc)
                continue
            if val is not None:
                out.append((w.name, float(val), _utc_iso()))
        return out

    plant_task = asyncio.create_task(
        run_plant_loop(settings, lambda: cfg, plant_mode, store=offline_store),
        name="plant-runner",
    )
    try:
        while True:
            now_mono = time.monotonic()

            # Reload local config every 1.5s so wizard changes apply quickly without 25Hz disk I/O
            if now_mono - last_cfg_reload_mono >= 1.5:
                last_cfg_reload_mono = now_mono
                cfg = load_local_config()
                if not cfg.api_key or not cfg.device_id:
                    await asyncio.sleep(2.0)
                    continue
                settings.supabase_url = (
                    cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL
                ).strip()
                settings.supabase_anon_key = (
                    cfg.supabase_anon_key
                    or settings.supabase_anon_key
                    or DEFAULT_SUPABASE_ANON_KEY
                ).strip()
                bridge.update_credentials(
                    supabase_url=settings.supabase_url,
                    anon_key=settings.supabase_anon_key,
                )

                meta_digest = json.dumps(
                    {
                        "controller": cfg.controller.model_dump(exclude_none=True),
                        "live_host": read_system_hostname(),
                        "wiring": [
                            w.model_dump(exclude_none=True)
                            for w in cfg.wiring
                            if w.confirmed
                        ],
                        "active_unit": cfg.active_agent_unit,
                    },
                    sort_keys=True,
                )
                if meta_digest != last_meta_digest:
                    await _sync_controller_metadata(settings, cfg)
                    last_meta_digest = meta_digest
                    await bridge.track_presence()

            # 1. Fast non-blocking local sensor scan (25 Hz)
            confirmed_sensors = [
                w for w in live_wiring() if w.role == "sensor" and w.confirmed
            ]
            fast_wires = [w for w in confirmed_sensors if not is_slow_sensor(w)]
            slow_wires = [w for w in confirmed_sensors if is_slow_sensor(w)]

            significant_change = False
            sample_iso = _utc_iso()
            for wire in fast_wires:
                try:
                    value = read_sensor(wire)
                except Exception as exc:  # noqa: BLE001
                    log.debug("Sensor %s read failed: %s", wire.name, exc)
                    continue
                if value is None:
                    continue
                fval = float(value)
                latest_readings[wire.name] = fval
                reading_timestamps[wire.name] = sample_iso
                pending_db_readings[wire.name] = {
                    "name": wire.name,
                    "value": fval,
                    "created_at": sample_iso,
                }
                if _exceeded_deadband(
                    wire.name, last_broadcast_readings.get(wire.name), fval
                ):
                    significant_change = True

            # Harvest slow 1-Wire / subprocess sensors from background thread without blocking loop
            if slow_sensor_task is not None and slow_sensor_task.done():
                try:
                    for s_name, s_val, s_iso in slow_sensor_task.result():
                        latest_readings[s_name] = s_val
                        reading_timestamps[s_name] = s_iso
                        pending_db_readings[s_name] = {
                            "name": s_name,
                            "value": s_val,
                            "created_at": s_iso,
                        }
                        if _exceeded_deadband(
                            s_name, last_broadcast_readings.get(s_name), s_val
                        ):
                            significant_change = True
                except Exception:  # noqa: BLE001
                    pass
                slow_sensor_task = None

            if (
                slow_wires
                and slow_sensor_task is None
                and (now_mono - last_slow_sensor_mono >= SLOW_SENSOR_S)
            ):
                last_slow_sensor_mono = now_mono
                slow_sensor_task = asyncio.create_task(_read_slow_sensors(slow_wires))

            # 2. Enforce local safety interlocks, offline policy & closed-loop readback on every 40ms scan
            if not plant_mode.active and not cloud_online:
                next_fs = should_enter_failsafe(
                    offline_policy, now_mono - last_cloud_ok_mono
                )
                if next_fs != single_failsafe_active:
                    single_failsafe_active = next_fs
                    if next_fs:
                        log.warning(
                            "Offline policy (%s) reached limit after %.0f s: switching single-device outputs off",
                            offline_policy.mode,
                            now_mono - last_cloud_ok_mono,
                        )
            elif single_failsafe_active:
                single_failsafe_active = False

            if apply_outputs_now(live_wiring()):
                significant_change = True

            # 3. Instant WebSocket push on Report-by-Exception or 4 Hz active-viewer stream
            if bridge.is_connected:
                if significant_change or (
                    bridge.has_active_viewers
                    and (now_mono - last_live_hb_mono >= LIVE_STREAM_HEARTBEAT_S)
                ):
                    await broadcast_live_state()
                    last_live_hb_mono = now_mono

            # 4. Durable Postgres batch flush & cloud reconciliation (or instant db_wake)
            db_cycle_s = max(
                1.0,
                (cfg.controller.poll_ms or int(poll_seconds * 1000)) / 1000.0,
            )
            woken = wake_db_event.is_set()
            if woken:
                wake_db_event.clear()

            if woken or (now_mono - last_db_sync_mono >= db_cycle_s):
                last_db_sync_mono = now_mono
                need_secret = not bridge.verifier.has_secret and (
                    now_mono - last_secret_retry_mono >= 2.0
                )
                if need_secret:
                    last_secret_retry_mono = now_mono

                dev_id_str = str(cfg.device_id)
                readings_batch = list(pending_db_readings.values())
                pending_db_readings.clear()

                single_backlog = await asyncio.to_thread(
                    offline_store.count_queued, "single", device_id=dev_id_str
                )
                if single_backlog > 0 and readings_batch:
                    # Enqueue behind backlog so timestamps flush in strict chronological order.
                    await asyncio.to_thread(
                        offline_store.enqueue_readings,
                        "single",
                        readings_batch,
                        default_device_id=dev_id_str,
                        max_rows=offline_policy.buffer_max_rows,
                    )
                    readings_batch = []

                include_term_hb = (now_mono - last_term_hb_mono) >= 15.0 or not cloud_online
                cfg_patch = (
                    {
                        "terminal_state": shell.state_payload(
                            cfg.controller.platform
                        ),
                        "pi": {
                            "offline_buffer": await asyncio.to_thread(
                                current_offline_report
                            ),
                        },
                    }
                    if include_term_hb
                    else None
                )

                actuators_bundle: dict[str, Any] = {}
                sync_succeeded = False
                if supports_sync_action:
                    try:
                        sync_payload: dict[str, Any] = {
                            "action": "sync",
                            "include_secret": need_secret,
                        }
                        if readings_batch:
                            sync_payload["readings"] = readings_batch
                        if cfg_patch:
                            sync_payload["config"] = cfg_patch
                        actuators_bundle = await pi_ingest(
                            settings,
                            cfg.api_key,  # type: ignore[arg-type]
                            sync_payload,
                        )
                        sync_succeeded = True
                        readings_batch = []
                        if include_term_hb:
                            last_term_hb_mono = now_mono
                    except DevicesError as exc:
                        if "Unknown action" in str(exc):
                            supports_sync_action = False
                        else:
                            if cloud_online:
                                log.warning(
                                    "Cloud sync unreachable (buffering locally, policy=%s): %s",
                                    offline_policy.mode,
                                    exc,
                                )
                            cloud_online = False
                            if readings_batch:
                                await asyncio.to_thread(
                                    offline_store.enqueue_readings,
                                    "single",
                                    readings_batch,
                                    default_device_id=dev_id_str,
                                    max_rows=offline_policy.buffer_max_rows,
                                )
                                readings_batch = []

                if not supports_sync_action:
                    if readings_batch:
                        try:
                            await pi_ingest(
                                settings,
                                cfg.api_key,  # type: ignore[arg-type]
                                {"action": "sensors", "readings": readings_batch},
                            )
                            readings_batch = []
                        except DevicesError as exc:
                            log.warning("Ingest sensors failed (buffering locally): %s", exc)
                            await asyncio.to_thread(
                                offline_store.enqueue_readings,
                                "single",
                                readings_batch,
                                default_device_id=dev_id_str,
                                max_rows=offline_policy.buffer_max_rows,
                            )
                            readings_batch = []
                    try:
                        actuators_bundle = await pi_ingest(
                            settings,
                            cfg.api_key,  # type: ignore[arg-type]
                            {
                                "action": "actuators",
                                "include_secret": need_secret
                                or not bridge.verifier.has_secret,
                            },
                        )
                        sync_succeeded = True
                    except DevicesError as exc:
                        cloud_online = False
                        log.warning("Fetch actuators failed: %s", exc)
                    if cfg_patch and sync_succeeded:
                        try:
                            cfg_res = await pi_ingest(
                                settings,
                                cfg.api_key,  # type: ignore[arg-type]
                                {"action": "config", "config": cfg_patch},
                            )
                            last_term_hb_mono = now_mono
                            if isinstance(cfg_res, dict) and isinstance(
                                cfg_res.get("config"), dict
                            ):
                                actuators_bundle.setdefault(
                                    "config", cfg_res["config"]
                                )
                        except DevicesError:
                            pass

                if sync_succeeded:
                    if not cloud_online:
                        log.info("Cloud connection restored for device %s", dev_id_str)
                    cloud_online = True
                    last_cloud_ok_mono = now_mono
                    single_failsafe_active = False

                    # Drain up to 3 FIFO chunks (750 readings) per cycle after reconnect
                    for _ in range(3):
                        queued_batch = await asyncio.to_thread(
                            offline_store.peek_batch,
                            "single",
                            limit=DEFAULT_FLUSH_BATCH_SIZE,
                            device_id=dev_id_str,
                        )
                        if not queued_batch:
                            break
                        try:
                            await pi_ingest(
                                settings,
                                cfg.api_key,  # type: ignore[arg-type]
                                {
                                    "action": "sensors",
                                    "readings": [
                                        {
                                            "name": r.name,
                                            "value": r.value,
                                            "created_at": r.created_at,
                                        }
                                        for r in queued_batch
                                    ],
                                },
                            )
                        except DevicesError as exc:
                            log.warning(
                                "Single-device backlog flush deferred (%d rows): %s",
                                len(queued_batch),
                                exc,
                            )
                            break
                        await asyncio.to_thread(
                            offline_store.ack_batch, [r.id for r in queued_batch]
                        )

                if isinstance(actuators_bundle, dict):
                    if isinstance(actuators_bundle.get("live_secret"), str):
                        bridge.verifier.set_secret(actuators_bundle["live_secret"])
                        await bridge.track_presence()

                    db_sw = actuators_bundle.get("switches")
                    if isinstance(db_sw, dict):
                        for k, v in db_sw.items():
                            desired_switches[str(k)] = bool(v)
                    db_sl = actuators_bundle.get("sliders")
                    if isinstance(db_sl, dict):
                        for k, v in db_sl.items():
                            try:
                                desired_sliders[str(k)] = float(v)
                            except (TypeError, ValueError):
                                pass

                    if apply_outputs_now(live_wiring()):
                        await broadcast_live_state()

                    remote_service_spec = actuators_bundle.get("controller_service")
                    terminal_req = actuators_bundle.get("terminal_req")
                    cfg_obj = actuators_bundle.get("config")
                    if isinstance(cfg_obj, dict):
                        extracted_pol = extract_offline_policy(cfg_obj)
                        if extracted_pol is not None:
                            offline_policy = extracted_pol
                        shell.hydrate_from_cloud(
                            cfg_obj.get("terminal_state"),
                            cfg_obj.get("terminal_req"),
                        )
                        if terminal_req is None:
                            terminal_req = cfg_obj.get("terminal_req")
                        if remote_service_spec is None and isinstance(
                            cfg_obj.get("controller"), dict
                        ):
                            remote_service_spec = cfg_obj["controller"].get("service")

                    if sync_succeeded:
                        await asyncio.to_thread(
                            offline_store.save_single_snapshot,
                            dev_id_str,
                            switches=desired_switches,
                            sliders=desired_sliders,
                            policy=offline_policy,
                        )

                    last_service_rev = await _handle_remote_service_spec(
                        settings,
                        cfg.api_key,  # type: ignore[arg-type]
                        remote_service_spec
                        if isinstance(remote_service_spec, dict)
                        else None,
                        last_service_rev,
                    )

                    # The website deletes the plant and asked to remove Bioversee first.
                    if sync_succeeded and isinstance(cfg_obj, dict):
                        last_remove_id = await handle_remove_request(
                            settings,
                            cfg.api_key,  # type: ignore[arg-type]
                            cfg_obj,
                            last_remove_id,
                        )

                    # Fallback command-shell execution when legacy terminal_req is sent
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
                                        "terminal_state": shell.state_payload(
                                            cfg.controller.platform
                                        )
                                    },
                                },
                            )
                            last_term_hb_mono = time.monotonic()
                    except Exception as exc:  # noqa: BLE001
                        log.warning("Fallback shell step error: %s", exc)

            # Wait up to 40ms (25 Hz scan), waking immediately if a db_wake signal arrives!
            try:
                await asyncio.wait_for(wake_db_event.wait(), timeout=LOCAL_SCAN_S)
            except asyncio.TimeoutError:
                pass
    finally:
        plant_task.cancel()
        try:
            await plant_task
        except (asyncio.CancelledError, Exception):  # noqa: BLE001
            pass
        await pty_session.close(emit_exit=True)
        await bridge.stop()
        await close_ingest_client()
        offline_store.close()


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
