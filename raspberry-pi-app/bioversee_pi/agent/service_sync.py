"""Remote systemd service-file provisioning for Bioversee Pi & Revolution Pi."""

from __future__ import annotations

import logging
import os
import pwd
import re
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bioversee_pi.config import (
    AgentServiceEntry,
    detect_service_user,
    load_local_config,
    save_local_config,
)

log = logging.getLogger("bioversee.service_sync")

_SYSTEMD_DIR = Path("/etc/systemd/system")
_UNIT_RE = re.compile(r"^bioversee-agent(-[a-z0-9-]+)?\.service$")
_PRIVILEGED_CANDIDATES = (
    Path("/opt/bioversee-pi/bin/bioversee-privileged"),
    Path(__file__).resolve().parents[2] / "packaging" / "bioversee-privileged",
)


def is_valid_agent_unit(unit: str | None) -> bool:
    return bool(unit and _UNIT_RE.match(unit.strip()))


def _privileged_bin() -> str | None:
    for p in _PRIVILEGED_CANDIDATES:
        if p.is_file() and os.access(p, os.X_OK):
            return str(p)
    return shutil.which("bioversee-privileged")


def _run_privileged(*args: str, input_text: str | None = None) -> subprocess.CompletedProcess[str]:
    helper = _privileged_bin()
    if helper:
        return subprocess.run(
            ["sudo", "-n", helper, *args],
            input=input_text,
            check=False,
            capture_output=True,
            text=True,
            timeout=15.0,
        )
    return subprocess.CompletedProcess(
        args=["bioversee-privileged", *args],
        returncode=127,
        stdout="",
        stderr="bioversee-privileged helper not found",
    )


def _systemctl_available() -> bool:
    return shutil.which("systemctl") is not None and _SYSTEMD_DIR.is_dir()


def probe_unit_runtime(unit: str | None = None) -> dict[str, Any]:
    target = (unit or "bioversee-agent.service").strip()
    if not _systemctl_available():
        return {
            "unit": target,
            "runtime_state": "simulated",
            "runtime_enabled": False,
        }
    unit_file = _SYSTEMD_DIR / target
    if not unit_file.exists():
        return {
            "unit": target,
            "runtime_state": "missing",
            "runtime_enabled": False,
        }
    active_res = subprocess.run(
        ["systemctl", "is-active", target],
        check=False,
        capture_output=True,
        text=True,
    )
    enabled_res = subprocess.run(
        ["systemctl", "is-enabled", target],
        check=False,
        capture_output=True,
        text=True,
    )
    state = (active_res.stdout or active_res.stderr or "unknown").strip() or "unknown"
    enabled = (enabled_res.stdout or "").strip() == "enabled"
    return {
        "unit": target,
        "runtime_state": state,
        "runtime_enabled": enabled,
    }


