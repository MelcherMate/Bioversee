"""Remote interactive PTY & fallback command shell bridge for Bioversee PLC, RevPi & Raspberry Pi."""

from __future__ import annotations

import asyncio
import errno
import fcntl
import getpass
import logging
import os
import platform
import pty
import pwd
import secrets
import signal
import struct
import subprocess
import termios
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable

from bioversee_pi.config import (
    detect_lan_ip,
    detect_service_user,
    read_hardware_model,
    read_system_hostname,
)

log = logging.getLogger("bioversee.remote_shell")

MAX_OUTPUT_CHARS = 24_000
MAX_HISTORY_ITEMS = 20
STALE_CMD_SECONDS = 90.0
MAX_SESSION_LEASE_SECONDS = 600.0
DEFAULT_TIMEOUT_SECONDS = 25.0
MAX_TIMEOUT_SECONDS = 60.0

PTY_SCROLLBACK_BYTES = 32_768
PTY_COALESCE_S = 0.014
PTY_MAX_FRAME_CHARS = 12_000
PTY_IDLE_TIMEOUT_S = 1800.0

PtyEmitFn = Callable[[str, dict[str, Any]], Awaitable[None]]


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


def _resolve_shell_user() -> str:
    try:
        current = getpass.getuser()
    except Exception:  # noqa: BLE001
        current = (os.environ.get("USER") or "").strip()
    return current if current and current != "root" else detect_service_user()


def _set_winsize(fd: int, rows: int, cols: int) -> None:
    r = max(8, min(240, int(rows)))
    c = max(20, min(500, int(cols)))
    winsize = struct.pack("HHHH", r, c, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)


def _resolve_shell_account() -> tuple[str, str, str, int | None, int | None]:
    """Return (username, home_dir, shell_bin, uid, gid) for the real Linux user on this Pi."""
    user = _resolve_shell_user()
    try:
        pw = pwd.getpwnam(user)
        shell_bin = pw.pw_shell if pw.pw_shell and Path(pw.pw_shell).is_file() else ""
        home = pw.pw_dir if pw.pw_dir and Path(pw.pw_dir).is_dir() else str(Path.home())
        return pw.pw_name, home, shell_bin, pw.pw_uid, pw.pw_gid
    except KeyError:
        return user, str(Path.home()), "", None, None


def _pty_child_preexec(
    slave_fd: int,
    target_user: str,
    target_uid: int | None,
    target_gid: int | None,
) -> None:
    os.setsid()
    try:
        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
    except OSError:
        pass
    # If the daemon runs as root, drop the PTY session to the Pi's real Linux user (like rpi-connectd).
    if (
        target_uid is not None
        and target_gid is not None
        and target_uid != 0
        and hasattr(os, "geteuid")
        and os.geteuid() == 0
    ):
        try:
            os.initgroups(target_user, target_gid)
        except OSError:
            pass
        os.setgid(target_gid)
        os.setuid(target_uid)


