"""`bioversee-wiring`: list, edit, confirm and save against a fake cloud."""

from __future__ import annotations

import copy
import io
import unittest
from types import SimpleNamespace
from typing import Any
from unittest import mock

from bioversee_pi import plan_edit, wiring_cli
from bioversee_pi.cli_ui import Ui
from bioversee_pi.devices import DevicesError, PlanConflict
from bioversee_pi.plan_edit import PlanError

from tests.plan_fixture import sample_plan


class FakeCloud:
    """What pi-ingest does: keeps one plan, raises its revision on every save."""

    def __init__(self, plan: dict[str, Any] | None) -> None:
        self.plan = plan
        self.saves: list[tuple[dict[str, Any], int]] = []
        self.conflict_on_next = False

    async def get(self, settings: Any, key: str) -> dict[str, Any] | None:
        return copy.deepcopy(self.plan)

    async def set(self, settings: Any, key: str, plan: dict[str, Any], base: int) -> dict[str, Any]:
        self.saves.append((copy.deepcopy(plan), base))
        if self.conflict_on_next or base != plan_edit.revision(self.plan):
            self.conflict_on_next = False
            raise PlanConflict(copy.deepcopy(self.plan))
        stored = {**plan, "revision": base + 1, "updated_by": "pi"}
        self.plan = stored
        return copy.deepcopy(stored)


def run_cli(cloud: FakeCloud, argv: list[str], answers: list[str] | None = None) -> tuple[int, str, str]:
    """Run the command. Questions are appended to the output; no answer left = closed terminal."""
    out, err = io.StringIO(), io.StringIO()
    ui = Ui(out=out, err=err)
    pending = list(answers or [])

    def fake_input(prompt: str = "") -> str:
        out.write(prompt)
        if not pending:
            raise EOFError
        answer = pending.pop(0)
        out.write(f"{answer}\n")
        return answer

    session = wiring_cli.Session(SimpleNamespace(), "bvpi_test", "Raspberry Pi")
    with (
        mock.patch.object(wiring_cli, "_session", return_value=session),
        mock.patch.object(wiring_cli, "plan_get", cloud.get),
        mock.patch.object(wiring_cli, "plan_set", cloud.set),
        mock.patch.object(wiring_cli, "close_ingest_client", mock.AsyncMock()),
        mock.patch("builtins.input", fake_input),
    ):
        import asyncio

        code = asyncio.run(wiring_cli.run(argv, ui))
    return code, out.getvalue(), err.getvalue()


class ListTest(unittest.TestCase):
    def test_list_shows_the_wiring_and_the_unwired_signals(self) -> None:
        code, out, _ = run_cli(FakeCloud(sample_plan()), ["list"])
        self.assertEqual(code, 0)
        self.assertIn("Bioversee Plant Wiring", out)
        self.assertIn("6 channels · running", out)
        self.assertIn("Revision", out)
        self.assertIn("Warm water pump", out)
        self.assertIn("Not wired", out)
        self.assertIn("Base dosing pump", out)

    def test_list_without_a_plan_explains_what_to_do(self) -> None:
        code, out, _ = run_cli(FakeCloud(None), ["list"])
        self.assertEqual(code, 0)
        self.assertIn("none yet", out)
        self.assertIn("Send a wiring from the website", out)


