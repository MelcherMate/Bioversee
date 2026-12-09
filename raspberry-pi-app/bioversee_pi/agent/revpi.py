"""KUNBUS Revolution Pi (piControl) industrial I/O hardware backend."""

from __future__ import annotations

import logging
import subprocess
from typing import Any

from bioversee_pi.config import WiringEntry, is_revpi

log = logging.getLogger("bioversee.revpi")

_REVPI_INSTANCE: Any = None
_SIM_OUTPUTS: dict[str, tuple[bool, float | None]] = {}


def _get_revpimodio() -> Any:
    global _REVPI_INSTANCE
    if _REVPI_INSTANCE is not None:
        return _REVPI_INSTANCE
    try:
        import revpimodio2  # type: ignore

        _REVPI_INSTANCE = revpimodio2.RevPiModIO(autorefresh=True)
        return _REVPI_INSTANCE
    except Exception:  # noqa: BLE001
        return None


def scale_analog_channel(
    raw: float,
    *,
    in_min: float = 4000.0,
    in_max: float = 20000.0,
    out_min: float = 0.0,
    out_max: float = 100.0,
) -> float:
    """Scale RevPi AIO/MIO microamp/millivolt integer counts to process units."""
    if in_max <= in_min:
        return out_min
    ratio = (float(raw) - in_min) / (in_max - in_min)
    clamped = max(0.0, min(1.0, ratio))
    return round(out_min + clamped * (out_max - out_min), 3)


def read_revpi_input(wire: WiringEntry) -> float | None:
    symbol = wire.revpi_io or wire.name
    if not is_revpi():
        return None

    rpi = _get_revpimodio()
    if rpi is not None and symbol in rpi.io:
        try:
            raw = float(rpi.io[symbol].value)
            if wire.scale_min is not None and wire.scale_max is not None:
                return scale_analog_channel(
                    raw, out_min=wire.scale_min, out_max=wire.scale_max
                )
            return raw
        except Exception as exc:  # noqa: BLE001
            log.warning("revpimodio2 read %s failed: %s", symbol, exc)

    try:
        res = subprocess.run(
            ["piTest", "-q", "-1", "-r", symbol],
            check=False,
            capture_output=True,
            text=True,
            timeout=1.5,
        )
        if res.returncode == 0 and res.stdout.strip():
            raw = float(res.stdout.strip().split()[-1])
            if wire.scale_min is not None and wire.scale_max is not None:
                return scale_analog_channel(
                    raw, out_min=wire.scale_min, out_max=wire.scale_max
                )
            return raw
    except Exception as exc:  # noqa: BLE001
        log.warning("piTest read %s failed: %s", symbol, exc)
    return None


def write_revpi_output(wire: WiringEntry, *, on: bool, level: float | None) -> None:
    symbol = wire.revpi_io or wire.name
    eff_level = (float(level) if on else 0.0) if level is not None else None
    _SIM_OUTPUTS[symbol] = (bool(on), eff_level)
    if not is_revpi():
        log.debug(
            "Simulated RevPi output %s (%s) → on=%s level=%s",
            wire.name,
            symbol,
            on,
            eff_level,
        )
        return

    is_analog_out = level is not None and (
        "aio" in wire.driver.lower() or "mio" in wire.driver.lower()
    )
    val = (
        int(max(0, min(10000, ((eff_level or 0.0) / 100.0) * 10000)))
        if is_analog_out
        else (1 if on else 0)
    )

    rpi = _get_revpimodio()
    if rpi is not None and symbol in rpi.io:
        try:
            rpi.io[symbol].value = val
            return
        except Exception as exc:  # noqa: BLE001
            log.warning("revpimodio2 write %s failed: %s", symbol, exc)

    try:
        subprocess.run(
            ["piTest", "-w", f"{symbol},{val}"],
            check=False,
            capture_output=True,
            text=True,
            timeout=1.5,
        )
    except Exception as exc:  # noqa: BLE001
        log.warning("piTest write %s failed: %s", symbol, exc)


def read_revpi_output(
    wire: WiringEntry,
    *,
    is_slider: bool,
) -> bool | float | None:
    """Read back the actual hardware output state from the RevPi piControl process image."""
    symbol = wire.revpi_io or wire.name
    if not is_revpi():
        saved = _SIM_OUTPUTS.get(symbol)
        if saved is None:
            return None
        on, lvl = saved
        if is_slider:
            return round(float(lvl if lvl is not None else (100.0 if on else 0.0)), 2)
        return bool(on)

    is_analog_out = is_slider and (
        "aio" in wire.driver.lower() or "mio" in wire.driver.lower()
    )
    rpi = _get_revpimodio()
    if rpi is not None and symbol in rpi.io:
        try:
            raw = float(rpi.io[symbol].value)
            if is_analog_out:
                return round(max(0.0, min(100.0, (raw / 10000.0) * 100.0)), 2)
            return bool(int(raw) != 0) if not is_slider else (100.0 if int(raw) != 0 else 0.0)
        except Exception as exc:  # noqa: BLE001
            log.debug("revpimodio2 output readback %s failed: %s", symbol, exc)

    saved = _SIM_OUTPUTS.get(symbol)
    if saved is None:
        return None
    on, lvl = saved
    return round(float(lvl or 0.0), 2) if is_slider else bool(on)
