"""The desktop plant-wiring screen's logic, run on a fake widget toolkit (no display needed)."""

from __future__ import annotations

import copy
import time
import types
import unittest
from typing import Any

from bioversee_pi import plan_edit
from bioversee_pi.devices import PlanConflict
from bioversee_pi.i18n import t

from tests import fake_ctk
from tests.plan_fixture import sample_plan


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


class PlanSheetLogicTest(unittest.TestCase):
    def setUp(self) -> None:
        from bioversee_pi.wizard.plan_sheet import PlanSheet

        self.root = fake_ctk.Root()
        self.app = types.SimpleNamespace(
            ctk=fake_ctk,
            root=self.root,
            _tr=lambda key, **kw: t(key, "en", **kw),
            _dismiss_sheet=lambda: setattr(self, "dismissed", True),
        )
        self.dismissed = False
        self.cloud = FakeCloud(sample_plan(revision=4))
        self.frame = fake_ctk.Widget(self.root)
        self.PlanSheet = PlanSheet
        self.sheets: list[Any] = []

    def tearDown(self) -> None:
        for sheet in self.sheets:
            sheet._closed = True  # noqa: SLF001

    def open(self, poll_ms: int = 60_000, wait: bool = True) -> Any:
        sheet = self.PlanSheet(self.app, self.frame, load=self.cloud.load, save=self.cloud.save, poll_ms=poll_ms)
        self.sheets.append(sheet)
        if wait:
            self.pump(lambda: sheet.base is not None)
        return sheet

    def pump(self, condition: Any, *, advance_s: float = 0.0, timeout: float = 5.0) -> None:
        """Run queued UI callbacks until `condition` holds (network work runs on threads)."""
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            self.root.update(advance_s)
            if condition():
                return
            time.sleep(0.005)
        self.fail("timed out waiting for the screen")

    def text(self, widget: Any = None) -> str:
        return " | ".join(fake_ctk.texts(widget or self.frame))

    def menu_for(self, sheet: Any, signal_id: str) -> Any:
        return sheet._menus[signal_id][0]  # noqa: SLF001

    # --- showing -----------------------------------------------------------------

    def test_it_shows_the_wiring_and_its_state(self) -> None:
        sheet = self.open()
        text = self.text()
        self.assertIn("6 channels · running · revision 4", text)
        self.assertIn("Warm water pump", text)
        self.assertIn("RevPi DIO #1", text)
        self.assertIn("Not wired", text)
        self.assertIn("Base dosing pump", text)
        self.assertEqual(sheet.save_btn.cget("state"), "disabled")
        self.assertEqual(self.menu_for(sheet, "br:warmPump").get(), "O_1")

    def test_the_channel_menu_offers_only_fitting_channels_and_names_the_occupants(self) -> None:
        sheet = self.open()
        values = self.menu_for(sheet, "br:warmPump").cget("values")
        self.assertEqual(len(values), 14)  # the 14 digital outputs, no inputs
        self.assertIn("O_9", values)
        self.assertIn("O_2  ⇄ swap with BR-101 Cold water pump", values)
        self.assertFalse(any(v.startswith("I_") for v in values))

    # --- editing ---------------------------------------------------------------------

    def test_picking_a_free_channel_is_an_unsaved_change(self) -> None:
        sheet = self.open()
        self.menu_for(sheet, "br:warmPump").choose("O_9")
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:warmPump")["channel_id"], "O_9")
        self.assertEqual(plan_edit.find_row(sheet.base, "br:warmPump")["channel_id"], "O_1")
        self.assertEqual(sheet.edits_lbl.cget("text"), "1 unsaved change(s)")
        self.assertEqual(sheet.save_btn.cget("state"), "normal")
        self.assertEqual(self.menu_for(sheet, "br:warmPump").cget("fg_color"), "#FEF3C7")  # marked

    def test_picking_a_used_channel_swaps(self) -> None:
        sheet = self.open()
        self.menu_for(sheet, "br:warmPump").choose("O_2  ⇄ swap with BR-101 Cold water pump")
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:warmPump")["channel_id"], "O_2")
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:coldPump")["channel_id"], "O_1")

    def test_remove_and_add_buttons(self) -> None:
        sheet = self.open()
        remove = [w for w in fake_ctk.find(self.frame, lambda w: w.options.get("text") == "✕")]
        remove[4].invoke()  # 5th wired row: pH
        self.assertIsNone(plan_edit.find_row(sheet.draft, "br:ph"))
        adds = fake_ctk.find(self.frame, lambda w: w.options.get("text") == "Add")
        adds[0].invoke()  # first unwired row: base dosing pump, first free channel
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:basePump")["channel_id"], "O_4")

    def test_a_refused_edit_says_why(self) -> None:
        sheet = self.open()
        sheet._on_pick("br:warmPump", "revpi_dio#1|I_1")  # noqa: SLF001
        self.assertEqual(sheet.message[0], "error")
        self.assertTrue(sheet.note.mapped)
        self.assertFalse(sheet.has_edits())

    def test_discard(self) -> None:
        sheet = self.open()
        self.menu_for(sheet, "br:warmPump").choose("O_9")
        sheet.discard_btn.invoke()
        self.assertFalse(sheet.has_edits())

    # --- review & save -------------------------------------------------------------

    def test_review_lists_the_changes_and_only_confirm_saves(self) -> None:
        sheet = self.open()
        self.menu_for(sheet, "br:warmPump").choose("O_9")
        sheet.save_btn.invoke()
        review = self.text(sheet._review)  # noqa: SLF001
        self.assertIn("Change the wiring?", review)
        self.assertIn("Moved   BR-101 Warm water pump   O_1 → O_9", review)
        self.assertIn("The controller is running", review)
        self.assertEqual(self.cloud.saves, [])
        confirm = fake_ctk.find(sheet._review, lambda w: w.options.get("text") == "Yes, change the wiring")  # noqa: SLF001
        confirm[0].invoke()
        self.pump(lambda: bool(sheet.message) and sheet.message[0] == "ok")
        saved, base = self.cloud.saves[0]
        self.assertEqual(base, 4)
        self.assertEqual(plan_edit.find_row(saved, "br:warmPump")["channel_id"], "O_9")
        self.assertEqual(plan_edit.revision(sheet.base), 5)
        self.assertFalse(sheet.has_edits())
        self.assertIn("Saved as revision 5", sheet.message[1])
        self.assertIsNone(sheet._review)  # noqa: SLF001

    def test_cancel_in_the_review_sends_nothing(self) -> None:
        sheet = self.open()
        self.menu_for(sheet, "br:warmPump").choose("O_9")
        sheet.save_btn.invoke()
        cancel = fake_ctk.find(sheet._review, lambda w: w.options.get("text") == "Cancel")  # noqa: SLF001
        cancel[0].invoke()
        self.assertIsNone(sheet._review)  # noqa: SLF001
        self.assertEqual(self.cloud.saves, [])
        self.assertTrue(sheet.has_edits())

    def test_a_stopped_controller_gets_no_running_warning(self) -> None:
        self.cloud.plan = sample_plan(active=False)
        sheet = self.open()
        self.menu_for(sheet, "br:warmPump").choose("O_9")
        sheet.open_review()
        self.assertNotIn("The controller is running", self.text(sheet._review))  # noqa: SLF001

    # --- sync with the website ---------------------------------------------------------

    def test_a_website_change_loads_by_itself_while_nothing_is_edited(self) -> None:
        sheet = self.open(poll_ms=100)
        web = sample_plan(revision=5)
        web["rows"][0]["channel_id"] = "O_6"
        self.cloud.plan = web
        self.pump(lambda: plan_edit.revision(sheet.base) == 5, advance_s=0.2)
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:warmPump")["channel_id"], "O_6")
        self.assertEqual(sheet.message, ("info", "Updated from the website: 1 change(s) loaded."))

    def test_a_website_change_during_edits_keeps_them_and_asks(self) -> None:
        sheet = self.open(poll_ms=100)
        self.menu_for(sheet, "br:coldPump").choose("O_9")
        web = sample_plan(revision=5)
        web["rows"][0]["channel_id"] = "O_6"
        self.cloud.plan = web
        self.pump(lambda: sheet.incoming is not None, advance_s=0.2)
        self.assertTrue(sheet.banner.mapped)
        self.assertIn("The wiring was changed on the website.", self.text(sheet.banner))
        self.assertEqual(plan_edit.find_row(sheet.draft, "br:coldPump")["channel_id"], "O_9")

    def test_load_new_wiring_drops_the_edits(self) -> None:
        sheet = self.open(poll_ms=100)
        self.menu_for(sheet, "br:coldPump").choose("O_9")
        self.cloud.plan = sample_plan(revision=5)
        self.pump(lambda: sheet.incoming is not None, advance_s=0.2)
        load = fake_ctk.find(sheet.banner, lambda w: w.options.get("text") == "Load new wiring")
        load[0].invoke()
        self.assertFalse(sheet.has_edits())
        self.assertEqual(plan_edit.revision(sheet.base), 5)
        self.assertFalse(sheet.banner.mapped)

    def test_keep_my_edits_then_save_replaces_the_website_version(self) -> None:
        sheet = self.open(poll_ms=100)
        self.menu_for(sheet, "br:coldPump").choose("O_9")
        self.cloud.plan = sample_plan(revision=5)
        self.pump(lambda: sheet.incoming is not None, advance_s=0.2)
        keep = fake_ctk.find(sheet.banner, lambda w: w.options.get("text") == "Keep my edits")
        keep[0].invoke()
        sheet.open_review()
        sheet.confirm_save()
        self.pump(lambda: bool(sheet.message) and sheet.message[0] == "ok")
        self.assertEqual(self.cloud.saves[-1][1], 5)  # saved on top of the website's revision

    def test_a_save_that_lost_the_race_keeps_the_edits(self) -> None:
        sheet = self.open()
        self.menu_for(sheet, "br:warmPump").choose("O_9")
        self.cloud.plan = sample_plan(revision=6)  # the website saved meanwhile
        sheet.open_review()
        sheet.confirm_save()
        self.pump(lambda: bool(sheet.message) and sheet.message[0] == "error")
        self.assertIn("changed on the website", sheet.message[1])
        self.assertIsNotNone(sheet.incoming)
        self.assertTrue(sheet.has_edits())
        self.assertFalse(sheet.busy)

    def test_the_run_switch_on_the_website_updates_the_status(self) -> None:
        sheet = self.open(poll_ms=100)
        stopped = sample_plan(revision=4, active=False)
        self.cloud.plan = stopped
        self.pump(lambda: sheet.base.get("active") is False, advance_s=0.2)
        self.assertIn("sent, controller off", self.text())

    # --- edge cases -----------------------------------------------------------------------

    def test_no_wiring_yet(self) -> None:
        self.cloud.plan = None
        self.open(wait=False)
        self.pump(lambda: "No wiring for this Pi's device yet" in self.text())

    def test_a_plan_from_an_old_website(self) -> None:
        plan = sample_plan()
        plan["modules"] = []
        self.cloud.plan = plan
        self.open()
        self.assertIn("older website", self.text())

    def test_a_load_error_is_shown(self) -> None:
        async def boom() -> Any:
            raise RuntimeError("offline")

        self.cloud.load = boom  # type: ignore[method-assign]
        sheet = self.open(wait=False)
        self.pump(lambda: sheet.status_lbl.cget("text") == "offline")

    def test_closing_with_edits_asks_first(self) -> None:
        sheet = self.open()
        self.menu_for(sheet, "br:warmPump").choose("O_9")
        sheet._confirm_leave = lambda: False  # noqa: SLF001
        sheet.close()
        self.assertFalse(self.dismissed)
        sheet._confirm_leave = lambda: True  # noqa: SLF001
        sheet.close()
        self.assertTrue(self.dismissed)

    def test_closing_without_edits_does_not_ask(self) -> None:
        sheet = self.open()
        sheet._confirm_leave = lambda: self.fail("asked")  # noqa: SLF001
        sheet.close()
        self.assertTrue(self.dismissed)


