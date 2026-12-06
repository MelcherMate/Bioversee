"""Google / website OAuth launcher for the Bioversee Pi desktop app.

Prefers a real browser popup window (Chromium/Chrome `--app=` or Firefox/xdg-open)
because Google blocks embedded WebKitGTK/WKWebView logins (`disallowed_useragent`)
and `.venv` installs often lack system `PyGObject` (`gi`) bindings for `pywebview`.
Falls back to `pywebview` (via the current Python or system `/usr/bin/python3`) if
no desktop browser is available.
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
import tempfile
import time
import webbrowser
from pathlib import Path
from typing import Any

log = logging.getLogger("bioversee.oauth_webview")

_oauth_proc: subprocess.Popen[Any] | None = None
_oauth_is_embedded = False


def _spawn_with_check(
    cmd: list[str],
    *,
    env: dict[str, str] | None = None,
    wait_s: float = 0.25,
) -> tuple[subprocess.Popen[Any] | None, str]:
    """Spawn cmd without stalling on stdio pipes; detect quick non-zero exits."""
    log_path = Path(tempfile.gettempdir()) / "bioversee-oauth.log"
    err_fh = None
    try:
        err_fh = log_path.open("w", encoding="utf-8")
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=err_fh,
            env=env,
            start_new_session=True,
        )
    except OSError as exc:
        if err_fh is not None:
            err_fh.close()
        return None, str(exc)
    finally:
        if err_fh is not None:
            err_fh.close()

    time.sleep(wait_s)
    rc = proc.poll()
    if rc is not None and rc != 0:
        detail = ""
        try:
            detail = log_path.read_text(encoding="utf-8", errors="ignore").strip()
        except OSError:
            pass
        return None, detail or f"{cmd[0]} exited with code {rc}"
    return proc, ""


def _open_via_browser(
    url: str,
    *,
    screen_size: tuple[int, int] | None = None,
) -> tuple[str | None, str]:
    """Launch OAuth URL in a real desktop browser popup window."""
    global _oauth_proc, _oauth_is_embedded
    errors: list[str] = []

    win_w, win_h = 500, 700
    pos_flag: list[str] = []
    if screen_size and screen_size[0] > win_w and screen_size[1] > win_h:
        pos_x = max(0, (screen_size[0] - win_w) // 2)
        pos_y = max(0, (screen_size[1] - win_h) // 2)
        pos_flag = [f"--window-position={pos_x},{pos_y}"]

    # 1. Chromium / Chrome `--app=` opens a clean 500x700 centered popup window.
    for binary in (
        "chromium",
        "chromium-browser",
        "google-chrome",
        "google-chrome-stable",
        "brave-browser",
        "microsoft-edge",
    ):
        exe = shutil.which(binary)
        if not exe:
            continue
        proc, err = _spawn_with_check(
            [exe, f"--app={url}", "--new-window", f"--window-size={win_w},{win_h}", *pos_flag]
        )
        if proc is not None:
            _oauth_proc = proc
            _oauth_is_embedded = False
            log.info("Opened OAuth browser window (%s) pid=%s", binary, proc.pid)
            return binary, ""
        if err:
            errors.append(f"{binary}: {err}")

    # 2. Firefox new window
    for binary in ("firefox", "firefox-esr"):
        exe = shutil.which(binary)
        if not exe:
            continue
        proc, err = _spawn_with_check([exe, "--new-window", url])
        if proc is not None:
            _oauth_proc = proc
            _oauth_is_embedded = False
            log.info("Opened OAuth browser window (%s) pid=%s", binary, proc.pid)
            return binary, ""
        if err:
            errors.append(f"{binary}: {err}")

    # 3. Desktop opener (`open` on macOS, `xdg-open` on Linux) or `webbrowser`
    opener = shutil.which("open" if sys.platform == "darwin" else "xdg-open")
    if opener:
        proc, err = _spawn_with_check([opener, url], wait_s=0.15)
        if proc is not None:
            _oauth_proc = proc
            _oauth_is_embedded = False
            log.info("Opened OAuth URL via %s pid=%s", opener, proc.pid)
            return Path(opener).name, ""
        if err:
            errors.append(f"{opener}: {err}")

    try:
        if webbrowser.open(url, new=1):
            _oauth_is_embedded = False
            log.info("Opened OAuth URL via webbrowser")
            return "webbrowser", ""
    except Exception as exc:  # noqa: BLE001
        errors.append(f"webbrowser: {exc}")

    return None, "; ".join(errors)


def _open_via_webview(url: str) -> tuple[bool, str]:
    """Fallback to embedded pywebview (including system python3 for PyGObject)."""
    global _oauth_proc, _oauth_is_embedded
    pkg_root = str(Path(__file__).resolve().parents[2])
    errors: list[str] = []

    candidates: list[tuple[str, dict[str, str] | None]] = [(sys.executable, None)]
    sys_py = Path("/usr/bin/python3")
    if sys_py.is_file() and str(sys_py) != sys.executable:
        env = dict(os.environ)
        existing_pp = env.get("PYTHONPATH", "")
        env["PYTHONPATH"] = f"{pkg_root}{os.pathsep}{existing_pp}" if existing_pp else pkg_root
        candidates.append((str(sys_py), env))

    for python_exe, env in candidates:
        proc, err = _spawn_with_check(
            [python_exe, "-m", "bioversee_pi.wizard.oauth_webview", url],
            env=env,
            wait_s=0.4,
        )
        if proc is not None and proc.poll() is None:
            _oauth_proc = proc
            _oauth_is_embedded = True
            log.info("Opened OAuth webview pid=%s via %s", proc.pid, python_exe)
            return True, ""
        if err:
            errors.append(err.splitlines()[-1])

    return False, "; ".join(errors)


def open_oauth_window(url: str, *, screen_size: tuple[int, int] | None = None) -> str:
    """Open the OAuth URL in a browser popup window, with pywebview fallback."""
    close_oauth_window()
    launcher, browser_err = _open_via_browser(url, screen_size=screen_size)
    if launcher:
        return launcher
    ok, webview_err = _open_via_webview(url)
    if ok:
        return "pywebview"
    detail = webview_err or browser_err or "no browser or GUI webview available"
    raise RuntimeError(
        f"Could not open Google sign-in window ({detail}). Open manually: {url}"
    )


def close_oauth_window() -> None:
    """Terminate an embedded OAuth webview if one was launched (leave user browsers alone)."""
    global _oauth_proc, _oauth_is_embedded
    if _oauth_proc is None:
        return
    if _oauth_is_embedded:
        try:
            if _oauth_proc.poll() is None:
                _oauth_proc.terminate()
                try:
                    _oauth_proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    _oauth_proc.kill()
        except Exception:  # noqa: BLE001
            pass
    _oauth_proc = None
    _oauth_is_embedded = False


def _run_window(url: str) -> None:
    try:
        import webview
    except ImportError as exc:
        raise SystemExit(
            "pywebview is required for Google sign-in.\n"
            "Install with: pip install pywebview\n"
            "On Raspberry Pi OS also: sudo apt install gir1.2-webkit2-4.1"
        ) from exc

    webview.create_window(
        "Sign in to Bioversee",
        url,
        width=520,
        height=760,
        background_color="#F2F4F3",
    )
    webview.start()


def main(argv: list[str] | None = None) -> None:
    args = list(argv if argv is not None else sys.argv[1:])
    if not args:
        raise SystemExit("Usage: python -m bioversee_pi.wizard.oauth_webview <url>")
    _run_window(args[0])


if __name__ == "__main__":
    main()
