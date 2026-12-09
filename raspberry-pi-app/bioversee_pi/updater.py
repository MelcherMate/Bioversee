"""Check GitHub for newer Bioversee Pi releases and apply updates."""

from __future__ import annotations

import base64
import json
import logging
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import Any, Callable
from urllib.request import Request, urlopen

from bioversee_pi.version import __version__, compare_versions, display_version

log = logging.getLogger("bioversee.updater")

DEFAULT_REPO = os.environ.get("BIOVERSEE_UPDATE_REPO", "MelcherMate/Bioversee")
DEFAULT_BRANCH = os.environ.get("BIOVERSEE_UPDATE_BRANCH", "master")
DEFAULT_SUBDIR = os.environ.get("BIOVERSEE_UPDATE_SUBDIR", "raspberry-pi-app")
DEFAULT_PREFIX = Path(os.environ.get("BIOVERSEE_PREFIX", "/opt/bioversee-pi"))


def local_version() -> str:
    from bioversee_pi.version import read_version_file

    # Prefer installed tree VERSION when running from /opt
    installed = DEFAULT_PREFIX / "VERSION"
    if installed.exists():
        return read_version_file(installed)
    return read_version_file()


def remote_version_url(
    repo: str = DEFAULT_REPO,
    branch: str = DEFAULT_BRANCH,
    subdir: str = DEFAULT_SUBDIR,
    *,
    ref: str | None = None,
) -> str:
    # Prefer a commit SHA ref — raw.githubusercontent.com CDN often serves a
    # stale branch tip for minutes/hours after push.
    tip = (ref or branch).strip() or branch
    return f"https://raw.githubusercontent.com/{repo}/{tip}/{subdir}/VERSION"


def _http_get_text(url: str, *, timeout: float = 15.0) -> str:
    req = Request(
        url,
        headers={
            "User-Agent": f"bioversee-pi/{__version__}",
            "Cache-Control": "no-cache",
            "Pragma": "no-cache",
        },
    )
    with urlopen(req, timeout=timeout) as resp:  # noqa: S310 — fixed GitHub URL
        return resp.read().decode("utf-8")


def resolve_branch_sha(
    repo: str = DEFAULT_REPO,
    branch: str = DEFAULT_BRANCH,
    timeout: float = 15.0,
) -> str:
    """Resolve branch tip commit SHA (avoids stale raw.githubusercontent CDN)."""
    # Lightweight Git protocol: refs/heads/<branch>
    url = f"https://github.com/{repo}.git/info/refs?service=git-upload-pack"
    try:
        text = _http_get_text(url, timeout=timeout)
        needle = f"refs/heads/{branch}"
        for line in text.splitlines():
            # pkt-line payload looks like: "0045<sha> refs/heads/master\n"
            if needle in line and " " in line:
                parts = line.strip().split()
                for part in parts:
                    if len(part) == 40 and all(c in "0123456789abcdef" for c in part):
                        return part
    except Exception as exc:  # noqa: BLE001
        log.debug("git info/refs resolve failed: %s", exc)

    # Fallback: GitHub commits API
    api = f"https://api.github.com/repos/{repo}/commits/{branch}"
    raw = _http_get_text(api, timeout=timeout)
    data = json.loads(raw)
    sha = data.get("sha") if isinstance(data, dict) else None
    if not isinstance(sha, str) or len(sha) < 7:
        raise RuntimeError(f"Could not resolve tip commit for {repo}@{branch}")
    return sha


def fetch_remote_version(
    repo: str = DEFAULT_REPO,
    branch: str = DEFAULT_BRANCH,
    subdir: str = DEFAULT_SUBDIR,
    timeout: float = 15.0,
) -> tuple[str, str | None]:
    """Return (version, tip_sha). tip_sha may be None if only branch URL worked."""
    tip_sha: str | None = None
    try:
        tip_sha = resolve_branch_sha(repo, branch, timeout=timeout)
        url = remote_version_url(repo, branch, subdir, ref=tip_sha)
        text = _http_get_text(url, timeout=timeout).strip()
    except Exception as primary:  # noqa: BLE001
        # Last resort: branch tip URL (may be CDN-stale).
        try:
            url = remote_version_url(repo, branch, subdir)
            text = _http_get_text(url, timeout=timeout).strip()
        except Exception as secondary:  # noqa: BLE001
            raise RuntimeError(str(primary)) from secondary
    if not text:
        raise RuntimeError("Remote VERSION file was empty")
    return text.splitlines()[0].strip(), tip_sha


