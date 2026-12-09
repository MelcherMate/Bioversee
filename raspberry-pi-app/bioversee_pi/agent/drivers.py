from __future__ import annotations

import logging
import math
import time
from pathlib import Path
from typing import Any

from bioversee_pi.agent.revpi import (
    read_revpi_input,
    read_revpi_output,
    write_revpi_output,
)
from bioversee_pi.config import WiringEntry, is_raspberry_pi, is_revpi

log = logging.getLogger("bioversee.drivers")

# Persistent gpiozero handles keyed by BCM pin so pins aren't closed on GC!
_DIGITAL_OUT: dict[int, Any] = {}
_PWM_OUT: dict[int, Any] = {}
_DIGITAL_IN: dict[int, Any] = {}

# Latched physical state for off-Pi simulation & readback verification.
_LATCHED_OUTPUTS: dict[str, tuple[bool, float | None]] = {}

# Simulation baselines for off-Pi / stub drivers (wastewater & bioreactor ranges).
_SIM_VALUES: dict[str, float] = {
    "temperature": 22.5,
    "ph": 7.1,
    "dissolvedOxygen": 3.8,
    "orp": 180.0,
    "conductivity": 1250.0,
    "turbidity": 12.0,
    "ammonia": 2.4,
    "nitrate": 8.0,
    "chlorine": 0.4,
    "cod": 85.0,
    "pressure": 14.7,
    "tmp": 16.5,
    "uvIrradiance": 18.4,
    "permeateFlux": 24.0,
    "level": 1.25,
    "levelHydrostatic": 1.8,
    "flow": 4.2,
    "floatLevel": 0.0,
}


def is_slow_sensor(wire: WiringEntry) -> bool:
    """True for blocking sysfs/subprocess probes (e.g. 1-Wire DS18B20 ~750ms) that must run off the event loop."""
    return wire.driver == "ds18b20" or (_is_revpi_driver(wire.driver) and is_revpi())


def _is_revpi_driver(driver: str) -> bool:
    d = driver.lower()
    return d.startswith("revpi_") or d == "picontrol"


def read_sensor(wire: WiringEntry) -> float | None:
    if _is_revpi_driver(wire.driver):
        if is_revpi():
            return read_revpi_input(wire)
        return _read_stub(wire)
    if wire.driver == "ds18b20":
        return _read_ds18b20(wire.one_wire_id)
    if wire.driver == "float_switch":
        return _read_float_switch(wire)
    if wire.driver == "flow_pulse":
        return _read_stub(wire, metric=wire.name or "flow")
    if wire.driver == "level_ultrasonic":
        return _read_stub(wire, metric="level")
    if (
        wire.driver.endswith("_i2c")
        or wire.driver.endswith("_analog")
        or wire.driver in ("level_hydrostatic", "turbidity_analog", "cod_analog")
    ):
        return _read_stub(wire)
    return None


def set_actuator(wire: WiringEntry, *, on: bool, level: float | None) -> None:
    eff_level = (float(level) if on else 0.0) if level is not None else None
    _LATCHED_OUTPUTS[wire.name] = (bool(on), eff_level)

    if _is_revpi_driver(wire.driver):
        write_revpi_output(wire, on=on, level=eff_level)
        return
    if not is_raspberry_pi():
        log.debug(
            "Simulated actuator %s → on=%s level=%s (bcm=%s)",
            wire.name,
            on,
            eff_level,
            wire.bcm,
        )
        return
    if wire.bcm is None:
        return
    try:
        from gpiozero import DigitalOutputDevice, PWMOutputDevice  # type: ignore
    except ImportError:
        log.warning("gpiozero not installed — cannot drive BCM %s", wire.bcm)
        return

    bcm = int(wire.bcm)
    if wire.driver == "digital_pwm" and eff_level is not None:
        if bcm in _DIGITAL_OUT:
            try:
                _DIGITAL_OUT.pop(bcm).close()
            except Exception:  # noqa: BLE001
                pass
        device = _PWM_OUT.get(bcm)
        if device is None:
            device = PWMOutputDevice(bcm)
            _PWM_OUT[bcm] = device
        duty = max(0.0, min(1.0, float(eff_level) / 100.0))
        device.value = duty if on else 0.0
        return

    if bcm in _PWM_OUT:
        try:
            _PWM_OUT.pop(bcm).close()
        except Exception:  # noqa: BLE001
            pass
    device = _DIGITAL_OUT.get(bcm)
    if device is None:
        device = DigitalOutputDevice(bcm)
        _DIGITAL_OUT[bcm] = device
    if on:
        device.on()
    else:
        device.off()


