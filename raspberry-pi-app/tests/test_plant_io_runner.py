"""Run: python3 -m unittest discover -s tests  (from raspberry-pi-app/)."""

import asyncio
import unittest

from bioversee_pi.agent.plant_control import parse_plan
from bioversee_pi.agent.plant_io import PlantIO, scale_4_20
from bioversee_pi.agent.plant_runner import PlantRunner


class FakeBus:
    def __init__(self):
        self.bytes = {}
        self.blocks = []
        self.ads_raw = {}  # (addr, channel) -> raw counts
        self._last_channel = {}

    def write_byte_data(self, addr, reg, value):
        self.bytes[(addr, reg)] = value

    def read_byte_data(self, addr, reg):
        return self.bytes.get((addr, reg), 0xFF)

    def write_i2c_block_data(self, addr, reg, data):
        self.blocks.append((addr, reg, list(data)))
        if reg == 0x01 and len(data) == 2:  # ADS1115 config write
            config = (data[0] << 8) | data[1]
            self._last_channel[addr] = ((config >> 12) & 0x7) - 4

    def read_i2c_block_data(self, addr, reg, n):
        ch = self._last_channel.get(addr, 0)
        raw = self.ads_raw.get((addr, ch), 0) & 0xFFFF
        return [(raw >> 8) & 0xFF, raw & 0xFF]


def point(symbol, cls, module_type, channel, address=None, key="k", device="d1", agent=None, feedback=False):
    return {
        "signal_id": f"{device}:{key}",
        "device_id": device,
        "key": key,
        "agent_name": agent or key,
        "cls": cls,
        "symbol": symbol,
        "feedback": feedback,
        "channel_id": channel,
        "module": {"key": f"{module_type}#1", "type": module_type, "address": address},
    }


class PlantIoTest(unittest.TestCase):
    def test_scale_4_20(self):
        self.assertEqual(scale_4_20(4.0, "ph"), 0.0)
        self.assertEqual(scale_4_20(12.0, "ph"), 7.0)
        self.assertEqual(scale_4_20(20.0, "ph"), 14.0)
        self.assertEqual(scale_4_20(25.0, "ph"), 14.0)

    def test_mcp23017_output_sets_direction_and_latch(self):
        bus = FakeBus()
        pts = parse_plan({"rows": [point("A", "do", "mcp23017", "GPB2", "0x20")]})
        io = PlantIO(pts, simulate=False, bus_factory=lambda n: bus)
        io.write(pts[0], True)
        self.assertEqual(bus.bytes[(0x20, 0x01)], 0xFF & ~(1 << 2))  # IODIRB output
        self.assertEqual(bus.bytes[(0x20, 0x15)], 1 << 2)  # OLATB
        io.write(pts[0], False)
        self.assertEqual(bus.bytes[(0x20, 0x15)], 0)
        self.assertIs(io.readback(pts[0]), False)

    def test_mcp23017_input_is_active_low(self):
        bus = FakeBus()
        pts = parse_plan({"rows": [point("F", "di", "mcp23017", "GPA1", "0x21", feedback=True)]})
        io = PlantIO(pts, simulate=False, bus_factory=lambda n: bus)
        bus.bytes[(0x21, 0x12)] = 0xFF  # pulled up: inactive
        self.assertIs(io.read(pts[0]), False)
        bus.bytes[(0x21, 0x12)] = 0xFF & ~(1 << 1)  # pulled low: active
        self.assertIs(io.read(pts[0]), True)

    def test_ads1115_reads_4_20_ma_over_150_ohm(self):
        bus = FakeBus()
        pts = parse_plan({"rows": [point("PH", "ai", "ads1115", "A2", "0x48", key="ph")]})
        io = PlantIO(pts, simulate=False, bus_factory=lambda n: bus)
        volts = 0.012 * 150.0  # 12 mA
        bus.ads_raw[(0x48, 2)] = int(round(volts / 4.096 * 32768))
        self.assertAlmostEqual(io.read(pts[0]), 7.0, places=1)
        # Wire break: below 3 mA reads as no signal, not as zero.
        bus.ads_raw[(0x48, 2)] = 100
        self.assertIsNone(io.read(pts[0]))
        self.assertEqual(io.fault("PH"), "no_signal")

    def test_mcp4728_writes_all_channels_in_one_frame(self):
        bus = FakeBus()
        pts = parse_plan(
            {
                "rows": [
                    point("A", "ao", "mcp4728", "CHA", "0x60", key="a"),
                    point("B", "ao", "mcp4728", "CHB", "0x60", key="b"),
                ]
            }
        )
        io = PlantIO(pts, simulate=False, bus_factory=lambda n: bus)
        io.write(pts[0], 100.0)
        io.write(pts[1], 50.0)
        addr, first, rest = bus.blocks[-1]
        frame = [first] + rest
        self.assertEqual(addr, 0x60)
        self.assertEqual(frame[:4], [0x0F, 0xFF, 0x08, 0x00])

    def test_release_all_turns_everything_off(self):
        bus = FakeBus()
        pts = parse_plan(
            {
                "rows": [
                    point("A", "do", "mcp23017", "GPA0", "0x20", key="a"),
                    point("B", "ao", "mcp4728", "CHA", "0x60", key="b"),
                ]
            }
        )
        io = PlantIO(pts, simulate=False, bus_factory=lambda n: bus)
        io.write(pts[0], True)
        io.write(pts[1], 80.0)
        io.release_all()
        self.assertEqual(bus.bytes[(0x20, 0x14)], 0)
        self.assertEqual(bus.blocks[-1][2], [0x00] * 7)

    def test_simulated_feedback_mirrors_the_command(self):
        pts = parse_plan(
            {
                "rows": [
                    point("RUN", "do", "gpio", "GPIO17", key="run", agent="pumpRun"),
                    point("RUNFB", "di", "mcp23017", "GPA0", "0x20", key="runFb", agent="pumpRunning", feedback=True),
                ]
            }
        )
        io = PlantIO(pts, simulate=True)
        self.assertIsNone(io.read(pts[1]))
        io.write(pts[0], True)
        self.assertIs(io.read(pts[1]), True)


