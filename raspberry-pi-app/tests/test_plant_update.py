"""A wiring plan edited while the controller runs: only moved channels switch off."""

from __future__ import annotations

import asyncio
import unittest

from bioversee_pi.agent.plant_control import parse_plan
from bioversee_pi.agent.plant_io import PlantIO
from bioversee_pi.agent.plant_runner import PlantRunner

from tests.test_plant_io_runner import FakeBus, plan_state, point


class UpdatePointsTest(unittest.TestCase):
    def test_a_moved_output_is_released_and_a_steady_one_is_not_touched(self) -> None:
        bus = FakeBus()
        before = parse_plan(
            {
                "rows": [
                    point("A", "do", "mcp23017", "GPA0", "0x20", key="a"),
                    point("B", "do", "mcp23017", "GPB2", "0x20", key="b"),
                ]
            }
        )
        io = PlantIO(before, simulate=False, bus_factory=lambda n: bus)
        io.write(before[0], True)
        io.write(before[1], True)
        after = parse_plan(
            {
                "rows": [
                    point("A", "do", "mcp23017", "GPA1", "0x20", key="a"),
                    point("B", "do", "mcp23017", "GPB2", "0x20", key="b"),
                ]
            }
        )
        released = io.update_points(after)
        self.assertEqual([p.symbol for p in released], ["A"])
        self.assertEqual(bus.bytes[(0x20, 0x14)], 0)  # old pin of A is off
        self.assertEqual(bus.bytes[(0x20, 0x15)], 1 << 2)  # B stays on
        self.assertIs(io._latched["B"], True)
        self.assertEqual([p.channel_id for p in io.points], ["GPA1", "GPB2"])

    def test_a_removed_output_goes_off_and_is_forgotten(self) -> None:
        bus = FakeBus()
        before = parse_plan({"rows": [point("A", "do", "mcp23017", "GPA0", "0x20", key="a")]})
        io = PlantIO(before, simulate=False, bus_factory=lambda n: bus)
        io.write(before[0], True)
        released = io.update_points([])
        self.assertEqual([p.symbol for p in released], ["A"])
        self.assertEqual(bus.bytes[(0x20, 0x14)], 0)
        self.assertNotIn("A", io._latched)

    def test_an_unchanged_plan_releases_nothing(self) -> None:
        pts = parse_plan({"rows": [point("A", "do", "mcp23017", "GPA0", "0x20", key="a")]})
        io = PlantIO(pts, simulate=True)
        self.assertEqual(io.update_points(parse_plan({"rows": [point("A", "do", "mcp23017", "GPA0", "0x20", key="a")]})), [])

    def test_an_analog_output_that_moves_is_set_to_zero(self) -> None:
        bus = FakeBus()
        before = parse_plan({"rows": [point("R", "ao", "mcp4728", "CHA", "0x60", key="r")]})
        io = PlantIO(before, simulate=False, bus_factory=lambda n: bus)
        io.write(before[0], 80.0)
        after = parse_plan({"rows": [point("R", "ao", "mcp4728", "CHB", "0x60", key="r")]})
        io.update_points(after)
        self.assertEqual(bus.blocks[-1][2][:2], [0x00, 0x00])  # channel A back to 0


class RunnerUpdateTest(unittest.TestCase):
    def step(self, runner: PlantRunner, state: dict, now: float):
        return asyncio.run(runner.step(state, now))

    def test_editing_the_wiring_keeps_the_runner_and_the_other_outputs(self) -> None:
        runner = PlantRunner(simulate=True)
        self.step(runner, plan_state(), 0.0)
        io = runner.io
        calls: list[str] = []
        original = io.release_all
        io.release_all = lambda: (calls.append("release_all"), original())[1]  # type: ignore[method-assign]

        moved = plan_state()
        moved["plan"]["rows"][0]["channel_id"] = "O_5"  # warm pump to another output
        res = self.step(runner, moved, 3.0)

        self.assertIs(runner.io, io)  # same hardware session
        self.assertEqual(calls, [])  # nothing was blanket-released
        self.assertTrue(res.active)
        self.assertIs(res.status["BR101_warmPump"]["o"], True)  # re-driven on its new channel
        self.assertEqual(res.status["BR101_rotor"]["o"], 50.0)
        self.assertEqual(runner.points[0].channel_id, "O_5")

    def test_a_removed_signal_disappears_from_the_report(self) -> None:
        runner = PlantRunner(simulate=True)
        self.step(runner, plan_state(), 0.0)
        smaller = plan_state()
        smaller["plan"]["rows"] = [r for r in smaller["plan"]["rows"] if r["symbol"] != "BR101_rotor"]
        res = self.step(runner, smaller, 3.0)
        self.assertNotIn("BR101_rotor", res.status)
        self.assertIn("BR101_warmPump", res.status)

    def test_a_runner_with_a_basic_io_falls_back_to_a_full_release(self) -> None:
        class BasicIO:
            def __init__(self, points):
                self.points = points
                self.released = False

            def release_all(self):
                self.released = True

            def read(self, p):
                return None

            def write(self, p, v):
                pass

            def readback(self, p):
                return None

            def fault(self, symbol):
                return None

        made: list[BasicIO] = []

        def factory(points):
            io = BasicIO(points)
            made.append(io)
            return io

        runner = PlantRunner(simulate=True, io_factory=factory)
        self.step(runner, plan_state(), 0.0)
        changed = plan_state()
        changed["plan"]["rows"][0]["channel_id"] = "O_5"
        self.step(runner, changed, 3.0)
        self.assertEqual(len(made), 2)
        self.assertTrue(made[0].released)


if __name__ == "__main__":
    unittest.main()
