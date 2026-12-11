"""The desktop plant-wiring screen, driven in a real Tk window (skipped without a display)."""

from __future__ import annotations

import copy
import os
import time
import unittest
from typing import Any

from bioversee_pi import plan_edit
from bioversee_pi.devices import PlanConflict
from bioversee_pi.i18n import t

from tests.plan_fixture import sample_plan

try:
    import customtkinter as ctk
except ImportError:  # pragma: no cover
    ctk = None


class FakeCloud:
    def __init__(self, plan: dict[str, Any] | None) -> None:
        self.plan = plan
        self.saves: list[tuple[dict[str, Any], int]] = []

    async def load(self) -> dict[str, Any] | None:
        return copy.deepcopy(self.plan)

    async def save(self, plan: dict[str, Any], base: int) -> dict[str, Any]:
        self.saves.append((copy.deepcopy(plan), base))
        if base != plan_edit.revision(self.plan):
            raise PlanConflict(copy.deepcopy(self.plan))
        self.plan = {**plan, "revision": base + 1, "updated_by": "pi"}
        return copy.deepcopy(self.plan)


class FakeApp:
    def __init__(self, root: Any) -> None:
        self.ctk = ctk
        self.root = root
        self.dismissed = 0

    def _tr(self, key: str, **kwargs: object) -> str:
        return t(key, "en", **kwargs)

    def _dismiss_sheet(self) -> None:
        self.dismissed += 1


def label_texts(widget: Any) -> list[str]:
    out: list[str] = []
    for child in widget.winfo_children():
        try:
            text = child.cget("text")
            if isinstance(text, str) and text:
                out.append(text)
        except Exception:  # noqa: BLE001
            pass
        out.extend(label_texts(child))
    return out