class LivePtySession:
    """Persistent POSIX pseudo-terminal streamed live over Realtime WebSocket Broadcast."""

    def __init__(self, emit_fn: PtyEmitFn, initial_cwd: Path | None = None) -> None:
        self._emit = emit_fn
        user, home_dir, _shell, _uid, _gid = _resolve_shell_account()
        self.user = user
        self.home_dir = home_dir
        start_dir = initial_cwd or Path(home_dir)
        try:
            self.cwd = str(start_dir.resolve()) if start_dir.is_dir() else home_dir
        except OSError:
            self.cwd = home_dir
        self.hostname = read_system_hostname()
        self.os_info = f"{platform.system()} {platform.release()} {platform.machine()}".strip()

        self.session_id: str | None = None
        self.cols: int = 100
        self.rows: int = 28

        self._master_fd: int | None = None
        self._proc: subprocess.Popen[bytes] | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._reader_registered = False
        self._scrollback = bytearray()
        self._pending_out = bytearray()
        self._flush_task: asyncio.Task[None] | None = None
        self._watch_task: asyncio.Task[None] | None = None
        self._out_seq = 0
        self._last_activity_mono = 0.0

    @property
    def is_alive(self) -> bool:
        return (
            self._proc is not None
            and self._proc.poll() is None
            and self._master_fd is not None
        )

    def meta_payload(self, platform_id: str = "raspberry_pi") -> dict[str, Any]:
        self.hostname = read_system_hostname()
        self.user, self.home_dir, _, _, _ = _resolve_shell_account()
        return {
            "pty_active": self.is_alive,
            "session_id": self.session_id,
            "user": self.user,
            "hostname": self.hostname,
            "model": read_hardware_model(),
            "lan_ip": detect_lan_ip(),
            "platform": platform_id,
            "os_info": self.os_info,
            "cwd": self._live_proc_cwd() or self.cwd,
            "home_dir": self.home_dir,
            "cols": self.cols,
            "rows": self.rows,
        }

    def _live_proc_cwd(self) -> str | None:
        if self._proc is None or self._proc.poll() is not None:
            return None
        proc_cwd = Path(f"/proc/{self._proc.pid}/cwd")
        if proc_cwd.exists():
            try:
                resolved = str(proc_cwd.resolve())
                self.cwd = resolved
                return resolved
            except OSError:
                return None
        return None

    async def open_or_attach(
        self,
        *,
        cols: int = 100,
        rows: int = 28,
        reset: bool = False,
        platform_id: str = "raspberry_pi",
    ) -> None:
        self.cols = max(20, min(500, int(cols or 100)))
        self.rows = max(8, min(240, int(rows or 28)))
        self._last_activity_mono = time.monotonic()

        if reset and self.is_alive:
            await self.close(emit_exit=False)

        if not self.is_alive:
            self._spawn_pty()

        if self._master_fd is not None:
            try:
                _set_winsize(self._master_fd, self.rows, self.cols)
            except OSError:
                pass

        # Absorb any coalesced-but-unsent bytes into scrollback-only replay.
        # Otherwise pty_ready scrollback and the pending pty_output flush both
        # deliver the same prompt/MOTD and the browser shows doubled characters.
        flush = self._flush_task
        if flush is not None and not flush.done():
            flush.cancel()
            try:
                await flush
            except asyncio.CancelledError:
                pass
            except Exception:  # noqa: BLE001
                pass
        self._flush_task = None
        self._pending_out.clear()

        replay = self._scrollback.decode("utf-8", errors="replace")
        await self._emit(
            "pty_ready",
            {
                **self.meta_payload(platform_id),
                "scrollback": replay,
                "seq": self._out_seq,
                "plc_ts": int(time.time() * 1000),
            },
        )

    def _spawn_pty(self) -> None:
        self._cleanup_fds()
        self._loop = asyncio.get_running_loop()
        master_fd, slave_fd = pty.openpty()
        _set_winsize(master_fd, self.rows, self.cols)

        flags = fcntl.fcntl(master_fd, fcntl.F_GETFL)
        fcntl.fcntl(master_fd, fcntl.F_SETFL, flags | os.O_NONBLOCK)

        user, home_dir, acct_shell, uid, gid = _resolve_shell_account()
        self.user = user
        self.home_dir = home_dir

        shell_candidates = [
            acct_shell,
            os.environ.get("SHELL") or "",
            "/bin/bash",
            "/usr/bin/bash",
            "/bin/zsh",
            "/bin/sh",
        ]
        shell_bin = next(
            (s for s in shell_candidates if s and Path(s).is_file()), "/bin/sh"
        )
        # Spawn a login shell (like rpi-connectd) so ~/.profile and ~/.bashrc set the Pi's authentic PS1
        shell_args = [shell_bin, "-l"] if shell_bin.endswith(("bash", "zsh")) else [shell_bin, "-i"]

        env = os.environ.copy()
        env.update(
            {
                "TERM": "xterm-256color",
                "COLORTERM": "truecolor",
                # Encourage colored CLI output in the remote shell (systemctl, ls, grep, …).
                "FORCE_COLOR": "1",
                "CLICOLOR": "1",
                "CLICOLOR_FORCE": "1",
                "SYSTEMD_COLORS": "1",
                "COLUMNS": str(self.cols),
                "LINES": str(self.rows),
                "HOME": home_dir,
                "USER": user,
                "LOGNAME": user,
                "SHELL": shell_bin,
                "PYTHONUNBUFFERED": "1",
            }
        )

        spawn_cwd = home_dir if Path(home_dir).is_dir() else self.cwd
        self.cwd = spawn_cwd
        try:
            proc = subprocess.Popen(
                shell_args,
                stdin=slave_fd,
                stdout=slave_fd,
                stderr=slave_fd,
                cwd=spawn_cwd,
                env=env,
                preexec_fn=lambda: _pty_child_preexec(slave_fd, user, uid, gid),
                close_fds=True,
            )
        except Exception:
            os.close(slave_fd)
            os.close(master_fd)
            raise

        os.close(slave_fd)
        self._master_fd = master_fd
        self._proc = proc
        self.session_id = f"pty-{secrets.token_hex(5)}"
        self._scrollback.clear()
        self._pending_out.clear()
        self._out_seq = 0
        self._last_activity_mono = time.monotonic()

        self._loop.add_reader(master_fd, self._on_master_readable)
        self._reader_registered = True
        self._watch_task = asyncio.create_task(
            self._watch_lifecycle(), name="pty-lifecycle"
        )
        log.info(
            "Opened live PTY session %s (pid=%s, shell=%s, %sx%s)",
            self.session_id,
            proc.pid,
            shell_bin,
            self.cols,
            self.rows,
        )

    def _on_master_readable(self) -> None:
        fd = self._master_fd
        if fd is None:
            return
        try:
            chunk = os.read(fd, 8192)
        except OSError as exc:
            if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                return
            # EIO on Linux means the slave side of the PTY closed (shell exited).
            self._remove_reader()
            return

        if not chunk:
            self._remove_reader()
            return

        self._last_activity_mono = time.monotonic()
        self._scrollback.extend(chunk)
        if len(self._scrollback) > PTY_SCROLLBACK_BYTES:
            del self._scrollback[: len(self._scrollback) - PTY_SCROLLBACK_BYTES]

        self._pending_out.extend(chunk)
        if self._flush_task is None or self._flush_task.done():
            self._flush_task = asyncio.create_task(self._flush_output_soon())

    async def _flush_output_soon(self) -> None:
        await asyncio.sleep(PTY_COALESCE_S)
        while self._pending_out:
            raw_bytes = bytes(self._pending_out)
            self._pending_out.clear()
            text = raw_bytes.decode("utf-8", errors="replace")
            for idx in range(0, len(text), PTY_MAX_FRAME_CHARS):
                piece = text[idx : idx + PTY_MAX_FRAME_CHARS]
                self._out_seq += 1
                await self._emit(
                    "pty_output",
                    {
                        "session_id": self.session_id,
                        "seq": self._out_seq,
                        "data": piece,
                        "cwd": self._live_proc_cwd() or self.cwd,
                        "plc_ts": int(time.time() * 1000),
                    },
                )

    async def write_input(self, data: str) -> None:
        if not data:
            return
        if not self.is_alive:
            await self.open_or_attach(cols=self.cols, rows=self.rows)
        fd = self._master_fd
        if fd is None:
            return
        self._last_activity_mono = time.monotonic()
        raw = data.encode("utf-8", errors="replace")
        view = memoryview(raw)
        offset = 0
        while offset < len(view):
            try:
                written = os.write(fd, view[offset:])
                offset += written
            except OSError as exc:
                if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                    await asyncio.sleep(0.005)
                    continue
                break

    async def resize(self, cols: int, rows: int) -> None:
        self.cols = max(20, min(500, int(cols or self.cols)))
        self.rows = max(8, min(240, int(rows or self.rows)))
        self._last_activity_mono = time.monotonic()
        fd = self._master_fd
        if fd is None or not self.is_alive:
            return
        try:
            _set_winsize(fd, self.rows, self.cols)
            if self._proc is not None:
                os.killpg(self._proc.pid, signal.SIGWINCH)
        except OSError:
            pass

    async def send_signal(self, sig_name: str = "SIGINT") -> None:
        self._last_activity_mono = time.monotonic()
        if not self.is_alive or self._proc is None:
            return
        if sig_name == "SIGINT" and self._master_fd is not None:
            # Writing ETX (\x03) through the PTY line discipline triggers kernel foreground SIGINT cleanly!
            await self.write_input("\x03")
            return
        sig_map = {
            "SIGINT": signal.SIGINT,
            "SIGTERM": signal.SIGTERM,
            "SIGHUP": signal.SIGHUP,
            "SIGKILL": signal.SIGKILL,
        }
        sig = sig_map.get(sig_name.upper(), signal.SIGINT)
        try:
            pgrp = (
                os.tcgetpgrp(self._master_fd)
                if self._master_fd is not None
                else self._proc.pid
            )
            os.killpg(pgrp, sig)
        except OSError:
            try:
                os.killpg(self._proc.pid, sig)
            except OSError:
                pass

    async def _watch_lifecycle(self) -> None:
        try:
            while self._proc is not None:
                rc = self._proc.poll()
                if rc is not None:
                    await asyncio.sleep(0.03)
                    if self._flush_task and not self._flush_task.done():
                        await self._flush_task
                    sid = self.session_id
                    self._cleanup_fds()
                    await self._emit(
                        "pty_exit",
                        {
                            "session_id": sid,
                            "exit_code": int(rc),
                            "plc_ts": int(time.time() * 1000),
                        },
                    )
                    return

                if (time.monotonic() - self._last_activity_mono) > PTY_IDLE_TIMEOUT_S:
                    log.info("Closing idle PTY session %s after 30m", self.session_id)
                    await self.close(emit_exit=True)
                    return

                await asyncio.sleep(0.25)
        except asyncio.CancelledError:
            return

    def _remove_reader(self) -> None:
        if self._reader_registered and self._master_fd is not None and self._loop is not None:
            try:
                self._loop.remove_reader(self._master_fd)
            except Exception:  # noqa: BLE001
                pass
        self._reader_registered = False

    def _cleanup_fds(self) -> None:
        self._remove_reader()
        if self._master_fd is not None:
            try:
                os.close(self._master_fd)
            except OSError:
                pass
            self._master_fd = None
        self._proc = None
        self.session_id = None

    async def close(self, *, emit_exit: bool = False) -> None:
        sid = self.session_id
        if self._watch_task is not None and self._watch_task is not asyncio.current_task():
            self._watch_task.cancel()
            try:
                await self._watch_task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
            self._watch_task = None

        proc = self._proc
        if proc is not None and proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGHUP)
            except OSError:
                pass
            for _ in range(10):
                if proc.poll() is not None:
                    break
                await asyncio.sleep(0.03)
            if proc.poll() is None:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except OSError:
                    try:
                        proc.kill()
                    except OSError:
                        pass

        rc = proc.returncode if proc is not None and proc.returncode is not None else 0
        self._cleanup_fds()
        if emit_exit and sid:
            await self._emit(
                "pty_exit",
                {
                    "session_id": sid,
                    "exit_code": int(rc),
                    "plc_ts": int(time.time() * 1000),
                },
            )