def plan_state(active=True, test=None):
    rows = [
        point("BR101_warmPump", "do", "revpi_dio", "O_1", key="warmPump", device="br"),
        point("BR101_rotor", "ao", "revpi_aio", "AO1", key="rotor", device="br"),
        point("BR101_temperature", "rtd", "revpi_aio", "RTD1", key="temperature", device="br"),
    ]
    anchor_cfg = {"pi": {"plant_test": test}} if test else {}
    return {
        "anchor_device_id": "br",
        "plan": {"active": active, "rows": rows},
        "devices": [{"id": "br", "type": "bioreactor", "name": "BR-101", "config": anchor_cfg}],
        "switches": {"br": {"switchJacketPump": True}},
        "sliders": {"br": {"temperature_setpoint": 40, "rotor": 150}},
        "connections": [],
    }


class PlantRunnerTest(unittest.TestCase):
    def run_step(self, runner, state, now):
        return asyncio.run(runner.step(state, now))

    def test_inactive_plan_does_nothing(self):
        runner = PlantRunner(simulate=True)
        res = self.run_step(runner, plan_state(active=False), 0.0)
        self.assertFalse(res.active)
        self.assertEqual(res.status, {})

    def test_cycle_drives_outputs_and_reports_status(self):
        runner = PlantRunner(simulate=True)
        res = self.run_step(runner, plan_state(), 0.0)
        self.assertTrue(res.active)
        # Simulated probe reads ~25 C, setpoint 40 C: the warm pump runs.
        self.assertIs(res.status["BR101_warmPump"]["o"], True)
        self.assertIs(res.status["BR101_warmPump"]["ok"], True)
        self.assertEqual(res.status["BR101_rotor"]["o"], 50.0)
        self.assertTrue(res.status["BR101_temperature"]["ok"])
        self.assertEqual(len(res.sensor_rows), 1)
        self.assertEqual(res.sensor_rows[0]["name"], "temperature")

    def test_sensor_rows_are_throttled(self):
        runner = PlantRunner(simulate=True)
        first = self.run_step(runner, plan_state(), 0.0)
        again = self.run_step(runner, plan_state(), 1.0)
        later = self.run_step(runner, plan_state(), 12.0)
        self.assertEqual(len(first.sensor_rows), 1)
        self.assertEqual(len(again.sensor_rows), 0)
        self.assertEqual(len(later.sensor_rows), 1)

    def test_loop_check_overrides_one_output_for_a_few_seconds(self):
        runner = PlantRunner(simulate=True)
        test = {"id": "t1", "symbol": "BR101_rotor", "value": 80, "seconds": 5}
        res = self.run_step(runner, plan_state(test=test), 0.0)
        self.assertEqual(res.status["BR101_rotor"]["o"], 80.0)
        self.assertEqual(res.status["BR101_rotor"]["n"], "test")
        res = self.run_step(runner, plan_state(test=test), 6.0)  # expired
        self.assertEqual(res.status["BR101_rotor"]["o"], 50.0)
        self.assertIsNone(res.status["BR101_rotor"]["n"])
        # The same request id is not replayed.
        res = self.run_step(runner, plan_state(test=test), 7.0)
        self.assertEqual(res.status["BR101_rotor"]["o"], 50.0)

    def test_deactivating_releases_outputs(self):
        runner = PlantRunner(simulate=True)
        self.run_step(runner, plan_state(), 0.0)
        io = runner.io
        res = self.run_step(runner, plan_state(active=False), 3.0)
        self.assertFalse(res.active)
        self.assertIsNone(runner.io)
        self.assertEqual(io._latched["BR101_rotor"], 0.0)
        self.assertIs(io._latched["BR101_warmPump"], False)

    def test_fail_safe_switches_loads_off(self):
        runner = PlantRunner(simulate=True)
        self.run_step(runner, plan_state(), 0.0)
        asyncio.run(runner.fail_safe())
        self.assertIs(runner.io._latched["BR101_warmPump"], False)


if __name__ == "__main__":
    unittest.main()