class SetTest(unittest.TestCase):
    def test_set_moves_a_signal_and_saves_against_the_loaded_revision(self) -> None:
        cloud = FakeCloud(sample_plan(revision=4))
        code, out, err = run_cli(cloud, ["--yes", "set", "warm", "O_7"])
        self.assertEqual((code, err), (0, ""))
        saved, base = cloud.saves[0]
        self.assertEqual(base, 4)
        self.assertEqual(plan_edit.find_row(saved, "br:warmPump")["channel_id"], "O_7")
        self.assertIn("Saved as revision 5", out)
        self.assertIn("O_1 → O_7", out)

    def test_set_asks_before_changing_the_wiring(self) -> None:
        cloud = FakeCloud(sample_plan())
        code, out, _ = run_cli(cloud, ["set", "1", "O_7"], answers=["y"])
        self.assertEqual(code, 0)
        self.assertEqual(len(cloud.saves), 1)
        self.assertIn("Are you sure", out)
        self.assertIn("The controller is running", out)

    def test_saying_no_changes_nothing(self) -> None:
        cloud = FakeCloud(sample_plan())
        code, out, _ = run_cli(cloud, ["set", "1", "O_7"], answers=["n"])
        self.assertEqual(code, 0)
        self.assertEqual(cloud.saves, [])
        self.assertIn("Cancelled", out)

    def test_set_onto_a_used_channel_is_refused_and_swap_works(self) -> None:
        cloud = FakeCloud(sample_plan())
        code, _, err = run_cli(cloud, ["--yes", "set", "warm", "O_2"])
        self.assertEqual(code, 1)
        self.assertIn("Cold water pump", err)
        self.assertEqual(cloud.saves, [])
        code, out, _ = run_cli(cloud, ["--yes", "swap", "warm", "O_2"])
        self.assertEqual(code, 0)
        saved, _ = cloud.saves[0]
        self.assertEqual(plan_edit.find_row(saved, "br:coldPump")["channel_id"], "O_1")

    def test_a_save_that_lost_the_race_reports_the_conflict(self) -> None:
        cloud = FakeCloud(sample_plan())
        cloud.conflict_on_next = True
        code, _, err = run_cli(cloud, ["--yes", "set", "warm", "O_7"])
        self.assertEqual(code, wiring_cli.EXIT_CONFLICT)
        self.assertIn("changed on the website", err)

    def test_plans_from_an_old_website_ask_for_a_resend(self) -> None:
        plan = sample_plan()
        plan["modules"] = []
        code, _, err = run_cli(FakeCloud(plan), ["--yes", "set", "warm", "O_7"])
        self.assertEqual(code, 1)
        self.assertIn("older website", err)

    def test_not_connected_says_how_to_connect(self) -> None:
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(wiring_cli, "bootstrap_env_from_system"), mock.patch.object(
            wiring_cli, "load_local_config", return_value=SimpleNamespace(api_key=None, device_id=None)
        ):
            self.assertIsNone(wiring_cli._session(Ui(out=out, err=err)))
        self.assertIn("not connected", err.getvalue())


class AddRemoveTest(unittest.TestCase):
    def test_remove_then_add_again(self) -> None:
        cloud = FakeCloud(sample_plan())
        code, out, _ = run_cli(cloud, ["--yes", "remove", "ph"])
        self.assertEqual(code, 0)
        self.assertIn("Removed", out)
        self.assertIsNone(plan_edit.find_row(cloud.plan, "br:ph"))
        code, out, _ = run_cli(cloud, ["--yes", "add", "ph", "AI3"])
        self.assertEqual(code, 0)
        self.assertEqual(plan_edit.find_row(cloud.plan, "br:ph")["channel_id"], "AI3")
        self.assertEqual(plan_edit.revision(cloud.plan), 6)

    def test_add_picks_the_first_free_channel(self) -> None:
        cloud = FakeCloud(sample_plan())
        code, _, _ = run_cli(cloud, ["--yes", "add", "base"])
        self.assertEqual(code, 0)
        self.assertEqual(plan_edit.find_row(cloud.plan, "br:basePump")["channel_id"], "O_4")