def read_actuator_actual(wire: WiringEntry, *, is_slider: bool) -> bool | float | None:
    """Closed-loop readback of the physical GPIO / RevPi output state."""
    if _is_revpi_driver(wire.driver):
        return read_revpi_output(wire, is_slider=is_slider)

    if is_raspberry_pi() and wire.bcm is not None:
        bcm = int(wire.bcm)
        if is_slider and bcm in _PWM_OUT:
            try:
                return round(float(_PWM_OUT[bcm].value) * 100.0, 2)
            except Exception:  # noqa: BLE001
                pass
        if bcm in _DIGITAL_OUT:
            try:
                val = bool(_DIGITAL_OUT[bcm].value)
                return (100.0 if val else 0.0) if is_slider else val
            except Exception:  # noqa: BLE001
                pass

    latched = _LATCHED_OUTPUTS.get(wire.name)
    if latched is None:
        return None
    on, lvl = latched
    if is_slider:
        return round(float(lvl if lvl is not None else (100.0 if on else 0.0)), 2)
    return bool(on)


def _read_ds18b20(one_wire_id: str | None) -> float | None:
    root = Path("/sys/bus/w1/devices")
    if not root.exists():
        if not is_raspberry_pi():
            wave = math.sin(time.monotonic() * 0.25) * 0.15
            return round(25.0 + (hash(one_wire_id or "sim") % 20) / 10.0 + wave, 3)
        return None

    candidates: list[Path] = []
    if one_wire_id:
        candidates.append(root / one_wire_id / "w1_slave")
    else:
        candidates.extend(root.glob("28-*/w1_slave"))

    for path in candidates:
        if not path.exists():
            continue
        try:
            text = path.read_text()
        except OSError:
            continue
        if "YES" not in text:
            continue
        for part in text.split():
            if part.startswith("t="):
                return round(int(part[2:]) / 1000.0, 3)
    return None


def _read_stub(wire: WiringEntry, *, metric: str | None = None) -> float | None:
    """Placeholder until a concrete hardware driver is wired for the probe."""
    key = metric or wire.name
    if not is_raspberry_pi():
        base = _SIM_VALUES.get(key, 1.0)
        seed = hash(f"{key}:{wire.bcm}:{wire.i2c_address}:{wire.revpi_io}") % 17
        jitter = (seed / 10.0) - 0.8 + math.sin(time.monotonic() * 0.4 + seed) * 0.08
        return round(base + jitter, 3)
    log.debug(
        "Sensor stub for %s driver=%s bcm=%s i2c=0x%02X revpi=%s",
        wire.name,
        wire.driver,
        wire.bcm,
        wire.i2c_address or 0,
        wire.revpi_io,
    )
    return None


def _read_float_switch(wire: WiringEntry) -> float | None:
    """Digital float: 1.0 = closed/high, 0.0 = open/low (or simulated)."""
    if not is_raspberry_pi() or wire.bcm is None:
        return _SIM_VALUES.get("floatLevel", 0.0)
    try:
        from gpiozero import DigitalInputDevice  # type: ignore

        bcm = int(wire.bcm)
        pin = _DIGITAL_IN.get(bcm)
        if pin is None:
            pin = DigitalInputDevice(bcm, pull_up=True)
            _DIGITAL_IN[bcm] = pin
        return 1.0 if pin.value else 0.0
    except Exception as exc:  # noqa: BLE001
        log.debug("Float switch read failed on BCM %s: %s", wire.bcm, exc)
        return None
