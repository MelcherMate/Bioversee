"""Draws the controller boards of a wiring plan: the Raspberry Pi 40-pin
header, the I²C breakouts, the MCP23017 chip, 1-Wire probes and the RevPi
DIN-rail modules, with every wired channel and where the power, ground, bus
and address pins connect.

It is the desktop twin of the website's board drawings
(client-react-ts/src/components/WiringPlan/BoardDrawings.tsx). Both read the
same pin tables (board_pinouts.json; a test checks the two copies match).

Drawing goes through a small painter interface, so the same code draws on a
Tk canvas in the app and into SVG for previews and tests.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Protocol

W = 460
CX = W / 2

CLASS_COLOR = {
    "do": "#0ea5e9",
    "di": "#8b5cf6",
    "ao": "#f59e0b",
    "ai": "#22c55e",
    "rtd": "#ef4444",
}
ROLE_COLOR = {
    "3v3": "#f97316",
    "5v": "#dc2626",
    "gnd": "#475569",
    "sda": "#0d9488",
    "scl": "#0891b2",
    "onewire": "#eab308",
}
TEXT = "#1A2B28"
MUTED = "#5C6F6A"
FAINT = "#94A3A0"
DANGER = "#B42318"
CARD = "#FFFFFF"

PI_BUS = {
    "i2c3v3": (1, "3V3"),
    "i2cGnd": (6, "GND"),
    "sda": (3, "GPIO2 · SDA"),
    "scl": (5, "GPIO3 · SCL"),
    "ow3v3": (17, "3V3"),
    "owData": (7, "GPIO4"),
    "owGnd": (9, "GND"),
}
I2C_TYPES = ("mcp23017", "ads1115", "mcp4728")
ADS_ADDR_PIN = ("GND", "VDD", "SDA", "SCL")
PINOUTS = Path(__file__).with_name("board_pinouts.json")


@lru_cache(maxsize=1)
def _boards() -> dict[str, dict[str, Any]]:
    data = json.loads(PINOUTS.read_text(encoding="utf-8"))
    return data.get("boards", {})


def board_spec(module_type: str) -> dict[str, Any] | None:
    return _boards().get(module_type)


def module_index(key: str) -> int:
    try:
        n = int(str(key).split("#")[1])
    except (IndexError, ValueError):
        return 1
    return n if n > 0 else 1


# --- what the pins connect to (mirrors client-react-ts/src/lib/boardLayout.ts)


Caption = tuple[str, dict[str, Any]]


def _addr_high(index: int, bit: int) -> bool:
    return ((index - 1) >> bit) & 1 == 1


def pin_caption(
    module_type: str,
    module_key: str,
    address: str | None,
    pin: dict[str, Any],
    modules: list[dict[str, Any]],
    probes: int,
) -> Caption | None:
    spec = board_spec(module_type)
    if not spec:
        return None
    if spec["style"] == "pi_header":
        return _pi_caption(pin, modules, probes)
    if spec["style"] == "revpi":
        return _revpi_caption(pin)
    index = module_index(module_key)
    role = pin.get("role")
    if role == "3v3":
        return "toPi", {"pin": PI_BUS["i2c3v3"][0], "name": PI_BUS["i2c3v3"][1]}
    if role == "gnd":
        return "toPi", {"pin": PI_BUS["i2cGnd"][0], "name": PI_BUS["i2cGnd"][1]}
    if role == "sda":
        return "toPi", {"pin": PI_BUS["sda"][0], "name": PI_BUS["sda"][1]}
    if role == "scl":
        return "toPi", {"pin": PI_BUS["scl"][0], "name": PI_BUS["scl"][1]}
    if role == "addr":
        if module_type == "ads1115":
            to = ADS_ADDR_PIN[(index - 1) % 4]
        else:
            to = "3V3" if _addr_high(index, int(pin.get("bit") or 0)) else "GND"
        return "addrTo", {"to": to, "addr": address or ""}
    if role == "reset":
        return "toRail", {"rail": "3V3"}
    if role == "ldac":
        return "toRail", {"rail": "GND"}
    if role == "nc":
        return "nc", {}
    return None


def pin_wire_color(module_type: str, module_key: str, pin: dict[str, Any]) -> str | None:
    role = pin.get("role")
    index = module_index(module_key)
    if role == "addr":
        if module_type == "ads1115":
            to = ADS_ADDR_PIN[(index - 1) % 4]
            return {"VDD": ROLE_COLOR["3v3"], "SDA": ROLE_COLOR["sda"], "SCL": ROLE_COLOR["scl"]}.get(
                to, ROLE_COLOR["gnd"]
            )
        return ROLE_COLOR["3v3"] if _addr_high(index, int(pin.get("bit") or 0)) else ROLE_COLOR["gnd"]
    if role == "reset":
        return ROLE_COLOR["3v3"]
    if role == "ldac":
        return ROLE_COLOR["gnd"]
    return ROLE_COLOR.get(str(role))


def _i2c(modules: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [m for m in modules if m.get("type") in I2C_TYPES]


def _list_label(mods: list[dict[str, Any]]) -> str:
    label = str(mods[0].get("label") or "")
    for word in (" I/O expander", " ADC", " DAC"):
        label = label.replace(word, "")
    return label


def _bus(key: str, mods: list[dict[str, Any]]) -> Caption:
    if len(mods) == 1:
        return key, {"list": _list_label(mods)}
    return f"{key}Many", {"count": len(mods)}


def _pi_caption(pin: dict[str, Any], modules: list[dict[str, Any]], probes: int) -> Caption | None:
    i2c = _i2c(modules)
    ow = any(m.get("type") == "onewire" for m in modules)
    n = pin.get("n") or 0
    if n in (PI_BUS["sda"][0], PI_BUS["scl"][0]) and i2c:
        return _bus("busI2c", i2c)
    if n == PI_BUS["i2c3v3"][0] and i2c:
        return _bus("bus3v3", i2c)
    if n == PI_BUS["i2cGnd"][0] and i2c:
        return _bus("busGnd", i2c)
    if ow and n in (PI_BUS["owData"][0], PI_BUS["ow3v3"][0], PI_BUS["owGnd"][0]):
        return ("bus1w_one" if probes == 1 else "bus1w_other"), {"count": probes}
    role = pin.get("role")
    return {
        "3v3": ("power3v3", {}),
        "5v": ("power5v", {}),
        "gnd": ("ground", {}),
        "reserved": ("reserved", {}),
        "sda": ("unused", {}),
        "scl": ("unused", {}),
        "onewire": ("unused", {}),
        "spare": ("unused", {}),
        "channel": ("unused", {}),
    }.get(str(role))


def pi_pin_in_use(pin: dict[str, Any], modules: list[dict[str, Any]]) -> bool:
    n = pin.get("n") or 0
    if _i2c(modules) and n in (PI_BUS["sda"][0], PI_BUS["scl"][0], PI_BUS["i2c3v3"][0], PI_BUS["i2cGnd"][0]):
        return True
    ow = any(m.get("type") == "onewire" for m in modules)
    return ow and n in (PI_BUS["owData"][0], PI_BUS["ow3v3"][0], PI_BUS["owGnd"][0])


def _revpi_caption(pin: dict[str, Any]) -> Caption | None:
    role = pin.get("role")
    if role == "unused":
        return "unusedPin", {}
    if role == "gnd":
        return "ground", {}
    if role != "channel" or pin.get("main") is not False:
        return None
    part = pin.get("part")
    if part == "shunt":
        aio = board_spec("revpi_aio") or {"pins": []}
        plus = next((p.get("n") for p in aio["pins"] if p.get("ch") == pin.get("ch") and p.get("part") == "+"), "")
        return "aioShunt", {"pin": plus}
    return {
        "-I": ("rtd34", {}),
        "+I": ("rtd4", {}),
        "I+": ("aoCurrent", {}),
        "-": ("common", {}),
    }.get(str(part))


# --- painter -----------------------------------------------------------------


class Painter(Protocol):
    def rect(self, x: float, y: float, w: float, h: float, *, fill: str | None = None,
             outline: str | None = None, width: float = 1.0, dash: bool = False) -> None: ...

    def circle(self, cx: float, cy: float, r: float, *, fill: str | None = None,
               outline: str | None = None, width: float = 1.0) -> None: ...

    def line(self, points: list[float], *, color: str, width: float = 1.0) -> None: ...

    def text(self, x: float, y: float, text: str, *, anchor: str = "w", size: float = 10.0,
             bold: bool = False, mono: bool = False, color: str = TEXT, angle: float = 0.0) -> None: ...


@dataclass
class Channel:
    """One plan channel with the signals on it."""

    id: str
    terminal: str
    cls: str
    signals: list[str] = field(default_factory=list)

    @property
    def used(self) -> bool:
        return bool(self.signals)

    @property
    def clash(self) -> bool:
        return len(self.signals) > 1


@dataclass
class BoardModule:
    key: str
    type: str
    label: str
    address: str | None
    channels: dict[str, Channel]


def plan_boards(plan: dict[str, Any]) -> list[BoardModule]:
    """The plan's modules with the signals wired to each channel."""
    by_pin: dict[str, list[dict[str, Any]]] = {}
    for row in plan.get("rows") or []:
        if not isinstance(row, dict):
            continue
        module = row.get("module") if isinstance(row.get("module"), dict) else {}
        by_pin.setdefault(f"{module.get('key', '')}|{row.get('channel_id', '')}", []).append(row)
    out: list[BoardModule] = []
    for mod in plan.get("modules") or []:
        if not isinstance(mod, dict) or not mod.get("key"):
            continue
        channels: dict[str, Channel] = {}
        for ch in mod.get("channels") or []:
            if not isinstance(ch, dict) or not ch.get("id"):
                continue
            rows = by_pin.get(f"{mod['key']}|{ch['id']}", [])
            classes = ch.get("classes") or ["do"]
            cls = str(rows[0].get("cls") if rows else classes[0])
            channels[str(ch["id"])] = Channel(
                id=str(ch["id"]),
                terminal=str(ch.get("terminal") or ch["id"]),
                cls=cls,
                signals=[_signal_name(r) for r in rows],
            )
        out.append(
            BoardModule(
                key=str(mod["key"]),
                type=str(mod.get("type") or str(mod["key"]).split("#")[0]),
                label=str(mod.get("label") or mod["key"]),
                address=mod.get("address") or None,
                channels=channels,
            )
        )
    return out