def check_for_update(
    repo: str = DEFAULT_REPO,
    branch: str = DEFAULT_BRANCH,
    subdir: str = DEFAULT_SUBDIR,
) -> dict[str, Any]:
    current = local_version()
    try:
        remote, tip_sha = fetch_remote_version(repo, branch, subdir)
    except Exception as exc:  # noqa: BLE001
        return {
            "ok": False,
            "error": str(exc),
            "current": current,
            "current_display": display_version(current),
            "update_available": False,
            "repo": repo,
            "branch": branch,
        }

    cmp = compare_versions(current, remote)
    return {
        "ok": True,
        "current": current,
        "current_display": display_version(current),
        "remote": remote,
        "remote_display": display_version(remote),
        "remote_sha": tip_sha,
        "update_available": cmp < 0,
        "up_to_date": cmp >= 0,
        "repo": repo,
        "branch": branch,
        "subdir": subdir,
    }


def _find_unwritable_path(prefix: Path) -> Path | None:
    """Return the first existing path under prefix that isn't writable, or None."""
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        return None
    if not prefix.exists():
        parent = prefix
        while not parent.exists() and parent != parent.parent:
            parent = parent.parent
        return None if os.access(parent, os.W_OK | os.X_OK) else parent
    if not os.access(prefix, os.W_OK | os.X_OK):
        return prefix
    for entry in prefix.iterdir():
        if entry.name == ".git":
            continue
        if not os.access(entry, os.W_OK):
            return entry
        if entry.is_dir() and entry.name != ".venv":
            for root, _dirs, files in os.walk(entry):
                rpath = Path(root)
                if not os.access(rpath, os.W_OK | os.X_OK):
                    return rpath
                for name in files:
                    fpath = rpath / name
                    if not os.access(fpath, os.W_OK):
                        return fpath
    venv_site = prefix / ".venv" / "lib"
    if venv_site.is_dir():
        for root, _dirs, _files in os.walk(venv_site):
            if Path(root).name == "site-packages" and not os.access(root, os.W_OK | os.X_OK):
                return Path(root)
    return None


def _parse_json_output(stdout: str) -> dict[str, Any] | None:
    text = (stdout or "").strip()
    if not text:
        return None
    idx = text.find("{")
    if idx < 0:
        return None
    try:
        data = json.loads(text[idx:])
        return data if isinstance(data, dict) else None
    except ValueError:
        return None


def _apply_update_privileged(
    *,
    prefix: Path,
    repo: str,
    branch: str,
    subdir: str,
    restart_services: bool,
    unwritable: Path | None,
    status_before: dict[str, Any],
) -> dict[str, Any]:
    """Escalate update to root via NOPASSWD bioversee-privileged or desktop pkexec."""
    defaults_match = (
        prefix == DEFAULT_PREFIX
        and repo == DEFAULT_REPO
        and branch == DEFAULT_BRANCH
        and subdir == DEFAULT_SUBDIR
    )
    if defaults_match and restart_services:
        for helper in (
            prefix / "bin" / "bioversee-privileged",
            DEFAULT_PREFIX / "bin" / "bioversee-privileged",
        ):
            if not helper.is_file():
                continue
            proc = subprocess.run(
                ["sudo", "-n", str(helper), "apply-update"],
                check=False,
                capture_output=True,
                text=True,
            )
            if proc.returncode == 0:
                parsed = _parse_json_output(proc.stdout)
                if parsed and parsed.get("ok"):
                    parsed.setdefault("launch_command", _launch_command(prefix))
                    return parsed

    pkexec = shutil.which("pkexec")
    has_gui = bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))
    updater_bin = prefix / ".venv" / "bin" / "bioversee-update"
    if pkexec and has_gui and updater_bin.is_file():
        cmd = [pkexec, str(updater_bin), "apply", "--json"]
        if not defaults_match or not restart_services:
            cmd.extend(
                [
                    "--prefix",
                    str(prefix),
                    "--repo",
                    repo,
                    "--branch",
                    branch,
                    "--subdir",
                    subdir,
                ]
            )
            if not restart_services:
                cmd.append("--no-restart")
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
        if proc.returncode == 0:
            parsed = _parse_json_output(proc.stdout)
            if parsed and parsed.get("ok"):
                parsed.setdefault("launch_command", _launch_command(prefix))
                return parsed

    target_hint = f" ({unwritable})" if unwritable else ""
    return {
        **status_before,
        "ok": False,
        "updated": False,
        "relaunch": False,
        "error": (
            f"Permission denied updating {prefix}{target_hint}. "
            f"Run once in Terminal:\nsudo {prefix}/packaging/update.sh"
        ),
    }


