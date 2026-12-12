"""Reading the wiring works with an older pi-ingest that has no plan_get."""

from __future__ import annotations

import asyncio
import unittest
from typing import Any
from unittest import mock

from bioversee_pi import devices
from bioversee_pi.config import AppSettings
from bioversee_pi.devices import DevicesError


def run(calls: list[str], *, new: bool, plan: Any) -> Any:
    async def fake(_settings: Any, _key: str, body: dict[str, Any]) -> dict[str, Any]:
        calls.append(body["action"])
        if body["action"] == "plan_get":
            if not new:
                raise DevicesError('{"ok":false,"error":"Unknown action: plan_get"}')
            return {"ok": True, "plan": plan}
        if body["action"] == "actuators":
            return {"ok": True, "config": {"controller": {}, **({"plc_plan": plan} if plan else {})}}
        raise AssertionError(body)

    with mock.patch.object(devices, "pi_ingest", fake):
        return asyncio.run(devices.plan_get(AppSettings(), "bvpi_x"))


class PlanGetFallbackTest(unittest.TestCase):
    def test_new_function(self) -> None:
        calls: list[str] = []
        self.assertEqual(run(calls, new=True, plan={"revision": 2}), {"revision": 2})
        self.assertEqual(calls, ["plan_get"])

    def test_old_function_reads_the_device_config(self) -> None:
        calls: list[str] = []
        self.assertEqual(run(calls, new=False, plan={"revision": 2}), {"revision": 2})
        self.assertEqual(calls, ["plan_get", "actuators"])

    def test_old_function_without_a_plan(self) -> None:
        self.assertIsNone(run([], new=False, plan=None))

    def test_other_errors_are_not_hidden(self) -> None:
        async def fake(*_a: Any) -> dict[str, Any]:
            raise DevicesError("Invalid or revoked device key")

        with mock.patch.object(devices, "pi_ingest", fake):
            with self.assertRaises(DevicesError):
                asyncio.run(devices.plan_get(AppSettings(), "bvpi_x"))


if __name__ == "__main__":
    unittest.main()
