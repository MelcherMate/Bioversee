"""Edit the plant wiring plan on the Pi (shared by `bioversee-wiring` and the desktop app).

The plan is the JSON stored on the controller's device (`config.plc_plan`).
The website sends it with a catalog of every module and the channels it
offers, so edits are checked here against the plan itself: a signal can only
move to a channel of its own electrical class, and no channel carries two
signals. All functions return a new plan; the original is never changed.

Standard library only, so the logic runs (and is tested) without hardware.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass
from typing import Any, Iterable

CLASS_NAMES = {
    "do": "Digital output",
    "di": "Digital input",
    "ao": "Analog output",
    "ai": "Analog input",
    "rtd": "Temperature probe",
}


class PlanError(Exception):
    """An edit that can't be applied (the message says why, in plain words)."""


@dataclass(frozen=True)
class ChannelOption:
    """A channel a signal could be moved to."""

    pin: str  # "moduleKey|channelId"
    module_key: str
    module_label: str
    channel_id: str
    terminal: str
    used_by: str | None  # signal id on it right now


@dataclass(frozen=True)
class Change:
    kind: str  # moved | added | removed
    signal_id: str
    tag: str
    label: str
    cls: str
    before: str | None  # terminal text
    after: str | None


def _rows(plan: dict[str, Any]) -> list[dict[str, Any]]:
    rows = plan.get("rows")
    return rows if isinstance(rows, list) else []


def _modules(plan: dict[str, Any]) -> list[dict[str, Any]]:
    mods = plan.get("modules")
    return [m for m in mods if isinstance(m, dict)] if isinstance(mods, list) else []


def _skipped(plan: dict[str, Any]) -> list[dict[str, Any]]:
    sk = plan.get("skipped")
    return [s for s in sk if isinstance(s, dict)] if isinstance(sk, list) else []


def pin_of(row: dict[str, Any]) -> str:
    module = row.get("module") if isinstance(row.get("module"), dict) else {}
    return f"{module.get('key', '')}|{row.get('channel_id', '')}"


def revision(plan: dict[str, Any] | None) -> int:
    if not isinstance(plan, dict):
        return 0
    rev = plan.get("revision")
    return int(rev) if isinstance(rev, (int, float)) and rev > 0 else 0


def has_catalog(plan: dict[str, Any] | None) -> bool:
    return isinstance(plan, dict) and bool(_modules(plan))


def signal_name(item: dict[str, Any]) -> str:
    """`BR-101 Stirrer speed` for a plan row or a skipped signal."""
    tag = str(item.get("tag") or "").strip()
    label = str(item.get("label") or item.get("key") or item.get("signal_id") or "").strip()
    return f"{tag} {label}".strip()


def find_row(plan: dict[str, Any], signal_id: str) -> dict[str, Any] | None:
    for row in _rows(plan):
        if row.get("signal_id") == signal_id:
            return row
    return None


def find_skipped(plan: dict[str, Any], signal_id: str) -> dict[str, Any] | None:
    for item in _skipped(plan):
        if item.get("signal_id") == signal_id:
            return item
    return None


def used_pins(plan: dict[str, Any]) -> dict[str, str]:
    """`moduleKey|channelId` -> signal id."""
    return {pin_of(r): str(r.get("signal_id")) for r in _rows(plan) if r.get("signal_id")}


def terminal_of(plan: dict[str, Any], pin: str) -> str:
    key, _, channel = pin.rpartition("|")
    for mod in _modules(plan):
        if mod.get("key") != key:
            continue
        for ch in mod.get("channels") or []:
            if isinstance(ch, dict) and ch.get("id") == channel:
                return str(ch.get("terminal") or channel)
    return channel or pin


def options_for(plan: dict[str, Any], signal_id: str) -> list[ChannelOption]:
    """Channels the signal can sit on: same class, on a module that allows moving."""
    row = find_row(plan, signal_id) or find_skipped(plan, signal_id)
    if row is None:
        raise PlanError(f"Unknown signal {signal_id}")
    cls = str(row.get("cls") or "")
    taken = used_pins(plan)
    out: list[ChannelOption] = []
    for mod in _modules(plan):
        if mod.get("fixed"):
            continue
        for ch in mod.get("channels") or []:
            if not isinstance(ch, dict) or cls not in (ch.get("classes") or []):
                continue
            pin = f"{mod.get('key')}|{ch.get('id')}"
            out.append(
                ChannelOption(
                    pin=pin,
                    module_key=str(mod.get("key")),
                    module_label=str(mod.get("label") or mod.get("key")),
                    channel_id=str(ch.get("id")),
                    terminal=str(ch.get("terminal") or ch.get("id")),
                    used_by=taken.get(pin),
                )
            )
    return out


