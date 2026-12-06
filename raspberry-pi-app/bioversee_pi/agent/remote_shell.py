"""Remote interactive shell bridge for Bioversee PLC, RevPi & Raspberry Pi."""

from __future__ import annotations

import asyncio
import getpass
import logging
import os
import platform
import secrets
import signal
import socket
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bioversee_pi.config import detect_lan_ip, detect_service_user

log = logging.getLogger("bioversee.remote_shell")

MAX_OUTPUT_CHARS = 24_000
MAX_HISTORY_ITEMS = 20
STALE_CMD_SECONDS = 90.0
MAX_SESSION_LEASE_SECONDS = 600.0
DEFAULT_TIMEOUT_SECONDS = 25.0
MAX_TIMEOUT_SECONDS = 60.0


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _utc_iso() -> str:
    return _utc_now().isoformat()


def _parse_iso(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _bound_text(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + "\n… [output truncated at 24 KB]"


class RemoteShellManager:
    """Executes authenticated remote shell commands for the paired PLC / Pi."""

    def __init__(self, initial_cwd: Path | None = None) -> None:
        default_dir = Path("/opt/bioversee-pi")
        start_dir = initial_cwd or (default_dir if default_dir.is_dir() else Path.home())
        try:
            self.cwd = str(start_dir.resolve())
        except OSError:
            self.cwd = str(Path.home())
        self.home_dir = str(Path.home())
        try:
            current = getpass.getuser()
        except Exception:  # noqa: BLE001
            current = (os.environ.get("USER") or "").strip()
        # Prefer the real desktop/service account on custom-named Pis (not root/"pi").
        self.user = (
            current
            if current and current != "root"
            else detect_service_user()
        )
        self.hostname = socket.gethostname()
        self.os_info = f"{platform.system()} {platform.release()} {platform.machine()}".strip()

        self.last_seq: int | None = None
        self.history: list[dict[str, Any]] = []

        self._proc: asyncio.subprocess.Process | None = None
        self._task: asyncio.Task[tuple[bytes, bytes]] | None = None
        self._running_id: str | None = None
        self._running_seq: int = 0
        self._running_cmd: str | None = None
        self._running_cwd: str = self.cwd
        self._running_token: str = ""
        self._running_started_mono: float = 0.0
        self._running_started_iso: str | None = None
        self._running_timeout_s: float = DEFAULT_TIMEOUT_SECONDS
        self._running_reported: bool = False
        self._interrupted: bool = False

    @property
    def is_running(self) -> bool:
        return self._proc is not None and self._task is not None

    def hydrate_from_cloud(
        self,
        existing_state: dict[str, Any] | None,
        req: dict[str, Any] | None,
    ) -> None:
        """Seed last_seq & history once on startup so old commands never replay."""
        if self.last_seq is not None:
            return
        state_seq = 0
        if isinstance(existing_state, dict):
            raw_seq = existing_state.get("last_seq")
            if isinstance(raw_seq, int) and raw_seq >= 0:
                state_seq = raw_seq
            raw_hist = existing_state.get("history")
            if isinstance(raw_hist, list):
                self.history = [
                    item for item in raw_hist if isinstance(item, dict)
                ][-MAX_HISTORY_ITEMS:]
            saved_cwd = existing_state.get("cwd")
            if isinstance(saved_cwd, str) and Path(saved_cwd).is_dir():
                self.cwd = saved_cwd

        req_seq = 0
        req_stale = False
        if isinstance(req, dict) and isinstance(req.get("seq"), int):
            req_seq = int(req["seq"])
            req_dt = _parse_iso(req.get("requested_at"))
            if req_dt is None or (_utc_now() - req_dt).total_seconds() > STALE_CMD_SECONDS:
                req_stale = True

        self.last_seq = max(state_seq, req_seq if req_stale else state_seq)

    def is_session_active(self, req: dict[str, Any] | None) -> bool:
        if not isinstance(req, dict):
            return False
        until = _parse_iso(req.get("session_until"))
        if until is None:
            return False
        delta = (until - _utc_now()).total_seconds()
        return 0 < delta <= MAX_SESSION_LEASE_SECONDS

    def state_payload(self, platform_id: str = "raspberry_pi") -> dict[str, Any]:
        self.hostname = socket.gethostname()
        try:
            current = getpass.getuser()
        except Exception:  # noqa: BLE001
            current = (os.environ.get("USER") or "").strip()
        if current and current != "root":
            self.user = current
        elif not self.user or self.user == "root":
            self.user = detect_service_user()
        return {
            "online": True,
            "user": self.user,
            "hostname": self.hostname,
            "lan_ip": detect_lan_ip(),
            "platform": platform_id,
            "os_info": self.os_info,
            "cwd": self.cwd,
            "home_dir": self.home_dir,
            "heartbeat_at": _utc_iso(),
            "running_id": self._running_id,
            "running_cmd": self._running_cmd,
            "running_started_at": self._running_started_iso,
            "last_seq": self.last_seq or 0,
            "history": list(self.history[-MAX_HISTORY_ITEMS:]),
        }

    async def _kill_process_group(self, sig: int) -> None:
        if self._proc is None or self._proc.returncode is not None:
            return
        try:
            os.killpg(self._proc.pid, sig)
        except (ProcessLookupError, PermissionError, OSError):
            try:
                self._proc.kill()
            except ProcessLookupError:
                pass

    async def _start_command(self, req: dict[str, Any]) -> None:
        seq = int(req.get("seq") or 0)
        cmd_id = str(req.get("cmd_id") or f"cmd-{seq}")
        cmd = str(req.get("cmd") or "").strip()
        req_cwd = req.get("cwd")
        if isinstance(req_cwd, str) and req_cwd.strip() and Path(req_cwd).is_dir():
            self.cwd = str(Path(req_cwd).resolve())

        raw_timeout = req.get("timeout_s")
        timeout_s = (
            float(raw_timeout)
            if isinstance(raw_timeout, (int, float))
            else DEFAULT_TIMEOUT_SECONDS
        )
        timeout_s = max(2.0, min(MAX_TIMEOUT_SECONDS, timeout_s))

        token = secrets.token_hex(6)
        wrapped = (
            f"{cmd}\n"
            f"__bv_ec=$?\n"
            f'printf "\\n__BV_PWD_{token}__:%s\\n" "$PWD"\n'
            f"exit $__bv_ec"
        )

        env = os.environ.copy()
        env.update(
            {
                "TERM": "xterm-256color",
                "COLORTERM": "truecolor",
                "COLUMNS": "120",
                "LINES": "36",
                "DEBIAN_FRONTEND": "noninteractive",
                "GIT_TERMINAL_PROMPT": "0",
                "PAGER": "cat",
                "SYSTEMD_PAGER": "cat",
                "PYTHONUNBUFFERED": "1",
            }
        )

        shell_bin = "/bin/bash" if Path("/bin/bash").is_file() else "/bin/sh"
        proc = await asyncio.create_subprocess_exec(
            shell_bin,
            "-c",
            wrapped,
            cwd=self.cwd if Path(self.cwd).is_dir() else self.home_dir,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
            start_new_session=True,
        )
        self._proc = proc
        self._task = asyncio.create_task(proc.communicate())
        self._running_id = cmd_id
        self._running_seq = seq
        self._running_cmd = cmd
        self._running_cwd = self.cwd
        self._running_token = token
        self._running_started_mono = time.monotonic()
        self._running_started_iso = _utc_iso()
        self._running_timeout_s = timeout_s
        self._running_reported = False
        self._interrupted = False

    def _extract_pwd(self, raw_stdout: str, token: str) -> str:
        marker = f"__BV_PWD_{token}__:"
        idx = raw_stdout.rfind(marker)
        if idx < 0:
            return raw_stdout
        before = raw_stdout[:idx]
        if before.endswith("\n"):
            before = before[:-1]
        after = raw_stdout[idx + len(marker) :]
        new_pwd = after.splitlines()[0].strip() if after else ""
        if new_pwd and Path(new_pwd).is_dir():
            self.cwd = new_pwd
        return before

    def _finish_running(
        self,
        out_bytes: bytes,
        err_bytes: bytes,
        exit_code: int,
        extra_stderr: str = "",
    ) -> None:
        raw_out = out_bytes.decode("utf-8", errors="replace")
        clean_out = self._extract_pwd(raw_out, self._running_token)
        raw_err = err_bytes.decode("utf-8", errors="replace")
        if extra_stderr:
            raw_err = f"{raw_err.rstrip()}\n{extra_stderr}".lstrip()

        duration_ms = max(1, int((time.monotonic() - self._running_started_mono) * 1000))
        entry = {
            "id": self._running_id or f"cmd-{self._running_seq}",
            "seq": self._running_seq,
            "cmd": self._running_cmd or "",
            "cwd": self._running_cwd,
            "stdout": _bound_text(clean_out),
            "stderr": _bound_text(raw_err),
            "exit_code": exit_code,
            "duration_ms": duration_ms,
            "completed_at": _utc_iso(),
        }
        self.history.append(entry)
        if len(self.history) > MAX_HISTORY_ITEMS:
            self.history = self.history[-MAX_HISTORY_ITEMS:]
        self.last_seq = max(self.last_seq or 0, self._running_seq)

        self._proc = None
        self._task = None
        self._running_id = None
        self._running_cmd = None
        self._running_started_iso = None
        self._running_reported = False
        self._interrupted = False

    async def step(self, req: dict[str, Any] | None) -> bool:
        """Advance shell execution by one tick; return True if terminal_state changed."""
        if self.last_seq is None:
            self.hydrate_from_cloud(None, req)

        # 1. Manage active running subprocess (interrupts, timeouts, completion)
        if self._proc is not None and self._task is not None:
            interrupt_id = req.get("interrupt_id") if isinstance(req, dict) else None
            if (
                interrupt_id
                and interrupt_id == self._running_id
                and not self._interrupted
            ):
                self._interrupted = True
                log.info("Interrupting remote shell command %s (SIGINT)", self._running_id)
                await self._kill_process_group(signal.SIGINT)
                try:
                    out_b, err_b = await asyncio.wait_for(self._task, timeout=1.2)
                except asyncio.TimeoutError:
                    await self._kill_process_group(signal.SIGKILL)
                    out_b, err_b = await self._task
                self._finish_running(
                    out_b,
                    err_b,
                    self._proc.returncode if self._proc.returncode is not None else 130,
                    "^C [Interrupted]",
                )
                return True

            elapsed = time.monotonic() - self._running_started_mono
            if elapsed >= self._running_timeout_s and not self._task.done():
                log.warning("Remote shell command %s timed out after %.1fs", self._running_id, elapsed)
                await self._kill_process_group(signal.SIGTERM)
                try:
                    out_b, err_b = await asyncio.wait_for(self._task, timeout=1.0)
                except asyncio.TimeoutError:
                    await self._kill_process_group(signal.SIGKILL)
                    out_b, err_b = await self._task
                self._finish_running(
                    out_b,
                    err_b,
                    124,
                    f"[Command timed out after {int(self._running_timeout_s)}s]",
                )
                return True

            if not self._task.done():
                # Wait briefly so fast commands (<300ms) complete in a single round-trip!
                try:
                    out_b, err_b = await asyncio.wait_for(
                        asyncio.shield(self._task), timeout=0.32
                    )
                except asyncio.TimeoutError:
                    if not self._running_reported:
                        self._running_reported = True
                        return True
                    return False

            out_b, err_b = await self._task
            rc = self._proc.returncode if self._proc.returncode is not None else 0
            self._finish_running(out_b, err_b, rc)
            return True

        # 2. Start next pending command if seq > last_seq and fresh
        if not isinstance(req, dict):
            return False
        seq = req.get("seq")
        if not isinstance(seq, int) or seq <= (self.last_seq or 0):
            return False

        cmd = str(req.get("cmd") or "").strip()
        if not cmd:
            # Session wakeup / heartbeat ping with no command to run
            self.last_seq = seq
            return True

        req_dt = _parse_iso(req.get("requested_at"))
        if req_dt is not None and (_utc_now() - req_dt).total_seconds() > STALE_CMD_SECONDS:
            log.info("Skipping stale remote command seq=%s (>90s old)", seq)
            self.last_seq = seq
            return True

        await self._start_command(req)
        # Wait up to 0.35s immediately so fast commands complete in one cycle!
        if self._task is not None:
            try:
                out_b, err_b = await asyncio.wait_for(
                    asyncio.shield(self._task), timeout=0.35
                )
                rc = self._proc.returncode if self._proc is not None and self._proc.returncode is not None else 0
                self._finish_running(out_b, err_b, rc)
                return True
            except asyncio.TimeoutError:
                self._running_reported = True
                return True
        return True