class PlanSheetTest(unittest.TestCase):
    """One Tk root for the whole class: creating several roots in one process can crash Tk."""

    root: Any = None

    @classmethod
    def setUpClass(cls) -> None:
        # Opt-in: Tk can crash the whole test process on hosts without a stable
        # display (macOS shells, CI). Run with BIOVERSEE_GUI_TESTS=1 on a desktop.
        if os.environ.get("BIOVERSEE_GUI_TESTS") != "1":
            raise unittest.SkipTest("set BIOVERSEE_GUI_TESTS=1 to drive the real window")
        if ctk is None:
            raise unittest.SkipTest("customtkinter is not installed")
        try:
            cls.root = ctk.CTk()
        except Exception as exc:  # noqa: BLE001 - no display
            raise unittest.SkipTest(f"needs a display ({exc})") from exc
        cls.root.geometry("900x700+0+0")

    @classmethod
    def tearDownClass(cls) -> None:
        if cls.root is not None:
            try:
                cls.root.destroy()
            except Exception:  # noqa: BLE001
                pass

    def setUp(self) -> None:
        from bioversee_pi.wizard.plan_sheet import PlanSheet

        self.PlanSheet = PlanSheet
        self.app = FakeApp(self.root)
        self.cloud = FakeCloud(sample_plan(revision=4))
        self.sheet_frame = ctk.CTkFrame(self.root)
        self.sheet_frame.place(relx=0, rely=0, relwidth=1, relheight=1)
        self.sheets: list[Any] = []

    def tearDown(self) -> None:
        for sheet in self.sheets:
            sheet._closed = True  # noqa: SLF001 - stops its poll timer
        try:
            self.sheet_frame.destroy()
            self.root.update()
        except Exception:  # noqa: BLE001
            pass

    def make(self, poll_ms: int = 60_000) -> Any:
        sheet = self.PlanSheet(
            self.app, self.sheet_frame, load=self.cloud.load, save=self.cloud.save, poll_ms=poll_ms
        )
        self.sheets.append(sheet)
        return sheet

    def open(self, poll_ms: int = 60_000) -> Any:
        sheet = self.make(poll_ms)
        self.pump(lambda: sheet.base is not None)
        return sheet

    def pump(self, condition: Any, timeout: float = 5.0) -> None:
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            self.root.update()
            if condition():
                return
            time.sleep(0.01)
        self.fail("timed out waiting for the screen")

    def test_it_shows_the_wiring_and_its_state(self) -> None:
        sheet = self.open()
        text = " | ".join(label_texts(sheet.sheet))
        self.assertIn("6 channels · running · revision 4", text)
        self.assertIn("Warm water pump", text)
        self.assertIn("RevPi DIO #1", text)
        self.assertIn("Base dosing pump", text)  # unwired list
        self.assertEqual(str(sheet.save_btn.cget("state")), "disabled")

    def test_moving_a_signal_marks_an_unsaved_change(self) -> None:
        sheet = self.open()
        sheet._on_pick("br:warmPump", "revpi_dio#1|O_9")  # noqa: SLF001
        self.root.update()
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:warmPump")["channel_id"], "O_9")
        self.assertIn("1 unsaved change", sheet.edits_lbl.cget("text"))
        self.assertEqual(str(sheet.save_btn.cget("state")), "normal")
        self.assertEqual(plan_edit.find_row(sheet.base, "br:warmPump")["channel_id"], "O_1")

    def test_choosing_a_used_channel_swaps_the_two(self) -> None:
        sheet = self.open()
        sheet._on_pick("br:warmPump", "revpi_dio#1|O_2")  # noqa: SLF001
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:coldPump")["channel_id"], "O_1")
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:warmPump")["channel_id"], "O_2")

    def test_a_refused_edit_shows_why_and_changes_nothing(self) -> None:
        sheet = self.open()
        sheet._on_pick("br:warmPump", "revpi_dio#1|I_1")  # noqa: SLF001
        self.assertEqual(sheet.message[0], "error")
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:warmPump")["channel_id"], "O_1")

    def test_review_then_confirm_saves_against_the_loaded_revision(self) -> None:
        sheet = self.open()
        sheet._on_pick("br:warmPump", "revpi_dio#1|O_9")  # noqa: SLF001
        sheet.open_review()
        self.root.update()
        review = " | ".join(label_texts(sheet._review))  # noqa: SLF001
        self.assertIn("Change the wiring?", review)
        self.assertIn("Warm water pump", review)
        self.assertIn("O_1 → O_9", review)
        self.assertIn("The controller is running", review)
        self.assertEqual(self.cloud.saves, [])  # nothing sent before the confirmation
        sheet.confirm_save()
        self.pump(lambda: bool(sheet.message) and sheet.message[0] == "ok")
        saved, base = self.cloud.saves[0]
        self.assertEqual(base, 4)
        self.assertEqual(plan_edit.find_row(saved, "br:warmPump")["channel_id"], "O_9")
        self.assertEqual(plan_edit.revision(sheet.base), 5)
        self.assertEqual(sheet.edits_lbl.cget("text"), "")
        self.assertIn("revision 5", sheet.message[1])

    def test_cancelling_the_review_sends_nothing(self) -> None:
        sheet = self.open()
        sheet._on_pick("br:warmPump", "revpi_dio#1|O_9")  # noqa: SLF001
        sheet.open_review()
        sheet._close_review()  # noqa: SLF001
        self.root.update()
        self.assertEqual(self.cloud.saves, [])
        self.assertTrue(sheet.has_edits())

    def test_discard_goes_back_to_the_stored_wiring(self) -> None:
        sheet = self.open()
        sheet._on_remove("br:ph")  # noqa: SLF001
        self.assertIsNone(plan_edit.find_row(sheet.draft, "br:ph"))
        sheet.discard()
        self.assertIsNotNone(plan_edit.find_row(sheet.draft, "br:ph"))
        self.assertFalse(sheet.has_edits())

    def test_a_website_change_is_picked_up_while_nothing_is_edited(self) -> None:
        sheet = self.open(poll_ms=80)
        web = sample_plan(revision=5)
        web["rows"][0]["channel_id"] = "O_6"
        self.cloud.plan = web
        self.pump(lambda: plan_edit.revision(sheet.base) == 5)
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:warmPump")["channel_id"], "O_6")
        self.assertIn("Updated from the website", sheet.message[1])

    def test_a_website_change_during_edits_asks_what_to_do(self) -> None:
        sheet = self.open(poll_ms=80)
        sheet._on_pick("br:coldPump", "revpi_dio#1|O_9")  # noqa: SLF001
        web = sample_plan(revision=5)
        web["rows"][0]["channel_id"] = "O_6"
        self.cloud.plan = web
        self.pump(lambda: sheet.incoming is not None)
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:coldPump")["channel_id"], "O_9")  # kept
        self.assertTrue(sheet.banner.winfo_ismapped())
        sheet._keep_mine()  # noqa: SLF001
        self.assertIsNone(sheet.incoming)
        # Saving now knowingly replaces the website's version (revision 5 is the base).
        sheet.open_review()
        sheet.confirm_save()
        self.pump(lambda: bool(sheet.message) and sheet.message[0] == "ok")
        self.assertEqual(self.cloud.saves[0][1], 5)

    def test_a_conflict_on_save_keeps_the_edits_and_offers_the_new_wiring(self) -> None:
        sheet = self.open()
        sheet._on_pick("br:warmPump", "revpi_dio#1|O_9")  # noqa: SLF001
        self.cloud.plan = sample_plan(revision=6)
        sheet.open_review()
        sheet.confirm_save()
        self.pump(lambda: bool(sheet.message) and sheet.message[0] == "error")
        self.assertIn("changed on the website", sheet.message[1])
        self.assertIsNotNone(sheet.incoming)
        self.assertTrue(sheet.has_edits())

    def test_no_wiring_yet_says_how_to_get_one(self) -> None:
        self.cloud.plan = None
        sheet = self.make()
        self.pump(lambda: "No wiring yet" in " ".join(label_texts(sheet.sheet)))

    def test_a_plan_from_an_old_website_asks_for_a_resend(self) -> None:
        plan = sample_plan()
        plan["modules"] = []
        self.cloud.plan = plan
        sheet = self.open()
        self.assertIn("older website", " ".join(label_texts(sheet.sheet)))


if __name__ == "__main__":
    unittest.main()