def movable(plan: dict[str, Any], signal_id: str) -> bool:
    """False for signals on 1-Wire probes (numbered by the bus, not by hand)."""
    row = find_row(plan, signal_id)
    if row is None:
        return False
    module = row.get("module") if isinstance(row.get("module"), dict) else {}
    for mod in _modules(plan):
        if mod.get("key") == module.get("key"):
            return not mod.get("fixed")
    return True


# --- edits ----------------------------------------------------------------


def _module_ref(plan: dict[str, Any], module_key: str) -> dict[str, Any]:
    for mod in _modules(plan):
        if mod.get("key") == module_key:
            return {"key": mod.get("key"), "type": mod.get("type"), "address": mod.get("address")}
    raise PlanError(f"Module {module_key} is not part of this plan")


def _setup(plan: dict[str, Any]) -> dict[str, Any] | None:
    data = plan.get("setup_data")
    return data if isinstance(data, dict) else None


def _drop(values: list[Any], item: str) -> list[Any]:
    return [v for v in values if v != item]


def _stamp(plan: dict[str, Any]) -> None:
    """An edited plan no longer matches the saved setup it came from."""
    plan["setup_id"] = None
    plan["setup_name"] = None


def _pin_in_setup(plan: dict[str, Any], signal_id: str, pin: str | None) -> None:
    data = _setup(plan)
    if data is None:
        return
    overrides = data.setdefault("overrides", {})
    assignments = data.setdefault("assignments", {})
    if pin is None:
        overrides.pop(signal_id, None)
        assignments.pop(signal_id, None)
    else:
        overrides[signal_id] = pin
        assignments[signal_id] = pin


def move_signal(
    plan: dict[str, Any], signal_id: str, pin: str, *, swap: bool = False
) -> dict[str, Any]:
    """Move a wired signal to another channel (optionally swapping with its occupant)."""
    if not has_catalog(plan):
        raise PlanError("This plan has no channel list. Send it again from the website first.")
    new = copy.deepcopy(plan)
    row = find_row(new, signal_id)
    if row is None:
        raise PlanError("That signal is not wired. Add it first.")
    if not movable(new, signal_id):
        raise PlanError("1-Wire probes are numbered by the bus and can't be moved by hand.")
    options = {o.pin: o for o in options_for(new, signal_id)}
    target = options.get(pin)
    if target is None:
        raise PlanError(
            f"{terminal_of(new, pin)} can't carry {CLASS_NAMES.get(str(row.get('cls')), 'this signal')}."
        )
    if pin == pin_of(row):
        return new
    occupant_id = target.used_by
    if occupant_id and occupant_id != signal_id:
        occupant = find_row(new, occupant_id)
        if not swap or occupant is None:
            raise PlanError(
                f"{target.terminal} is used by {signal_name(occupant or {'signal_id': occupant_id})}."
            )
        old_pin = pin_of(row)
        back = {o.pin for o in options_for(new, occupant_id)}
        if old_pin not in back:
            raise PlanError(
                f"{signal_name(occupant)} can't use {terminal_of(new, old_pin)} (other signal type)."
            )
        _place(new, occupant, old_pin)
        _pin_in_setup(new, occupant_id, old_pin)
    _place(new, row, pin)
    _pin_in_setup(new, signal_id, pin)
    _stamp(new)
    return new


def _place(plan: dict[str, Any], row: dict[str, Any], pin: str) -> None:
    key, _, channel = pin.rpartition("|")
    row["module"] = _module_ref(plan, key)
    row["channel_id"] = channel


def remove_signal(plan: dict[str, Any], signal_id: str) -> dict[str, Any]:
    """Take a signal out of the wiring (it moves to the list of unwired signals)."""
    new = copy.deepcopy(plan)
    row = find_row(new, signal_id)
    if row is None:
        raise PlanError("That signal is not wired.")
    new["rows"] = [r for r in _rows(new) if r is not row]
    skipped = {
        k: row.get(k)
        for k in (
            "signal_id",
            "device_id",
            "key",
            "agent_name",
            "cls",
            "symbol",
            "feedback",
            "tag",
            "label",
        )
    }
    new["skipped"] = [*_skipped(new), skipped]
    data = _setup(new)
    if data is not None:
        _pin_in_setup(new, signal_id, None)
        if row.get("feedback"):
            data["feedback"] = _drop(data.get("feedback") or [], signal_id)
        else:
            disabled = _drop(data.get("disabled") or [], signal_id)
            data["disabled"] = [*disabled, signal_id]
    _stamp(new)
    return new