def write_remote_service_unit(spec: dict[str, Any]) -> dict[str, Any]:
    """Validate and install a systemd service file pushed from the website."""
    unit = str(spec.get("unit") or "").strip()
    display_name = str(spec.get("display_name") or unit.removesuffix(".service")).strip()
    content = str(spec.get("unit_content") or "")
    desired_action = str(spec.get("desired_action") or "deploy").strip()
    revision = int(spec.get("revision") or 1)
    activate = desired_action == "deploy_and_activate"

    if not is_valid_agent_unit(unit):
        return {
            "ok": False,
            "applied_revision": revision,
            "applied_at": datetime.now(timezone.utc).isoformat(),
            "runtime_state": "error",
            "runtime_enabled": False,
            "apply_error": f"Invalid systemd unit name: {unit}",
        }

    if "[Unit]" not in content or "[Service]" not in content or "[Install]" not in content:
        return {
            "ok": False,
            "applied_revision": revision,
            "applied_at": datetime.now(timezone.utc).isoformat(),
            "runtime_state": "error",
            "runtime_enabled": False,
            "apply_error": "Service file must contain [Unit], [Service], and [Install] sections",
        }

    if not content.endswith("\n"):
        content += "\n"

    # Adapt User=/Group= if the website template defaulted to 'pi' on a custom-named Pi
    fallback_user = detect_service_user()
    rewritten_lines: list[str] = []
    for line in content.splitlines():
        if line.startswith("User="):
            unit_user = line.split("=", 1)[1].strip()
            try:
                pwd.getpwnam(unit_user)
                rewritten_lines.append(line)
            except KeyError:
                rewritten_lines.append(f"User={fallback_user}")
        elif line.startswith("Group="):
            unit_group = line.split("=", 1)[1].strip()
            try:
                pwd.getpwnam(unit_group)
                rewritten_lines.append(line)
            except KeyError:
                rewritten_lines.append(f"Group={fallback_user}")
        else:
            rewritten_lines.append(line)
    content = "\n".join(rewritten_lines) + "\n"

    # Update local config.toml service inventory regardless of simulation vs real Pi.
    cfg = load_local_config()
    cfg.active_agent_unit = unit
    cfg.agent_service_ready = True
    cfg.agent_enabled = activate
    cfg.agent_services = [s for s in cfg.agent_services if s.unit != unit]
    cfg.agent_services.append(
        AgentServiceEntry(unit=unit, name=display_name or unit, wiring=list(cfg.wiring))
    )
    save_local_config(cfg)

    if not _systemctl_available():
        log.info("Simulated systemd service deploy for %s (activate=%s)", unit, activate)
        return {
            "ok": True,
            "unit": unit,
            "applied_revision": revision,
            "applied_at": datetime.now(timezone.utc).isoformat(),
            "runtime_state": "active" if activate else "installed",
            "runtime_enabled": activate,
            "apply_error": None,
            "activate_deferred": False,
        }

    res = _run_privileged("write-unit", unit, input_text=content)
    if res.returncode != 0:
        # Fallback if helper isn't installed yet
        path = _SYSTEMD_DIR / unit
        tee_res = subprocess.run(
            ["sudo", "-n", "tee", str(path)],
            input=content,
            check=False,
            capture_output=True,
            text=True,
        )
        if tee_res.returncode != 0:
            err = (res.stderr or tee_res.stderr or "Could not write systemd unit").strip()
            return {
                "ok": False,
                "applied_revision": revision,
                "applied_at": datetime.now(timezone.utc).isoformat(),
                "runtime_state": "error",
                "runtime_enabled": False,
                "apply_error": err,
            }
        subprocess.run(["sudo", "-n", "systemctl", "daemon-reload"], check=False)

    return {
        "ok": True,
        "unit": unit,
        "applied_revision": revision,
        "applied_at": datetime.now(timezone.utc).isoformat(),
        "runtime_state": "active" if activate else "installed",
        "runtime_enabled": activate,
        "apply_error": None,
        "activate_deferred": activate,
    }


def activate_remote_service_unit(unit: str) -> tuple[bool, str | None]:
    """Enable and restart/start a Bioversee systemd service unit."""
    if not is_valid_agent_unit(unit) or not _systemctl_available():
        return True, None
    res = _run_privileged("enable-now", unit)
    if res.returncode != 0:
        res = subprocess.run(
            ["sudo", "-n", "systemctl", "enable", "--now", unit],
            check=False,
            capture_output=True,
            text=True,
        )
    if res.returncode != 0:
        return False, (res.stderr or res.stdout or f"Could not enable {unit}").strip()

    # Restart to pick up modified ExecStart / User / Restart settings cleanly.
    restart = subprocess.run(
        ["sudo", "-n", "systemctl", "restart", unit],
        check=False,
        capture_output=True,
        text=True,
    )
    if restart.returncode != 0:
        return False, (restart.stderr or restart.stdout or f"Could not restart {unit}").strip()
    return True, None
