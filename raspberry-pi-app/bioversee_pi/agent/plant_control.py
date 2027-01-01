"""Plant-wide control logic for the Bioversee PLC agent.

Pure functions (standard library only) so the logic can be tested without
hardware. The website designs the plant and stores a wiring plan; this module
decides, for every wired output, what the PLC should drive right now.

Inputs
- ``points``: the wiring plan rows (one per I/O point).
- ``state``: the ``plant_state`` bundle from pi-ingest (devices, latest
  actuator states of the reactors, pipe connections).
- ``readings``: latest sensor values, keyed ``(device_id, agent_name)``.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from typing import Any, Iterable

REACTOR_TYPES = ("bioreactor", "membrane_bioreactor")

# Hard limits, same values as the single-device agent (agent/main.py).
TMP_MAX_KPA = 55.0
MIN_SAFE_WATER_PCT = 5.0
MAX_SAFE_TEMP_C = 60.0

# Control deadbands, same values the website uses for its own duty logic.
JACKET_DEADBAND_C = 0.4
PH_DEADBAND = 0.08

ROTOR_MAX_RPM = 300.0
DEFAULT_TEMP_SETPOINT_C = 37.0
DEFAULT_PH_SETPOINT = 7.0

JACKET_KINDS = ("jacket_utility", "hot_water_source", "cold_water_source")
# Storage tanks and clarifiers (pipe fittings with their own drives and probes).
PROCESS_VESSEL_KINDS = ("storage_tank", "clarifier")
# Full scale of the website knobs: tank agitator and clarifier flocculator.
TANK_ROTOR_MAX_RPM = 250.0
FLOC_MAX_RPM = 60.0
DOSE_KINDS = ("dose_utility", "coagulant_utility", "acid_source", "base_source")
# Fittings air / utility pipes run through on their way to a reactor.
PASS_THROUGH_KINDS = ("cross", "fork2", "fork3", "reducer", "valve", "sensor")

# Reactor outputs that must stop when the tank is nearly empty.
# warmPump / coldPump / acidPump / basePump are legacy reactor rows from plans
# made before heating, cooling and dosing moved to the Heat exchanger and
# Dosing pump units; they keep working until the plan is rewired.
DRY_TANK_KEYS = (
    "uvLamp",
    "uvIntensity",
    "permeatePump",
    "rotor",
    "warmPump",
    "coldPump",
)

# Unit signal -> reactor demand that switches it on. "enable" is the single
# output older plans used for both units.
JACKET_UNIT_DUTY: dict[str, tuple[str, ...]] = {
    "circPump": ("warm", "cold"),
    "heating": ("warm",),
    "cooling": ("cold",),
    "enable": ("warm", "cold"),
}
DOSE_UNIT_DUTY: dict[str, tuple[str, ...]] = {
    "doseAcid": ("acid", "coagulant"),
    "doseBase": ("base", "polymer"),
    "enable": ("acid", "base", "coagulant", "polymer"),
}

# Jacket handles on a reactor, and the dose port.
JACKET_HANDLES = ("jacket_in", "jacket_out")
DOSE_HANDLES = ("dose",)


@dataclass(frozen=True)
class IoPoint:
    """One wired signal of the plan."""

    signal_id: str
    symbol: str
    device_id: str
    key: str
    agent_name: str
    cls: str  # do | di | ao | ai | rtd
    module_type: str
    module_key: str
    address: str | None
    channel_id: str
    feedback: bool

    @property
    def is_output(self) -> bool:
        return self.cls in ("do", "ao")


def parse_plan(plan: Any) -> list[IoPoint]:
    """Plan JSON (as stored by the website) -> I/O points. Ignores bad rows."""
    if not isinstance(plan, dict):
        return []
    rows = plan.get("rows")
    if not isinstance(rows, list):
        return []
    points: list[IoPoint] = []
    seen: set[str] = set()
    for raw in rows:
        if not isinstance(raw, dict):
            continue
        module = raw.get("module")
        if not isinstance(module, dict):
            continue
        cls = str(raw.get("cls") or "")
        symbol = str(raw.get("symbol") or "")
        device_id = str(raw.get("device_id") or "")
        channel_id = str(raw.get("channel_id") or "")
        if cls not in ("do", "di", "ao", "ai", "rtd"):
            continue
        if not (symbol and device_id and channel_id) or symbol in seen:
            continue
        seen.add(symbol)
        address = module.get("address")
        points.append(
            IoPoint(
                signal_id=str(raw.get("signal_id") or symbol),
                symbol=symbol,
                device_id=device_id,
                key=str(raw.get("key") or ""),
                agent_name=str(raw.get("agent_name") or raw.get("key") or ""),
                cls=cls,
                module_type=str(module.get("type") or ""),
                module_key=str(module.get("key") or ""),
                address=str(address) if address else None,
                channel_id=channel_id,
                feedback=bool(raw.get("feedback")),
            )
        )
    return points


@dataclass
class ReactorDuty:
    warm: bool = False
    cold: bool = False
    acid: bool = False
    base: bool = False
    air: bool = False
    notes: dict[str, str] = field(default_factory=dict)


@dataclass
class Desired:
    """Outputs for one control cycle."""

    values: dict[str, bool | float] = field(default_factory=dict)
    notes: dict[str, str] = field(default_factory=dict)


def _num(value: Any, default: float | None = None) -> float | None:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out == out else default


def _cfg(device: dict[str, Any]) -> dict[str, Any]:
    cfg = device.get("config")
    return cfg if isinstance(cfg, dict) else {}


def fitting_kind(device: dict[str, Any]) -> str:
    return str(_cfg(device).get("kind") or "")


def _flag(config: dict[str, Any], key: str) -> bool:
    """Website default: missing = on."""
    return config.get(key) is not False


def valve_position(config: dict[str, Any]) -> float:
    """Control valve opening in % (older plants only stored open / closed)."""
    pos = _num(config.get("position"))
    if pos is not None:
        return max(0.0, min(100.0, round(pos)))
    return 0.0 if config.get("open") is False else 100.0


def reactor_duty(
    device_id: str,
    switches: dict[str, Any],
    sliders: dict[str, Any],
    readings: dict[tuple[str, str], float],
) -> ReactorDuty:
    """Heat / cool and acid / base demand of one reactor (website logic, on the PLC)."""
    sw = switches.get(device_id) or {}
    sl = sliders.get(device_id) or {}
    duty = ReactorDuty()

    jacket_on = bool(
        sw.get("switchJacketPump")
        or sw.get("switchWarmWaterPump")
        or sw.get("switchColdWaterPump")
    )
    if jacket_on:
        temp = readings.get((device_id, "temperature"))
        setpoint = _num(sl.get("temperature_setpoint"), DEFAULT_TEMP_SETPOINT_C)
        water_pct = _num(sl.get("water_level"))
        if temp is None:
            duty.notes["jacket"] = "no_temperature"
        elif water_pct is not None and water_pct <= MIN_SAFE_WATER_PCT:
            duty.notes["jacket"] = "dry_tank"
        else:
            assert setpoint is not None
            if temp < setpoint - JACKET_DEADBAND_C:
                if temp >= MAX_SAFE_TEMP_C:
                    duty.notes["jacket"] = "overheat"
                else:
                    duty.warm = True
            elif temp > setpoint + JACKET_DEADBAND_C:
                duty.cold = True

    dose_on = bool(
        sw.get("switchDoseControl")
        or sw.get("switchAcidPump")
        or sw.get("switchBasePump")
    )
    if dose_on:
        ph = readings.get((device_id, "ph"))
        setpoint = _num(sl.get("ph_setpoint"), DEFAULT_PH_SETPOINT)
        if ph is None:
            duty.notes["dose"] = "no_ph"
        else:
            assert setpoint is not None
            if ph > setpoint + PH_DEADBAND:
                duty.acid = True
            elif ph < setpoint - PH_DEADBAND:
                duty.base = True

    duty.air = (_num(sl.get("aerator"), 0.0) or 0.0) > 0.0
    return duty


def _adjacency(connections: Iterable[dict[str, Any]]) -> dict[str, list[tuple[str, str, str]]]:
    """device -> [(neighbour, own_handle, neighbour_handle)]."""
    adj: dict[str, list[tuple[str, str, str]]] = {}
    for c in connections:
        if not isinstance(c, dict):
            continue
        a = str(c.get("source_device_id") or "")
        b = str(c.get("target_device_id") or "")
        ha = str(c.get("source_handle") or "")
        hb = str(c.get("target_handle") or "")
        if not a or not b:
            continue
        adj.setdefault(a, []).append((b, ha, hb))
        adj.setdefault(b, []).append((a, hb, ha))
    return adj


def connected_reactors(
    start_id: str,
    adjacency: dict[str, list[tuple[str, str, str]]],
    devices: dict[str, dict[str, Any]],
    handles: tuple[str, ...],
) -> set[str]:
    """Reactors piped to ``start_id`` at one of ``handles`` (through plain fittings)."""
    found: set[str] = set()
    seen = {start_id}
    queue: deque[str] = deque([start_id])
    while queue:
        current = queue.popleft()
        for neighbour, _own, their_handle in adjacency.get(current, []):
            device = devices.get(neighbour)
            if device is None:
                continue
            if device.get("type") in REACTOR_TYPES:
                if their_handle in handles:
                    found.add(neighbour)
                continue
            if neighbour in seen or device.get("type") != "pipe_fitting":
                continue
            kind = fitting_kind(device)
            if kind not in PASS_THROUGH_KINDS:
                continue
            if kind == "valve" and valve_position(_cfg(device)) <= 0.0:
                continue
            seen.add(neighbour)
            queue.append(neighbour)
    return found


def _reactor_output(
    point: IoPoint,
    device: dict[str, Any],
    duty: ReactorDuty,
    switches: dict[str, Any],
    sliders: dict[str, Any],
    readings: dict[tuple[str, str], float],
) -> tuple[bool | float, str | None]:
    sw = switches.get(point.device_id) or {}
    sl = sliders.get(point.device_id) or {}
    key = point.key
    note: str | None = None

    want: bool | float
    if key == "rotor":
        rpm = _num(sl.get("rotor"), 0.0) or 0.0
        want = max(0.0, min(100.0, rpm / ROTOR_MAX_RPM * 100.0))
    elif key == "aerator":
        want = max(0.0, min(100.0, _num(sl.get("aerator"), 0.0) or 0.0))
    elif key == "uvIntensity":
        lamp_on = bool(sw.get("uvLamp"))
        want = max(0.0, min(100.0, _num(sl.get("uvIntensity"), 0.0) or 0.0)) if lamp_on else 0.0
    elif key == "uvLamp":
        want = bool(sw.get("uvLamp"))
    elif key == "permeatePump":
        want = bool(sw.get("permeatePump")) and not bool(sw.get("backwashValve"))
    elif key == "backwashValve":
        want = bool(sw.get("backwashValve"))
    elif key == "warmPump":
        want = duty.warm
    elif key == "coldPump":
        want = duty.cold
    elif key == "acidPump":
        want = duty.acid
    elif key == "basePump":
        want = duty.base
    else:
        return (False if point.cls == "do" else 0.0), "unknown_signal"

    water_pct = _num(sl.get("water_level"))
    if (
        key in DRY_TANK_KEYS
        and water_pct is not None
        and water_pct <= MIN_SAFE_WATER_PCT
        and (want if isinstance(want, bool) else want > 0.0)
    ):
        return (False if isinstance(want, bool) else 0.0), "dry_tank"
    temp = readings.get((point.device_id, "temperature"))
    if key == "warmPump" and want is True and temp is not None and temp >= MAX_SAFE_TEMP_C:
        return False, "overheat"
    tmp = readings.get((point.device_id, "tmp"))
    if key == "permeatePump" and want is True and tmp is not None and tmp >= TMP_MAX_KPA:
        return False, "over_tmp"
    if key in ("warmPump", "coldPump") and duty.notes.get("jacket") == "no_temperature":
        note = "no_temperature"
    if key in ("acidPump", "basePump") and duty.notes.get("dose") == "no_ph":
        note = "no_ph"
    return want, note


def _process_vessel_output(
    point: IoPoint,
    config: dict[str, Any],
    switches: dict[str, Any],
    sliders: dict[str, Any],
) -> tuple[bool | float, str | None]:
    """Storage tank / clarifier drives follow the website's switches and knobs."""
    sw = switches.get(point.device_id) or {}
    sl = sliders.get(point.device_id) or {}
    key = point.key

    def switch(name: str, default: bool) -> bool:
        value = sw.get(name)
        return bool(value) if isinstance(value, bool) else default

    want: bool | float
    if key == "open":
        # The outlet switch; older vessels only stored open / closed in the config.
        want = switch("open", _flag(config, "open"))
    elif key == "scraperRun":
        want = switch("scraperRun", True)
    elif key == "sludgeValve":
        want = switch("sludgeValve", False)
    elif key == "cipSpray":
        want = switch("cipSpray", False)
    elif key == "rotor":
        rpm = _num(sl.get("rotor"), 0.0) or 0.0
        want = max(0.0, min(100.0, rpm / TANK_ROTOR_MAX_RPM * 100.0))
    elif key == "flocMixer":
        rpm = _num(sl.get("flocRpm"), 0.0) or 0.0
        want = max(0.0, min(100.0, rpm / FLOC_MAX_RPM * 100.0))
    else:
        return (False if point.cls == "do" else 0.0), "unknown_signal"
    water_pct = _num(sl.get("water_level"))
    if (
        key in ("rotor", "flocMixer")
        and water_pct is not None
        and water_pct <= MIN_SAFE_WATER_PCT
        and want > 0.0
    ):
        return 0.0, "dry_tank"
    return want, None


