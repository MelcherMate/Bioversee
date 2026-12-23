from __future__ import annotations

import getpass
import os
import pwd
import socket
import tomllib
from pathlib import Path
from typing import Any

import tomli_w
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

CONFIG_DIR = Path(
    os.environ.get("BIOVERSEE_CONFIG_DIR", Path.home() / ".config" / "bioversee")
)
CONFIG_PATH = CONFIG_DIR / "config.toml"
SESSION_PATH = CONFIG_DIR / "session.toml"


class WiringEntry(BaseModel):
    bcm: int | None = None
    physical: list[int] = Field(default_factory=list)
    role: str  # sensor | actuator | power | ground | unknown
    name: str
    driver: str = "generic"
    confirmed: bool = False
    i2c_address: int | None = None
    one_wire_id: str | None = None
    # Industrial Revolution Pi / PLC symbolic channel fields (optional)
    revpi_io: str | None = None
    scale_min: float | None = None
    scale_max: float | None = None


class ControllerProfile(BaseModel):
    platform: str = "raspberry_pi"  # raspberry_pi | revpi_connect | revpi_core | revpi_compact | plc_modbus
    modules: list[str] = Field(default_factory=lambda: ["gpio_40pin"])
    protocol: str = "pi_ingest"  # pi_ingest | picontrol | modbus_tcp | opcua | codesys
    host: str | None = None
    poll_ms: int = 5000


class AgentServiceEntry(BaseModel):
    """User-named systemd unit for the background agent."""

    unit: str  # e.g. bioversee-agent.service
    name: str  # display name chosen by the user
    wiring: list[WiringEntry] = Field(default_factory=list)


class LocalConfig(BaseModel):
    device_id: str | None = None
    device_name: str | None = None
    device_type: str | None = None
    api_key: str | None = None
    credential_id: str | None = None
    supabase_url: str | None = None
    supabase_anon_key: str | None = None
    wiring: list[WiringEntry] = Field(default_factory=list)
    controller: ControllerProfile = Field(default_factory=ControllerProfile)
    agent_enabled: bool = False
    language: str = "en"
    active_agent_unit: str = "bioversee-agent.service"
    agent_services: list[AgentServiceEntry] = Field(default_factory=list)
    agent_service_ready: bool = False
    # Set by `bioversee-pair token`: the website's PLC wizard chose the unit this
    # PLC is connected to, so the Pi shows it and doesn't offer another one.
    device_locked: bool = False
    plc_id: str | None = None
    device_tag: str | None = None
    plant_name: str | None = None


def locked_unit_label(cfg: LocalConfig) -> str:
    """The unit a website-installed PLC is connected to, e.g. "BR-101 (Plant A)"."""
    unit = (cfg.device_tag or cfg.device_name or "its unit").strip()
    return f"{unit} ({cfg.plant_name})" if cfg.plant_name else unit


def is_device_locked(cfg: LocalConfig) -> bool:
    """Paired through a website install command, so the unit can't be changed here."""
    return bool(cfg.device_locked and cfg.device_id and cfg.api_key)


def device_lock_message(cfg: LocalConfig) -> str:
    """Why the unit can't be changed on the Pi, and where to change it."""
    return (
        f"{cfg.plc_id or 'This PLC'} is connected to {locked_unit_label(cfg)} by its install "
        "command from bioversee.com, so the unit can't be changed on this Pi. To connect it "
        "to another unit, create a new install command in the PLC wizard on the website."
    )


def clear_device_lock(cfg: LocalConfig) -> None:
    cfg.device_locked = False
    cfg.plc_id = None
    cfg.device_tag = None
    cfg.plant_name = None


def device_lock_fields(cfg: LocalConfig) -> dict[str, Any]:
    """The lock as stored in config.toml (None values are left out)."""
    return {
        "device_locked": bool(cfg.device_locked),
        "plc_id": cfg.plc_id,
        "device_tag": cfg.device_tag,
        "plant_name": cfg.plant_name,
    }


def _optional_text(value: Any) -> str | None:
    text = str(value).strip() if isinstance(value, str) else ""
    return text or None


DEFAULT_SUPABASE_URL = "https://duietzxmkepkfqztfrme.supabase.co"
DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_aWXEFMXUrGdrWi2Ys8ClkQ_IpQ8wes2"


class AppSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="BIOVERSEE_", extra="ignore")

    supabase_url: str = DEFAULT_SUPABASE_URL
    supabase_anon_key: str = DEFAULT_SUPABASE_ANON_KEY
    wizard_host: str = "0.0.0.0"
    wizard_port: int = 8787
    website_url: str = "https://www.bioversee.com"
    mint_path: str = "/functions/v1/mint-device-key"
    ingest_path: str = "/functions/v1/pi-ingest"
    install_path: str = "/functions/v1/pi-install"
    simulate_gpio: bool = False
    update_repo: str = "MelcherMate/Bioversee"
    update_branch: str = "master"
    update_subdir: str = "raspberry-pi-app"
    install_prefix: str = "/opt/bioversee-pi"


