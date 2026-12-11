"""Editing the plant wiring plan on the Pi."""

from __future__ import annotations

import copy
import unittest

from bioversee_pi import plan_edit
from bioversee_pi.plan_edit import PlanError

from tests.plan_fixture import sample_plan


class MoveTest(unittest.TestCase):
    def test_move_to_a_free_channel(self) -> None:
        plan = sample_plan()
        new = plan_edit.move_signal(plan, "br:warmPump", "revpi_dio#1|O_7")
        row = plan_edit.find_row(new, "br:warmPump")
        self.assertEqual((row["module"]["key"], row["channel_id"]), ("revpi_dio#1", "O_7"))
        self.assertEqual(new["setup_data"]["assignments"]["br:warmPump"], "revpi_dio#1|O_7")
        self.assertEqual(new["setup_data"]["overrides"]["br:warmPump"], "revpi_dio#1|O_7")
        self.assertEqual(plan_edit.check_plan(new), [])

    def test_original_plan_is_never_changed(self) -> None:
        plan = sample_plan()
        before = copy.deepcopy(plan)
        plan_edit.move_signal(plan, "br:warmPump", "revpi_dio#1|O_7")
        plan_edit.remove_signal(plan, "br:ph")
        plan_edit.add_signal(plan, "br:basePump")
        self.assertEqual(plan, before)

    def test_an_edit_detaches_the_plan_from_its_saved_setup(self) -> None:
        new = plan_edit.move_signal(sample_plan(), "br:warmPump", "revpi_dio#1|O_7")
        self.assertIsNone(new["setup_id"])
        self.assertIsNone(new["setup_name"])

    def test_channel_in_use_is_refused_with_the_owner_named(self) -> None:
        with self.assertRaises(PlanError) as ctx:
            plan_edit.move_signal(sample_plan(), "br:warmPump", "revpi_dio#1|O_2")
        self.assertIn("Cold water pump", str(ctx.exception))

    def test_swap_exchanges_two_channels(self) -> None:
        new = plan_edit.move_signal(sample_plan(), "br:warmPump", "revpi_dio#1|O_2", swap=True)
        self.assertEqual(plan_edit.find_row(new, "br:warmPump")["channel_id"], "O_2")
        self.assertEqual(plan_edit.find_row(new, "br:coldPump")["channel_id"], "O_1")
        self.assertEqual(plan_edit.check_plan(new), [])

    def test_wrong_signal_type_is_refused(self) -> None:
        for pin in ("revpi_dio#1|I_1", "revpi_aio#1|AO1", "revpi_aio#1|RTD1"):
            with self.assertRaises(PlanError, msg=pin):
                plan_edit.move_signal(sample_plan(), "br:warmPump", pin)

    def test_unknown_channel_is_refused(self) -> None:
        with self.assertRaises(PlanError):
            plan_edit.move_signal(sample_plan(), "br:warmPump", "revpi_dio#1|O_99")

    def test_moving_to_the_same_channel_changes_nothing(self) -> None:
        plan = sample_plan()
        self.assertEqual(plan_edit.move_signal(plan, "br:warmPump", "revpi_dio#1|O_1"), plan)

    def test_signals_on_the_1wire_bus_cannot_be_moved(self) -> None:
        plan = sample_plan()
        plan["modules"].append(
            {"key": "onewire#1", "type": "onewire", "label": "1-Wire bus", "address": None, "fixed": True, "channels": [{"id": "ow1", "terminal": "ow1", "classes": ["rtd"]}]}
        )
        row = plan_edit.find_row(plan, "br:temperature")
        row["module"] = {"key": "onewire#1", "type": "onewire", "address": None}
        row["channel_id"] = "ow1"
        self.assertFalse(plan_edit.movable(plan, "br:temperature"))
        with self.assertRaises(PlanError):
            plan_edit.move_signal(plan, "br:temperature", "revpi_aio#1|RTD2")

    def test_a_plan_without_channel_list_cannot_be_edited(self) -> None:
        plan = sample_plan()
        plan["modules"] = []
        with self.assertRaises(PlanError):
            plan_edit.move_signal(plan, "br:warmPump", "revpi_dio#1|O_7")


