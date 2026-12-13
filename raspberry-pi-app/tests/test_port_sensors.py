"""Sensors in the reactor's lid ports: ranges, repeated probes and the float switch."""

from __future__ import annotations

import unittest

from bioversee_pi.agent import plant_io
from bioversee_pi.agent.plant_control import parse_plan
from bioversee_pi.agent.plant_runner import PlantRunner
from tests.test_plant_io_runner import point


class PortSensorTest(unittest.TestCase):
    def test_a_second_probe_uses_the_range_of_its_kind(self) -> None:
        self.assertEqual(plant_io.base_sensor("temperature_p5"), "temperature")
        self.assertEqual(plant_io.base_sensor("temperature"), "temperature")
        self.assertEqual(plant_io.base_sensor("pumpRun"), "pumpRun")
        self.assertEqual(plant_io.scale_4_20(20.0, "temperature_p5"), 100.0)
        self.assertEqual(plant_io.scale_4_20(20.0, "dissolvedOxygen"), 20.0)
        self.assertEqual(plant_io.scale_4_20(4.0, "orp"), -500.0)

    def test_lid_sensors_are_uploaded_by_stream_name(self) -> None:
        points = parse_plan({"rows": [
            point("BR_t", "rtd", "revpi_aio", "RTD1", key="temperature", device="br"),
            point("BR_t5", "rtd", "revpi_aio", "RTD2", key="temperature_p5", device="br"),
            point("BR_do", "ai", "revpi_aio", "AI1", key="dissolvedOxygen", device="br"),
            point("BR_ls", "di", "revpi_dio", "I_1", key="floatLevel", device="br"),
            point("K_fb", "di", "revpi_dio", "I_2", key="runFb", device="k", agent="pumpRunning", feedback=True),
        ]})
        runner = PlantRunner.__new__(PlantRunner)
        runner.points = points
        runner._pushed = {}
        rows = runner._sensor_rows(
            {"BR_t": 30.0, "BR_t5": 31.5, "BR_do": 7.2, "BR_ls": True, "K_fb": True}, now=1.0
        )
        by_name = {r["name"]: r["value"] for r in rows}
        self.assertEqual(by_name, {"temperature": 30.0, "temperature_p5": 31.5, "dissolvedOxygen": 7.2, "floatLevel": 1.0})


if __name__ == "__main__":
    unittest.main()