class ResolveTest(unittest.TestCase):
    def test_signals_by_number_name_and_symbol(self) -> None:
        plan = sample_plan()
        self.assertEqual(wiring_cli.resolve_signal(plan, "1")[1]["signal_id"], "br:warmPump")
        self.assertEqual(wiring_cli.resolve_signal(plan, "7")[0], "unwired")
        self.assertEqual(wiring_cli.resolve_signal(plan, "stirrer")[1]["signal_id"], "br:rotor")
        self.assertEqual(wiring_cli.resolve_signal(plan, "BR101_ph")[1]["signal_id"], "br:ph")

    def test_ambiguous_and_unknown_signals(self) -> None:
        plan = sample_plan()
        with self.assertRaises(PlanError) as ctx:
            wiring_cli.resolve_signal(plan, "pump")
        self.assertIn("matches", str(ctx.exception))
        for bad in ("zzz", "99", ""):
            with self.assertRaises(PlanError, msg=bad):
                wiring_cli.resolve_signal(plan, bad)

    def test_channels_by_terminal_in_any_spelling(self) -> None:
        options = plan_edit.options_for(sample_plan(), "br:ph")
        self.assertEqual(wiring_cli.resolve_channel(options, "ai 3").channel_id, "AI3")
        self.assertEqual(wiring_cli.resolve_channel(options, "AI3").channel_id, "AI3")
        self.assertEqual(wiring_cli.resolve_channel(options, "revpi_aio#1|AI4").channel_id, "AI4")

    def test_a_channel_on_two_modules_must_be_qualified(self) -> None:
        plan = sample_plan()
        second = copy.deepcopy(plan["modules"][0])
        second["key"], second["label"] = "revpi_dio#2", "RevPi DIO #2"
        plan["modules"].append(second)
        options = plan_edit.options_for(plan, "br:warmPump")
        with self.assertRaises(PlanError) as ctx:
            wiring_cli.resolve_channel(options, "O_3")
        self.assertIn("several modules", str(ctx.exception))
        self.assertEqual(wiring_cli.resolve_channel(options, "revpi_dio#2|O_3").module_key, "revpi_dio#2")

    def test_o_1_is_not_confused_with_o_10(self) -> None:
        options = plan_edit.options_for(sample_plan(), "br:warmPump")
        self.assertEqual(wiring_cli.resolve_channel(options, "O_1").channel_id, "O_1")


class InteractiveTest(unittest.TestCase):
    def test_move_a_signal_through_the_menu(self) -> None:
        cloud = FakeCloud(sample_plan())
        # signal 1, channel 9 (O_9), sure, then quit
        code, out, _ = run_cli(cloud, ["edit"], answers=["1", "9", "y", "q"])
        self.assertEqual(code, 0)
        self.assertEqual(plan_edit.find_row(cloud.plan, "br:warmPump")["channel_id"], "O_9")
        self.assertIn("Saved as revision 5", out)
        self.assertIn("← current", out)

    def test_choosing_a_used_channel_offers_a_swap(self) -> None:
        cloud = FakeCloud(sample_plan())
        code, out, _ = run_cli(cloud, ["edit"], answers=["1", "2", "y", "y", "q"])
        self.assertEqual(code, 0)
        self.assertIn("Swap the two?", out)
        self.assertEqual(plan_edit.find_row(cloud.plan, "br:coldPump")["channel_id"], "O_1")

    def test_adding_an_unwired_signal_with_enter(self) -> None:
        cloud = FakeCloud(sample_plan())
        code, _, _ = run_cli(cloud, ["edit"], answers=["7", "", "y", "q"])
        self.assertEqual(code, 0)
        self.assertEqual(plan_edit.find_row(cloud.plan, "br:basePump")["channel_id"], "O_4")

    def test_quit_and_back_leave_the_wiring_alone(self) -> None:
        cloud = FakeCloud(sample_plan())
        run_cli(cloud, ["edit"], answers=["1", "b", "q"])
        self.assertEqual(cloud.saves, [])

    def test_a_dead_terminal_ends_the_session(self) -> None:
        cloud = FakeCloud(sample_plan())
        code, out, _ = run_cli(cloud, ["edit"], answers=[])
        self.assertEqual(code, 0)
        self.assertIn("Bye.", out)


class ErrorTest(unittest.TestCase):
    def test_cloud_errors_are_reported_not_raised(self) -> None:
        cloud = FakeCloud(sample_plan())

        async def boom(*_a: Any) -> Any:
            raise DevicesError("offline")

        with mock.patch.object(cloud, "get", boom):
            code, _, err = run_cli(cloud, ["list"])
        self.assertEqual(code, 1)
        self.assertIn("offline", err)


if __name__ == "__main__":
    unittest.main()