def compute_outputs(
    points: Iterable[IoPoint],
    state: dict[str, Any],
    readings: dict[tuple[str, str], float],
) -> Desired:
    """What every wired output should do right now."""
    devices = {
        str(d.get("id")): d
        for d in (state.get("devices") or [])
        if isinstance(d, dict) and d.get("id")
    }
    switches = state.get("switches") if isinstance(state.get("switches"), dict) else {}
    sliders = state.get("sliders") if isinstance(state.get("sliders"), dict) else {}
    adjacency = _adjacency(state.get("connections") or [])

    duties = {
        did: reactor_duty(did, switches, sliders, readings)
        for did, d in devices.items()
        if d.get("type") in REACTOR_TYPES
    }

    def demand(device_id: str, handles: tuple[str, ...], attr: tuple[str, ...]) -> bool:
        for rid in connected_reactors(device_id, adjacency, devices, handles):
            duty = duties.get(rid)
            if duty and any(getattr(duty, a) for a in attr):
                return True
        return False

    def held_back(device_id: str, handles: tuple[str, ...], topic: str) -> str | None:
        """Why a connected reactor asks for nothing (no probe, overheat, dry tank)."""
        for rid in connected_reactors(device_id, adjacency, devices, handles):
            duty = duties.get(rid)
            if duty and duty.notes.get(topic):
                return duty.notes[topic]
        return None

    out = Desired()
    for point in points:
        if not point.is_output:
            continue
        device = devices.get(point.device_id)
        value: bool | float = False if point.cls == "do" else 0.0
        note: str | None = "device_missing"
        if device is not None:
            note = None
            if device.get("type") in REACTOR_TYPES:
                value, note = _reactor_output(
                    point,
                    device,
                    duties.get(point.device_id, ReactorDuty()),
                    switches,
                    sliders,
                    readings,
                )
            elif device.get("type") == "pipe_fitting":
                cfg = _cfg(device)
                kind = fitting_kind(device)
                if kind in PROCESS_VESSEL_KINDS:
                    value, note = _process_vessel_output(point, cfg, switches, sliders)
                elif kind == "valve" and point.key == "position":
                    value = valve_position(cfg)
                elif kind in ("pump", "uv_reactor") and point.key == "run":
                    value = _flag(cfg, "running")
                elif kind == "air_compressor" and point.key == "run":
                    value = _flag(cfg, "running") and demand(
                        point.device_id, ("air",), ("air",)
                    )
                elif kind in ("water_source", "membrane_cell") and point.key == "open":
                    value = _flag(cfg, "open")
                elif kind in JACKET_KINDS and point.key in JACKET_UNIT_DUTY:
                    # Heat exchanger: circulation runs while a reactor needs heat
                    # or cold; heating / cooling follow the reactor's demand.
                    value = _flag(cfg, "open") and demand(
                        point.device_id, JACKET_HANDLES, JACKET_UNIT_DUTY[point.key]
                    )
                    if not value:
                        note = held_back(point.device_id, JACKET_HANDLES, "jacket")
                elif kind in DOSE_KINDS and point.key in DOSE_UNIT_DUTY:
                    value = _flag(cfg, "open") and demand(
                        point.device_id, DOSE_HANDLES, DOSE_UNIT_DUTY[point.key]
                    )
                    if not value:
                        note = held_back(point.device_id, DOSE_HANDLES, "dose")
                else:
                    note = "unknown_signal"
        if point.cls == "do":
            value = bool(value)
        else:
            value = round(max(0.0, min(100.0, float(value))), 2)
        out.values[point.symbol] = value
        if note:
            out.notes[point.symbol] = note
    return out


def safe_outputs(points: Iterable[IoPoint]) -> dict[str, bool | float]:
    """Fail-safe state: every switched load off, every analog output at 0 %."""
    return {
        p.symbol: (False if p.cls == "do" else 0.0) for p in points if p.is_output
    }