SYSTEM_ENV_FILE = Path("/etc/bioversee/pi.env")


def bootstrap_env_from_system(env_file: Path | None = None) -> None:
    """Load installer-baked keys into the process if not already set."""
    path = env_file or SYSTEM_ENV_FILE
    if not path.is_file():
        return
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if not key or not value:
            continue
        if key not in os.environ or not os.environ.get(key):
            os.environ[key] = value


def detect_service_user(prefix: Path | None = None) -> str:
    """Detect the real non-root Linux user on custom-named Raspberry Pi / RevPi."""
    for env_key in ("BIOVERSEE_USER", "SUDO_USER"):
        val = (os.environ.get(env_key) or "").strip()
        if val and val != "root":
            try:
                pwd.getpwnam(val)
                return val
            except KeyError:
                pass

    try:
        current = getpass.getuser()
    except Exception:  # noqa: BLE001
        current = (os.environ.get("USER") or "").strip()
    if current and current != "root":
        return current

    target = prefix or Path(os.environ.get("BIOVERSEE_PREFIX", "/opt/bioversee-pi"))
    if target.exists():
        try:
            uid = target.stat().st_uid
            if uid != 0:
                return pwd.getpwuid(uid).pw_name
        except (KeyError, OSError):
            pass

    try:
        for entry in pwd.getpwall():
            if 1000 <= entry.pw_uid < 60000 and Path(entry.pw_dir).is_dir():
                return entry.pw_name
    except Exception:  # noqa: BLE001
        pass

    return "pi"


