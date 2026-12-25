"""Board drawings of the wiring screen: pin tables, what each pin connects to, and the drawing itself."""

from __future__ import annotations

import json
import types
import time
import unittest
from pathlib import Path
from typing import Any

from bioversee_pi import plan_edit
from bioversee_pi.i18n import t
from bioversee_pi.wizard import board_draw as bd
from tests import fake_ctk
from tests.plan_fixture import sample_plan

WEBSITE_PINOUTS = Path(__file__).resolve().parents[2] / "client-react-ts" / "src" / "lib" / "boardPinouts.json"


def tr(key: str, **kw: Any) -> str:
    return t(key, "en", **kw)


def draw(plan: dict[str, Any]) -> dict[str, list[str]]:
    """Module key -> every text drawn on its board, in drawing order."""
    boards = bd.plan_boards(plan)
    out: dict[str, list[str]] = {}
    for board in boards:
        painter = bd.SvgPainter()
        height = bd.draw_module(painter, board, tr=tr, modules=boards)
        assert height > 0
        out[board.key] = painter.texts
    return out


def after(texts: list[str], first: str) -> str:
    """The text drawn right after the last `first` (a pin label's second line; earlier hits are silkscreen)."""
    return texts[len(texts) - 1 - texts[::-1].index(first) + 1]


def pi_plan() -> dict[str, Any]:
    """Raspberry Pi with two MCP23017, one ADS1115 and a 1-Wire probe."""
    gpio = {"key": "gpio#1", "type": "gpio", "label": "Raspberry Pi 40-pin header", "address": None,
            "channels": [{"id": "GPIO17", "terminal": "GPIO17 (pin 11)", "classes": ["do", "di"]},
                         {"id": "GPIO18", "terminal": "GPIO18 (pin 12) PWM0", "classes": ["ao"]}]}
    mcp1 = {"key": "mcp23017#1", "type": "mcp23017", "label": "MCP23017 I/O expander #1", "address": "0x20",
            "channels": [{"id": f"GPA{i}", "terminal": f"GPA{i}", "classes": ["do", "di"]} for i in range(8)]}
    mcp2 = {**mcp1, "key": "mcp23017#2", "label": "MCP23017 I/O expander #2", "address": "0x21"}
    ads = {"key": "ads1115#1", "type": "ads1115", "label": "ADS1115 ADC #1", "address": "0x48",
           "channels": [{"id": f"A{i}", "terminal": f"A{i}", "classes": ["ai"]} for i in range(4)]}
    ow = {"key": "onewire#1", "type": "onewire", "label": "1-Wire bus (GPIO4)", "address": None,
          "channels": [{"id": "ow1", "terminal": "GPIO4 (pin 7) · 1-Wire probe 1", "classes": ["rtd"]}]}

    def row(sid: str, mod: dict[str, Any], ch: str, cls: str, label: str) -> dict[str, Any]:
        return {"signal_id": sid, "cls": cls, "channel_id": ch, "module": {"key": mod["key"], "type": mod["type"]},
                "tag": "BR-101", "label": label}

    return {
        "platform": "raspberry_pi",
        "modules": [gpio, mcp1, mcp2, ads, ow],
        "rows": [
            row("br:rotor", gpio, "GPIO18", "ao", "Stirrer speed"),
            row("br:run", gpio, "GPIO17", "do", "Run"),
            row("br:open", gpio, "GPIO17", "do", "Open"),  # two signals on one pin
            row("br:ph", ads, "A0", "ai", "pH"),
            row("br:temperature", ow, "ow1", "rtd", "Temperature"),
        ],
    }


class PinTableTest(unittest.TestCase):
    def test_the_pin_tables_match_the_website(self) -> None:
        if not WEBSITE_PINOUTS.exists():
            self.skipTest("website sources not next to the Pi app")
        mine = json.loads(bd.PINOUTS.read_text(encoding="utf-8"))
        theirs = json.loads(WEBSITE_PINOUTS.read_text(encoding="utf-8"))
        self.assertEqual(mine, theirs, "copy client-react-ts/src/lib/boardPinouts.json to bioversee_pi/wizard/")

    def test_the_pi_header_has_all_40_pins_in_place(self) -> None:
        pins = bd.board_spec("gpio")["pins"]
        self.assertEqual(sorted(p["n"] for p in pins), list(range(1, 41)))
        by_n = {p["n"]: p for p in pins}
        self.assertEqual((by_n[1]["side"], by_n[2]["side"], by_n[40]["row"]), ("L", "R", 19))
        self.assertEqual(by_n[11]["ch"], "GPIO17")
        self.assertEqual(by_n[3]["role"], "sda")
        self.assertEqual(by_n[7]["role"], "onewire")

    def test_revpi_pinouts_follow_kunbus(self) -> None:
        aio = {p["n"]: p for p in bd.board_spec("revpi_aio")["pins"]}
        self.assertEqual((aio[28]["ch"], aio[28]["part"]), ("AI1", "+"))
        self.assertEqual((aio[1]["ch"], aio[1]["part"]), ("AO1", "V+"))
        self.assertEqual((aio[14]["ch"], aio[20]["ch"]), ("RTD1", "RTD2"))
        do = {p["n"]: p for p in bd.board_spec("revpi_do")["pins"]}
        self.assertEqual((do[12]["role"], do[13]["ch"], do[28]["ch"]), ("unused", "O_15", "O_2"))
        di = {p["n"]: p for p in bd.board_spec("revpi_di")["pins"]}
        self.assertEqual((di[1]["ch"], di[16]["ch"], di[17]["role"]), ("I_1", "I_16", "unused"))
        # The DIO housing prints "O2 O1" above its plug and "I2 I1" below it.
        dio = {(p["row"], p["side"]): p for p in bd.board_spec("revpi_dio")["pins"]}
        self.assertEqual([dio[0, s]["ch"] for s in "LR"], ["O_2", "O_1"])
        self.assertEqual([dio[13, s]["ch"] for s in "LR"], ["I_2", "I_1"])
        mio = {p["n"]: p for p in bd.board_spec("revpi_mio")["pins"]}
        self.assertEqual((mio[1]["ch"], mio[15]["ch"], mio[28]["ch"], mio[3]["role"]), ("AI1", "AO1", "AO8", "gnd"))

    def test_every_revpi_plug_has_hole_28_top_left(self) -> None:
        for kind in ("dio", "di", "do", "aio", "mio"):
            for p in bd.board_spec(f"revpi_{kind}")["pins"]:
                self.assertEqual(p["n"], 28 - 2 * p["row"] - (p["side"] == "R"), kind)