def _signal_name(row: dict[str, Any]) -> str:
    tag = str(row.get("tag") or "").strip()
    label = str(row.get("label") or row.get("key") or row.get("signal_id") or "").strip()
    return f"{tag} {label}".strip()


def _clip(text: str, n: int) -> str:
    return text if len(text) <= n else text[: n - 1] + "…"


Tr = Callable[..., str]


@dataclass
class _Ctx:
    tr: Tr
    modules: list[dict[str, Any]]
    probes: int

    def caption(self, mod: BoardModule, pin: dict[str, Any]) -> str:
        c = pin_caption(mod.type, mod.key, mod.address, pin, self.modules, self.probes)
        if not c:
            return ""
        key, params = c
        return self.tr(f"pw_board_{key}", **params)

    def line2(self, ch: Channel) -> str:
        if ch.clash:
            return self.tr("pw_board_signals", count=len(ch.signals))
        if ch.used:
            return ch.signals[0]
        return self.tr("pw_board_free")


def _label(p: Painter, x: float, y: float, anchor: str, line1: str, line2: str, tone: str,
           cls_color: str | None = None, max_chars: int = 26) -> None:
    c1 = {"muted": FAINT, "bus": TEXT}.get(tone, TEXT)
    c2 = {"signal": cls_color or TEXT, "clash": DANGER, "muted": FAINT}.get(tone, MUTED)
    p.text(x, y - 5, _clip(line1, max_chars), anchor=anchor, size=9.5, bold=tone == "signal", mono=True, color=c1)
    if line2:
        p.text(x, y + 7, _clip(line2, max_chars), anchor=anchor, size=9, bold=tone in ("signal", "clash"), color=c2)


