"""Tests for autonomous offline edge mode and SQLite telemetry ring buffering."""

from __future__ import annotations

import asyncio
import copy
import tempfile
import types
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from bioversee_pi.agent import plant_runner
from bioversee_pi.agent.offline_store import (
    OfflinePolicy,
    OfflineStore,
    extract_offline_policy_from_plant_state,
    parse_offline_policy,
    should_enter_failsafe,
)
from bioversee_pi.devices import DevicesError
from tests.test_plant_io_runner import plan_state


class OfflinePolicyTest(unittest.TestCase):
    def test_hold_unlimited_never_enters_failsafe(self):
        policy = parse_offline_policy({"mode": "hold", "max_hold_min": 0})
        self.assertEqual(policy.mode, "hold")
        self.assertFalse(should_enter_failsafe(policy, 50.0))
        self.assertFalse(should_enter_failsafe(policy, 86_400.0 * 3))

    def test_hold_with_timeout_enters_failsafe_after_limit(self):
        policy = parse_offline_policy(
            {"mode": "hold", "grace_sec": 30, "max_hold_min": 2}
        )
        self.assertFalse(should_enter_failsafe(policy, 119.0))
        self.assertTrue(should_enter_failsafe(policy, 121.0))

    def test_shutdown_respects_grace_period(self):
        policy = parse_offline_policy({"mode": "shutdown", "grace_sec": 60})
        self.assertFalse(should_enter_failsafe(policy, 59.5))
        self.assertTrue(should_enter_failsafe(policy, 60.5))

    def test_extract_policy_from_plant_state(self):
        state = plan_state()
        for dev in state["devices"]:
            if dev["id"] == state["anchor_device_id"]:
                dev["config"] = {
                    "controller": {
                        "offline": {
                            "mode": "shutdown",
                            "grace_sec": 45,
                            "buffer_max_rows": 12000,
                        }
                    }
                }
        extracted = extract_offline_policy_from_plant_state(state)
        assert extracted is not None
        self.assertEqual(extracted.mode, "shutdown")
        self.assertEqual(extracted.grace_sec, 45)
        self.assertEqual(extracted.buffer_max_rows, 12000)