def apply_update(
    *,
    prefix: Path = DEFAULT_PREFIX,
    repo: str = DEFAULT_REPO,
    branch: str = DEFAULT_BRANCH,
    subdir: str = DEFAULT_SUBDIR,
    restart_services: bool = True,
    force: bool = False,
    progress_cb: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    """Download repo zip, sync raspberry-pi-app into prefix, reinstall package."""
    def emit(msg: str) -> None:
        if progress_cb is not None:
            try:
                progress_cb(msg)
            except Exception:  # noqa: BLE001
                pass

    emit(f"[1/4] Checking GitHub ({repo}@{branch})…")
    status_before = check_for_update(repo, branch, subdir)
    if not status_before.get("ok"):
        return {"ok": False, "error": status_before.get("error"), **status_before}
    if not force and not status_before.get("update_available"):
        return {
            "ok": True,
            "updated": False,
            "message": "Already up to date",
            "relaunch": False,
            **status_before,
        }

    prefix = Path(prefix)
    unwritable = _find_unwritable_path(prefix)
    if unwritable is not None:
        emit(f"[2/4] Elevating via bioversee-privileged…")
        return _apply_update_privileged(
            prefix=prefix,
            repo=repo,
            branch=branch,
            subdir=subdir,
            restart_services=restart_services,
            unwritable=unwritable,
            status_before=status_before,
        )

    tip_sha = status_before.get("remote_sha")
    if isinstance(tip_sha, str) and len(tip_sha) >= 7:
        zip_url = f"https://github.com/{repo}/archive/{tip_sha}.zip"
    else:
        zip_url = f"https://github.com/{repo}/archive/refs/heads/{branch}.zip"
    req = Request(
        zip_url,
        headers={
            "User-Agent": f"bioversee-pi/{__version__}",
            "Cache-Control": "no-cache",
        },
    )
    remote_disp = status_before.get("remote_display") or status_before.get("remote")

    try:
        with tempfile.TemporaryDirectory(prefix="bioversee-update-") as tmp:
            tmp_path = Path(tmp)
            archive = tmp_path / "repo.zip"
            emit(f"[2/4] Downloading Bioversee {remote_disp}…")
            with urlopen(req, timeout=120) as resp, archive.open("wb") as out:  # noqa: S310
                total_hdr = resp.headers.get("Content-Length") if hasattr(resp, "headers") else None
                total = int(total_hdr) if total_hdr and str(total_hdr).isdigit() else 0
                downloaded = 0
                last_pct = -10
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    out.write(chunk)
                    downloaded += len(chunk)
                    if total > 0:
                        pct = int(downloaded * 100 / total)
                        if pct >= last_pct + 20:
                            last_pct = pct
                            emit(f"      Downloaded {downloaded / (1024 * 1024):.1f} MB ({pct}%)")

            emit(f"[3/4] Unpacking & updating {prefix}…")
            with zipfile.ZipFile(archive) as zf:
                zf.extractall(tmp_path)

            # GitHub zip extracts to Repo-branch/
            candidates = [
                p / subdir
                for p in tmp_path.iterdir()
                if p.is_dir() and (p / subdir).is_dir()
            ]
            if not candidates:
                raise RuntimeError(
                    f"Could not find {subdir}/ inside downloaded archive"
                )
            source = candidates[0]

            prefix.mkdir(parents=True, exist_ok=True)
            venv = prefix / ".venv"

            # Keep .venv in place so a failed copy never deletes the environment.
            for item in source.iterdir():
                if item.name in {".venv", "__pycache__", ".git", "bioversee_pi.egg-info"}:
                    continue
                dest = prefix / item.name
                if dest.exists():
                    if dest.is_dir():
                        shutil.rmtree(dest)
                    else:
                        dest.unlink()
                if item.is_dir():
                    shutil.copytree(
                        item,
                        dest,
                        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".git"),
                    )
                else:
                    shutil.copy2(item, dest)

            pip = venv / "bin" / "pip"
            if pip.exists():
                emit("      Reinstalling Python package in .venv…")
                subprocess.run(
                    [str(pip), "install", "-e", str(prefix)],
                    check=True,
                    capture_output=True,
                    text=True,
                )
            else:
                log.warning("No venv at %s — skip pip reinstall", venv)
    except PermissionError as exc:
        if hasattr(os, "geteuid") and os.geteuid() != 0:
            return _apply_update_privileged(
                prefix=prefix,
                repo=repo,
                branch=branch,
                subdir=subdir,
                restart_services=restart_services,
                unwritable=Path(exc.filename) if exc.filename else None,
                status_before=status_before,
            )
        return {
            **status_before,
            "ok": False,
            "updated": False,
            "relaunch": False,
            "error": str(exc),
        }

    # Install helper + sudoers and restart agents in ONE sudo prompt.
    if restart_services:
        emit("[4/4] Refreshing helper & restarting Website <-> Pi bridge…")
        _post_update_privileged(prefix)

    after = local_version()
    return {
        "ok": True,
        "updated": True,
        "relaunch": True,
        "previous": status_before["current"],
        "previous_display": status_before["current_display"],
        "current": after,
        "current_display": display_version(after),
        "remote": status_before["remote"],
        "message": f"Updated to {display_version(after)} — restarting Bioversee…",
        "launch_command": _launch_command(prefix),
    }