def _tone(ch: Channel) -> str:
    return "clash" if ch.clash else "signal" if ch.used else "normal"


def _wire_color(ch: Channel) -> str:
    return DANGER if ch.clash else CLASS_COLOR.get(ch.cls, "#0ea5e9")


def _draw_pi(p: Painter, ctx: _Ctx, mod: BoardModule, spec: dict[str, Any]) -> float:
    row_h, top = 26, 58
    pcb_x, pcb_w = CX - 52, 104
    pcb_h = top + (spec["rows"] - 1) * row_h + 52
    p.rect(pcb_x, 8, pcb_w, pcb_h, fill=spec.get("board", "#1f7a4d"), outline="#14532d", width=2)
    p.circle(CX - 30, 26, 7.5, fill=CARD, outline="#d4a017", width=3)
    p.text(CX + 14, 26, "J8", anchor="center", size=8, bold=True, mono=True, color="#e5f5ea")
    p.text(CX - 30, top - 18, "1", anchor="center", size=8, bold=True, mono=True, color="#e5f5ea")
    p.text(CX + 30, top - 18, "2", anchor="center", size=8, bold=True, mono=True, color="#e5f5ea")
    p.text(CX, pcb_h - 6, "GPIO", anchor="center", size=8, bold=True, mono=True, color="#e5f5ea")
    p.rect(CX - 22, top - 13, 44, (spec["rows"] - 1) * row_h + 26, fill="#111418")
    gap = 14
    for pin in spec["pins"]:
        y = top + pin["row"] * row_h
        left = pin["side"] == "L"
        px = CX - 11 if left else CX + 11
        lx = pcb_x - gap if left else pcb_x + pcb_w + gap
        anchor = "e" if left else "w"
        line1 = f"{pin['n']} · {pin['name']}" + (f" {pin['alt']}" if pin.get("alt") else "")
        p.rect(px - 4, y - 4, 8, 8, fill="#e5b93a", outline="#8a6a10")
        wire_x2 = lx + 4 if left else lx - 4
        wire_x1 = px - 7 if left else px + 7
        ch = mod.channels.get(str(pin.get("ch"))) if pin.get("role") == "channel" else None
        if ch is not None:
            if ch.used:
                color = _wire_color(ch)
                p.line([wire_x1, y, wire_x2, y], color=color, width=3)
                p.rect(px - 6, y - 7, 12, 14, fill=color, outline="#0b0f17")
            _label(p, lx, y, anchor, line1, ctx.line2(ch), _tone(ch), CLASS_COLOR.get(ch.cls))
            continue
        in_use = pi_pin_in_use(pin, ctx.modules)
        color = ROLE_COLOR.get("onewire" if pin.get("n") == PI_BUS["owData"][0] else str(pin.get("role")))
        if in_use and color:
            p.line([wire_x1, y, wire_x2, y], color=color, width=3)
            p.rect(px - 6, y - 7, 12, 14, fill=color, outline="#0b0f17")
        _label(p, lx, y, anchor, line1, ctx.caption(mod, pin), "bus" if in_use else "muted")
    return pcb_h + 16