class OfflineStoreTest(unittest.TestCase):
    def test_fifo_ring_eviction_and_disk_persistence(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_file = Path(tmp) / "offline_buffer.sqlite3"
            store = OfflineStore(db_file)
            self.addCleanup(store.close)
            t0 = datetime(2026, 12, 22, 20, 0, 0, tzinfo=timezone.utc)
            rows = [
                {
                    "device_id": "br-1",
                    "name": "temperature",
                    "value": 30.0 + i,
                    "created_at": (t0 + timedelta(minutes=i)).isoformat(),
                }
                for i in range(250)
            ]
            # Minimum clamped cap is 200 rows; 50 oldest rows should evict FIFO.
            store.enqueue_readings("single", rows, max_rows=200)
            stats = store.stats()
            self.assertEqual(stats.queued_count, 200)
            self.assertEqual(stats.dropped_total, 50)
            expected_oldest = (t0 + timedelta(minutes=50)).isoformat()
            self.assertEqual(stats.oldest_created_at, expected_oldest)

            store.save_single_snapshot(
                "br-1",
                switches={"switchJacketPump": True},
                sliders={"temperature_setpoint": 37.0, "rotor": 150.0},
                policy=OfflinePolicy(mode="hold", grace_sec=90, max_hold_min=240),
            )

            p_state = plan_state()
            p_state["devices"][0]["config"] = {
                "pi": {"plant_test": {"id": "t1", "symbol": "BR101_warmPump", "value": True}}
            }
            store.save_plant_snapshot(
                "br",
                state=p_state,
                policy=OfflinePolicy(mode="hold"),
            )
            store.close()

            # Reopen from disk to simulate power-loss / reboot while offline.
            reopened = OfflineStore(db_file)
            try:
                batch = reopened.peek_batch("single", limit=10, device_id="br-1")
                self.assertEqual(len(batch), 10)
                self.assertEqual(batch[0].value, 80.0)
                self.assertEqual(batch[0].created_at, expected_oldest)

                acked = reopened.ack_batch([r.id for r in batch])
                self.assertEqual(acked, 10)
                self.assertEqual(reopened.stats().queued_count, 190)
                self.assertEqual(reopened.stats().flushed_total, 10)

                single_snap = reopened.load_single_snapshot("br-1")
                assert single_snap is not None
                sw, sl, pol = single_snap
                self.assertTrue(sw["switchJacketPump"])
                self.assertEqual(sl["rotor"], 150.0)
                self.assertEqual(pol.max_hold_min, 240)

                plant_snap = reopened.load_plant_snapshot("br")
                assert plant_snap is not None
                restored_state, _ = plant_snap
                # Transient 5s loop-check override must never persist in offline cache.
                self.assertNotIn(
                    "plant_test",
                    restored_state["devices"][0]["config"].get("pi", {}),
                )
            finally:
                reopened.close()

    def test_prune_unowned_devices(self):
        store = OfflineStore(Path(":memory:"))
        try:
            store.enqueue_readings(
                "plant",
                [
                    {"device_id": "keep-1", "name": "ph", "value": 7.0},
                    {"device_id": "deleted-2", "name": "ph", "value": 6.8},
                ],
            )
            removed = store.prune_unowned_devices("plant", ["keep-1"])
            self.assertEqual(removed, 1)
            remaining = store.peek_batch("plant", limit=10)
            self.assertEqual(len(remaining), 1)
            self.assertEqual(remaining[0].device_id, "keep-1")
        finally:
            store.close()


class PlantLoopOfflineAutonomyTest(unittest.TestCase):
    def test_holds_autonomously_buffers_offline_and_backfills_on_reconnect(self):
        phase = {"online": True}
        pushed_Batches: list[list[dict]] = []
        status_reports: list[dict] = []

        async def fake_ingest(settings, api_key, payload):
            if not phase["online"]:
                raise DevicesError("Network unreachable")
            action = payload["action"]
            if action == "plant_state":
                return plan_state()
            if action == "plant_sensors":
                pushed_Batches.append(copy.deepcopy(payload["readings"]))
                return {"ok": True, "inserted": len(payload["readings"])}
            if action == "config":
                status_reports.append(copy.deepcopy(payload["config"]))
                return {"ok": True}
            return {"ok": True}

        with tempfile.TemporaryDirectory() as tmp:
            store = OfflineStore(Path(tmp) / "offline.sqlite3")
            cfg = types.SimpleNamespace(api_key="bvpi_x", device_id="br")
            flag = plant_runner.PlantModeFlag()

            async def scenario():
                task = asyncio.create_task(
                    plant_runner.run_plant_loop(
                        types.SimpleNamespace(), lambda: cfg, flag, store=store
                    )
                )
                try:
                    # 1. Online warmup: plan hydrated & initial push succeeds
                    await asyncio.sleep(0.16)
                    self.assertTrue(flag.active)
                    self.assertFalse(flag.holding_offline)
                    online_pushes_before = len(pushed_Batches)
                    self.assertGreaterEqual(online_pushes_before, 1)

                    # 2. Drop network: controller stays active in autonomous hold & buffers
                    phase["online"] = False
                    await asyncio.sleep(0.28)
                    self.assertTrue(flag.active)
                    self.assertTrue(flag.holding_offline)
                    self.assertFalse(flag.failsafe_active)
                    self.assertGreater(store.count_queued("plant"), 0)

                    # 3. Restore network: backlog drains to 0 with created_at timestamps intact
                    phase["online"] = True
                    await asyncio.sleep(0.25)
                    self.assertFalse(flag.holding_offline)
                    self.assertEqual(store.count_queued("plant"), 0)
                    self.assertGreater(store.stats().flushed_total, 0)
                finally:
                    task.cancel()
                    try:
                        await task
                    except asyncio.CancelledError:
                        pass

            with (
                mock.patch("bioversee_pi.devices.pi_ingest", fake_ingest),
                mock.patch.object(plant_runner, "STATE_POLL_S", 0.04),
                mock.patch.object(plant_runner, "SENSOR_HEARTBEAT_S", 0.05),
                mock.patch("bioversee_pi.config.should_simulate", lambda s=None: True),
            ):
                asyncio.run(scenario())

            store.close()
            self.assertTrue(
                all("created_at" in row for batch in pushed_Batches for row in batch)
            )
            self.assertTrue(
                any("offline_buffer" in rep.get("pi", {}) for rep in status_reports)
            )

    def test_cold_boot_while_offline_restores_cached_plan_and_buffers(self):
        async def always_offline(settings, api_key, payload):
            raise DevicesError("DNS resolution failed")

        with tempfile.TemporaryDirectory() as tmp:
            store = OfflineStore(Path(tmp) / "offline.sqlite3")
            store.save_plant_snapshot(
                "br",
                state=plan_state(),
                policy=OfflinePolicy(mode="hold"),
            )
            cfg = types.SimpleNamespace(api_key="bvpi_x", device_id="br")
            flag = plant_runner.PlantModeFlag()

            async def scenario():
                task = asyncio.create_task(
                    plant_runner.run_plant_loop(
                        types.SimpleNamespace(), lambda: cfg, flag, store=store
                    )
                )
                try:
                    await asyncio.sleep(0.18)
                    self.assertTrue(flag.active)
                    self.assertTrue(flag.holding_offline)
                    self.assertGreater(store.count_queued("plant"), 0)
                finally:
                    task.cancel()
                    try:
                        await task
                    except asyncio.CancelledError:
                        pass

            with (
                mock.patch("bioversee_pi.devices.pi_ingest", always_offline),
                mock.patch.object(plant_runner, "STATE_POLL_S", 0.04),
                mock.patch("bioversee_pi.config.should_simulate", lambda s=None: True),
            ):
                asyncio.run(scenario())
            store.close()

    def test_shutdown_policy_switches_to_failsafe_while_still_buffering_sensors(self):
        phase = {"online": True}

        def state_with_shutdown():
            st = plan_state()
            for dev in st["devices"]:
                if dev["id"] == st["anchor_device_id"]:
                    dev["config"] = {
                        "controller": {
                            "offline": {"mode": "shutdown", "grace_sec": 10}
                        }
                    }
            return st

        async def fake_ingest(settings, api_key, payload):
            if not phase["online"]:
                raise DevicesError("Connection reset")
            if payload["action"] == "plant_state":
                return state_with_shutdown()
            return {"ok": True}

        store = OfflineStore(Path(":memory:"))
        cfg = types.SimpleNamespace(api_key="bvpi_x", device_id="br")
        flag = plant_runner.PlantModeFlag()

        async def scenario():
            # Force short grace evaluation via should_enter_failsafe mock once offline
            task = asyncio.create_task(
                plant_runner.run_plant_loop(
                    types.SimpleNamespace(), lambda: cfg, flag, store=store
                )
            )
            try:
                await asyncio.sleep(0.12)
                self.assertEqual(flag.policy.mode, "shutdown")
                phase["online"] = False
                with mock.patch.object(
                    plant_runner, "should_enter_failsafe", return_value=True
                ):
                    await asyncio.sleep(0.18)
                    self.assertTrue(flag.failsafe_active)
                    self.assertFalse(flag.holding_offline)
                    self.assertGreater(store.count_queued("plant"), 0)
            finally:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass

        with (
            mock.patch("bioversee_pi.devices.pi_ingest", fake_ingest),
            mock.patch.object(plant_runner, "STATE_POLL_S", 0.04),
            mock.patch.object(plant_runner, "SENSOR_HEARTBEAT_S", 0.04),
            mock.patch("bioversee_pi.config.should_simulate", lambda s=None: True),
        ):
            asyncio.run(scenario())
        store.close()


if __name__ == "__main__":
    unittest.main()