def _launch_command(prefix: Path) -> list[str]:
    launcher = prefix / "bin" / "bioversee-launch"
    venv_app = prefix / ".venv" / "bin" / "bioversee"
    if launcher.is_file():
        return [str(launcher)]
    if venv_app.is_file():
        return [str(venv_app)]
    return ["bioversee"]


def _post_update_privileged(prefix: Path) -> None:
    """Single sudo: install privileged helper + sudoers, restart agent units only."""
    prefix = Path(prefix)
    src = prefix / "packaging" / "bioversee-privileged"
    from bioversee_pi.config import detect_service_user

    user = detect_service_user(prefix)

    # Prefer the helper we just unpacked; fall back to restarting agent only.
    if not src.is_file():
        _restart_agent_fallback()
        return

    launcher_path = prefix / "bin" / "bioversee-launch"
    icon_path = "/usr/share/pixmaps/bioversee.png"
    launcher_body = f"""#!/usr/bin/env bash
set -euo pipefail
ENV_FILE="/etc/bioversee/pi.env"
if [[ -r "${{ENV_FILE}}" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${{ENV_FILE}}"
  set +a
fi
exec "{prefix}/.venv/bin/bioversee" "$@"
"""
    desktop_body = f"""[Desktop Entry]
Version=1.0
Type=Application
Name=Bioversee
GenericName=Process control
Comment=Bioversee desktop app for this Raspberry Pi
Exec={launcher_path}
Icon={icon_path}
Terminal=false
Categories=Science;Utility;
StartupNotify=true
"""
    launcher_b64 = base64.b64encode(launcher_body.encode()).decode("ascii")
    desktop_b64 = base64.b64encode(desktop_body.encode()).decode("ascii")

    # One shell under sudo → one password / polkit prompt.
    # File payloads are base64 (no nested heredocs inside bash -c).
    script = f"""
set -euo pipefail
PREFIX={prefix!s}
USER_NAME={user!s}
USER_HOME=$(getent passwd "$USER_NAME" | cut -d: -f6 || true)
mkdir -p "$PREFIX/bin"
cp "$PREFIX/packaging/bioversee-privileged" "$PREFIX/bin/bioversee-privileged"
chmod 755 "$PREFIX/bin/bioversee-privileged"
chmod 755 "$PREFIX/packaging/update.sh" "$PREFIX/packaging/install.sh" 2>/dev/null || true
if [[ -f "$PREFIX/packaging/sudoers.bioversee" ]]; then
  sed "s|SERVICE_USER_PLACEHOLDER|$USER_NAME|g; s|/opt/bioversee-pi|$PREFIX|g" \\
    "$PREFIX/packaging/sudoers.bioversee" > /etc/sudoers.d/bioversee-pi
  chmod 440 /etc/sudoers.d/bioversee-pi
  if ! visudo -cf /etc/sudoers.d/bioversee-pi >/dev/null 2>&1; then
    rm -f /etc/sudoers.d/bioversee-pi
  fi
fi
# Replace oversized desktop icons (1024² master used to blow up the Execute dialog).
mkdir -p /usr/share/icons/hicolor/48x48/apps \\
  /usr/share/icons/hicolor/128x128/apps \\
  /usr/share/icons/hicolor/256x256/apps \\
  /usr/share/pixmaps
if [[ -f "$PREFIX/packaging/bioversee-48.png" ]]; then
  cp "$PREFIX/packaging/bioversee-48.png" /usr/share/icons/hicolor/48x48/apps/bioversee.png
  cp "$PREFIX/packaging/bioversee-48.png" /usr/share/pixmaps/bioversee.png
fi
if [[ -f "$PREFIX/packaging/bioversee-128.png" ]]; then
  cp "$PREFIX/packaging/bioversee-128.png" /usr/share/icons/hicolor/128x128/apps/bioversee.png
fi
if [[ -f "$PREFIX/packaging/bioversee-256.png" ]]; then
  cp "$PREFIX/packaging/bioversee-256.png" /usr/share/icons/hicolor/256x256/apps/bioversee.png
fi
LAUNCHER="$PREFIX/bin/bioversee-launch"
APP_DESKTOP=/usr/share/applications/bioversee.desktop
echo '{launcher_b64}' | base64 -d > "$LAUNCHER"
chmod 755 "$LAUNCHER"
echo '{desktop_b64}' | base64 -d > "$APP_DESKTOP"
chmod 644 "$APP_DESKTOP"
if [[ -n "$USER_HOME" && -d "$USER_HOME/Desktop" ]]; then
  cp "$APP_DESKTOP" "$USER_HOME/Desktop/Bioversee.desktop"
  chmod 755 "$USER_HOME/Desktop/Bioversee.desktop"
  chown "$USER_NAME:$USER_NAME" "$USER_HOME/Desktop/Bioversee.desktop" || true
  if command -v gio >/dev/null 2>&1; then
    sudo -u "$USER_NAME" gio set "$USER_HOME/Desktop/Bioversee.desktop" metadata::trusted true 2>/dev/null || true
  fi
fi
gtk-update-icon-cache -f /usr/share/icons/hicolor 2>/dev/null || true
# Drop legacy wizard unit (desktop app only) — was causing a 2nd auth prompt.
systemctl disable --now bioversee-wizard.service 2>/dev/null || true
rm -f /etc/systemd/system/bioversee-wizard.service
if [[ -f /etc/systemd/system/bioversee-agent.service ]] && id -u "$USER_NAME" >/dev/null 2>&1; then
  sed -i "s/^User=.*/User=$USER_NAME/; s/^Group=.*/Group=$USER_NAME/" /etc/systemd/system/bioversee-agent.service || true
fi
systemctl daemon-reload
"$PREFIX/bin/bioversee-privileged" restart-agents || true
"""
    try:
        cmd = (
            ["bash", "-c", script]
            if (hasattr(os, "geteuid") and os.geteuid() == 0)
            else ["sudo", "bash", "-c", script]
        )
        result = subprocess.run(
            cmd,
            check=False,
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            log.warning(
                "Privileged post-update failed (%s): %s",
                result.returncode,
                (result.stderr or result.stdout or "").strip(),
            )
            _restart_agent_fallback()
    except FileNotFoundError:
        _restart_agent_fallback()


def _restart_agent_fallback() -> None:
    """Last resort: restart only bioversee-agent.service (never the old wizard)."""
    try:
        subprocess.run(
            ["sudo", "systemctl", "try-restart", "bioversee-agent.service"],
            check=False,
            capture_output=True,
            text=True,
        )
    except FileNotFoundError:
        pass


def main() -> None:
    import argparse

    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    parser = argparse.ArgumentParser(description="Bioversee Pi updater")
    parser.add_argument(
        "command",
        nargs="?",
        default="check",
        choices=("check", "apply"),
    )
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--prefix", type=Path, default=DEFAULT_PREFIX)
    parser.add_argument("--repo", default=DEFAULT_REPO)
    parser.add_argument("--branch", default=DEFAULT_BRANCH)
    parser.add_argument("--subdir", default=DEFAULT_SUBDIR)
    parser.add_argument("--no-restart", action="store_true")
    parser.add_argument(
        "--force",
        action="store_true",
        help="Reinstall tip even when the local version string already matches",
    )
    args = parser.parse_args()

    if args.command == "check":
        result = check_for_update(repo=args.repo, branch=args.branch, subdir=args.subdir)
    else:
        def _cli_progress(msg: str) -> None:
            import sys

            print(msg, file=sys.stderr, flush=True)

        result = apply_update(
            prefix=args.prefix,
            repo=args.repo,
            branch=args.branch,
            subdir=args.subdir,
            restart_services=not args.no_restart,
            force=bool(args.force),
            progress_cb=None if args.json else _cli_progress,
        )

    if args.json:
        print(json.dumps(result, indent=2))
    elif result.get("ok") and args.command == "check":
        print(
            f"Installed {result['current_display']} "
            f"({'update available: ' + result['remote_display'] if result.get('update_available') else 'up to date'})"
        )
    elif result.get("ok"):
        print(result.get("message") or "Done")
    else:
        print(result.get("error") or "Update failed")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