def _terminal(p: Painter, x: float, y: float, w: float, poles: int, label: str) -> None:
    p.rect(x, y, w, 24, fill="#2f7d3b", outline="#1d4d25")
    step = w / max(1, poles)
    for i in range(poles):
        cx = x + step * (i + 0.5)
        p.circle(cx, y + 9, 4.2, fill="#cbd5e1", outline="#475569")
        p.line([cx - 3, y + 9, cx + 3, y + 9], color="#475569", width=1.4)
        p.rect(cx - 3, y + 16, 6, 5, fill="#0f172a")
    p.text(x - 6, y + 12, label, anchor="e", size=8, bold=True, mono=True, color="#4b5563")


def _draw_revpi(p: Painter, ctx: _Ctx, mod: BoardModule, spec: dict[str, Any]) -> float:
    row_h = 26
    hx, hw = CX - 50, 100
    numbers = spec.get("pin_numbers") is not False
    top = spec.get("top")
    x2_channels = (top or {}).get("channels") or []
    y = 20.0
    top_block = y if top and not x2_channels else None
    y += 34 if top_block is not None else 8
    model_y = y + 10
    y += 20
    led_y = y + 6
    y += 20
    x2_top = y + 8 if x2_channels else None
    if x2_top is not None:
        y += 8 + len(x2_channels) * row_h + 10
    plug_top = y + 8
    plug_h = spec["rows"] * row_h + 6
    y = plug_top + plug_h + 10
    bottom = spec.get("bottom")
    bottom_block = y if bottom else None
    if bottom_block is not None:
        y += 34
    housing_h = y - 6
    p.rect(hx, 8, hw, housing_h, fill="#dfe3e6", outline="#8b949e", width=1.5)
    for i in range(4):
        p.rect(hx + 8, 14 + i * 4, hw - 16, 1.6, fill="#aab3bb")
    p.rect(hx + 14, 6, 22, 6, fill="#1f2937")
    p.rect(hx + hw - 36, 6, 22, 6, fill="#1f2937")
    lx_l, lx_r = hx - 14, hx + hw + 14

    def terminal_label(block_y: float, term: dict[str, Any]) -> None:
        line1 = f"{term['id']} · {' / '.join(term.get('pins') or [])}"
        _label(p, lx_r, block_y + 12, "w", line1, ctx.tr(f"pw_board_{term['note']}"), "muted", max_chars=36)

    if top_block is not None and top:
        _terminal(p, hx + 10, top_block, hw - 20, len(top.get("pins") or []) or 4, top["id"])
        terminal_label(top_block, top)
    p.text(CX, model_y, str(spec.get("model") or ""), anchor="center", size=9, bold=True, color="#374151")
    leds = spec.get("leds") or []
    for i, led in enumerate(leds):
        lx = CX - (len(leds) - 1) * 26 / 2 + i * 26
        p.circle(lx, led_y, 3, fill="#22c55e" if led == "POWER" else "#9ca3af", outline="#4b5563")
        p.text(lx, led_y + 10, led, anchor="center", size=5.5, bold=True, color="#4b5563")

    def pin_row(pin: dict[str, Any], row_y: float, px: float, left: bool) -> None:
        lx = lx_l if left else lx_r
        anchor = "e" if left else "w"
        line1 = f"{pin['n']} · {pin['name']}" if numbers and pin.get("n") else str(pin["name"])
        p.rect(px - 6, row_y - 6, 12, 12, fill="#e5e7eb")
        p.circle(px, row_y, 3.2, fill="#111827")
        p.rect(px - 13 if left else px + 9, row_y - 3, 4, 6, fill="#f97316")
        ch = mod.channels.get(str(pin.get("ch"))) if pin.get("role") == "channel" else None
        if ch is not None:
            if ch.used:
                color = _wire_color(ch)
                p.line([px - 6 if left else px + 6, row_y, lx + 4 if left else lx - 4, row_y], color=color,
                       width=3 if pin.get("main") is not False else 2)
                p.rect(px - 5, row_y - 5, 10, 10, fill=color, outline="#0b0f17")
            if pin.get("main") is False:
                _label(p, lx, row_y, anchor, line1, ctx.caption(mod, pin), "muted")
            else:
                _label(p, lx, row_y, anchor, line1, ctx.line2(ch), _tone(ch), CLASS_COLOR.get(ch.cls))
            return
        _label(p, lx, row_y, anchor, line1, ctx.caption(mod, pin), "muted")

    if x2_top is not None:
        p.rect(CX - 18, x2_top - 4, 36, len(x2_channels) * row_h, fill="#2f7d3b", outline="#1d4d25")
        p.text(hx + 6, x2_top + 6, "X2", anchor="w", size=8, bold=True, mono=True, color="#4b5563")
        for i, pin in enumerate(x2_channels):
            pin_row(pin, x2_top + 9 + i * row_h, CX + 6, False)
    p.rect(CX - 30, plug_top, 60, plug_h, fill="#3b4249", outline="#1f2428")
    for pin in spec["pins"]:
        left = pin["side"] == "L"
        pin_row(pin, plug_top + 15 + pin["row"] * row_h, CX - 13 if left else CX + 13, left)
    if bottom_block is not None and bottom:
        _terminal(p, hx + 10, bottom_block, hw - 20, len(bottom.get("pins") or []), bottom["id"])
        terminal_label(bottom_block, bottom)
    return housing_h + 18