class RemoteShellManager:
    """Fallback one-shot remote shell command runner (used if WebSocket tickets are unavailable)."""

    def __init__(self, initial_cwd: Path | None = None) -> None:
        user, home_dir, _shell, _uid, _gid = _resolve_shell_account()
        self.user = user
        self.home_dir = home_dir
        start_dir = initial_cwd or Path(home_dir)
        try:
            self.cwd = str(start_dir.resolve()) if start_dir.is_dir() else home_dir
        except OSError:
            self.cwd = home_dir
        self.hostname = read_system_hostname()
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
        self.hostname = read_system_hostname()
        self.user, self.home_dir, _, _, _ = _resolve_shell_account()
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
        if self.last_seq is None:
            self.hydrate_from_cloud(None, req)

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
                try:
                    out_b, err_b = await asyncio.wait_for(
                        asyncio.shield(self._task), timeout=0.12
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

        if not isinstance(req, dict):
            return False
        seq = req.get("seq")
        if not isinstance(seq, int) or seq <= (self.last_seq or 0):
            return False

        cmd = str(req.get("cmd") or "").strip()
        if not cmd:
            self.last_seq = seq
            return True

        req_dt = _parse_iso(req.get("requested_at"))
        if req_dt is not None and (_utc_now() - req_dt).total_seconds() > STALE_CMD_SECONDS:
            log.info("Skipping stale remote command seq=%s (>90s old)", seq)
            self.last_seq = seq
            return True

        await self._start_command(req)
        if self._task is not None:
            try:
                out_b, err_b = await asyncio.wait_for(
                    asyncio.shield(self._task), timeout=0.2
                )
                rc = (
                    self._proc.returncode
                    if self._proc is not None and self._proc.returncode is not None
                    else 0
                )
                self._finish_running(out_b, err_b, rc)
                return True
            except asyncio.TimeoutError:
                self._running_reported = True
                return True
        return True
