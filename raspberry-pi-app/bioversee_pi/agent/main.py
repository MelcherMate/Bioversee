from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from bioversee_pi.agent.drivers import read_sensor, set_actuator
from bioversee_pi.config import AppSettings, load_local_config
from bioversee_pi.devices import DevicesError, pi_ingest

from bioversee_pi.version import display_version

log = logging.getLogger("bioversee.agent")

# Local membrane & UV hardware safety limits (enforced even if offline).
TMP_MAX_KPA = 55.0
MIN_SAFE_LEVEL = 0.05


def _apply_pmr_safety_interlocks(
    name: str,
    desired_on: bool,
    desired_level: float | None,
    latest_readings: dict[str, float],
) -> tuple[bool, float | None]:
    """Protect UV quartz lamp on dry tank and membrane against over-TMP."""
    level = latest_readings.get("level")
    if level is not None and level <= MIN_SAFE_LEVEL:
        if name in ("uvLamp", "uvIntensity", "permeatePump", "recircPump"):
            if desired_on:
                log.warning("Safety interlock: forcing %s OFF (low level=%.2f)", name, level)
            return False, (0.0 if desired_level is not None else None)

    tmp = latest_readings.get("tmp")
    if tmp is not None and tmp >= TMP_MAX_KPA and name == "permeatePump" and desired_on:
        log.warning("Safety interlock: pausing permeatePump (TMP=%.1f kPa >= %.1f)", tmp, TMP_MAX_KPA)
        return False, None

    return desired_on, desired_level


async def run_loop(poll_seconds: float = 5.0) -> None:
    settings = AppSettings()
    cfg = load_local_config()
    if cfg.supabase_url:
        settings.supabase_url = cfg.supabase_url
    if cfg.supabase_anon_key:
        settings.supabase_anon_key = cfg.supabase_anon_key

    if not cfg.api_key or not cfg.device_id:
        log.error(
            "Missing device binding in %s — run bioversee-wizard first",
            Path.home() / ".config" / "bioversee" / "config.toml",
        )
        return

    log.info(
        "Agent started for device %s (%s) — %s",
        cfg.device_id,
        cfg.device_name,
        display_version(),
    )
    last_switches: dict[str, bool] = {}
    last_sliders: dict[str, float] = {}

    while True:
        cfg = load_local_config()
        settings.supabase_url = cfg.supabase_url or settings.supabase_url
        settings.supabase_anon_key = cfg.supabase_anon_key or settings.supabase_anon_key

        readings = []
        latest_readings: dict[str, float] = {}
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

        switches = actuators.get("switches") or {}
        sliders = actuators.get("sliders") or {}

        for wire in cfg.wiring:
            if wire.role != "actuator" or not wire.confirmed:
                continue
            if wire.name in switches:
                desired, _ = _apply_pmr_safety_interlocks(
                    wire.name, bool(switches[wire.name]), None, latest_readings
                )
                if last_switches.get(wire.name) != desired:
                    set_actuator(wire, on=desired, level=None)
                    last_switches[wire.name] = desired
            elif wire.name in sliders:
                raw_level = float(sliders[wire.name])
                safe_on, safe_level = _apply_pmr_safety_interlocks(
                    wire.name, raw_level > 0, raw_level, latest_readings
                )
                effective_level = safe_level if safe_level is not None else 0.0
                if last_sliders.get(wire.name) != effective_level:
                    set_actuator(wire, on=safe_on, level=effective_level)
                    last_sliders[wire.name] = effective_level

        await asyncio.sleep(poll_seconds)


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