def _draw_breakout(p: Painter, ctx: _Ctx, mod: BoardModule, spec: dict[str, Any]) -> float:
    row_h, top = 24, 26
    pcb_x, pcb_w = 20, 150
    pcb_h = (spec["rows"] - 1) * row_h + 36
    pad_x = pcb_x + pcb_w - 12
    lx = pcb_x + pcb_w + 22
    chip_y = 8 + pcb_h / 2 - 22
    p.rect(pcb_x, 8, pcb_w, pcb_h, fill=spec.get("board", "#1d4ed8"), outline="#0b1220", width=2)
    p.circle(pcb_x + 14, 22, 6, fill=CARD, outline="#d4a017", width=2.5)
    p.circle(pcb_x + 14, 8 + pcb_h - 14, 6, fill=CARD, outline="#d4a017", width=2.5)
    p.rect(pcb_x + 34, chip_y, 44, 44, fill="#15171b")
    p.text(pcb_x + 56, chip_y + 56, str(spec.get("chip") or ""), anchor="center", size=8, bold=True, mono=True,
           color="#e5e7eb")
    p.rect(pad_x - 8, top - 11, 16, (spec["rows"] - 1) * row_h + 22, fill="#111418")
    for pin in spec["pins"]:
        y = top + pin["row"] * row_h
        p.circle(pad_x, y, 5.5, fill="#e5b93a", outline="#8a6a10")
        p.circle(pad_x, y, 2, fill="#3f2d06")
        p.text(pad_x - 12, y, str(pin["name"]), anchor="e", size=8, bold=True, mono=True, color="#e5e7eb")
        ch = mod.channels.get(str(pin.get("ch"))) if pin.get("role") == "channel" else None
        if ch is not None:
            if ch.used:
                color = _wire_color(ch)
                p.line([pad_x + 6, y, lx - 4, y], color=color, width=3)
                p.rect(pad_x - 5, y - 6, 10, 12, fill=color, outline="#0b0f17")
            _label(p, lx, y, "w", str(pin["name"]), ctx.line2(ch), _tone(ch), CLASS_COLOR.get(ch.cls), 34)
            continue
        color = pin_wire_color(mod.type, mod.key, pin)
        if color:
            p.line([pad_x + 6, y, lx - 4, y], color=color, width=3)
            p.rect(pad_x - 5, y - 6, 10, 12, fill=color, outline="#0b0f17")
        _label(p, lx, y, "w", str(pin["name"]), ctx.caption(mod, pin), "bus" if color else "muted", max_chars=34)
    return pcb_h + 22