def detect_lan_ip() -> str | None:
    """Resolve primary outbound LAN IPv4 address without sending network traffic."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("1.1.1.1", 80))
        ip = sock.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except OSError:
        pass
    finally:
        sock.close()
    return None


def ensure_config_dir() -> Path:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    return CONFIG_DIR


def _read_device_model() -> str:
    for path in (
        Path("/proc/device-tree/model"),
        Path("/sys/firmware/devicetree/base/model"),
    ):
        if path.exists():
            try:
                return path.read_text(errors="ignore").replace("\x00", "").strip().lower()
            except OSError:
                pass
    return ""


def read_hardware_model() -> str | None:
    """Return human-readable hardware model string from the Pi / RevPi device tree."""
    for path in (
        Path("/proc/device-tree/model"),
        Path("/sys/firmware/devicetree/base/model"),
    ):
        if path.exists():
            try:
                raw = path.read_text(errors="ignore").replace("\x00", "").strip()
                if raw:
                    return raw
            except OSError:
                pass
    return None


def read_system_hostname() -> str:
    """Prefer /etc/hostname (matches what login shells print) over socket.gethostname()."""
    etc_host = Path("/etc/hostname")
    if etc_host.is_file():
        try:
            raw = etc_host.read_text(encoding="utf-8", errors="ignore").strip()
            if raw:
                return raw.splitlines()[0].strip()
        except OSError:
            pass
    return socket.gethostname()


def is_revpi() -> bool:
    if Path("/dev/piControl0").exists() or Path("/etc/revpi").exists():
        return True
    model = _read_device_model()
    return "revpi" in model or "revolution pi" in model


def detect_controller_platform() -> str:
    model = _read_device_model()
    if is_revpi():
        if "compact" in model:
            return "revpi_compact"
        if "core" in model:
            return "revpi_core"
        return "revpi_connect"
    return "raspberry_pi"


def default_controller_profile() -> ControllerProfile:
    platform = detect_controller_platform()
    host = read_system_hostname()
    if platform.startswith("revpi"):
        modules = ["revpi_mio"] if platform == "revpi_compact" else ["revpi_dio", "revpi_aio"]
        return ControllerProfile(
            platform=platform,
            modules=modules,
            protocol="picontrol",
            host=host,
            poll_ms=5000,
        )
    return ControllerProfile(
        platform="raspberry_pi",
        modules=["gpio_40pin"],
        protocol="pi_ingest",
        host=host,
        poll_ms=5000,
    )


def _resolve_readable_config_path() -> Path:
    if CONFIG_PATH.exists():
        return CONFIG_PATH
    # If running as root while a custom-named desktop user paired the device in /home/<user>:
    default_root_path = Path.home() / ".config" / "bioversee" / "config.toml"
    if (
        "BIOVERSEE_CONFIG_DIR" not in os.environ
        and CONFIG_PATH == default_root_path
        and hasattr(os, "geteuid")
        and os.geteuid() == 0
    ):
        home_root = Path("/home")
        if home_root.is_dir():
            for candidate in sorted(home_root.glob("*/.config/bioversee/config.toml")):
                if candidate.is_file():
                    return candidate
    return CONFIG_PATH


def load_local_config() -> LocalConfig:
    cfg_file = _resolve_readable_config_path()
    if not cfg_file.exists():
        return LocalConfig(controller=default_controller_profile())
    with cfg_file.open("rb") as fh:
        data = tomllib.load(fh)
    wiring_raw = data.get("wiring") or []
    language = str(data.get("language") or "en").strip().lower()
    if language not in ("en", "de", "hu"):
        language = "en"
    services_raw = data.get("agent_services") or []
    agent_services: list[AgentServiceEntry] = []
    for raw in services_raw:
        entry = AgentServiceEntry.model_validate(raw)
        agent_services.append(entry)
    active_unit = str(data.get("active_agent_unit") or "bioversee-agent.service").strip()
    if not active_unit.endswith(".service"):
        active_unit = "bioversee-agent.service"

    ctrl_raw = data.get("controller")
    controller = (
        ControllerProfile.model_validate(ctrl_raw)
        if isinstance(ctrl_raw, dict)
        else default_controller_profile()
    )
    if not controller.host:
        controller.host = read_system_hostname()

    return LocalConfig(
        device_id=data.get("device_id"),
        device_name=data.get("device_name"),
        device_type=data.get("device_type"),
        api_key=data.get("api_key"),
        credential_id=data.get("credential_id"),
        supabase_url=data.get("supabase_url"),
        supabase_anon_key=data.get("supabase_anon_key"),
        wiring=[WiringEntry.model_validate(w) for w in wiring_raw],
        controller=controller,
        agent_enabled=bool(data.get("agent_enabled", False)),
        language=language,
        active_agent_unit=active_unit,
        agent_services=agent_services,
        agent_service_ready=bool(data.get("agent_service_ready", False)),
        device_locked=bool(data.get("device_locked", False)),
        plc_id=_optional_text(data.get("plc_id")),
        device_tag=_optional_text(data.get("device_tag")),
        plant_name=_optional_text(data.get("plant_name")),
    )


def save_local_config(cfg: LocalConfig) -> None:
    ensure_config_dir()
    raw_payload: dict[str, Any] = {
        "device_id": cfg.device_id,
        "device_name": cfg.device_name,
        "device_type": cfg.device_type,
        "api_key": cfg.api_key,
        "credential_id": cfg.credential_id,
        "supabase_url": cfg.supabase_url,
        "supabase_anon_key": cfg.supabase_anon_key,
        "agent_enabled": cfg.agent_enabled,
        "language": cfg.language or "en",
        "active_agent_unit": cfg.active_agent_unit or "bioversee-agent.service",
        "agent_service_ready": bool(cfg.agent_service_ready),
        "controller": cfg.controller.model_dump(exclude_none=True),
        "agent_services": [
            {
                **s.model_dump(exclude={"wiring"}, exclude_none=True),
                "wiring": [w.model_dump(exclude_none=True) for w in s.wiring],
            }
            for s in cfg.agent_services
        ],
        "wiring": [w.model_dump(exclude_none=True) for w in cfg.wiring],
        **device_lock_fields(cfg),
    }
    payload = {k: v for k, v in raw_payload.items() if v is not None}
    with CONFIG_PATH.open("wb") as fh:
        tomli_w.dump(payload, fh)
    try:
        os.chmod(CONFIG_PATH, 0o600)
    except OSError:
        pass


def load_session() -> dict[str, Any]:
    if not SESSION_PATH.exists():
        return {}
    with SESSION_PATH.open("rb") as fh:
        return tomllib.load(fh)


def save_session(data: dict[str, Any]) -> None:
    ensure_config_dir()
    with SESSION_PATH.open("wb") as fh:
        tomli_w.dump(data, fh)
    try:
        os.chmod(SESSION_PATH, 0o600)
    except OSError:
        pass


def clear_session() -> None:
    if SESSION_PATH.exists():
        SESSION_PATH.unlink()


def is_raspberry_pi() -> bool:
    model = _read_device_model()
    if model:
        return "raspberry pi" in model or is_revpi()
    return Path("/sys/firmware/devicetree/base/model").exists()


def should_simulate(settings: AppSettings | None = None) -> bool:
    s = settings or AppSettings()
    if s.simulate_gpio:
        return True
    return not is_raspberry_pi() and not is_revpi()