class RemoveAddTest(unittest.TestCase):
    def test_remove_moves_the_signal_to_the_unwired_list(self) -> None:
        new = plan_edit.remove_signal(sample_plan(), "br:ph")
        self.assertIsNone(plan_edit.find_row(new, "br:ph"))
        self.assertIsNotNone(plan_edit.find_skipped(new, "br:ph"))
        self.assertIn("br:ph", new["setup_data"]["disabled"])
        self.assertNotIn("br:ph", new["setup_data"]["assignments"])

    def test_removing_an_optional_feedback_signal_switches_it_off(self) -> None:
        plan = sample_plan()
        plan["rows"].append(
            {**plan_edit.find_skipped(plan, "br:runFb"), "channel_id": "I_1", "module": {"key": "revpi_dio#1", "type": "revpi_dio", "address": None}}
        )
        plan["skipped"] = [s for s in plan["skipped"] if s["signal_id"] != "br:runFb"]
        plan["setup_data"]["feedback"] = ["br:runFb"]
        new = plan_edit.remove_signal(plan, "br:runFb")
        self.assertEqual(new["setup_data"]["feedback"], [])
        self.assertNotIn("br:runFb", new["setup_data"]["disabled"])

    def test_add_takes_the_first_free_channel_of_its_type(self) -> None:
        new = plan_edit.add_signal(sample_plan(), "br:basePump")
        row = plan_edit.find_row(new, "br:basePump")
        self.assertEqual(row["channel_id"], "O_4")
        self.assertIsNone(plan_edit.find_skipped(new, "br:basePump"))
        self.assertNotIn("br:basePump", new["setup_data"]["disabled"])
        self.assertEqual(plan_edit.check_plan(new), [])

    def test_add_on_a_chosen_channel(self) -> None:
        new = plan_edit.add_signal(sample_plan(), "br:basePump", "revpi_dio#1|O_9")
        self.assertEqual(plan_edit.find_row(new, "br:basePump")["channel_id"], "O_9")

    def test_add_on_a_used_or_wrong_channel_is_refused(self) -> None:
        for pin in ("revpi_dio#1|O_1", "revpi_dio#1|I_1"):
            with self.assertRaises(PlanError, msg=pin):
                plan_edit.add_signal(sample_plan(), "br:basePump", pin)

    def test_adding_an_optional_feedback_signal_turns_it_on(self) -> None:
        new = plan_edit.add_signal(sample_plan(), "br:runFb")
        self.assertEqual(plan_edit.find_row(new, "br:runFb")["channel_id"], "I_1")
        self.assertIn("br:runFb", new["setup_data"]["feedback"])

    def test_add_without_a_free_channel_says_so(self) -> None:
        plan = sample_plan()
        for i in range(4, 15):
            plan["rows"].append({**plan["rows"][0], "signal_id": f"x:{i}", "symbol": f"X{i}", "channel_id": f"O_{i}"})
        with self.assertRaises(PlanError) as ctx:
            plan_edit.add_signal(plan, "br:basePump")
        self.assertIn("No free", str(ctx.exception))

    def test_a_plan_without_setup_data_is_edited_on_its_rows_alone(self) -> None:
        plan = sample_plan()
        del plan["setup_data"]
        new = plan_edit.move_signal(plan, "br:warmPump", "revpi_dio#1|O_7")
        self.assertNotIn("setup_data", new)
        self.assertEqual(plan_edit.find_row(new, "br:warmPump")["channel_id"], "O_7")


class DiffTest(unittest.TestCase):
    def test_diff_lists_moves_additions_and_removals(self) -> None:
        plan = sample_plan()
        new = plan_edit.move_signal(plan, "br:warmPump", "revpi_dio#1|O_7")
        new = plan_edit.remove_signal(new, "br:ph")
        new = plan_edit.add_signal(new, "br:basePump")
        changes = {c.signal_id: c for c in plan_edit.diff_plans(plan, new)}
        self.assertEqual(changes["br:warmPump"].kind, "moved")
        self.assertEqual((changes["br:warmPump"].before, changes["br:warmPump"].after), ("O_1", "O_7"))
        self.assertEqual(changes["br:ph"].kind, "removed")
        self.assertEqual(changes["br:basePump"].kind, "added")
        self.assertEqual(len(changes), 3)

    def test_identical_plans_have_no_changes(self) -> None:
        self.assertEqual(plan_edit.diff_plans(sample_plan(), sample_plan()), [])


class CheckTest(unittest.TestCase):
    def test_a_valid_plan_has_no_problems(self) -> None:
        self.assertEqual(plan_edit.check_plan(sample_plan()), [])

    def test_two_signals_on_one_channel(self) -> None:
        plan = sample_plan()
        plan["rows"][1]["channel_id"] = "O_1"
        self.assertTrue(any("used twice" in p for p in plan_edit.check_plan(plan)))

    def test_a_channel_that_cannot_carry_the_class(self) -> None:
        plan = sample_plan()
        plan["rows"][0]["channel_id"] = "I_1"
        self.assertTrue(any("can't carry" in p for p in plan_edit.check_plan(plan)))

    def test_options_mark_used_channels(self) -> None:
        options = {o.channel_id: o for o in plan_edit.options_for(sample_plan(), "br:warmPump")}
        self.assertEqual(len(options), 14)
        self.assertEqual(options["O_2"].used_by, "br:coldPump")
        self.assertIsNone(options["O_9"].used_by)
        self.assertNotIn("I_1", options)


if __name__ == "__main__":
    unittest.main()