def _draw_dip(p: Painter, ctx: _Ctx, mod: BoardModule, spec: dict[str, Any]) -> float:
    row_h, top = 24, 30
    body_x, body_w = CX - 36, 72
    body_h = (spec["rows"] - 1) * row_h + 30
    for pin in spec["pins"]:
        y = top + pin["row"] * row_h
        leg_x = body_x - 12 if pin["side"] == "L" else body_x + body_w
        p.rect(leg_x, y - 3.5, 12, 7, fill="#c7ccd1", outline="#7b838b")
    p.rect(body_x, top - 15, body_w, body_h, fill="#1d2025", outline="#0b0d10")
    p.circle(CX, top - 10, 5, fill="#0b0d10")
    p.circle(body_x + 9, top - 4, 2.4, fill="#3a3f46")
    p.text(CX + 4, top - 15 + body_h / 2, str(spec.get("chip") or ""), anchor="center", size=10, bold=True,
           mono=True, color="#9ca3af", angle=-90)
    for pin in spec["pins"]:
        y = top + pin["row"] * row_h
        left = pin["side"] == "L"
        tip_x = body_x - 12 if left else body_x + body_w + 12
        lx = body_x - 26 if left else body_x + body_w + 26
        anchor = "e" if left else "w"
        p.text(body_x + 5 if left else body_x + body_w - 5, y, str(pin["name"]), anchor="w" if left else "e",
               size=6.5, mono=True, color="#6b7280")
        line1 = f"{pin['n']} · {pin['name']}"
        ch = mod.channels.get(str(pin.get("ch"))) if pin.get("role") == "channel" else None
        if ch is not None:
            if ch.used:
                color = _wire_color(ch)
                p.line([tip_x, y, lx + 4 if left else lx - 4, y], color=color, width=3)
                p.rect(tip_x - 2 if left else tip_x - 8, y - 4.5, 10, 9, fill=color, outline="#0b0f17")
            _label(p, lx, y, anchor, line1, ctx.line2(ch), _tone(ch), CLASS_COLOR.get(ch.cls), 22)
            continue
        color = pin_wire_color(mod.type, mod.key, pin)
        if color:
            p.line([tip_x, y, lx + 4 if left else lx - 4, y], color=color, width=3)
        _label(p, lx, y, anchor, line1, ctx.caption(mod, pin), "bus" if color else "muted", max_chars=22)
    return body_h + 34