def add_signal(plan: dict[str, Any], signal_id: str, pin: str | None = None) -> dict[str, Any]:
    """Wire a signal that is not wired yet, on `pin` or the first free fitting channel."""
    if not has_catalog(plan):
        raise PlanError("This plan has no channel list. Send it again from the website first.")
    new = copy.deepcopy(plan)
    item = find_skipped(new, signal_id)
    if item is None:
        raise PlanError("That signal is already wired (or not part of this plant).")
    options = options_for(new, signal_id)
    if pin is None:
        free = next((o for o in options if o.used_by is None), None)
        if free is None:
            raise PlanError(f"No free {CLASS_NAMES.get(str(item.get('cls')), 'channel')} left.")
        pin = free.pin
    else:
        chosen = next((o for o in options if o.pin == pin), None)
        if chosen is None:
            raise PlanError(f"{terminal_of(new, pin)} can't carry this signal.")
        if chosen.used_by:
            raise PlanError(f"{chosen.terminal} is already used.")
    row = {
        "signal_id": item.get("signal_id"),
        "device_id": item.get("device_id"),
        "key": item.get("key"),
        "agent_name": item.get("agent_name"),
        "cls": item.get("cls"),
        "symbol": item.get("symbol"),
        "feedback": bool(item.get("feedback")),
        "channel_id": "",
        "module": {},
        "tag": item.get("tag"),
        "label": item.get("label"),
    }
    _place(new, row, pin)
    new["rows"] = [*_rows(new), row]
    new["skipped"] = [s for s in _skipped(new) if s.get("signal_id") != signal_id]
    data = _setup(new)
    if data is not None:
        if row["feedback"]:
            feedback = _drop(data.get("feedback") or [], signal_id)
            data["feedback"] = [*feedback, signal_id]
        else:
            data["disabled"] = _drop(data.get("disabled") or [], signal_id)
        _pin_in_setup(new, signal_id, pin)
    _stamp(new)
    return new


# --- review -----------------------------------------------------------------


def diff_plans(current: dict[str, Any], new: dict[str, Any]) -> list[Change]:
    """What changes on the controller when `new` replaces `current`."""
    before = {r.get("signal_id"): r for r in _rows(current)}
    after = {r.get("signal_id"): r for r in _rows(new)}
    out: list[Change] = []
    for sid, row in after.items():
        old = before.get(sid)
        to = terminal_of(new, pin_of(row))
        if old is None:
            out.append(Change("added", str(sid), str(row.get("tag") or ""), _label(row), str(row.get("cls")), None, to))
        elif pin_of(old) != pin_of(row) or old.get("cls") != row.get("cls"):
            out.append(
                Change(
                    "moved",
                    str(sid),
                    str(row.get("tag") or ""),
                    _label(row),
                    str(row.get("cls")),
                    terminal_of(current, pin_of(old)),
                    to,
                )
            )
    for sid, row in before.items():
        if sid not in after:
            out.append(
                Change(
                    "removed",
                    str(sid),
                    str(row.get("tag") or ""),
                    _label(row),
                    str(row.get("cls")),
                    terminal_of(current, pin_of(row)),
                    None,
                )
            )
    return out


def _label(row: dict[str, Any]) -> str:
    return str(row.get("label") or row.get("key") or row.get("signal_id") or "")


def check_plan(plan: dict[str, Any]) -> list[str]:
    """Problems that would make the cloud refuse this plan (empty when it is fine)."""
    problems: list[str] = []
    if not has_catalog(plan):
        problems.append("no channel list in the plan")
        return problems
    catalog: dict[str, tuple[bool, dict[str, set[str]]]] = {}
    for mod in _modules(plan):
        channels = {
            str(c.get("id")): set(c.get("classes") or [])
            for c in mod.get("channels") or []
            if isinstance(c, dict)
        }
        catalog[str(mod.get("key"))] = (bool(mod.get("fixed")), channels)
    seen: set[str] = set()
    for row in _rows(plan):
        module = row.get("module") if isinstance(row.get("module"), dict) else {}
        entry = catalog.get(str(module.get("key")))
        name = signal_name(row)
        if entry is None:
            problems.append(f"{name}: module {module.get('key')} is not in the plan")
            continue
        fixed, channels = entry
        if fixed:
            continue
        classes = channels.get(str(row.get("channel_id")))
        if classes is None:
            problems.append(f"{name}: channel {row.get('channel_id')} does not exist")
        elif row.get("cls") not in classes:
            problems.append(f"{name}: channel {row.get('channel_id')} can't carry {row.get('cls')}")
        pin = pin_of(row)
        if pin in seen:
            problems.append(f"{name}: channel {row.get('channel_id')} is used twice")
        seen.add(pin)
    return problems


def group_by_module(plan: dict[str, Any]) -> Iterable[tuple[str, list[dict[str, Any]]]]:
    """Wired rows per module label, in plan order (for lists and screens)."""
    labels = {str(m.get("key")): str(m.get("label") or m.get("key")) for m in _modules(plan)}
    groups: dict[str, list[dict[str, Any]]] = {}
    for row in _rows(plan):
        module = row.get("module") if isinstance(row.get("module"), dict) else {}
        key = str(module.get("key"))
        groups.setdefault(labels.get(key, key), []).append(row)
    return groups.items()
