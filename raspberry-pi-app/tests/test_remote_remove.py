"""The website asks a controller to remove Bioversee before it deletes the plant."""

from __future__ import annotations

import subprocess
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from bioversee_pi.agent import remote_remove
from bioversee_pi.devices import DevicesError

NOW = datetime(2026, 12, 23, 12, 0, tzinfo=timezone.utc)


def request(req_id: str = "rm-1", *, age_s: float = 5, **extra) -> dict:
    asked = NOW - timedelta(seconds=age_s)
    return {
        "pi": {
            "hostname": "pi-lab",
            "remove": {
                "id": req_id,
                "requested_at": asked.isoformat().replace("+00:00", "Z"),
                "expires_at": (asked + timedelta(minutes=10)).isoformat(),
                **extra,
            },
        }
    }


class PendingRequestTest(unittest.TestCase):
    def test_new_request(self) -> None:
        self.assertEqual(remote_remove.pending_request(request(), None, NOW), "rm-1")

    def test_nothing_to_do(self) -> None:
        for config in ({}, {"pi": {}}, {"pi": {"remove": None}}, {"pi": {"remove": "yes"}}, {"pi": {"remove": {}}}):
            self.assertIsNone(remote_remove.pending_request(config, None, NOW), config)

    def test_handled_or_answered_requests_are_not_repeated(self) -> None:
        self.assertIsNone(remote_remove.pending_request(request(), "rm-1", NOW))
        answered = request()
        answered["pi"]["remove_status"] = {"id": "rm-1", "state": "removing"}
        self.assertIsNone(remote_remove.pending_request(answered, None, NOW))
        # An answer to an older request doesn't block a new one.
        answered["pi"]["remove_status"] = {"id": "rm-0", "state": "failed"}
        self.assertEqual(remote_remove.pending_request(answered, None, NOW), "rm-1")

    def test_cancelled_old_expired_or_undated_requests_are_ignored(self) -> None:
        self.assertIsNone(remote_remove.pending_request(request(cancelled=True), None, NOW))
        self.assertIsNone(remote_remove.pending_request(request(age_s=20 * 60), None, NOW))
        expired = request()
        expired["pi"]["remove"]["expires_at"] = (NOW - timedelta(minutes=6)).isoformat()
        self.assertIsNone(remote_remove.pending_request(expired, None, NOW))
        undated = request()
        del undated["pi"]["remove"]["requested_at"]
        self.assertIsNone(remote_remove.pending_request(undated, None, NOW))
        future = request(age_s=-10 * 60)
        self.assertIsNone(remote_remove.pending_request(future, None, NOW))

    def test_small_clock_differences_are_fine(self) -> None:
        self.assertEqual(remote_remove.pending_request(request(age_s=-60), None, NOW), "rm-1")
        late = request()
        late["pi"]["remove"]["expires_at"] = (NOW - timedelta(minutes=2)).isoformat()
        self.assertEqual(remote_remove.pending_request(late, None, NOW), "rm-1")


class HandleRequestTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.settings = SimpleNamespace(install_prefix="/opt/bioversee-pi")
        self.ingest = mock.AsyncMock(return_value={"ok": True})
        self.start = mock.Mock(return_value=(True, "bioversee-uninstall-20261223120000.service"))

    async def run_handler(self, config: dict, handled: str | None = None) -> str | None:
        return await remote_remove.handle_remove_request(
            self.settings, "bvpi_key", config, handled, now=NOW, start=self.start, ingest=self.ingest
        )

    def sent_states(self) -> list[dict]:
        return [c.args[2]["config"]["pi"]["remove_status"] for c in self.ingest.await_args_list]

    async def test_confirms_first_then_starts_the_uninstall(self) -> None:
        order: list[str] = []
        self.ingest.side_effect = lambda *_a: order.append("confirm") or {"ok": True}
        self.start.side_effect = lambda _s: order.append("start") or (True, "unit")

        handled = await self.run_handler(request())

        self.assertEqual(handled, "rm-1")
        self.assertEqual(order, ["confirm", "start"])
        [state] = self.sent_states()
        self.assertEqual((state["id"], state["state"]), ("rm-1", "removing"))
        self.assertEqual(self.ingest.await_args.args[1], "bvpi_key")

    async def test_runs_once_per_request(self) -> None:
        handled = await self.run_handler(request())
        handled = await self.run_handler(request(), handled)
        self.assertEqual(self.start.call_count, 1)
        self.assertEqual(handled, "rm-1")

    async def test_no_uninstall_without_a_confirmation(self) -> None:
        self.ingest.side_effect = DevicesError("Invalid device key")
        handled = await self.run_handler(request())
        self.assertIsNone(handled)  # tried again on the next sync
        self.start.assert_not_called()

    async def test_failed_start_is_reported(self) -> None:
        self.start.return_value = (False, "sudo: a password is required")
        handled = await self.run_handler(request())
        self.assertEqual(handled, "rm-1")
        states = self.sent_states()
        self.assertEqual([s["state"] for s in states], ["removing", "failed"])
        self.assertEqual(states[1]["error"], "sudo: a password is required")

    async def test_nothing_happens_without_a_request(self) -> None:
        self.assertEqual(await self.run_handler({"pi": {"hostname": "pi-lab"}}, "rm-0"), "rm-0")
        self.ingest.assert_not_awaited()
        self.start.assert_not_called()


class StartRemovalTest(unittest.TestCase):
    def test_runs_the_helper_with_sudo(self) -> None:
        settings = SimpleNamespace(install_prefix="/opt/bioversee-pi")
        done = subprocess.CompletedProcess([], 0, stdout="bioversee-uninstall-1.service\n", stderr="")
        with mock.patch.object(Path, "is_file", return_value=True), \
                mock.patch.object(remote_remove, "detect_service_user", return_value="pi"), \
                mock.patch.object(Path, "home", return_value=Path("/home/pi")), \
                mock.patch.object(remote_remove.subprocess, "run", return_value=done) as run:
            ok, detail = remote_remove.start_removal(settings)
        self.assertTrue(ok)
        self.assertEqual(detail, "bioversee-uninstall-1.service")
        self.assertEqual(
            run.call_args.args[0],
            ["sudo", "-n", "/opt/bioversee-pi/bin/bioversee-privileged", "uninstall-start", "pi", "/home/pi"],
        )

    def test_missing_helper_or_failing_sudo(self) -> None:
        settings = SimpleNamespace(install_prefix="/nonexistent/bioversee")
        ok, detail = remote_remove.start_removal(settings)
        self.assertFalse(ok)
        self.assertIn("missing", detail)
        failed = subprocess.CompletedProcess([], 1, stdout="", stderr="sudo: a password is required\n")
        with mock.patch.object(Path, "is_file", return_value=True), \
                mock.patch.object(remote_remove.subprocess, "run", return_value=failed):
            ok, detail = remote_remove.start_removal(SimpleNamespace(install_prefix="/opt/bioversee-pi"))
        self.assertFalse(ok)
        self.assertEqual(detail, "sudo: a password is required")


class HelperScriptTest(unittest.TestCase):
    def test_uninstall_start_runs_uninstall_in_its_own_unit(self) -> None:
        script = (Path(__file__).resolve().parents[1] / "packaging" / "bioversee-privileged").read_text()
        block = script.split("  uninstall-start)", 1)[1].split(";;", 1)[0]
        self.assertIn("systemd-run", block)
        self.assertIn("--collect", block)
        self.assertIn('"$0" uninstall "$1" "$2"', block)
        self.assertIn("mktemp /tmp/", block)
        self.assertIn("uninstall-start", script.split("Usage: bioversee-privileged", 1)[1])


if __name__ == "__main__":
    unittest.main()