def _draw_probes(p: Painter, ctx: _Ctx, mod: BoardModule) -> float:
    x0 = 214
    probes = list(mod.channels.values())
    col_w = min(84.0, (W - x0 - 4) / max(1, len(probes)))
    rail_end = x0 + max(0, len(probes) - 1) * col_w + 16
    max_chars = max(6, int(col_w / 6.6))
    rails = [
        (30, ROLE_COLOR["3v3"], PI_BUS["ow3v3"]),
        (50, ROLE_COLOR["onewire"], PI_BUS["owData"]),
        (70, ROLE_COLOR["gnd"], PI_BUS["owGnd"]),
    ]
    for y, color, (pin, name) in rails:
        p.line([150, y, rail_end, y], color=color, width=3)
        p.text(144, y, ctx.tr("pw_board_toPi", pin=pin, name=name), anchor="e", size=9.5, bold=True, mono=True)
    p.line([170, 30, 170, 50], color="#94a3b8", width=1.5)
    p.rect(165, 33, 10, 14, fill="#e8d3a6", outline="#a1865a")
    for i, c in enumerate(("#eab308", "#7c3aed", "#dc2626", "#ca8a04")):
        p.rect(165, 35 + i * 3, 10, 1.6, fill=c)
    p.text(144, 90, ctx.tr("pw_board_pullup"), anchor="e", size=9, color=FAINT)
    for i, ch in enumerate(probes):
        x = x0 + i * col_w
        join = 102
        cable = join + 24
        for rail, dx, c in ((30, -6, "#dc2626"), (50, 0, "#eab308"), (70, 6, "#111827")):
            p.circle(x + dx, rail, 2.6, fill=c)
            p.line([x + dx, rail, x + dx, join, x, join + 12], color=c, width=2.2)
        p.line([x, join + 12, x, cable + 10], color="#1f2937", width=5)
        p.rect(x - 6, cable + 8, 12, 10, fill="#374151")
        p.rect(x - 5, cable + 17, 10, 40, fill="#cbd5e1", outline="#64748b")
        p.text(x, cable + 68, ch.id, anchor="center", size=9.5, bold=True, mono=True)
        color = DANGER if ch.clash else CLASS_COLOR.get(ch.cls) if ch.used else FAINT
        p.text(x, cable + 80, _clip(ctx.line2(ch), max_chars), anchor="center", size=9, bold=ch.used, color=color)
    return 208


def draw_module(p: Painter, mod: BoardModule, *, tr: Tr, modules: list[BoardModule]) -> float:
    """Draw one module at the painter's origin; returns the height used."""
    spec = board_spec(mod.type)
    if not spec:
        return 0.0
    refs = [{"key": m.key, "type": m.type, "label": m.label} for m in modules]
    probes = sum(len(m.channels) for m in modules if m.type == "onewire")
    ctx = _Ctx(tr=tr, modules=refs, probes=probes)
    style = spec["style"]
    if style == "pi_header":
        return _draw_pi(p, ctx, mod, spec)
    if style == "revpi":
        return _draw_revpi(p, ctx, mod, spec)
    if style == "breakout":
        return _draw_breakout(p, ctx, mod, spec)
    if style == "dip":
        return _draw_dip(p, ctx, mod, spec)
    if style == "probe":
        return _draw_probes(p, ctx, mod)
    return 0.0


def measure_module(mod: BoardModule, *, tr: Tr, modules: list[BoardModule]) -> float:
    return draw_module(NullPainter(), mod, tr=tr, modules=modules)


# --- painters ------------------------------------------------------------------


class NullPainter:
    """Draws nothing; used to measure a board before creating its canvas."""

    def rect(self, *a: Any, **k: Any) -> None:
        return None

    def circle(self, *a: Any, **k: Any) -> None:
        return None

    def line(self, *a: Any, **k: Any) -> None:
        return None

    def text(self, *a: Any, **k: Any) -> None:
        return None