if __name__ == "__main__":
    unittest.main()


class CloudErrorTextTest(unittest.TestCase):
    def test_an_outdated_cloud_function_is_explained(self) -> None:
        from bioversee_pi.devices import DevicesError
        from bioversee_pi.wizard.plan_sheet import PlanSheet

        root = fake_ctk.Root()
        app = types.SimpleNamespace(ctk=fake_ctk, root=root, _tr=lambda key, **kw: t(key, "en", **kw),
                                    _dismiss_sheet=lambda: None)
        frame = fake_ctk.Widget(root)

        async def load() -> None:
            raise DevicesError('{"ok":false,"error":"Unknown action: plan_get"}')

        async def save(plan: dict[str, Any], base: int) -> dict[str, Any]:  # pragma: no cover
            return plan

        sheet = PlanSheet(app, frame, load=load, save=save, poll_ms=60_000, embedded=True)
        end = time.monotonic() + 5
        while "pi-ingest" not in str(sheet.status_lbl.cget("text")) and time.monotonic() < end:
            root.update()
            time.sleep(0.005)
        sheet.stop()
        self.assertIn("supabase functions deploy pi-ingest", sheet.status_lbl.cget("text"))
        self.assertNotIn("Unknown action", sheet.status_lbl.cget("text"))

    def test_a_first_error_is_replaced_when_the_cloud_answers(self) -> None:
        from bioversee_pi.devices import DevicesError
        from bioversee_pi.wizard.plan_sheet import PlanSheet

        root = fake_ctk.Root()
        app = types.SimpleNamespace(ctk=fake_ctk, root=root, _tr=lambda key, **kw: t(key, "en", **kw),
                                    _dismiss_sheet=lambda: None)
        frame = fake_ctk.Widget(root)
        calls = {"n": 0}

        async def load() -> None:
            calls["n"] += 1
            if calls["n"] == 1:
                raise DevicesError('{"ok":false,"error":"Unknown action: plan_get"}')
            return None  # deployed now, but nothing was sent to this device

        async def save(plan: dict[str, Any], base: int) -> dict[str, Any]:  # pragma: no cover
            return plan

        sheet = PlanSheet(app, frame, load=load, save=save, poll_ms=10, embedded=True,
                          target=lambda: {"host": "abc.supabase.co", "device": "BR-101 (1a2b3c4d)"})
        end = time.monotonic() + 5
        while time.monotonic() < end:
            root.update(0.02)
            if calls["n"] >= 2 and "older" not in str(sheet.status_lbl.cget("text")):
                break
            time.sleep(0.005)
        text = str(sheet.status_lbl.cget("text"))
        sheet.stop()
        self.assertNotIn("older than this app", text)
        self.assertIn("No wiring on this controller yet", text)
        self.assertIn("abc.supabase.co", text)
        self.assertIn("BR-101 (1a2b3c4d)", text)