class CaptionTest(unittest.TestCase):
    def test_expanders_name_the_pi_pins_and_their_address_wiring(self) -> None:
        texts = draw(pi_plan())
        mcp2 = texts["mcp23017#2"]
        self.assertEqual(after(mcp2, "9 · VDD"), "Pi pin 1 · 3V3")
        self.assertEqual(after(mcp2, "13 · SDA"), "Pi pin 3 · GPIO2 · SDA")
        self.assertEqual(after(mcp2, "15 · A0"), "to 3V3 → address 0x21")  # second chip: A0 high
        self.assertEqual(after(mcp2, "16 · A1"), "to GND → address 0x21")
        self.assertEqual(after(mcp2, "18 · RESET"), "to 3V3")
        self.assertEqual(after(texts["ads1115#1"], "ADDR"), "to GND → address 0x48")

    def test_the_header_shows_the_buses_and_the_signals(self) -> None:
        header = draw(pi_plan())["gpio#1"]
        self.assertEqual(after(header, "3 · GPIO2 SDA"), "I²C → 3 boards")
        self.assertEqual(after(header, "7 · GPIO4 1-Wire"), "1-Wire → 1 probe")
        self.assertEqual(after(header, "12 · GPIO18 PWM0"), "BR-101 Stirrer speed")
        self.assertEqual(after(header, "11 · GPIO17"), "2 signals")
        self.assertEqual(after(header, "22 · GPIO25"), "not used")  # not a plan channel here

    def test_revpi_modules_show_signals_and_extra_leads(self) -> None:
        texts = draw(sample_plan())
        dio = texts["revpi_dio#1"]
        self.assertEqual(after(dio, "27 · O 1"), "BR-101 Warm water pump")
        self.assertIn("X2 · 24V / 0V / 0V / 24V", dio)
        self.assertIn("X4 · 24V / 0V / – / FE", dio)
        aio = texts["revpi_aio#1"]
        self.assertEqual(after(aio, "26 · AI1 shunt"), "for mA: bridge to pin 28")
        self.assertEqual(after(aio, "16 · RTD1 + (I)"), "4-wire RTD only")


class SheetBoardsTest(unittest.TestCase):
    def setUp(self) -> None:
        from bioversee_pi.wizard.plan_sheet import PlanSheet

        self.root = fake_ctk.Root()
        self.app = types.SimpleNamespace(
            ctk=fake_ctk, root=self.root, _tr=tr, _dismiss_sheet=lambda: None
        )
        self.frame = fake_ctk.Widget(self.root)
        self.plan = sample_plan(revision=4)

        async def load() -> dict[str, Any]:
            return self.plan

        async def save(plan: dict[str, Any], base: int) -> dict[str, Any]:  # pragma: no cover
            return plan

        self.sheet = PlanSheet(self.app, self.frame, load=load, save=save, poll_ms=60_000)
        end = time.monotonic() + 5
        while self.sheet.base is None and time.monotonic() < end:
            self.root.update()
            time.sleep(0.005)

    def tearDown(self) -> None:
        self.sheet._closed = True  # noqa: SLF001

    def canvases(self) -> list[Any]:
        return fake_ctk.find(self.frame, lambda w: isinstance(w, fake_ctk.CTkCanvas))

    def test_every_module_is_drawn(self) -> None:
        self.assertIn("Channels on the controller", fake_ctk.texts(self.frame))
        self.assertEqual(len(self.canvases()), 2)  # DIO + AIO
        self.assertIn("BR-101 Warm water pump", self.canvases()[0].drawn_texts)

    def test_a_move_redraws_the_board(self) -> None:
        self.sheet._on_pick("br:warmPump", "revpi_dio#1|O_9")  # noqa: SLF001
        self.root.update()
        dio = self.canvases()[0].drawn_texts
        self.assertEqual(after(dio, "19 · O 9"), "BR-101 Warm water pump")
        self.assertEqual(after(dio, "27 · O 1"), "free")
        self.assertEqual(plan_edit.find_row(self.sheet.draft, "br:warmPump")["channel_id"], "O_9")


if __name__ == "__main__":
    unittest.main()