_TK_ANCHOR = {"w": "w", "e": "e", "center": "center"}


class TkPainter:
    """Draws on a tkinter Canvas, scaled by `scale`."""

    def __init__(self, canvas: Any, scale: float = 1.0) -> None:
        self.c = canvas
        self.s = scale

    def _xy(self, *vals: float) -> list[float]:
        return [v * self.s for v in vals]

    def rect(self, x: float, y: float, w: float, h: float, *, fill: str | None = None,
             outline: str | None = None, width: float = 1.0, dash: bool = False) -> None:
        self.c.create_rectangle(*self._xy(x, y, x + w, y + h), fill=fill or "", outline=outline or "",
                                width=width if outline else 0, dash=(4, 3) if dash else None)

    def circle(self, cx: float, cy: float, r: float, *, fill: str | None = None,
               outline: str | None = None, width: float = 1.0) -> None:
        self.c.create_oval(*self._xy(cx - r, cy - r, cx + r, cy + r), fill=fill or "", outline=outline or "",
                           width=width if outline else 0)

    def line(self, points: list[float], *, color: str, width: float = 1.0) -> None:
        self.c.create_line(*self._xy(*points), fill=color, width=max(1, width * self.s), capstyle="round",
                           joinstyle="round")

    def text(self, x: float, y: float, text: str, *, anchor: str = "w", size: float = 10.0,
             bold: bool = False, mono: bool = False, color: str = TEXT, angle: float = 0.0) -> None:
        family = "DejaVu Sans Mono" if mono else "DejaVu Sans"
        font = (family, max(6, round(size * self.s)), "bold" if bold else "normal")
        self.c.create_text(*self._xy(x, y), text=text, anchor=_TK_ANCHOR.get(anchor, "w"), font=font,
                           fill=color, angle=-angle)


_DASH = ' stroke-dasharray="4 3"'


class SvgPainter:
    """Collects SVG elements; for previews and tests."""

    def __init__(self) -> None:
        self.items: list[str] = []
        self.texts: list[str] = []

    @staticmethod
    def _esc(s: str) -> str:
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    def rect(self, x: float, y: float, w: float, h: float, *, fill: str | None = None,
             outline: str | None = None, width: float = 1.0, dash: bool = False) -> None:
        self.items.append(
            f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="2" fill="{fill or "none"}" '
            f'stroke="{outline or "none"}" stroke-width="{width}"{_DASH if dash else ""}/>'
        )

    def circle(self, cx: float, cy: float, r: float, *, fill: str | None = None,
               outline: str | None = None, width: float = 1.0) -> None:
        self.items.append(
            f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r}" fill="{fill or "none"}" stroke="{outline or "none"}" '
            f'stroke-width="{width}"/>'
        )

    def line(self, points: list[float], *, color: str, width: float = 1.0) -> None:
        pts = " ".join(f"{points[i]:.1f},{points[i + 1]:.1f}" for i in range(0, len(points), 2))
        self.items.append(
            f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round" '
            f'stroke-linejoin="round"/>'
        )

    def text(self, x: float, y: float, text: str, *, anchor: str = "w", size: float = 10.0,
             bold: bool = False, mono: bool = False, color: str = TEXT, angle: float = 0.0) -> None:
        self.texts.append(text)
        a = {"w": "start", "e": "end", "center": "middle"}.get(anchor, "start")
        fam = "ui-monospace,Menlo,monospace" if mono else "Inter,system-ui,sans-serif"
        rot = f' transform="rotate({angle:.0f} {x:.1f} {y:.1f})"' if angle else ""
        self.items.append(
            f'<text x="{x:.1f}" y="{y:.1f}" dominant-baseline="central" text-anchor="{a}" font-size="{size}" '
            f'font-family="{fam}" font-weight="{700 if bold else 400}" fill="{color}"{rot}>{self._esc(text)}</text>'
        )

    def svg(self, height: float) -> str:
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{height:.0f}" '
            f'viewBox="0 0 {W} {height:.0f}">' + "".join(self.items) + "</svg>"
        )
