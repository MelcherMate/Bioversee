"""Website "Send & Activate" for the agent's systemd unit.

The sudoers rule installed with the app allows only bioversee-privileged
without a password, so every privileged step must go through that helper.
"""
from __future__ import annotations

import os
import shutil
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from bioversee_pi.agent import service_sync

HELPER = "/opt/bioversee-pi/bin/bioversee-privileged"
UNIT = "bioversee-agent.service"
REPO_HELPER = Path(__file__).resolve().parents[1] / "packaging" / "bioversee-privileged"


def _done(args, code=0, stderr=""):
    return subprocess.CompletedProcess(args=args, returncode=code, stdout="", stderr=stderr)


class ActivateTests(unittest.TestCase):
    def _activate(self, responder):
        calls: list[list[str]] = []

        def fake_run(args, **_kwargs):
            calls.append(list(args))
            return responder(list(args))

        with mock.patch.object(service_sync, "_systemctl_available", return_value=True), \
                mock.patch.object(service_sync, "_privileged_bin", return_value=HELPER), \
                mock.patch.object(service_sync.subprocess, "run", side_effect=fake_run):
            result = service_sync.activate_remote_service_unit(UNIT)
        return result, calls

    def test_enable_and_restart_both_use_the_helper(self):
        result, calls = self._activate(lambda args: _done(args))
        self.assertEqual(result, (True, None))
        self.assertEqual(
            calls,
            [
                ["sudo", "-n", HELPER, "enable-now", UNIT],
                ["sudo", "-n", HELPER, "restart", UNIT],
            ],
        )

    def test_never_calls_plain_sudo_systemctl_when_the_helper_works(self):
        _result, calls = self._activate(lambda args: _done(args))
        self.assertFalse(any(c[:3] == ["sudo", "-n", "systemctl"] for c in calls))

    def test_older_helper_without_restart_falls_back_to_restart_agents(self):
        def responder(args):
            if args[-2:] == ["restart", UNIT]:
                return _done(args, 1, "Usage: bioversee-privileged <restart-agents|...> [args…]")
            return _done(args)

        result, calls = self._activate(responder)
        self.assertEqual(result, (True, None))
        self.assertIn(["sudo", "-n", HELPER, "restart-agents"], calls)

    def test_password_prompt_becomes_a_fix_it_hint(self):
        def responder(args):
            return _done(args, 1, "sudo: a password is required")

        ok, err = self._activate(responder)[0]
        self.assertFalse(ok)
        self.assertIn("sudoers.d/bioversee-pi", err or "")
        self.assertNotEqual(err, "sudo: a password is required")

    def test_other_errors_pass_through(self):
        def responder(args):
            if "enable-now" in args or args[:4] == ["sudo", "-n", "systemctl", "enable"]:
                return _done(args, 1, "Failed to enable unit: Unit file is masked.")
            return _done(args)

        ok, err = self._activate(responder)[0]
        self.assertFalse(ok)
        self.assertEqual(err, "Failed to enable unit: Unit file is masked.")


@unittest.skipUnless(shutil.which("bash"), "bash not available")
class HelperScriptTests(unittest.TestCase):
    """Run packaging/bioversee-privileged against a fake systemctl."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        bin_dir = Path(self.tmp.name)
        self.log = bin_dir / "systemctl.log"
        fake = bin_dir / "systemctl"
        fake.write_text(f'#!/bin/sh\necho "$@" >> "{self.log}"\n', encoding="utf-8")
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        self.env = {**os.environ, "PATH": f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"}

    def tearDown(self):
        self.tmp.cleanup()

    def _helper(self, *args):
        return subprocess.run(
            ["bash", str(REPO_HELPER), *args],
            env=self.env,
            capture_output=True,
            text=True,
            check=False,
        )

    def test_restart_queues_the_job_without_waiting(self):
        res = self._helper("restart", UNIT)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.log.read_text().strip(), f"restart --no-block {UNIT}")

    def test_restart_refuses_other_units(self):
        res = self._helper("restart", "ssh.service")
        self.assertEqual(res.returncode, 2)
        self.assertFalse(self.log.exists())


if __name__ == "__main__":
    unittest.main()
