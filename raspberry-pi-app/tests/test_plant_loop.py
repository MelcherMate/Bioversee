"""End-to-end plant loop against a fake pi-ingest.

Needs the app dependencies: .venv/bin/python -m unittest discover -s tests
"""

import asyncio
import types
import unittest
from unittest import mock

from bioversee_pi.agent import plant_runner
from tests.test_plant_io_runner import plan_state


class PlantLoopTest(unittest.TestCase):
    def test_loop_pulls_state_pushes_sensors_and_status(self):
        calls = []

        async def fake_ingest(settings, api_key, payload):
            calls.append(payload)
            if payload["action"] == "plant_state":
                return plan_state()
            return {"ok": True}

        cfg = types.SimpleNamespace(api_key="bvpi_x", device_id="br")
        settings = types.SimpleNamespace()
        flag = plant_runner.PlantModeFlag()

        async def run():
            task = asyncio.create_task(
                plant_runner.run_plant_loop(settings, lambda: cfg, flag)
            )
            await asyncio.sleep(0.4)
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

        with mock.patch("bioversee_pi.devices.pi_ingest", fake_ingest), mock.patch.object(
            plant_runner, "STATE_POLL_S", 0.05
        ), mock.patch("bioversee_pi.config.should_simulate", lambda s=None: True):
            asyncio.run(run())

        actions = [c["action"] for c in calls]
        self.assertIn("plant_state", actions)
        self.assertTrue(flag.active)
        sensors = [c for c in calls if c["action"] == "plant_sensors"]
        self.assertTrue(sensors)
        self.assertEqual(sensors[0]["readings"][0]["device_id"], "br")
        status = [c for c in calls if c["action"] == "config"]
        self.assertTrue(status)
        pi = status[0]["config"]["pi"]
        self.assertTrue(pi["plant_sim"])
        self.assertIs(pi["plant_io"]["BR101_warmPump"]["o"], True)

    def test_old_cloud_without_plant_state_turns_plant_mode_off(self):
        from bioversee_pi.devices import DevicesError

        async def fake_ingest(settings, api_key, payload):
            raise DevicesError("Unknown action: plant_state")

        cfg = types.SimpleNamespace(api_key="bvpi_x", device_id="br")
        flag = plant_runner.PlantModeFlag()
        flag.active = True

        async def run():
            task = asyncio.create_task(
                plant_runner.run_plant_loop(types.SimpleNamespace(), lambda: cfg, flag)
            )
            await asyncio.sleep(0.2)
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

        with mock.patch("bioversee_pi.devices.pi_ingest", fake_ingest), mock.patch(
            "bioversee_pi.config.should_simulate", lambda s=None: True
        ):
            asyncio.run(run())
        self.assertFalse(flag.active)


if __name__ == "__main__":
    unittest.main()
