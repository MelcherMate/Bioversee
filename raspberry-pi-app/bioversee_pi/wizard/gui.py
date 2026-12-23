"""Native Bioversee Edge Studio & setup wizard (CustomTkinter desktop app)."""

from __future__ import annotations

import asyncio
import logging
import os
import subprocess
import sys
import threading
import tkinter as tk
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from bioversee_pi.devices import DevicesError
from bioversee_pi.i18n import LANGUAGE_OPTIONS, AppLanguage, normalize_language, t
from bioversee_pi.version import display_version
from bioversee_pi.wizard import oauth_webview, services
from bioversee_pi.wizard.callback_server import CallbackServer

log = logging.getLogger("bioversee.gui")

# Brand colors (light industrial edge studio palette)
_BG = "#F2F4F3"
_CARD = "#FFFFFF"
_SUBCARD = "#F7FAF9"
_TEXT = "#1A2B28"
_MUTED = "#5C6F6A"
_ACCENT = "#0D9488"
_ACCENT_HOVER = "#0F766E"
_ACCENT_SOFT = "#E8F5F3"
_LINE = "#D7E0DC"
_DANGER = "#B42318"
_DANGER_SOFT = "#FEE2E2"
_WARN_BG = "#FEF3C7"
_WARN_FG = "#92400E"
_INFO_BG = "#E0F2FE"
_INFO_FG = "#075985"
_OK_BG = "#DCFCE7"
_OK_FG = "#166534"
_POWER = "#F59E0B"
_GND = "#6B7280"
_ACTIVE = "#14B8A6"
_CONFIRMED = "#0F766E"
_IDLE = "#EEF2F0"
_UNKNOWN = "#CBD5E1"

STEPS = ("account", "device", "service", "wiring", "done")


def visible_steps(locked: bool) -> tuple[str, ...]:
    """Sidebar steps. A PLC installed from the website has no device step:
    the website chose its unit."""
    return tuple(s for s in STEPS if not (locked and s == "device"))


def _alive(widget: Any) -> bool:
    try:
        return bool(widget is not None and widget.winfo_exists())
    except Exception:  # noqa: BLE001
        return False


def _run_async(coro, on_ok: Callable[[Any], None], on_err: Callable[[Exception], None]) -> None:
    def worker() -> None:
        try:
            result = asyncio.run(coro)
        except Exception as exc:  # noqa: BLE001
            on_err(exc)
            return
        on_ok(result)

    threading.Thread(target=worker, name="bioversee-async", daemon=True).start()


def _run_sync(
    fn: Callable[[], Any], on_ok: Callable[[Any], None], on_err: Callable[[Exception], None]
) -> None:
    def worker() -> None:
        try:
            result = fn()
        except Exception as exc:  # noqa: BLE001
            on_err(exc)
            return
        on_ok(result)

    threading.Thread(target=worker, name="bioversee-sync", daemon=True).start()


def _try_import_ctk():
    try:
        import customtkinter as ctk

        return ctk
    except ImportError as exc:
        raise SystemExit(
            "customtkinter is required for the Bioversee desktop app.\n"
            "Install with: pip install customtkinter\n"
            "On Raspberry Pi OS also run: sudo apt install python3-tk"
        ) from exc


def _resolve_logo_path() -> Path | None:
    candidates = [
        Path(__file__).resolve().parents[2] / "packaging" / "bioversee-mark.png",
        Path("/opt/bioversee-pi/packaging/bioversee-mark.png"),
        Path(__file__).resolve().parents[2] / "packaging" / "bioversee.png",
        Path("/opt/bioversee-pi/packaging/bioversee.png"),
        Path("/usr/share/pixmaps/bioversee.png"),
        Path("/usr/share/icons/hicolor/48x48/apps/bioversee.png"),
    ]
    for path in candidates:
        if path.is_file():
            return path
    return None


def _gear_icon_image(ctk_module, *, size: int = 36):
    """Compact gear icon for sidebar Settings action."""
    try:
        import math

        from PIL import Image, ImageDraw
    except ImportError:
        return None
    scale = 4
    canvas = size * scale
    img = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse((0, 0, canvas - 1, canvas - 1), fill=_ACCENT)

    cx = cy = canvas / 2
    teeth = 8
    outer = canvas * 0.34
    inner = canvas * 0.24
    hole = canvas * 0.10
    tooth_w = math.pi / teeth * 0.45
    points: list[tuple[float, float]] = []
    for i in range(teeth):
        a0 = i * (2 * math.pi / teeth) - tooth_w
        a1 = i * (2 * math.pi / teeth) + tooth_w
        a_mid = i * (2 * math.pi / teeth)
        for angle, radius in (
            (a0 - (2 * math.pi / teeth - 2 * tooth_w) / 2, inner),
            (a0, inner),
            (a0, outer),
            (a_mid, outer * 1.08),
            (a1, outer),
            (a1, inner),
        ):
            points.append((cx + radius * math.cos(angle), cy + radius * math.sin(angle)))
    draw.polygon(points, fill="#FFFFFF")
    draw.ellipse((cx - hole, cy - hole, cx + hole, cy + hole), fill=_ACCENT)
    img = img.resize((size, size), Image.Resampling.LANCZOS)
    return ctk_module.CTkImage(light_image=img, dark_image=img, size=(size, size))


def _center_window(win: Any, width: int, height: int, parent: Any | None = None) -> None:
    """Place win centered on screen or over parent without clipping off-screen."""
    try:
        win.update_idletasks()
        sw = int(win.winfo_screenwidth() or 1280)
        sh = int(win.winfo_screenheight() or 800)
        w = min(width, max(360, sw - 32))
        h = min(height, max(320, sh - 48))
        if parent is not None and _alive(parent):
            parent.update_idletasks()
            px = int(parent.winfo_rootx() or 0)
            py = int(parent.winfo_rooty() or 0)
            pw = int(parent.winfo_width() or w)
            ph = int(parent.winfo_height() or h)
            x = px + (pw - w) // 2
            y = py + (ph - h) // 2
        else:
            x = (sw - w) // 2
            y = (sh - h) // 2
        x = max(8, min(x, max(8, sw - w - 8)))
        y = max(8, min(y, max(8, sh - h - 8)))
        win.geometry(f"{w}x{h}+{x}+{y}")
    except Exception:  # noqa: BLE001
        pass


class WizardApp:
    def __init__(self) -> None:
        self.ctk = _try_import_ctk()
        self.ctk.set_appearance_mode("light")
        self.ctk.set_default_color_theme("green")

        self.settings = services.load_settings()
        self.lang: AppLanguage = normalize_language(services.get_language())
        self.user_email: str | None = None

        self.root = self.ctk.CTk()
        self.root.title("Bioversee Edge Studio")
        self.root.update_idletasks()
        screen_w = int(self.root.winfo_screenwidth() or 1280)
        screen_h = int(self.root.winfo_screenheight() or 800)
        width = min(1120, max(880, screen_w - 48))
        height = min(720, max(560, screen_h - 64))
        self.root.minsize(min(880, screen_w), min(560, screen_h))
        self.root.configure(fg_color=_BG)
        _center_window(self.root, width, height)

        self.step = "boot"
        self.devices: list[dict[str, Any]] = []
        self.catalog: list[dict[str, Any]] = []
        self.pins: list[dict[str, Any]] = []
        self._auth_poll_job: str | None = None
        self._bridge_poll_job: str | None = None
        self._pin_labels: dict[int, Any] = {}
        self._pin_meta: dict[int, dict[str, Any]] = {}
        self._wired_pin_owners: dict[int, str] = {}
        self._catalog_by_label: dict[str, str] = {}
        self._sheet_stack: list[Any] = []
        self._logo_image = None
        self._settings_win: Any | None = None
        self._version_display = display_version()
        self._hardware_name = "Raspberry Pi"
        self._last_login_url: str | None = None
        self._auth_mode = "signin"
        self._pw_visible = False
        self._service_mode = "default"
        self._device_type_by_label: dict[str, str] = {}
        self._progress = {
            "signed_in": False,
            "has_device": False,
            "service_ready": False,
            "setup_done": False,
        }
        # Set when the PLC was installed from the website (unit fixed there):
        # {"plc_id", "unit", "plant"}.
        self._lock: dict[str, str] | None = None

        self.callback = CallbackServer(
            host="127.0.0.1",
            port=self.settings.wizard_port,
            on_complete=self._handle_oauth_callback,
        )
        self.callback.start()
        self.settings.wizard_port = self.callback.port
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)

        self._build_shell()
        self._show_boot()
        self._start_bridge_poll()

    def _tr(self, key: str, **kwargs: object) -> str:
        return t(key, self.lang, **kwargs)

    def run(self) -> None:
        self.root.mainloop()

    def _on_close(self) -> None:
        self._stop_polls()
        oauth_webview.close_oauth_window()
        try:
            self.callback.stop()
        except Exception:  # noqa: BLE001
            pass
        self.root.destroy()

    def _bring_to_front(self) -> None:
        if not _alive(self.root):
            return
        try:
            self.root.deiconify()
            self.root.lift()
            self.root.attributes("-topmost", True)
            self.root.focus_force()
            self.root.after(
                300,
                lambda: self.root.attributes("-topmost", False) if _alive(self.root) else None,
            )
        except Exception:  # noqa: BLE001
            pass

    def _handle_oauth_callback(self, payload: dict[str, Any]) -> dict[str, Any]:
        result = services.complete_browser_login(
            access_token=str(payload.get("access_token") or ""),
            refresh_token=str(payload.get("refresh_token") or ""),
            expires_at=payload.get("expires_at"),
            state=str(payload.get("state") or ""),
            email=str(payload.get("email") or ""),
        )
        if _alive(self.root):
            self.root.after(40, lambda r=result: self._on_oauth_completed(r))
        return result

    def _on_oauth_completed(self, result: dict[str, Any]) -> None:
        if not _alive(self.root):
            return
        self._stop_auth_poll()
        oauth_webview.close_oauth_window()
        self._last_login_url = None
        self._set_auth_busy(False)
        self._show_google_waiting(False)
        email = result.get("email") or self.user_email
        if email:
            self.user_email = str(email)
        self._update_sidebar_account()
        self._update_progress(signed_in=True)
        self._bring_to_front()
        self._set_banner(self._tr("loading_devices_progress"), kind="success")
        self._open_device_step()

    def _set_btn(self, btn: Any, enabled: bool, *, variant: str = "primary") -> None:
        if not _alive(btn):
            return
        if not enabled:
            if variant in ("danger_outline", "secondary"):
                btn.configure(
                    state="disabled",
                    fg_color="transparent" if variant == "danger_outline" else _IDLE,
                    border_color=_LINE,
                    text_color="#9CA3AF",
                )
            else:
                btn.configure(
                    state="disabled",
                    fg_color=_IDLE,
                    border_color=_LINE,
                    text_color="#9CA3AF",
                )
            return
        if variant == "primary":
            btn.configure(
                state="normal",
                fg_color=_ACCENT,
                hover_color=_ACCENT_HOVER,
                text_color="#FFFFFF",
            )
        elif variant == "dark":
            btn.configure(
                state="normal",
                fg_color=_TEXT,
                hover_color="#0F172A",
                text_color="#FFFFFF",
            )
        elif variant == "danger":
            btn.configure(
                state="normal",
                fg_color=_DANGER,
                hover_color="#912018",
                text_color="#FFFFFF",
            )
        elif variant == "danger_outline":
            btn.configure(
                state="normal",
                fg_color="transparent",
                border_color=_DANGER,
                text_color=_DANGER,
                hover_color="#FCEBEA",
            )
        else:
            btn.configure(
                state="normal",
                fg_color="transparent",
                border_color=_LINE,
                text_color=_TEXT,
                hover_color=_ACCENT_SOFT,
            )

    def _relaunch_after_update(self, result: dict[str, Any]) -> None:
        cmd = result.get("launch_command")
        if not isinstance(cmd, list) or not cmd:
            prefix = Path(os.environ.get("BIOVERSEE_PREFIX", "/opt/bioversee-pi"))
            launcher = prefix / "bin" / "bioversee-launch"
            venv_app = prefix / ".venv" / "bin" / "bioversee"
            if launcher.is_file():
                cmd = [str(launcher)]
            elif venv_app.is_file():
                cmd = [str(venv_app)]
            else:
                cmd = [sys.executable, "-m", "bioversee_pi.wizard.gui"]
        try:
            subprocess.Popen(  # noqa: S603 — controlled install paths only
                cmd,
                start_new_session=True,
                env=os.environ.copy(),
            )
        except OSError as exc:
            log.warning("Could not relaunch after update: %s", exc)
            return
        self._on_close()

    def _build_shell(self) -> None:
        ctk = self.ctk
        shell = ctk.CTkFrame(self.root, fg_color="transparent")
        shell.pack(fill="both", expand=True)
        shell.grid_rowconfigure(0, weight=1)
        shell.grid_columnconfigure(1, weight=1)

        # Left Navigation Rail
        sidebar_outer = ctk.CTkFrame(
            shell,
            width=252,
            fg_color=_CARD,
            corner_radius=0,
            border_width=1,
            border_color=_LINE,
        )
        sidebar_outer.grid(row=0, column=0, sticky="nsew")
        sidebar_outer.grid_propagate(False)

        # Brand and steps scroll on short screens; the dock below stays put.
        sidebar = ctk.CTkScrollableFrame(
            sidebar_outer,
            fg_color="transparent",
            scrollbar_button_color=_LINE,
            scrollbar_button_hover_color=_MUTED,
        )
        self.sidebar_scroll = sidebar  # packed below, after the dock

        # Brand Header
        brand_row = ctk.CTkFrame(sidebar, fg_color="transparent")
        brand_row.pack(fill="x", pady=(0, 8))
        self._logo_image = self._load_logo_image()
        if self._logo_image is not None:
            ctk.CTkLabel(
                brand_row, text="", image=self._logo_image, width=36, height=36
            ).pack(side="left", padx=(0, 10))
        else:
            mark = ctk.CTkFrame(brand_row, width=36, height=36, corner_radius=10, fg_color=_ACCENT)
            mark.pack(side="left", padx=(0, 10))
            mark.pack_propagate(False)

        brand_txt = ctk.CTkFrame(brand_row, fg_color="transparent")
        brand_txt.pack(side="left", fill="x", expand=True)
        name_row = ctk.CTkFrame(brand_txt, fg_color="transparent")
        name_row.pack(fill="x")
        self.brand_title = ctk.CTkLabel(
            name_row,
            text="Bioversee",
            text_color=_TEXT,
            font=ctk.CTkFont(size=18, weight="bold"),
        )
        self.brand_title.pack(side="left")
        self.ver_pill = ctk.CTkLabel(
            name_row,
            text=self._version_display,
            corner_radius=999,
            fg_color=_ACCENT_SOFT,
            text_color=_ACCENT_HOVER,
            padx=8,
            pady=1,
            font=ctk.CTkFont(size=10, weight="bold"),
        )
        self.ver_pill.pack(side="left", padx=(8, 0))
        self.hw_label = ctk.CTkLabel(
            brand_txt,
            text=self._tr("hw_detected", hw=self._hardware_name),
            text_color=_MUTED,
            font=ctk.CTkFont(size=11),
            anchor="w",
        )
        self.hw_label.pack(anchor="w")

        ctk.CTkFrame(sidebar, height=1, fg_color=_LINE).pack(fill="x", pady=(10, 14))

        self.nav_eyebrow = ctk.CTkLabel(
            sidebar,
            text=self._tr("nav_setup"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=10, weight="bold"),
        )
        self.nav_eyebrow.pack(anchor="w", padx=4, pady=(0, 8))

        self.nav_items: dict[str, dict[str, Any]] = {}
        for idx, name in enumerate(STEPS, start=1):
            # Never use border_color="transparent" — CustomTkinter rejects it.
            row = ctk.CTkFrame(
                sidebar,
                fg_color="transparent",
                corner_radius=10,
                border_width=0,
                border_color=_LINE,
            )
            row.pack(fill="x", pady=3)
            inner = ctk.CTkFrame(row, fg_color="transparent")
            inner.pack(fill="x", padx=10, pady=8)

            badge = ctk.CTkLabel(
                inner,
                text=str(idx),
                width=24,
                height=24,
                corner_radius=999,
                fg_color=_IDLE,
                text_color=_MUTED,
                font=ctk.CTkFont(size=11, weight="bold"),
            )
            badge.pack(side="left", padx=(0, 10))

            labels_col = ctk.CTkFrame(inner, fg_color="transparent")
            labels_col.pack(side="left", fill="x", expand=True)
            title_lbl = ctk.CTkLabel(
                labels_col,
                text=self._tr(f"step_{name}").split("·", 1)[-1].strip(),
                text_color=_TEXT,
                font=ctk.CTkFont(size=13, weight="bold"),
                anchor="w",
            )
            title_lbl.pack(fill="x")
            hint_lbl = ctk.CTkLabel(
                labels_col,
                text=self._tr(f"step_{name}_hint"),
                text_color=_MUTED,
                font=ctk.CTkFont(size=11),
                anchor="w",
                wraplength=156,
                justify="left",
            )
            hint_lbl.pack(fill="x")

            for w in (row, inner, badge, labels_col, title_lbl, hint_lbl):
                w.bind("<Button-1>", lambda _e, n=name: self._goto_step(n))

            self.nav_items[name] = {
                "idx": idx,
                "row": row,
                "badge": badge,
                "title": title_lbl,
                "hint": hint_lbl,
            }

        # Sidebar bottom dock
        dock = ctk.CTkFrame(sidebar_outer, fg_color="transparent")
        dock.pack(side="bottom", fill="x", padx=16, pady=(8, 16))
        sidebar.pack(fill="both", expand=True, padx=(10, 2), pady=(14, 0))

        self.bridge_chip_frame = ctk.CTkFrame(
            dock, fg_color=_SUBCARD, corner_radius=10, border_width=1, border_color=_LINE
        )
        self.bridge_chip_frame.pack(fill="x", pady=(0, 8))
        self.bridge_status_pill = ctk.CTkLabel(
            self.bridge_chip_frame,
            text=f"●  {self._tr('bridge_live_standby')}",
            text_color=_MUTED,
            font=ctk.CTkFont(size=11, weight="bold"),
            anchor="w",
        )
        self.bridge_status_pill.pack(fill="x", padx=10, pady=(7, 2))
        self.sidebar_user_lbl = ctk.CTkLabel(
            self.bridge_chip_frame,
            text=self._tr("not_signed_in"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=11),
            anchor="w",
            wraplength=194,
            justify="left",
        )
        self.sidebar_user_lbl.pack(fill="x", padx=10, pady=(0, 7))

        self._account_icon = _gear_icon_image(ctk, size=18)
        self.settings_btn = ctk.CTkButton(
            dock,
            text=f"  {self._tr('settings')}",
            image=self._account_icon,
            compound="left",
            height=38,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_TEXT,
            hover_color=_ACCENT_SOFT,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self._open_settings,
        )
        self.settings_btn.pack(fill="x")

        # Right Main Workspace
        workspace = ctk.CTkFrame(shell, fg_color="transparent")
        workspace.grid(row=0, column=1, sticky="nsew", padx=24, pady=20)
        workspace.grid_rowconfigure(2, weight=1)
        workspace.grid_columnconfigure(0, weight=1)

        ws_head = ctk.CTkFrame(workspace, fg_color="transparent")
        ws_head.grid(row=0, column=0, sticky="ew", pady=(0, 10))
        self.ws_title = ctk.CTkLabel(
            ws_head,
            text=self._tr("boot_title"),
            text_color=_TEXT,
            font=ctk.CTkFont(size=22, weight="bold"),
            anchor="w",
        )
        self.ws_title.pack(fill="x")
        self.ws_sub = ctk.CTkLabel(
            ws_head,
            text=self._tr("boot_sub"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=13),
            anchor="w",
            wraplength=760,
            justify="left",
        )
        self.ws_sub.pack(fill="x", pady=(2, 0))

        # Collapsible semantic toast/alert banner
        self.banner_wrap = ctk.CTkFrame(
            workspace, fg_color=_DANGER_SOFT, corner_radius=10, border_width=1, border_color="#FCA5A5"
        )
        self.banner_lbl = ctk.CTkLabel(
            self.banner_wrap,
            text="",
            text_color=_DANGER,
            font=ctk.CTkFont(size=12, weight="bold"),
            anchor="w",
            wraplength=680,
            justify="left",
        )
        self.banner_lbl.pack(side="left", fill="x", expand=True, padx=(12, 6), pady=8)
        self.banner_close = ctk.CTkButton(
            self.banner_wrap,
            text="×",
            width=26,
            height=24,
            fg_color="transparent",
            hover_color="#FECACA",
            text_color=_DANGER,
            font=ctk.CTkFont(size=15, weight="bold"),
            command=self._clear_banner,
        )
        self.banner_close.pack(side="right", padx=(0, 6), pady=6)

        # Workspace Stage Container
        self.card = ctk.CTkFrame(
            workspace,
            fg_color=_CARD,
            corner_radius=16,
            border_width=1,
            border_color=_LINE,
        )
        self.card.grid(row=2, column=0, sticky="nsew")

        self.wiring_footer = ctk.CTkFrame(self.card, fg_color=_SUBCARD, corner_radius=0)
        self._build_wiring_footer()

        self.content = ctk.CTkFrame(self.card, fg_color="transparent")
        self.content.pack(fill="both", expand=True)

        self.frames: dict[str, Any] = {}
        self.frames["boot"] = self._frame_boot()
        self.frames["project"] = self._frame_project()
        self.frames["account"] = self._frame_account()
        self.frames["device"] = self._frame_device()
        self.frames["service"] = self._frame_service()
        self.frames["wiring"] = self._frame_wiring()
        self.frames["done"] = self._frame_done()

    def _load_logo_image(self):
        path = _resolve_logo_path()
        if path is None:
            log.warning("Bioversee logo not found — using placeholder")
            return None
        try:
            from PIL import Image

            img = Image.open(path)
            return self.ctk.CTkImage(light_image=img, dark_image=img, size=(36, 36))
        except Exception as exc:  # noqa: BLE001
            log.warning("Could not load logo from %s: %s", path, exc)
            return None

    def _build_wiring_footer(self) -> None:
        ctk = self.ctk
        for child in self.wiring_footer.winfo_children():
            child.destroy()

        ctk.CTkFrame(self.wiring_footer, height=1, fg_color=_LINE).pack(fill="x", side="top")
        row = ctk.CTkFrame(self.wiring_footer, fg_color="transparent")
        row.pack(fill="x", padx=20, pady=12)

        self.wiring_count_lbl = ctk.CTkLabel(
            row,
            text=self._tr("mapped_count", count=0),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12, weight="bold"),
        )
        self.wiring_count_lbl.pack(side="left")

        self.finish_btn = ctk.CTkButton(
            row,
            text=self._tr("finish_setup"),
            height=38,
            width=210,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self._finish,
        )
        self.finish_btn.pack(side="right")

    def _clear_banner(self) -> None:
        if _alive(self.banner_wrap):
            self.banner_wrap.grid_forget()
        if _alive(self.banner_lbl):
            self.banner_lbl.configure(text="")

    def _set_banner(self, message: str, *, kind: str = "error") -> None:
        if not message:
            self._clear_banner()
            return
        if kind == "success":
            bg, border, fg = _OK_BG, "#86EFAC", _OK_FG
        elif kind == "info":
            bg, border, fg = _INFO_BG, "#7DD3FC", _INFO_FG
        else:
            bg, border, fg = _DANGER_SOFT, "#FCA5A5", _DANGER
        self.banner_wrap.configure(fg_color=bg, border_color=border)
        self.banner_lbl.configure(text=message, text_color=fg)
        self.banner_close.configure(text_color=fg, hover_color=border)
        self.banner_wrap.grid(row=1, column=0, sticky="ew", pady=(0, 10))

    def _lock_unit_text(self) -> str:
        """The unit a website-installed PLC is connected to, e.g. "BR-101 (Plant A)"."""
        lock = self._lock or {}
        unit = lock.get("unit") or "—"
        return f"{unit} ({lock['plant']})" if lock.get("plant") else unit

    def _apply_lock(self, local: dict[str, Any]) -> None:
        """Read the website lock from the status and hide the device step."""
        self._lock = (
            {
                "plc_id": str(local.get("plc_id") or "PLC"),
                "unit": str(local.get("device_tag") or local.get("device_name") or ""),
                "plant": str(local.get("plant_name") or ""),
            }
            if local.get("device_locked")
            else None
        )
        steps = visible_steps(bool(self._lock))
        for name, nav in self.nav_items.items():
            if name in steps:
                nav["idx"] = steps.index(name) + 1
                nav["badge"].configure(text=str(nav["idx"]))
            elif _alive(nav["row"]):
                nav["row"].pack_forget()

    def _open_device_step(self) -> None:
        """The device list after sign-in; a website-installed PLC skips it."""
        if self._lock:
            self._continue_from_account()
            return
        self._show("device")
        self._load_devices()

    def _update_sidebar_account(self) -> None:
        if not _alive(self.sidebar_user_lbl):
            return
        if self._lock:
            self.sidebar_user_lbl.configure(
                text=self._tr(
                    "locked_sidebar", plc=self._lock["plc_id"], unit=self._lock_unit_text()
                )
            )
            return
        if self.user_email:
            self.sidebar_user_lbl.configure(text=self.user_email)
            return
        # Token/shell pairing writes device credentials without a user JWT session.
        if self._progress.get("has_device"):
            from bioversee_pi.config import load_local_config

            cfg = load_local_config()
            label = cfg.device_name or cfg.plc_id or "controller"
            self.sidebar_user_lbl.configure(
                text=self._tr("paired_device_sidebar", name=label)
            )
            return
        self.sidebar_user_lbl.configure(text=self._tr("not_signed_in"))

    def _start_bridge_poll(self) -> None:
        def tick() -> None:
            if not _alive(self.root):
                return
            _run_sync(
                lambda: services.agent_service_status("bioversee-agent.service"),
                on_ok=lambda st: self.root.after(0, lambda s=st: self._apply_bridge_pill(s))
                if _alive(self.root)
                else None,
                on_err=lambda _e: None,
            )
            self._bridge_poll_job = self.root.after(4000, tick)

        self.root.after(300, tick)

    def _apply_bridge_pill(self, st: dict[str, Any]) -> None:
        if not _alive(self.bridge_status_pill):
            return
        from bioversee_pi.config import load_local_config

        cfg = load_local_config()
        if not st.get("installed"):
            self.bridge_status_pill.configure(
                text=f"○  {self._tr('bridge_live_off')}", text_color=_MUTED
            )
        elif st.get("active"):
            if cfg.device_id and cfg.api_key:
                self.bridge_status_pill.configure(
                    text=f"●  {self._tr('bridge_live_on')}", text_color=_OK_FG
                )
            else:
                self.bridge_status_pill.configure(
                    text=f"●  {self._tr('bridge_live_standby')}", text_color=_WARN_FG
                )
        else:
            self.bridge_status_pill.configure(
                text=f"○  {self._tr('bridge_live_off')}", text_color=_DANGER
            )

    def _update_progress(
        self,
        *,
        signed_in: bool | None = None,
        has_device: bool | None = None,
        service_ready: bool | None = None,
        setup_done: bool | None = None,
    ) -> None:
        if signed_in is not None:
            self._progress["signed_in"] = signed_in
        if has_device is not None:
            self._progress["has_device"] = has_device
        if service_ready is not None:
            self._progress["service_ready"] = service_ready
        if setup_done is not None:
            self._progress["setup_done"] = setup_done

    def _step_reachable(self, name: str) -> bool:
        if name not in STEPS:
            return False
        p = self._progress
        # Device pairing (config.toml api_key) unlocks the wizard without a user JWT.
        account_ok = bool(p["signed_in"] or p["has_device"])
        if name == "account":
            return True
        if name == "device":
            return account_ok and not self._lock
        if name == "service":
            return bool(p["has_device"])
        if name == "wiring":
            return bool(p["service_ready"])
        if name == "done":
            return bool(p["setup_done"])
        return False

    def _goto_step(self, name: str) -> None:
        if name == self.step or not self._step_reachable(name):
            return
        self._clear_banner()
        if name == "account":
            self._show("account")
        elif name == "device":
            self._show("device")
            self._load_devices()
        elif name == "service":
            self._enter_service_step()
        elif name == "wiring":
            self._enter_wiring()
        elif name == "done":
            self._show("done")

    def _step_header_copy(self, name: str) -> tuple[str, str]:
        mapping = {
            "boot": (self._tr("boot_title"), self._tr("boot_sub")),
            "project": (self._tr("project_title"), self._tr("project_sub")),
            "account": (self._tr("sign_in_title"), self._tr("sign_in_sub")),
            "device": (self._tr("device_title"), self._tr("device_sub")),
            "service": (self._tr("service_step_title"), self._tr("service_step_sub")),
            "wiring": (self._tr("gpio_title"), self._tr("gpio_sub")),
            "done": (self._tr("done_title"), self._tr("step_done_hint")),
        }
        return mapping.get(name, (self._tr("setup_title"), ""))

    def _show(self, name: str) -> None:
        self.step = name
        for frame in self.frames.values():
            frame.pack_forget()
        self.frames[name].pack(fill="both", expand=True, padx=24, pady=22)

        title, sub = self._step_header_copy(name)
        if _alive(self.ws_title):
            self.ws_title.configure(text=title)
        if _alive(self.ws_sub):
            self.ws_sub.configure(text=sub)

        step_index = STEPS.index(name) if name in STEPS else -1
        for key, nav in self.nav_items.items():
            key_index = STEPS.index(key)
            reachable = self._step_reachable(key)
            completed = reachable and (
                (
                    key == "account"
                    and (self._progress["signed_in"] or self._progress["has_device"])
                )
                or (key == "device" and self._progress["has_device"])
                or (key == "service" and self._progress["service_ready"])
                or (key == "wiring" and self._progress["setup_done"])
                or (key == "done" and self._progress["setup_done"])
            )
            cursor = "hand2" if reachable else "arrow"
            nav["row"].configure(cursor=cursor)
            nav["title"].configure(cursor=cursor)
            nav["hint"].configure(cursor=cursor)
            if key == name:
                nav["row"].configure(
                    fg_color=_ACCENT_SOFT,
                    border_width=1,
                    border_color="#99F6E4",
                )
                nav["badge"].configure(
                    text="✓" if completed and key != name else str(nav["idx"]),
                    fg_color=_ACCENT,
                    text_color="#FFFFFF",
                )
                nav["title"].configure(text_color=_ACCENT_HOVER)
            elif reachable and (key_index < step_index or completed):
                nav["row"].configure(
                    fg_color="transparent", border_width=0, border_color=_LINE
                )
                nav["badge"].configure(text="✓", fg_color=_OK_BG, text_color=_OK_FG)
                nav["title"].configure(text_color=_TEXT)
            elif reachable:
                nav["row"].configure(
                    fg_color="transparent", border_width=0, border_color=_LINE
                )
                nav["badge"].configure(
                    text=str(nav["idx"]), fg_color=_ACCENT_SOFT, text_color=_ACCENT
                )
                nav["title"].configure(text_color=_TEXT)
            else:
                nav["row"].configure(
                    fg_color="transparent", border_width=0, border_color=_LINE
                )
                nav["badge"].configure(
                    text=str(nav["idx"]), fg_color=_IDLE, text_color="#9CA3AF"
                )
                nav["title"].configure(text_color="#9CA3AF")

        if name == "account":
            self._refresh_account_view()
        if name == "wiring":
            self.content.pack_forget()
            self.wiring_footer.pack(side="bottom", fill="x")
            self.content.pack(fill="both", expand=True)
        else:
            self.wiring_footer.pack_forget()
            if not self.content.winfo_ismapped():
                self.content.pack(fill="both", expand=True)
        if name != "account":
            self._stop_auth_poll()

    def _apply_language(self) -> None:
        self.ver_pill.configure(text=self._version_display)
        self.hw_label.configure(text=self._tr("hw_detected", hw=self._hardware_name))
        self.nav_eyebrow.configure(text=self._tr("nav_setup"))
        self.settings_btn.configure(text=f"  {self._tr('settings')}")
        for name, nav in self.nav_items.items():
            nav["title"].configure(
                text=self._tr(f"step_{name}").split("·", 1)[-1].strip()
            )
            nav["hint"].configure(text=self._tr(f"step_{name}_hint"))
        self._update_sidebar_account()
        self.finish_btn.configure(text=self._tr("finish_setup"))
        current = self.step
        old_plan = getattr(self, "_plan_embed", None)
        if old_plan is not None:
            old_plan.stop()
            self._plan_embed = None
        for frame in self.frames.values():
            frame.destroy()
        self.frames["boot"] = self._frame_boot()
        self.frames["project"] = self._frame_project()
        self.frames["account"] = self._frame_account()
        self.frames["device"] = self._frame_device()
        self.frames["service"] = self._frame_service()
        self.frames["wiring"] = self._frame_wiring()
        self.frames["done"] = self._frame_done()
        self._build_wiring_footer()
        if current == "wiring":
            self._enter_wiring()
        else:
            self._show(current)
        if current == "device":
            self._load_devices()
        if current == "service":
            self._refresh_service_step()

    def _logout(self) -> None:
        services.logout()
        self.user_email = None
        if self._lock:
            # The PLC stays connected to the unit the website chose.
            self._update_progress(signed_in=False)
            self._update_sidebar_account()
            self._refresh_account_view()
            return
        self._update_sidebar_account()
        self._update_progress(
            signed_in=False,
            has_device=False,
            service_ready=False,
            setup_done=False,
        )
        self._set_banner(self._tr("signed_out"), kind="info")
        self._show("account")

    # ── Settings sheet ────────────────────────────────────────────────────────
    def _open_settings(self) -> None:
        """Clear, sectioned settings inside an in-app sheet (no modal freeze)."""
        if self._settings_win is not None and _alive(self._settings_win):
            try:
                self._settings_win.lift()
            except Exception:  # noqa: BLE001
                pass
            return

        ctk = self.ctk
        sheet = self._push_sheet()
        self._settings_win = sheet

        def close_settings() -> None:
            self._settings_win = None
            # Dismiss confirm overlay(s) then the settings sheet.
            while self._sheet_stack:
                top = self._sheet_stack[-1]
                self._dismiss_sheet()
                if top is sheet or not _alive(sheet):
                    break

        sheet.bind("<Escape>", lambda _e: close_settings())

        def section(
            parent: Any,
            title: str,
            subtitle: str | None = None,
            *,
            danger: bool = False,
        ) -> Any:
            wrap = ctk.CTkFrame(
                parent,
                fg_color=_CARD,
                corner_radius=14,
                border_width=1,
                border_color="#FCA5A5" if danger else _LINE,
            )
            wrap.pack(fill="x", pady=(0, 12))
            inner = ctk.CTkFrame(wrap, fg_color="transparent")
            inner.pack(fill="x", padx=16, pady=14)
            ctk.CTkLabel(
                inner,
                text=title,
                font=ctk.CTkFont(size=15, weight="bold"),
                text_color=_DANGER if danger else _TEXT,
                anchor="w",
            ).pack(fill="x")
            if subtitle:
                ctk.CTkLabel(
                    inner,
                    text=subtitle,
                    text_color=_MUTED,
                    font=ctk.CTkFont(size=12),
                    wraplength=680,
                    justify="left",
                    anchor="w",
                ).pack(fill="x", pady=(2, 10))
            return inner

        header = ctk.CTkFrame(sheet, fg_color="transparent")
        header.pack(fill="x", padx=22, pady=(18, 8))
        ctk.CTkLabel(
            header,
            text=self._tr("settings"),
            font=ctk.CTkFont(size=22, weight="bold"),
            text_color=_TEXT,
        ).pack(side="left")
        ctk.CTkLabel(
            header,
            text=self._version_display,
            corner_radius=999,
            fg_color=_ACCENT_SOFT,
            text_color=_ACCENT_HOVER,
            padx=10,
            pady=3,
            font=ctk.CTkFont(size=11, weight="bold"),
        ).pack(side="right")

        body = ctk.CTkScrollableFrame(sheet, fg_color="transparent")
        body.pack(fill="both", expand=True, padx=16, pady=(0, 4))

        # ── Account ──────────────────────────────────────────────────────────
        acct = section(
            body,
            self._tr("settings_section_account"),
            self._tr("settings_account_sub"),
        )
        acct_row = ctk.CTkFrame(acct, fg_color=_SUBCARD, corner_radius=10)
        acct_row.pack(fill="x")
        if self._lock:
            email_txt = self._tr(
                "locked_sidebar", plc=self._lock["plc_id"], unit=self._lock_unit_text()
            )
        elif self.user_email:
            email_txt = f"{self._tr('settings_signed_in_as')}  {self.user_email}"
        else:
            email_txt = self._tr("not_signed_in")
        ctk.CTkLabel(
            acct_row,
            text=email_txt,
            text_color=_TEXT if (self.user_email or self._lock) else _MUTED,
            font=ctk.CTkFont(size=13, weight="bold"),
            anchor="w",
        ).pack(side="left", padx=12, pady=12)
        if self._lock:
            ctk.CTkLabel(
                acct,
                text=self._tr("locked_settings_hint"),
                text_color=_MUTED,
                font=ctk.CTkFont(size=12),
                anchor="w",
                justify="left",
                wraplength=520,
            ).pack(fill="x", pady=(6, 0))
        elif self.user_email:
            ctk.CTkButton(
                acct_row,
                text=self._tr("log_out"),
                height=32,
                width=100,
                fg_color="transparent",
                border_width=1,
                border_color=_LINE,
                text_color=_TEXT,
                hover_color=_DANGER_SOFT,
                command=lambda: (close_settings(), self._logout()),
            ).pack(side="right", padx=10, pady=8)

        # ── Language ─────────────────────────────────────────────────────────
        lang_sec = section(
            body, self._tr("language"), self._tr("settings_language_sub")
        )
        lang_row = ctk.CTkFrame(lang_sec, fg_color="transparent")
        lang_row.pack(fill="x")
        lang_buttons: dict[str, Any] = {}

        def paint_lang() -> None:
            for code, btn in lang_buttons.items():
                if not _alive(btn):
                    continue
                active = code == self.lang
                btn.configure(
                    fg_color=_ACCENT if active else _SUBCARD,
                    text_color="#FFFFFF" if active else _TEXT,
                    border_color=_ACCENT if active else _LINE,
                    hover_color=_ACCENT_HOVER if active else _ACCENT_SOFT,
                )

        def choose_lang(code: str) -> None:
            if code == self.lang:
                return
            services.set_language(code)
            self.lang = normalize_language(code)
            close_settings()
            self._apply_language()
            self.root.after(40, self._open_settings)

        for code, label, native in LANGUAGE_OPTIONS:
            btn = ctk.CTkButton(
                lang_row,
                text=native,
                height=34,
                width=110,
                border_width=1,
                font=ctk.CTkFont(size=12, weight="bold"),
                command=lambda c=code: choose_lang(c),
            )
            btn.pack(side="left", padx=(0, 8))
            lang_buttons[code] = btn
        paint_lang()

        # ── Bridge service ───────────────────────────────────────────────────
        from bioversee_pi.config import load_local_config

        cfg_now = load_local_config()
        supa_host = urlparse(self.settings.supabase_url or "").netloc or "supabase.co"
        target_text = (
            self._tr(
                "bridge_target_bound",
                device=cfg_now.device_name or cfg_now.device_id,
                host=supa_host,
            )
            if (cfg_now.device_id and cfg_now.api_key)
            else self._tr("bridge_target_standby", host=supa_host)
        )

        bridge = section(
            body,
            self._tr("settings_section_bridge"),
            self._tr("settings_bridge_hint"),
        )

        status_row = ctk.CTkFrame(bridge, fg_color=_SUBCARD, corner_radius=10)
        status_row.pack(fill="x", pady=(0, 10))
        service_status_badge = ctk.CTkLabel(
            status_row,
            text=self._tr("service_status_off"),
            corner_radius=999,
            fg_color=_LINE,
            text_color=_MUTED,
            padx=12,
            pady=4,
            font=ctk.CTkFont(size=12, weight="bold"),
        )
        service_status_badge.pack(side="left", padx=12, pady=10)
        service_status = ctk.CTkLabel(
            status_row,
            text="",
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
            anchor="w",
        )
        service_status.pack(side="left", fill="x", expand=True, padx=(0, 12))

        ctk.CTkLabel(
            bridge,
            text=target_text,
            text_color=_TEXT,
            font=ctk.CTkFont(size=12),
            wraplength=660,
            justify="left",
            anchor="w",
        ).pack(fill="x", pady=(0, 4))
        service_file_lbl = ctk.CTkLabel(
            bridge,
            text="",
            text_color=_MUTED,
            font=ctk.CTkFont(size=11),
            anchor="w",
        )
        service_file_lbl.pack(fill="x", pady=(0, 10))

        svc_state: dict[str, Any] = {"unit": None, "by_label": {}, "labels": []}

        # Service picker as buttons (avoids flaky OptionMenu dropdowns on Pi)
        svc_pick_wrap = ctk.CTkFrame(bridge, fg_color="transparent")
        svc_pick_wrap.pack(fill="x", pady=(0, 8))
        ctk.CTkLabel(
            svc_pick_wrap,
            text=self._tr("service_select"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
        ).pack(anchor="w")
        svc_pick_row = ctk.CTkFrame(bridge, fg_color="transparent")
        svc_pick_row.pack(fill="x", pady=(4, 10))

        actions = ctk.CTkFrame(bridge, fg_color="transparent")
        actions.pack(fill="x", pady=(0, 8))
        start_btn = ctk.CTkButton(
            actions, text=self._tr("start_service"), height=36, width=100,
            fg_color=_ACCENT, hover_color=_ACCENT_HOVER,
        )
        stop_btn = ctk.CTkButton(
            actions, text=self._tr("stop_service"), height=36, width=100,
            fg_color="transparent", border_width=1, border_color=_LINE, text_color=_TEXT,
        )
        restart_btn = ctk.CTkButton(
            actions, text=self._tr("restart_service"), height=36, width=110,
            fg_color="transparent", border_width=1, border_color=_LINE, text_color=_TEXT,
        )
        restore_btn = ctk.CTkButton(
            actions, text=self._tr("bridge_restore"), height=36,
            fg_color="transparent", border_width=1, border_color=_LINE, text_color=_MUTED,
        )
        start_btn.pack(side="left", padx=(0, 8))
        stop_btn.pack(side="left", padx=(0, 8))
        restart_btn.pack(side="left", padx=(0, 8))
        restore_btn.pack(side="right")

        autostart_row = ctk.CTkFrame(bridge, fg_color="transparent")
        autostart_row.pack(fill="x", pady=(6, 0))
        auto_txt = ctk.CTkFrame(autostart_row, fg_color="transparent")
        auto_txt.pack(side="left", fill="x", expand=True)
        ctk.CTkLabel(
            auto_txt,
            text=self._tr("service_autostart"),
            text_color=_TEXT,
            font=ctk.CTkFont(size=13, weight="bold"),
            anchor="w",
        ).pack(fill="x")
        ctk.CTkLabel(
            auto_txt,
            text=self._tr("service_autostart_sub"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=11),
            wraplength=520,
            justify="left",
            anchor="w",
        ).pack(fill="x")
        autostart_switch = ctk.CTkSwitch(
            autostart_row,
            text="",
            width=48,
            progress_color=_ACCENT,
            button_color="#FFFFFF",
            button_hover_color="#F3F4F6",
        )
        autostart_switch.pack(side="right", padx=(12, 0))

        # ── Updates ──────────────────────────────────────────────────────────
        upd = section(body, self._tr("updates"), self._tr("settings_updates_sub"))
        update_status = ctk.CTkLabel(
            upd, text="", text_color=_MUTED, wraplength=660, justify="left", anchor="w"
        )
        update_status.pack(fill="x", pady=(0, 10))
        update_row = ctk.CTkFrame(upd, fg_color="transparent")
        update_row.pack(fill="x")
        check_btn = ctk.CTkButton(
            update_row,
            text=self._tr("check_updates"),
            height=36,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_ACCENT,
            width=170,
        )
        update_btn = ctk.CTkButton(
            update_row, text=self._tr("update_now"), height=36, width=140
        )
        self._set_btn(update_btn, False, variant="primary")
        check_btn.pack(side="left", padx=(0, 8))
        update_btn.pack(side="left")

        # ── Danger zone ──────────────────────────────────────────────────────
        danger = section(body, self._tr("danger_zone"), danger=True)

        delete_svc_btn = ctk.CTkButton(
            danger,
            text=self._tr("delete_service"),
            height=36,
            fg_color="transparent",
            border_width=1,
            border_color="#FCA5A5",
            text_color=_DANGER,
            hover_color=_DANGER_SOFT,
        )
        delete_svc_btn.pack(fill="x", pady=(0, 4))
        delete_svc_hint = ctk.CTkLabel(
            danger,
            text=self._tr("delete_service_hint"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=11),
            wraplength=660,
            justify="left",
            anchor="w",
        )
        delete_svc_hint.pack(fill="x", pady=(0, 12))

        uninstall_btn = ctk.CTkButton(
            danger,
            text=self._tr("delete_app"),
            height=36,
            fg_color=_DANGER,
            hover_color="#912018",
        )
        uninstall_btn.pack(fill="x", pady=(0, 4))
        ctk.CTkLabel(
            danger,
            text=self._tr("delete_app_hint"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=11),
            wraplength=660,
            justify="left",
            anchor="w",
        ).pack(fill="x")

        footer = ctk.CTkFrame(sheet, fg_color="transparent")
        footer.pack(fill="x", padx=22, pady=(4, 18))
        ctk.CTkButton(
            footer,
            text=self._tr("close"),
            height=38,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=close_settings,
        ).pack(side="right")

        # ── Behavior (service / updates / confirms) ──────────────────────────
        def selected_unit() -> str | None:
            return svc_state.get("unit")

        def status_label_for(row: dict[str, Any]) -> str:
            name = row.get("name") or row.get("unit")
            tag = (
                self._tr("service_status_on")
                if row.get("active")
                else self._tr("service_status_off")
            )
            return f"{name}  ·  {tag}"

        def rebuild_service_picker(labels: list[str], by_label: dict[str, str], chosen: str) -> None:
            for child in svc_pick_row.winfo_children():
                child.destroy()
            if not by_label:
                ctk.CTkLabel(
                    svc_pick_row, text="—", text_color=_MUTED
                ).pack(anchor="w")
                return
            for label in labels:
                unit = by_label[label]
                active = label == chosen
                btn = ctk.CTkButton(
                    svc_pick_row,
                    text=label,
                    height=32,
                    anchor="w",
                    fg_color=_ACCENT_SOFT if active else _SUBCARD,
                    text_color=_ACCENT_HOVER if active else _TEXT,
                    border_width=1,
                    border_color=_ACCENT if active else _LINE,
                    hover_color=_ACCENT_SOFT,
                    font=ctk.CTkFont(size=12),
                    command=lambda u=unit, lbl=label: on_service_pick(u, lbl),
                )
                btn.pack(fill="x", pady=3)

        def refresh_service(st: dict[str, Any] | None = None) -> None:
            if not _alive(sheet):
                return
            unit = selected_unit()
            data = st if st and "installed" in st else services.agent_service_status(unit)
            unit = data.get("unit") or unit or "bioversee-agent.service"
            if unit:
                service_file_lbl.configure(text=self._tr("service_file", file=unit))
            installed = bool(data.get("installed"))
            active = bool(data.get("active"))
            if not installed:
                badge_text = self._tr("service_missing")
                badge_bg, badge_fg = _LINE, _MUTED
                detail = self._tr("service_missing")
            elif active:
                badge_text = self._tr("service_status_on")
                badge_bg, badge_fg = _OK_BG, _OK_FG
                detail = self._tr("service_running")
            else:
                badge_text = self._tr("service_status_off")
                badge_bg, badge_fg = _DANGER_SOFT, _DANGER
                detail = self._tr("service_stopped")
            service_status_badge.configure(
                text=badge_text, fg_color=badge_bg, text_color=badge_fg
            )
            service_status.configure(text=detail, text_color=_MUTED)
            self._set_btn(start_btn, installed and not active, variant="primary")
            self._set_btn(stop_btn, installed and active, variant="secondary")
            self._set_btn(restart_btn, installed, variant="secondary")
            self._set_btn(restore_btn, True, variant="secondary")
            is_default_bridge = unit == "bioversee-agent.service"
            self._set_btn(
                delete_svc_btn,
                installed and not is_default_bridge,
                variant="danger_outline",
            )
            delete_svc_hint.configure(
                text=(
                    self._tr("bridge_unit_protected")
                    if is_default_bridge
                    else self._tr("delete_service_hint")
                )
            )

            svc_state["refreshing_autostart"] = True
            try:
                if installed and data.get("enabled"):
                    autostart_switch.select()
                else:
                    autostart_switch.deselect()
                autostart_switch.configure(state="normal" if installed else "disabled")
            finally:
                svc_state["refreshing_autostart"] = False

            listed = services.list_agent_services()
            rows = listed.get("services") or []
            labels: list[str] = []
            by_label: dict[str, str] = {}
            for row in rows:
                label = status_label_for(row)
                labels.append(label)
                by_label[label] = str(row["unit"])
            if labels:
                svc_state["by_label"] = by_label
                svc_state["labels"] = labels
                current_unit = selected_unit()
                match = next(
                    (lbl for lbl, u in by_label.items() if u == current_unit), labels[0]
                )
                svc_state["unit"] = by_label.get(match)
                rebuild_service_picker(labels, by_label, match)
            if unit == "bioversee-agent.service":
                self._apply_bridge_pill(data)

        def apply_service_list(listed: dict[str, Any] | None = None) -> None:
            data = listed or services.list_agent_services()
            rows = data.get("services") or []
            active = data.get("active_unit")
            labels: list[str] = []
            by_label: dict[str, str] = {}
            for row in rows:
                label = status_label_for(row)
                labels.append(label)
                by_label[label] = str(row["unit"])
            svc_state["by_label"] = by_label
            svc_state["labels"] = labels
            chosen = next(
                (lbl for lbl, u in by_label.items() if u == active),
                labels[0] if labels else "",
            )
            svc_state["unit"] = by_label.get(chosen)
            rebuild_service_picker(labels, by_label, chosen)
            refresh_service()

        def on_service_pick(unit: str, _label: str) -> None:
            if not unit:
                return
            svc_state["unit"] = unit
            _run_sync(
                lambda: services.set_active_agent_service(unit),
                on_ok=lambda _r: self.root.after(0, refresh_service)
                if _alive(self.root)
                else None,
                on_err=lambda exc: self.root.after(
                    0,
                    lambda e=exc: service_status.configure(text=str(e), text_color=_DANGER),
                )
                if _alive(self.root)
                else None,
            )

        def on_autostart_toggle() -> None:
            if svc_state.get("refreshing_autostart"):
                return
            enabled = bool(autostart_switch.get())
            unit = selected_unit()
            autostart_switch.configure(state="disabled")
            service_status.configure(text=self._tr("working"))
            _run_sync(
                lambda: services.agent_service_set_autostart(enabled, unit),
                on_ok=lambda r: self.root.after(0, lambda res=r: refresh_service(res))
                if _alive(self.root)
                else None,
                on_err=lambda exc: self.root.after(
                    0,
                    lambda e=exc: (
                        service_status.configure(text=str(e), text_color=_DANGER),
                        refresh_service(),
                    ),
                )
                if _alive(self.root)
                else None,
            )

        autostart_switch.configure(command=on_autostart_toggle)

        def svc_action(fn: Callable[[], dict[str, Any]]) -> None:
            self._set_btn(start_btn, False, variant="primary")
            self._set_btn(stop_btn, False, variant="secondary")
            self._set_btn(restart_btn, False, variant="secondary")
            self._set_btn(restore_btn, False, variant="secondary")
            autostart_switch.configure(state="disabled")
            service_status.configure(text=self._tr("working"), text_color=_MUTED)

            def ok(result: dict[str, Any]) -> None:
                def apply() -> None:
                    if not _alive(sheet):
                        return
                    if result.get("services") is not None:
                        apply_service_list(result)
                    else:
                        refresh_service(result.get("status") or result)

                self.root.after(0, apply)

            def err(exc: Exception) -> None:
                if _alive(self.root):
                    self.root.after(
                        0,
                        lambda e=exc: (
                            service_status.configure(text=str(e), text_color=_DANGER),
                            refresh_service(),
                        )
                        if _alive(sheet)
                        else None,
                    )

            _run_sync(fn, on_ok=ok, on_err=err)

        start_btn.configure(
            command=lambda: svc_action(lambda: services.agent_service_start(selected_unit()))
        )
        stop_btn.configure(
            command=lambda: svc_action(lambda: services.agent_service_stop(selected_unit()))
        )
        restart_btn.configure(
            command=lambda: svc_action(
                lambda: services.agent_service_restart(selected_unit())
            )
        )
        restore_btn.configure(
            command=lambda: svc_action(
                lambda: services.ensure_default_bridge_service(
                    self.settings, start=True, autostart=True, make_active=True
                )
            )
        )

        def confirm_action(
            message: str, action: Callable[[], dict[str, Any]], after: Callable[[], None]
        ) -> None:
            confirm = self._push_sheet()
            box = ctk.CTkFrame(confirm, fg_color="transparent")
            box.place(relx=0.5, rely=0.45, anchor="center", relwidth=0.72)
            card = ctk.CTkFrame(
                box, fg_color=_CARD, corner_radius=14, border_width=1, border_color=_LINE
            )
            card.pack(fill="x")
            inner = ctk.CTkFrame(card, fg_color="transparent")
            inner.pack(fill="x", padx=20, pady=18)
            ctk.CTkLabel(
                inner,
                text=self._tr("confirm"),
                font=ctk.CTkFont(size=16, weight="bold"),
                text_color=_TEXT,
                anchor="w",
            ).pack(fill="x")
            ctk.CTkLabel(
                inner,
                text=message,
                wraplength=520,
                justify="left",
                text_color=_MUTED,
                anchor="w",
            ).pack(fill="x", pady=(8, 16))
            row = ctk.CTkFrame(inner, fg_color="transparent")
            row.pack(fill="x")

            def cancel() -> None:
                self._dismiss_sheet()

            def go() -> None:
                self._dismiss_sheet()
                service_status.configure(text=self._tr("working"))
                _run_sync(
                    action,
                    on_ok=lambda r: self.root.after(
                        0,
                        lambda res=r: (
                            apply_service_list(res)
                            if isinstance(res, dict) and res.get("services") is not None
                            else None,
                            after(),
                        )
                        if _alive(sheet)
                        else None,
                    ),
                    on_err=lambda exc: self.root.after(
                        0, lambda e=exc: self._set_banner(str(e))
                    )
                    if _alive(self.root)
                    else None,
                )

            ctk.CTkButton(
                row,
                text=self._tr("cancel"),
                height=36,
                fg_color="transparent",
                border_width=1,
                border_color=_LINE,
                text_color=_MUTED,
                command=cancel,
            ).pack(side="left")
            ctk.CTkButton(
                row,
                text=self._tr("confirm"),
                height=36,
                fg_color=_DANGER,
                hover_color="#912018",
                command=go,
            ).pack(side="right")
            confirm.bind("<Escape>", lambda _e: cancel())

        delete_svc_btn.configure(
            command=lambda: confirm_action(
                self._tr("confirm_delete_service"),
                lambda: services.agent_service_delete(selected_unit()),
                lambda: None,
            )
        )

        def after_uninstall() -> None:
            close_settings()
            self._set_banner(self._tr("delete_app"), kind="info")
            self.root.after(400, self._on_close)

        uninstall_btn.configure(
            command=lambda: confirm_action(
                self._tr("confirm_delete_app"),
                lambda: services.uninstall_app(self.settings),
                after_uninstall,
            )
        )

        def do_check() -> None:
            if not _alive(sheet):
                return
            check_btn.configure(state="disabled", text=self._tr("checking"))
            update_status.configure(text="")

            def ok(result: dict[str, Any]) -> None:
                def apply() -> None:
                    if not _alive(sheet):
                        return
                    check_btn.configure(state="normal", text=self._tr("check_updates"))
                    if not result.get("ok"):
                        update_status.configure(
                            text=str(result.get("error") or self._tr("update_failed")),
                            text_color=_DANGER,
                        )
                        self._set_btn(update_btn, False, variant="primary")
                        return
                    if result.get("update_available"):
                        update_status.configure(
                            text=self._tr(
                                "update_available",
                                remote=result.get("remote_display"),
                                current=result.get("current_display"),
                            ),
                            text_color=_ACCENT,
                        )
                        self._set_btn(update_btn, True, variant="primary")
                    else:
                        update_status.configure(
                            text=self._tr(
                                "up_to_date",
                                version=result.get("current_display")
                                or self._version_display,
                            ),
                            text_color=_MUTED,
                        )
                        self._set_btn(update_btn, False, variant="primary")

                self.root.after(0, apply)

            def err(exc: Exception) -> None:
                if _alive(self.root):
                    self.root.after(
                        0,
                        lambda e=exc: (
                            check_btn.configure(
                                state="normal", text=self._tr("check_updates")
                            ),
                            update_status.configure(text=str(e), text_color=_DANGER),
                        )
                        if _alive(sheet)
                        else None,
                    )

            _run_sync(lambda: services.update_status(self.settings), on_ok=ok, on_err=err)

        def do_update() -> None:
            self._set_btn(update_btn, False, variant="primary")
            update_btn.configure(text=self._tr("updating"))
            check_btn.configure(state="disabled")

            def ok(result: dict[str, Any]) -> None:
                def apply() -> None:
                    if not _alive(sheet):
                        return
                    update_btn.configure(text=self._tr("update_now"))
                    check_btn.configure(state="normal")
                    msg = result.get("message") or "OK"
                    update_status.configure(text=str(msg), text_color=_ACCENT)
                    self._set_btn(update_btn, False, variant="primary")
                    if result.get("current_display"):
                        self._version_display = str(result["current_display"])
                        self.ver_pill.configure(text=self._version_display)
                    if result.get("updated") and result.get("relaunch"):
                        self.root.after(600, lambda: self._relaunch_after_update(result))

                self.root.after(0, apply)

            def err(exc: Exception) -> None:
                if _alive(self.root):
                    self.root.after(
                        0,
                        lambda e=exc: (
                            update_btn.configure(text=self._tr("update_now")),
                            self._set_btn(update_btn, True, variant="primary"),
                            check_btn.configure(state="normal"),
                            update_status.configure(text=str(e), text_color=_DANGER),
                        )
                        if _alive(sheet)
                        else None,
                    )

            _run_sync(lambda: services.update_apply(self.settings), on_ok=ok, on_err=err)

        check_btn.configure(command=do_check)
        update_btn.configure(command=do_update)

        apply_service_list()
        do_check()

    # ── Step frames ───────────────────────────────────────────────────────────
    def _frame_boot(self):
        ctk = self.ctk
        f = ctk.CTkFrame(self.content, fg_color="transparent")
        card = ctk.CTkFrame(
            f, fg_color=_SUBCARD, corner_radius=14, border_width=1, border_color=_LINE
        )
        card.place(relx=0.5, rely=0.45, anchor="center", relwidth=0.62)
        inner = ctk.CTkFrame(card, fg_color="transparent")
        inner.pack(fill="x", padx=28, pady=28)
        ctk.CTkLabel(
            inner,
            text=self._tr("boot_title"),
            font=ctk.CTkFont(size=18, weight="bold"),
            text_color=_TEXT,
        ).pack(anchor="w")
        ctk.CTkLabel(
            inner, text=self._tr("boot_sub"), text_color=_MUTED
        ).pack(anchor="w", pady=(4, 14))
        self.boot_bar = ctk.CTkProgressBar(
            inner, mode="indeterminate", progress_color=_ACCENT, fg_color=_LINE, height=6
        )
        self.boot_bar.pack(fill="x")
        self.boot_bar.start()
        return f

    def _frame_project(self):
        ctk = self.ctk
        f = ctk.CTkFrame(self.content, fg_color="transparent")
        box = ctk.CTkFrame(
            f, fg_color=_SUBCARD, corner_radius=14, border_width=1, border_color=_LINE
        )
        box.pack(anchor="w", fill="x")
        inner = ctk.CTkFrame(box, fg_color="transparent")
        inner.pack(fill="x", padx=22, pady=20)
        ctk.CTkLabel(inner, text=self._tr("supabase_url"), text_color=_MUTED).pack(anchor="w")
        self.project_url = ctk.CTkEntry(inner, height=40, placeholder_text="https://xxxx.supabase.co")
        self.project_url.pack(fill="x", pady=(4, 12))
        ctk.CTkLabel(inner, text=self._tr("anon_key"), text_color=_MUTED).pack(anchor="w")
        self.project_key = ctk.CTkEntry(inner, height=40, show="•")
        self.project_key.pack(fill="x", pady=(4, 16))
        ctk.CTkButton(
            inner,
            text=self._tr("continue"),
            height=40,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            command=self._save_project,
        ).pack(anchor="w")
        return f

    def _frame_account(self):
        ctk = self.ctk
        f = ctk.CTkFrame(self.content, fg_color="transparent")

        # Guest: clean 2-column Studio layout (Info card left, Auth card right)
        self.account_guest = ctk.CTkFrame(f, fg_color="transparent")
        self.account_guest.grid_rowconfigure(0, weight=1)
        self.account_guest.grid_columnconfigure(0, weight=5)
        self.account_guest.grid_columnconfigure(1, weight=7)

        info_card = ctk.CTkFrame(
            self.account_guest,
            fg_color=_SUBCARD,
            corner_radius=14,
            border_width=1,
            border_color=_LINE,
        )
        info_card.grid(row=0, column=0, sticky="nsew", padx=(0, 14))
        info_in = ctk.CTkFrame(info_card, fg_color="transparent")
        info_in.pack(fill="both", expand=True, padx=20, pady=22)

        supa_host = urlparse(self.settings.supabase_url or "").netloc or "bioversee"
        ctk.CTkLabel(
            info_in,
            text=self._tr("cloud_ready", host=supa_host),
            corner_radius=999,
            fg_color=_ACCENT_SOFT,
            text_color=_ACCENT_HOVER,
            padx=10,
            pady=4,
            font=ctk.CTkFont(size=11, weight="bold"),
        ).pack(anchor="w", pady=(0, 14))
        ctk.CTkLabel(
            info_in,
            text=self._tr("welcome_panel_title"),
            font=ctk.CTkFont(size=17, weight="bold"),
            text_color=_TEXT,
            wraplength=250,
            justify="left",
        ).pack(anchor="w")
        ctk.CTkLabel(
            info_in,
            text=self._tr("welcome_panel_sub"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
            wraplength=250,
            justify="left",
        ).pack(anchor="w", pady=(6, 16))
        for feat_key in ("welcome_feat_1", "welcome_feat_2", "welcome_feat_3"):
            ctk.CTkLabel(
                info_in,
                text=self._tr(feat_key),
                text_color=_TEXT,
                font=ctk.CTkFont(size=12),
                wraplength=250,
                justify="left",
            ).pack(anchor="w", pady=4)

        # Right card: Email/Password + Google OAuth / Waiting view
        auth_card = ctk.CTkFrame(
            self.account_guest,
            fg_color=_CARD,
            corner_radius=14,
            border_width=1,
            border_color=_LINE,
        )
        auth_card.grid(row=0, column=1, sticky="nsew")
        auth_in = ctk.CTkFrame(auth_card, fg_color="transparent")
        auth_in.pack(fill="both", expand=True, padx=24, pady=22)

        # Sub-view A: Sign in / Create account form
        self.auth_form_wrap = ctk.CTkFrame(auth_in, fg_color="transparent")
        self.auth_form_wrap.pack(fill="both", expand=True)

        mode_labels = [self._tr("auth_mode_signin"), self._tr("auth_mode_signup")]
        self.auth_mode_seg = ctk.CTkSegmentedButton(
            self.auth_form_wrap,
            values=mode_labels,
            selected_color=_ACCENT,
            selected_hover_color=_ACCENT_HOVER,
            unselected_color=_IDLE,
            unselected_hover_color="#E2E8F0",
            text_color=_TEXT,
            height=34,
            command=self._on_auth_mode_change,
        )
        self.auth_mode_seg.set(mode_labels[0])
        self.auth_mode_seg.pack(fill="x", pady=(0, 14))

        ctk.CTkLabel(self.auth_form_wrap, text=self._tr("email"), text_color=_MUTED, font=ctk.CTkFont(size=12)).pack(anchor="w")
        self.email = ctk.CTkEntry(
            self.auth_form_wrap, height=40, placeholder_text="you@company.com"
        )
        self.email.pack(fill="x", pady=(4, 10))

        ctk.CTkLabel(self.auth_form_wrap, text=self._tr("password"), text_color=_MUTED, font=ctk.CTkFont(size=12)).pack(anchor="w")
        pw_row = ctk.CTkFrame(self.auth_form_wrap, fg_color="transparent")
        pw_row.pack(fill="x", pady=(4, 14))
        self.password = ctk.CTkEntry(
            pw_row, height=40, placeholder_text="••••••••", show="•"
        )
        self.password.pack(side="left", fill="x", expand=True, padx=(0, 6))
        self.pw_toggle_btn = ctk.CTkButton(
            pw_row,
            text=self._tr("show_pw"),
            width=66,
            height=40,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_MUTED,
            hover_color=_IDLE,
            command=self._toggle_pw_visibility,
        )
        self.pw_toggle_btn.pack(side="right")

        self.email.bind("<Return>", lambda _e: self._submit_auth())
        self.password.bind("<Return>", lambda _e: self._submit_auth())

        self.auth_submit_btn = ctk.CTkButton(
            self.auth_form_wrap,
            text=self._tr("sign_in"),
            height=42,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=14, weight="bold"),
            command=self._submit_auth,
        )
        self.auth_submit_btn.pack(fill="x")

        self.auth_progress_bar = ctk.CTkProgressBar(
            self.auth_form_wrap, mode="indeterminate", progress_color=_ACCENT, fg_color=_LINE, height=4
        )
        self.auth_progress_lbl = ctk.CTkLabel(
            self.auth_form_wrap,
            text="",
            text_color=_ACCENT,
            font=ctk.CTkFont(size=12, weight="bold"),
            anchor="w",
        )

        divider = ctk.CTkFrame(self.auth_form_wrap, fg_color="transparent")
        divider.pack(fill="x", pady=(14, 10))
        ctk.CTkFrame(divider, height=1, fg_color=_LINE).pack(side="left", fill="x", expand=True, pady=8)
        ctk.CTkLabel(divider, text=self._tr("or"), text_color=_MUTED, padx=10).pack(side="left")
        ctk.CTkFrame(divider, height=1, fg_color=_LINE).pack(side="left", fill="x", expand=True, pady=8)

        self.google_btn = ctk.CTkButton(
            self.auth_form_wrap,
            text=self._tr("continue_google"),
            height=42,
            fg_color=_TEXT,
            hover_color="#0F172A",
            font=ctk.CTkFont(size=14, weight="bold"),
            command=self._google_login,
        )
        self.google_btn.pack(fill="x")

        # Sub-view B: Google OAuth waiting tracker (replaces form while browser popup is open)
        self.google_wait_wrap = ctk.CTkFrame(auth_in, fg_color="transparent")
        ctk.CTkLabel(
            self.google_wait_wrap,
            text=self._tr("google_wait_title"),
            font=ctk.CTkFont(size=17, weight="bold"),
            text_color=_TEXT,
        ).pack(anchor="w")
        self.google_wait_bar = ctk.CTkProgressBar(
            self.google_wait_wrap, mode="indeterminate", progress_color=_ACCENT, fg_color=_LINE, height=6
        )
        self.google_wait_bar.pack(fill="x", pady=(10, 14))

        steps_card = ctk.CTkFrame(self.google_wait_wrap, fg_color=_SUBCARD, corner_radius=10)
        steps_card.pack(fill="x", pady=(0, 14))
        for key in ("google_step_1", "google_step_2", "google_step_3"):
            ctk.CTkLabel(
                steps_card,
                text=self._tr(key),
                text_color=_TEXT,
                font=ctk.CTkFont(size=12),
                anchor="w",
                wraplength=360,
                justify="left",
            ).pack(fill="x", padx=12, pady=5)

        self.auth_wait = ctk.CTkLabel(
            self.google_wait_wrap,
            text=self._tr("auth_google_wait"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
            wraplength=380,
            justify="left",
        )
        self.auth_wait.pack(anchor="w", pady=(0, 14))

        wait_btns = ctk.CTkFrame(self.google_wait_wrap, fg_color="transparent")
        wait_btns.pack(fill="x")
        ctk.CTkButton(
            wait_btns,
            text=self._tr("reopen_window"),
            height=36,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            command=self._reopen_google_window,
        ).pack(side="left", padx=(0, 6))
        ctk.CTkButton(
            wait_btns,
            text=self._tr("copy_link"),
            height=36,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_TEXT,
            hover_color=_IDLE,
            command=self._copy_google_link,
        ).pack(side="left", padx=(0, 6))
        ctk.CTkButton(
            wait_btns,
            text=self._tr("cancel"),
            height=36,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_DANGER,
            hover_color="#FCEBEA",
            command=self._cancel_google_login,
        ).pack(side="right")

        # Signed-in state
        self.account_signed_in = ctk.CTkFrame(f, fg_color="transparent")
        signed_card = ctk.CTkFrame(
            self.account_signed_in,
            fg_color=_SUBCARD,
            corner_radius=14,
            border_width=1,
            border_color=_LINE,
        )
        signed_card.pack(anchor="w", fill="x")
        signed_in_box = ctk.CTkFrame(signed_card, fg_color="transparent")
        signed_in_box.pack(fill="x", padx=24, pady=24)

        self.account_avatar_circle = ctk.CTkLabel(
            signed_in_box,
            text="B",
            width=48,
            height=48,
            corner_radius=24,
            fg_color=_ACCENT,
            text_color="#FFFFFF",
            font=ctk.CTkFont(size=20, weight="bold"),
        )
        self.account_avatar_circle.pack(anchor="w", pady=(0, 12))
        self.account_signed_title = ctk.CTkLabel(
            signed_in_box,
            text=self._tr("logged_in_title"),
            font=ctk.CTkFont(size=19, weight="bold"),
            text_color=_TEXT,
        )
        self.account_signed_title.pack(anchor="w")
        self.account_signed_email = ctk.CTkLabel(
            signed_in_box,
            text="",
            text_color=_MUTED,
            font=ctk.CTkFont(size=14),
            wraplength=600,
            justify="left",
        )
        self.account_signed_email.pack(anchor="w", pady=(6, 18))

        signed_actions = ctk.CTkFrame(signed_in_box, fg_color="transparent")
        signed_actions.pack(fill="x")
        self.account_continue_btn = ctk.CTkButton(
            signed_actions,
            text=self._tr("continue_to_devices"),
            height=40,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=14, weight="bold"),
            command=self._continue_from_account,
        )
        self.account_continue_btn.pack(side="left", padx=(0, 10))
        self.account_logout_btn = ctk.CTkButton(
            signed_actions,
            text=self._tr("log_out"),
            width=120,
            height=40,
            fg_color="transparent",
            border_width=1,
            border_color=_DANGER,
            text_color=_DANGER,
            hover_color="#FCEBEA",
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self._logout,
        )
        self.account_logout_btn.pack(side="left")

        self._refresh_account_view()
        return f

    def _on_auth_mode_change(self, selected: str) -> None:
        self._auth_mode = "signup" if selected == self._tr("auth_mode_signup") else "signin"
        self.auth_submit_btn.configure(
            text=self._tr("create_account") if self._auth_mode == "signup" else self._tr("sign_in")
        )

    def _toggle_pw_visibility(self) -> None:
        self._pw_visible = not self._pw_visible
        self.password.configure(show="" if self._pw_visible else "•")
        self.pw_toggle_btn.configure(
            text=self._tr("hide_pw") if self._pw_visible else self._tr("show_pw")
        )

    def _set_auth_busy(self, busy: bool, message: str = "") -> None:
        if not hasattr(self, "auth_submit_btn") or not _alive(self.auth_submit_btn):
            return
        state = "disabled" if busy else "normal"
        self.email.configure(state=state)
        self.password.configure(state=state)
        self.auth_mode_seg.configure(state=state)
        self._set_btn(self.auth_submit_btn, not busy, variant="primary")
        self._set_btn(self.google_btn, not busy, variant="dark")
        if busy:
            self.auth_progress_lbl.configure(text=message or self._tr("working"))
            self.auth_progress_lbl.pack(fill="x", pady=(10, 2))
            self.auth_progress_bar.pack(fill="x", pady=(0, 4))
            self.auth_progress_bar.start()
        else:
            self.auth_progress_bar.stop()
            self.auth_progress_bar.pack_forget()
            self.auth_progress_lbl.pack_forget()

    def _show_google_waiting(self, waiting: bool) -> None:
        if not hasattr(self, "google_wait_wrap") or not _alive(self.google_wait_wrap):
            return
        if waiting:
            self.auth_form_wrap.pack_forget()
            self.google_wait_wrap.pack(fill="both", expand=True)
            self.google_wait_bar.start()
        else:
            self.google_wait_bar.stop()
            self.google_wait_wrap.pack_forget()
            if not self.auth_form_wrap.winfo_ismapped():
                self.auth_form_wrap.pack(fill="both", expand=True)

    def _refresh_account_view(self) -> None:
        if not hasattr(self, "account_guest"):
            return
        from bioversee_pi.auth import current_user_email
        from bioversee_pi.config import load_local_config

        email = self.user_email or current_user_email()
        if email and not self.user_email:
            self.user_email = email
        signed_in = bool(email) or bool(self._progress.get("signed_in"))
        paired = bool(self._progress.get("has_device"))

        if signed_in or paired:
            self.account_guest.pack_forget()
            if self._lock:
                # Installed from the website: show the PLC and its unit, no Log out.
                self.account_signed_title.configure(text=self._tr("locked_title"))
                self.account_signed_email.configure(
                    text=self._tr(
                        "locked_body",
                        plc=self._lock["plc_id"],
                        unit=self._lock_unit_text(),
                    )
                )
                self.account_avatar_circle.configure(text="✓")
            elif signed_in and email:
                self.account_signed_title.configure(text=self._tr("logged_in_title"))
                self.account_signed_email.configure(
                    text=self._tr("logged_in_as", email=email)
                )
                self.account_avatar_circle.configure(text=email[0].upper())
            else:
                cfg = load_local_config()
                label = cfg.device_name or cfg.plc_id or "controller"
                self.account_signed_title.configure(text=self._tr("paired_ready_title"))
                self.account_signed_email.configure(
                    text=self._tr("paired_ready_body", name=label)
                )
                self.account_avatar_circle.configure(text="✓")
            if _alive(getattr(self, "account_logout_btn", None)):
                if self._lock:
                    self.account_logout_btn.pack_forget()
                    self.account_continue_btn.configure(text=f"{self._tr('continue')} →")
                elif not self.account_logout_btn.winfo_ismapped():
                    self.account_logout_btn.pack(side="left")
            if not self.account_signed_in.winfo_ismapped():
                self.account_signed_in.pack(fill="both", expand=True)
        else:
            self.account_signed_in.pack_forget()
            self._show_google_waiting(False)
            self._set_auth_busy(False)
            if not self.account_guest.winfo_ismapped():
                self.account_guest.pack(fill="both", expand=True)

    def _frame_device(self):
        ctk = self.ctk
        f = ctk.CTkFrame(self.content, fg_color="transparent")

        head = ctk.CTkFrame(f, fg_color="transparent")
        head.pack(fill="x", pady=(0, 8))
        ctk.CTkLabel(
            head,
            text=self._tr("existing_devices"),
            font=ctk.CTkFont(size=14, weight="bold"),
            text_color=_TEXT,
        ).pack(side="left")
        ctk.CTkButton(
            head,
            text=self._tr("refresh"),
            width=100,
            height=32,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_ACCENT,
            hover_color=_ACCENT_SOFT,
            command=self._load_devices,
        ).pack(side="right")

        create = ctk.CTkFrame(
            f, fg_color=_SUBCARD, corner_radius=12, border_width=1, border_color=_LINE
        )
        create.pack(fill="x", pady=(0, 12))
        ctk.CTkLabel(
            create,
            text=self._tr("create_new_device"),
            text_color=_TEXT,
            font=ctk.CTkFont(size=14, weight="bold"),
        ).pack(anchor="w", padx=14, pady=(12, 6))

        create_row = ctk.CTkFrame(create, fg_color="transparent")
        create_row.pack(fill="x", padx=14, pady=(0, 12))
        self.new_device_name = ctk.CTkEntry(
            create_row, height=38, placeholder_text=self._tr("device_name_ph")
        )
        self.new_device_name.pack(side="left", fill="x", expand=True, padx=(0, 8))
        self.new_device_name.bind("<Return>", lambda _e: self._create_device())

        type_options = [
            (self._tr("type_bioreactor"), "bioreactor"),
            (self._tr("type_membrane_bioreactor"), "membrane_bioreactor"),
            (self._tr("type_pressure_vessel"), "pressure_vessel"),
            (self._tr("type_water_purifier"), "water_purifier"),
        ]
        self._device_type_by_label = {label: val for label, val in type_options}
        self.new_device_type_menu = ctk.CTkOptionMenu(
            create_row, values=[lbl for lbl, _ in type_options], width=175, height=38
        )
        self.new_device_type_menu.set(type_options[0][0])
        self.new_device_type_menu.pack(side="left", padx=(0, 8))

        self.create_device_btn = ctk.CTkButton(
            create_row,
            text=self._tr("create_continue"),
            width=155,
            height=38,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self._create_device,
        )
        self.create_device_btn.pack(side="right")

        self.device_busy_lbl = ctk.CTkLabel(
            f, text="", text_color=_ACCENT, font=ctk.CTkFont(size=12, weight="bold"), anchor="w"
        )
        self.device_list = ctk.CTkScrollableFrame(f, fg_color="transparent")
        self.device_list.pack(fill="both", expand=True)
        return f

    def _frame_service(self):
        ctk = self.ctk
        f = ctk.CTkFrame(self.content, fg_color="transparent")

        modes_row = ctk.CTkFrame(f, fg_color="transparent")
        modes_row.pack(fill="x", pady=(0, 14))
        modes_row.grid_columnconfigure(0, weight=1)
        modes_row.grid_columnconfigure(1, weight=1)

        self.svc_mode_default_card = ctk.CTkFrame(
            modes_row, fg_color=_ACCENT_SOFT, corner_radius=12, border_width=2, border_color=_ACCENT
        )
        self.svc_mode_default_card.grid(row=0, column=0, sticky="nsew", padx=(0, 8))
        d_in = ctk.CTkFrame(self.svc_mode_default_card, fg_color="transparent")
        d_in.pack(fill="both", expand=True, padx=14, pady=14)
        self.svc_mode_default_title = ctk.CTkLabel(
            d_in,
            text=self._tr("service_mode_default"),
            text_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=14, weight="bold"),
            wraplength=310,
            justify="left",
        )
        self.svc_mode_default_title.pack(anchor="w")
        ctk.CTkLabel(
            d_in,
            text=self._tr("service_mode_default_sub"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
            wraplength=310,
            justify="left",
        ).pack(anchor="w", pady=(6, 0))

        self.svc_mode_custom_card = ctk.CTkFrame(
            modes_row, fg_color=_SUBCARD, corner_radius=12, border_width=1, border_color=_LINE
        )
        self.svc_mode_custom_card.grid(row=0, column=1, sticky="nsew", padx=(8, 0))
        c_in = ctk.CTkFrame(self.svc_mode_custom_card, fg_color="transparent")
        c_in.pack(fill="both", expand=True, padx=14, pady=14)
        self.svc_mode_custom_title = ctk.CTkLabel(
            c_in,
            text=self._tr("service_mode_custom"),
            text_color=_TEXT,
            font=ctk.CTkFont(size=14, weight="bold"),
            wraplength=310,
            justify="left",
        )
        self.svc_mode_custom_title.pack(anchor="w")
        ctk.CTkLabel(
            c_in,
            text=self._tr("service_mode_custom_sub"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
            wraplength=310,
            justify="left",
        ).pack(anchor="w", pady=(6, 0))

        for w in (self.svc_mode_default_card, d_in, self.svc_mode_default_title):
            w.bind("<Button-1>", lambda _e: self._set_service_mode("default"))
        for w in (self.svc_mode_custom_card, c_in, self.svc_mode_custom_title):
            w.bind("<Button-1>", lambda _e: self._set_service_mode("custom"))

        self.service_custom_wrap = ctk.CTkFrame(f, fg_color="transparent")
        ctk.CTkLabel(
            self.service_custom_wrap, text=self._tr("service_name_label"), text_color=_MUTED
        ).pack(anchor="w")
        self.service_step_name = ctk.CTkEntry(
            self.service_custom_wrap, height=40, placeholder_text=self._tr("service_name_ph")
        )
        self.service_step_name.pack(fill="x", pady=(4, 12))

        opt_card = ctk.CTkFrame(
            f, fg_color=_SUBCARD, corner_radius=12, border_width=1, border_color=_LINE
        )
        opt_card.pack(fill="x", pady=(0, 14))
        opt_in = ctk.CTkFrame(opt_card, fg_color="transparent")
        opt_in.pack(fill="x", padx=16, pady=12)

        autostart_row = ctk.CTkFrame(opt_in, fg_color="transparent")
        autostart_row.pack(fill="x", pady=(0, 4))
        ctk.CTkLabel(
            autostart_row,
            text=self._tr("service_autostart"),
            text_color=_TEXT,
            font=ctk.CTkFont(size=13, weight="bold"),
        ).pack(side="left")
        self.service_step_autostart = ctk.CTkSwitch(
            autostart_row,
            text="",
            width=48,
            progress_color=_ACCENT,
            button_color="#FFFFFF",
            button_hover_color="#F3F4F6",
        )
        self.service_step_autostart.pack(side="right")
        self.service_step_autostart.select()
        ctk.CTkLabel(
            opt_in,
            text=self._tr("service_autostart_sub"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
            wraplength=680,
            justify="left",
        ).pack(anchor="w")

        self.service_step_status = ctk.CTkLabel(
            f, text="", text_color=_ACCENT, font=ctk.CTkFont(size=12, weight="bold")
        )
        self.service_step_status.pack(anchor="w", pady=(0, 10))

        self.service_continue_btn = ctk.CTkButton(
            f,
            text=self._tr("service_continue"),
            height=42,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=14, weight="bold"),
            command=self._service_step_continue,
        )
        self.service_continue_btn.pack(anchor="w")
        return f

    def _set_service_mode(self, mode: str) -> None:
        self._service_mode = mode
        if mode == "default":
            self.svc_mode_default_card.configure(
                fg_color=_ACCENT_SOFT, border_width=2, border_color=_ACCENT
            )
            self.svc_mode_default_title.configure(text_color=_ACCENT_HOVER)
            self.svc_mode_custom_card.configure(
                fg_color=_SUBCARD, border_width=1, border_color=_LINE
            )
            self.svc_mode_custom_title.configure(text_color=_TEXT)
            self.service_custom_wrap.pack_forget()
        else:
            self.svc_mode_custom_card.configure(
                fg_color=_ACCENT_SOFT, border_width=2, border_color=_ACCENT
            )
            self.svc_mode_custom_title.configure(text_color=_ACCENT_HOVER)
            self.svc_mode_default_card.configure(
                fg_color=_SUBCARD, border_width=1, border_color=_LINE
            )
            self.svc_mode_default_title.configure(text_color=_TEXT)
            self.service_custom_wrap.pack(fill="x", pady=(0, 6))

    def _frame_wiring(self):
        ctk = self.ctk
        f = ctk.CTkFrame(self.content, fg_color="transparent")

        # Two views: the website's wiring plan (synced) and the manual pin mapping.
        tabs = ctk.CTkFrame(f, fg_color=_SUBCARD, corner_radius=10)
        tabs.pack(fill="x", pady=(0, 8))
        self._wiring_tabs: dict[str, Any] = {}
        for key, text in (("plan", self._tr("pw_title")), ("manual", self._tr("manual_wiring"))):
            btn = ctk.CTkButton(
                tabs,
                text=text,
                height=32,
                corner_radius=8,
                fg_color="transparent",
                text_color=_MUTED,
                hover_color=_ACCENT_SOFT,
                font=ctk.CTkFont(size=12, weight="bold"),
                command=lambda k=key: self._show_wiring_tab(k),
            )
            btn.pack(side="left", padx=4, pady=4)
            self._wiring_tabs[key] = btn

        self.plan_host = ctk.CTkFrame(f, fg_color="transparent")
        self.plan_hint_lbl = ctk.CTkLabel(
            self.plan_host,
            text=self._tr("pw_embedded_hint"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
            anchor="w",
            justify="left",
            wraplength=900,
        )
        self.plan_hint_lbl.pack(fill="x", padx=4, pady=(0, 2))
        self.plan_view = ctk.CTkFrame(self.plan_host, fg_color="transparent")
        self.plan_view.pack(fill="both", expand=True)

        manual = ctk.CTkFrame(f, fg_color="transparent")
        self.manual_box = manual

        legend = ctk.CTkFrame(manual, fg_color="transparent")
        legend.pack(fill="x", pady=(0, 8))
        for label_key, color in (
            ("pin_used", _CONFIRMED),
            ("pin_free", _IDLE),
            ("pin_power", _POWER),
            ("pin_gnd", _GND),
        ):
            chip = ctk.CTkLabel(
                legend,
                text=f" {self._tr(label_key)} ",
                corner_radius=6,
                fg_color=color,
                text_color="#111" if color in (_IDLE, _POWER) else "#fff",
                font=ctk.CTkFont(size=11, weight="bold"),
            )
            chip.pack(side="left", padx=(0, 6))

        header_card = ctk.CTkFrame(
            manual, fg_color=_SUBCARD, corner_radius=12, border_width=1, border_color=_LINE
        )
        header_card.pack(fill="x", pady=(0, 10))
        hdr_top = ctk.CTkFrame(header_card, fg_color="transparent")
        hdr_top.pack(fill="x", padx=12, pady=(8, 4))
        ctk.CTkLabel(
            hdr_top,
            text=self._tr("header_40"),
            font=ctk.CTkFont(size=13, weight="bold"),
            text_color=_TEXT,
        ).pack(side="left")
        ctk.CTkLabel(
            hdr_top,
            text="Pin 1 (3V3) / Pin 2 (5V)  ···  Pin 39 / Pin 40",
            text_color=_MUTED,
            font=ctk.CTkFont(size=11),
        ).pack(side="right")

        self.header_board = ctk.CTkFrame(header_card, fg_color="transparent")
        self.header_board.pack(fill="x", padx=10, pady=(0, 6))
        self.pin_inspector_lbl = ctk.CTkLabel(
            header_card,
            text=self._tr("pin_inspector_default"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=11),
            anchor="w",
        )
        self.pin_inspector_lbl.pack(fill="x", padx=12, pady=(0, 8))

        sensors = ctk.CTkFrame(manual, fg_color="transparent")
        sensors.pack(fill="both", expand=True)
        conf_head = ctk.CTkFrame(sensors, fg_color="transparent")
        conf_head.pack(fill="x")
        ctk.CTkLabel(
            conf_head,
            text=self._tr("confirmed"),
            font=ctk.CTkFont(size=14, weight="bold"),
            text_color=_TEXT,
        ).pack(side="left")
        self.clear_confirmed_btn = ctk.CTkButton(
            conf_head,
            text=self._tr("clear_all"),
            width=82,
            height=28,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_DANGER,
            hover_color="#FCEBEA",
            font=ctk.CTkFont(size=11),
            command=self._clear_confirmed,
        )
        self.clear_confirmed_btn.pack(side="right")

        add_row = ctk.CTkFrame(sensors, fg_color="transparent")
        add_row.pack(fill="x", pady=(6, 8))
        ctk.CTkLabel(
            add_row,
            text=self._tr("wiring_add_sub"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
            wraplength=520,
            justify="left",
            anchor="w",
        ).pack(side="left", fill="x", expand=True, padx=(0, 10))
        self.add_manual_btn = ctk.CTkButton(
            add_row,
            text=self._tr("add_sensor"),
            width=145,
            height=34,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self._open_sensor_catalog_picker,
        )
        self.add_manual_btn.pack(side="right")

        self.confirmed_box = ctk.CTkScrollableFrame(
            sensors, fg_color=_SUBCARD, corner_radius=12, height=150
        )
        self.confirmed_box.pack(fill="both", expand=True)
        return f

    def _frame_done(self):
        ctk = self.ctk
        f = ctk.CTkFrame(self.content, fg_color="transparent")
        self.done_message = ctk.CTkLabel(
            f,
            text="",
            text_color=_TEXT,
            font=ctk.CTkFont(size=15, weight="bold"),
            wraplength=740,
            justify="left",
        )
        self.done_message.pack(anchor="w", pady=(4, 14))

        grid = ctk.CTkFrame(f, fg_color="transparent")
        grid.pack(fill="x", pady=(0, 14))
        grid.grid_columnconfigure(0, weight=1)
        grid.grid_columnconfigure(1, weight=1)

        def make_stat(row: int, col: int, label_key: str) -> Any:
            card = ctk.CTkFrame(
                grid, fg_color=_SUBCARD, corner_radius=12, border_width=1, border_color=_LINE
            )
            card.grid(row=row, column=col, sticky="nsew", padx=(0 if col == 0 else 6, 6 if col == 0 else 0), pady=5)
            ctk.CTkLabel(
                card, text=self._tr(label_key), text_color=_MUTED, font=ctk.CTkFont(size=11)
            ).pack(anchor="w", padx=14, pady=(10, 2))
            val = ctk.CTkLabel(
                card,
                text="—",
                text_color=_TEXT,
                font=ctk.CTkFont(size=14, weight="bold"),
                wraplength=310,
                justify="left",
                anchor="w",
            )
            val.pack(fill="x", padx=14, pady=(0, 12))
            return val

        self.done_device_val = make_stat(0, 0, "summary_device")
        self.done_service_val = make_stat(0, 1, "summary_service")
        self.done_periph_val = make_stat(1, 0, "summary_peripherals")
        self.done_config_val = make_stat(1, 1, "summary_config")

        self.done_cloud_warn = ctk.CTkLabel(
            f, text="", text_color=_DANGER, wraplength=740, justify="left", font=ctk.CTkFont(size=12)
        )
        self.done_cloud_warn.pack(anchor="w", pady=(0, 10))

        actions = ctk.CTkFrame(f, fg_color="transparent")
        actions.pack(fill="x", pady=(6, 0))
        ctk.CTkButton(
            actions,
            text=self._tr("edit_wiring_btn"),
            height=38,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=lambda: self._goto_step("wiring"),
        ).pack(side="left", padx=(0, 8))
        ctk.CTkButton(
            actions,
            text=self._tr("restart_service"),
            height=38,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_TEXT,
            hover_color=_ACCENT_SOFT,
            command=self._restart_bridge_from_done,
        ).pack(side="left", padx=(0, 8))
        ctk.CTkButton(
            actions,
            text=self._tr("open_settings_btn"),
            height=38,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_TEXT,
            hover_color=_ACCENT_SOFT,
            command=self._open_settings,
        ).pack(side="left")
        return f

    # ── Boot & actions ────────────────────────────────────────────────────────
    def _show_boot(self) -> None:
        self._show("boot")
        _run_async(
            services.status(self.settings),
            on_ok=self._after_boot,
            on_err=lambda e: self.root.after(0, lambda err=e: self._set_banner(str(err)))
            if _alive(self.root)
            else None,
        )

    def _after_boot(self, st: dict[str, Any]) -> None:
        if _alive(self.root):
            self.root.after(0, lambda: self._route_from_status(st))

    def _route_from_status(self, st: dict[str, Any]) -> None:
        if _alive(self.boot_bar):
            self.boot_bar.stop()
        if st.get("version_display"):
            self._version_display = str(st["version_display"])
            self.ver_pill.configure(text=self._version_display)
        if st.get("language"):
            self.lang = normalize_language(str(st["language"]))
        hw = st.get("hardware") or {}
        if hw.get("is_revpi"):
            self._hardware_name = "Revolution Pi"
        else:
            self._hardware_name = "Raspberry Pi"
        self.hw_label.configure(text=self._tr("hw_detected", hw=self._hardware_name))

        self.user_email = st.get("email")
        local = st.get("local") or {}
        self._apply_lock(local)
        paired = bool(
            st.get("paired")
            or (local.get("device_id") and local.get("has_api_key"))
        )
        self._update_progress(
            signed_in=bool(st.get("signed_in")),
            has_device=paired,
            service_ready=bool(
                local.get("agent_service_ready") and local.get("has_agent_service")
            ),
            setup_done=bool(local.get("agent_enabled")),
        )
        self._update_sidebar_account()
        if not st.get("has_project"):
            if st.get("supabase_url"):
                self.project_url.insert(0, st["supabase_url"])
            self._show("project")
            return
        # Shell / install-token pairing leaves no user session — still skip Sign in.
        if not st.get("signed_in") and not paired:
            self._show("account")
            return
        if not paired:
            self._show("device")
            self._load_devices()
            return
        if not local.get("agent_service_ready") or not local.get("has_agent_service"):
            self._enter_service_step()
            return
        if local.get("agent_enabled"):
            self._update_progress(setup_done=True)
        self._enter_wiring()

    def _save_project(self) -> None:
        self._clear_banner()
        try:
            services.save_project(
                self.settings, self.project_url.get(), self.project_key.get()
            )
        except Exception as exc:  # noqa: BLE001
            self._set_banner(str(exc))
            return
        self._show("account")

    def _google_login(self) -> None:
        self._clear_banner()
        sw = int(self.root.winfo_screenwidth() or 1280)
        sh = int(self.root.winfo_screenheight() or 800)
        try:
            info = services.start_oauth_login(
                self.settings, provider="google", screen_size=(sw, sh)
            )
        except Exception as exc:  # noqa: BLE001
            self._set_banner(str(exc))
            return
        self._last_login_url = str(info.get("login_url") or "")
        self._show_google_waiting(True)
        self._start_auth_poll()

    def _reopen_google_window(self) -> None:
        if not self._last_login_url:
            self._google_login()
            return
        sw = int(self.root.winfo_screenwidth() or 1280)
        sh = int(self.root.winfo_screenheight() or 800)
        try:
            oauth_webview.open_oauth_window(self._last_login_url, screen_size=(sw, sh))
        except Exception as exc:  # noqa: BLE001
            self._set_banner(str(exc))

    def _copy_google_link(self) -> None:
        if not self._last_login_url:
            return
        try:
            self.root.clipboard_clear()
            self.root.clipboard_append(self._last_login_url)
            self._set_banner(self._tr("link_copied"), kind="info")
        except Exception:  # noqa: BLE001
            pass

    def _cancel_google_login(self) -> None:
        self._stop_auth_poll()
        oauth_webview.close_oauth_window()
        self._show_google_waiting(False)

    def _start_auth_poll(self) -> None:
        self._stop_auth_poll()

        def tick() -> None:
            if not _alive(self.root):
                return
            _run_async(
                services.status(self.settings),
                on_ok=lambda st: self.root.after(0, lambda: self._auth_tick(st))
                if _alive(self.root)
                else None,
                on_err=lambda _e: None,
            )
            self._auth_poll_job = self.root.after(1500, tick)

        self._auth_poll_job = self.root.after(600, tick)

    def _auth_tick(self, st: dict[str, Any]) -> None:
        if st.get("signed_in"):
            self._on_oauth_completed({"email": st.get("email")})

    def _continue_from_account(self) -> None:
        """Leave Account for the next unfinished step (Device → Service → Wiring)."""
        p = self._progress
        if not p.get("has_device"):
            self._goto_step("device")
            return
        if not p.get("service_ready"):
            self._goto_step("service")
            return
        if p.get("setup_done"):
            self._goto_step("done")
            return
        self._goto_step("wiring")

    def _stop_auth_poll(self) -> None:
        if self._auth_poll_job and _alive(self.root):
            try:
                self.root.after_cancel(self._auth_poll_job)
            except Exception:  # noqa: BLE001
                pass
        self._auth_poll_job = None

    def _submit_auth(self) -> None:
        if self._auth_mode == "signup":
            self._local_signup()
        else:
            self._local_login()

    def _local_login(self) -> None:
        self._clear_banner()
        email = self.email.get().strip()
        password = self.password.get()
        if not email or not password:
            self._set_banner(self._tr("enter_email_password"))
            return
        self._set_auth_busy(True, self._tr("signing_in_progress"))

        def ok(_r: Any) -> None:
            self._set_auth_busy(False)
            self.user_email = email
            self._update_sidebar_account()
            self._update_progress(signed_in=True)
            self._set_banner(self._tr("loading_devices_progress"), kind="success")
            self._open_device_step()

        def err(exc: Exception) -> None:
            self._set_auth_busy(False)
            self._set_banner(str(exc))

        _run_async(
            services.sign_in(self.settings, email, password),
            on_ok=lambda r: self.root.after(0, lambda: ok(r)) if _alive(self.root) else None,
            on_err=lambda e: self.root.after(0, lambda exc=e: err(exc))
            if _alive(self.root)
            else None,
        )

    def _local_signup(self) -> None:
        self._clear_banner()
        email = self.email.get().strip()
        password = self.password.get()
        if not email or not password:
            self._set_banner(self._tr("enter_email_password"))
            return
        self._set_auth_busy(True, self._tr("creating_account_progress"))

        def ok(data: dict[str, Any]) -> None:
            self._set_auth_busy(False)
            if data.get("needs_confirmation"):
                self._set_banner(self._tr("signup_check_email", email=email), kind="info")
                return
            self.user_email = email
            self._update_sidebar_account()
            self._update_progress(signed_in=True)
            self._set_banner(self._tr("loading_devices_progress"), kind="success")
            self._open_device_step()

        def err(exc: Exception) -> None:
            self._set_auth_busy(False)
            self._set_banner(str(exc))

        _run_async(
            services.sign_up(self.settings, email, password),
            on_ok=lambda d: self.root.after(0, lambda res=d: ok(res)) if _alive(self.root) else None,
            on_err=lambda e: self.root.after(0, lambda exc=e: err(exc))
            if _alive(self.root)
            else None,
        )

    def _load_devices(self) -> None:
        self._clear_banner()
        for child in self.device_list.winfo_children():
            child.destroy()
        self.ctk.CTkLabel(
            self.device_list, text=self._tr("loading"), text_color=_MUTED
        ).pack(anchor="w")

        _run_async(
            services.list_devices(self.settings),
            on_ok=lambda rows: self.root.after(
                0, lambda rs=rows: (setattr(self, "devices", rs), self._render_devices())
            )
            if _alive(self.root)
            else None,
            on_err=lambda exc: self.root.after(0, lambda e=exc: self._set_banner(str(e)))
            if _alive(self.root)
            else None,
        )

    def _render_devices(self) -> None:
        from bioversee_pi.config import load_local_config

        ctk = self.ctk
        for child in self.device_list.winfo_children():
            child.destroy()
        if not self.devices:
            ctk.CTkLabel(
                self.device_list,
                text=self._tr("no_devices"),
                text_color=_MUTED,
                wraplength=640,
                justify="left",
            ).pack(anchor="w", pady=8)
            return

        current_id = load_local_config().device_id
        for device in self.devices:
            is_paired = bool(current_id and str(device.get("id")) == str(current_id))
            card = ctk.CTkFrame(
                self.device_list,
                fg_color=_ACCENT_SOFT if is_paired else _CARD,
                corner_radius=12,
                border_width=1,
                border_color=_ACCENT if is_paired else _LINE,
            )
            card.pack(fill="x", pady=5)
            row = ctk.CTkFrame(card, fg_color="transparent")
            row.pack(fill="x", padx=14, pady=12)

            left = ctk.CTkFrame(row, fg_color="transparent")
            left.pack(side="left", fill="x", expand=True)
            title_row = ctk.CTkFrame(left, fg_color="transparent")
            title_row.pack(fill="x")
            ctk.CTkLabel(
                title_row,
                text=str(device.get("name") or "Device"),
                text_color=_TEXT,
                font=ctk.CTkFont(size=14, weight="bold"),
            ).pack(side="left")
            if is_paired:
                ctk.CTkLabel(
                    title_row,
                    text=f"✓ {self._tr('paired_badge')}",
                    corner_radius=999,
                    fg_color=_OK_BG,
                    text_color=_OK_FG,
                    padx=8,
                    pady=1,
                    font=ctk.CTkFont(size=10, weight="bold"),
                ).pack(side="left", padx=(8, 0))

            meta_parts = [str(device.get("type") or "bioreactor"), str(device.get("role") or "member")]
            if device.get("plant_name"):
                meta_parts.append(str(device["plant_name"]))
            tag = device.get("tag")
            if isinstance(tag, dict) and tag.get("full"):
                meta_parts.append(str(tag["full"]))
            ctk.CTkLabel(
                left,
                text=" · ".join(meta_parts),
                text_color=_MUTED,
                font=ctk.CTkFont(size=12),
                anchor="w",
            ).pack(anchor="w", pady=(2, 0))

            ctk.CTkButton(
                row,
                text=self._tr("pair_device_btn"),
                width=124,
                height=34,
                fg_color=_ACCENT,
                hover_color=_ACCENT_HOVER,
                font=ctk.CTkFont(size=12, weight="bold"),
                command=lambda d=device: self._select_device(d),
            ).pack(side="right", padx=(10, 0))

    def _set_device_busy(self, busy: bool, text: str = "") -> None:
        if not _alive(self.create_device_btn):
            return
        self._set_btn(self.create_device_btn, not busy, variant="primary")
        self.new_device_name.configure(state="disabled" if busy else "normal")
        if busy:
            self.device_busy_lbl.configure(text=text)
            self.device_busy_lbl.pack(anchor="w", pady=(0, 6))
        else:
            self.device_busy_lbl.pack_forget()

    def _create_device(self) -> None:
        self._clear_banner()
        name = self.new_device_name.get().strip()
        if not name:
            self._set_banner(self._tr("enter_device_name"))
            return
        dev_type = self._device_type_by_label.get(
            self.new_device_type_menu.get(), "bioreactor"
        )
        self._set_device_busy(True, self._tr("creating_device_progress", name=name))

        def after_device(_r: Any) -> None:
            self._set_device_busy(False)
            self._update_progress(has_device=True, service_ready=False, setup_done=False)
            self._enter_service_step()

        def on_err(exc: Exception) -> None:
            self._set_device_busy(False)
            self._set_banner(str(exc))

        _run_async(
            services.create_device(self.settings, name=name, device_type=dev_type),
            on_ok=lambda r: self.root.after(0, lambda: after_device(r)) if _alive(self.root) else None,
            on_err=lambda e: self.root.after(0, lambda exc=e: on_err(exc))
            if _alive(self.root)
            else None,
        )

    def _select_device(self, device: dict[str, Any]) -> None:
        self._clear_banner()
        name = str(device.get("name") or device.get("id"))
        self._set_device_busy(True, self._tr("pairing_progress", name=name))

        def after_device(_r: Any) -> None:
            self._set_device_busy(False)
            self._update_progress(has_device=True, service_ready=False, setup_done=False)
            self._enter_service_step()

        def on_err(exc: Exception) -> None:
            self._set_device_busy(False)
            self._set_banner(str(exc))

        _run_async(
            services.select_device(
                self.settings,
                device_id=str(device["id"]),
                device_name=device.get("name"),
                device_type=device.get("type"),
            ),
            on_ok=lambda r: self.root.after(0, lambda: after_device(r)) if _alive(self.root) else None,
            on_err=lambda e: self.root.after(0, lambda exc=e: on_err(exc))
            if _alive(self.root)
            else None,
        )

    def _enter_service_step(self) -> None:
        self._show("service")
        self._refresh_service_step()

    def _refresh_service_step(self) -> None:
        if not hasattr(self, "service_step_name"):
            return
        listed = services.list_agent_services()
        active = listed.get("active_unit")
        rows = listed.get("services") or []
        match = next((r for r in rows if r.get("unit") == active), None)
        if match and match.get("is_default"):
            self._set_service_mode("default")
        elif match:
            self._set_service_mode("custom")
            if not self.service_step_name.get().strip():
                self.service_step_name.delete(0, "end")
                self.service_step_name.insert(0, str(match.get("name") or ""))
        else:
            self._set_service_mode("default")
        status = services.agent_service_status(active)
        if status.get("installed") and not status.get("enabled"):
            self.service_step_autostart.deselect()
        else:
            self.service_step_autostart.select()
        self.service_step_status.configure(text="", text_color=_MUTED)

    def _service_step_continue(self) -> None:
        self._clear_banner()
        if self._service_mode == "default":
            name = "Default"
        else:
            name = self.service_step_name.get().strip()
            if not name:
                self._set_banner(self._tr("service_need_name"))
                return
        want_autostart = bool(self.service_step_autostart.get())
        self.service_step_status.configure(
            text=self._tr("saving_service_progress"), text_color=_ACCENT
        )
        self._set_btn(self.service_continue_btn, False, variant="primary")

        def work() -> dict[str, Any]:
            if self._service_mode == "default":
                services.ensure_default_bridge_service(
                    self.settings, start=True, autostart=want_autostart, make_active=True
                )
                unit = "bioversee-agent.service"
            else:
                created = services.create_agent_service(
                    name, settings=self.settings, make_active=True
                )
                unit = str(created.get("unit") or "")
                services.agent_service_set_autostart(want_autostart, unit)
            return services.confirm_service_setup(unit)

        def ok(_r: dict[str, Any]) -> None:
            self._set_btn(self.service_continue_btn, True, variant="primary")
            self.service_step_status.configure(text="")
            self._update_progress(service_ready=True)
            self._enter_wiring()

        def err(exc: Exception) -> None:
            self._set_btn(self.service_continue_btn, True, variant="primary")
            self._set_banner(str(exc))
            self.service_step_status.configure(text=str(exc), text_color=_DANGER)

        _run_sync(
            work,
            on_ok=lambda r: self.root.after(0, lambda res=r: ok(res)) if _alive(self.root) else None,
            on_err=lambda e: self.root.after(0, lambda exc=e: err(exc))
            if _alive(self.root)
            else None,
        )

    def _enter_wiring(self) -> None:
        data = services.gpio_header()
        self.pins = data.get("pins") or []
        self.catalog = data.get("catalog") or []
        self._catalog_by_label = {
            str(c.get("label") or ""): str(c.get("id") or "") for c in self.catalog
        }
        self._build_header_board()
        self._show("wiring")
        self._refresh_wiring_view()
        self._start_plan_view()

    def _start_plan_view(self) -> None:
        """The website's wiring of this controller, synced both ways, inside the Wiring step."""
        from bioversee_pi.wizard.plan_sheet import PlanSheet

        old = getattr(self, "_plan_embed", None)
        if old is not None:
            old.stop()
        for child in self.plan_view.winfo_children():
            child.destroy()
        self._plan_tab_chosen = getattr(self, "_plan_tab_chosen", None)
        self._plan_embed = PlanSheet(
            self, self.plan_view, embedded=True, on_plan=self._on_plan_known
        )
        self._show_wiring_tab(
            self._plan_tab_chosen or "plan", remember=self._plan_tab_chosen is not None
        )

    def _on_plan_known(self, has_plan: bool) -> None:
        """First load: without a website wiring, open the manual view unless the user picked a tab."""
        if self._plan_tab_chosen is None and not has_plan:
            self._show_wiring_tab("manual", remember=False)

    def _show_wiring_tab(self, key: str, *, remember: bool = True) -> None:
        if remember:
            self._plan_tab_chosen = key
        for name, btn in self._wiring_tabs.items():
            on = name == key
            btn.configure(
                fg_color=_CARD if on else "transparent",
                text_color=_TEXT if on else _MUTED,
            )
        if key == "plan":
            self.manual_box.pack_forget()
            self.plan_host.pack(fill="both", expand=True)
        else:
            self.plan_host.pack_forget()
            self.manual_box.pack(fill="both", expand=True)

    def _pin_chip_text(self, pin: dict[str, Any]) -> str:
        physical = int(pin["physical"])
        kind = str(pin.get("kind") or "gpio")
        if kind in ("5v", "3v3"):
            return f"{physical} {pin.get('label')}"
        if kind == "gnd":
            return f"{physical} GND"
        if kind == "id":
            return f"{physical} ID"
        return str(physical)

    def _pin_base_colors(self, kind: str) -> tuple[str, str]:
        if kind in ("5v", "3v3"):
            return _POWER, "#111"
        if kind == "gnd":
            return _GND, "#fff"
        if kind == "id":
            return _UNKNOWN, "#111"
        return _IDLE, "#111"

    def _inspect_pin(self, physical: int) -> None:
        if not _alive(self.pin_inspector_lbl):
            return
        pin = self._pin_meta.get(physical)
        if not pin:
            return
        label = str(pin.get("label") or pin.get("kind") or "")
        bcm = pin.get("bcm")
        owner = self._wired_pin_owners.get(physical)
        parts = []
        if bcm is not None:
            parts.append(f"BCM {bcm}")
        else:
            parts.append(str(pin.get("kind") or "").upper())
        if owner:
            parts.append(owner)
        else:
            parts.append(self._tr("pin_free"))
        self.pin_inspector_lbl.configure(
            text=self._tr(
                "pin_inspector_fmt", physical=physical, label=label, detail=" · ".join(parts)
            )
        )

    def _build_header_board(self) -> None:
        for child in self.header_board.winfo_children():
            child.destroy()
        self._pin_labels.clear()
        self._pin_meta.clear()
        by_phys = {int(p["physical"]): p for p in self.pins}
        for row_pins in (range(1, 40, 2), range(2, 41, 2)):
            line = self.ctk.CTkFrame(self.header_board, fg_color="transparent")
            line.pack(fill="x", pady=1)
            for physical in row_pins:
                pin = by_phys.get(physical)
                if not pin:
                    continue
                self._pin_meta[physical] = pin
                kind = str(pin.get("kind") or "gpio")
                color, text = self._pin_base_colors(kind)
                lbl = self.ctk.CTkLabel(
                    line,
                    text=self._pin_chip_text(pin),
                    height=26,
                    corner_radius=5,
                    fg_color=color,
                    text_color=text,
                    font=self.ctk.CTkFont(size=10, weight="bold"),
                    cursor="hand2",
                )
                lbl.pack(side="left", padx=1, expand=True, fill="x")
                lbl.bind("<Enter>", lambda _e, ph=physical: self._inspect_pin(ph))
                lbl.bind("<Button-1>", lambda _e, ph=physical: self._inspect_pin(ph))
                self._pin_labels[physical] = (lbl, kind)

    def _paint_used_pins(self, used: list[int]) -> None:
        used_set = set(used)
        for physical, (lbl, kind) in self._pin_labels.items():
            if physical in used_set:
                base, text = _CONFIRMED, "#fff"
            else:
                base, text = self._pin_base_colors(kind)
            lbl.configure(fg_color=base, text_color=text)

    def _stop_polls(self) -> None:
        self._stop_auth_poll()
        if self._bridge_poll_job and _alive(self.root):
            try:
                self.root.after_cancel(self._bridge_poll_job)
            except Exception:  # noqa: BLE001
                pass
        self._bridge_poll_job = None

    def _refresh_wiring_view(self) -> None:
        try:
            st = services.gpio_wiring_snapshot()
        except Exception as exc:  # noqa: BLE001
            self._set_banner(str(exc))
            return

        confirmed = st.get("confirmed") or []
        self._wired_pin_owners.clear()
        for w in confirmed:
            w_name = str(w.get("name") or w.get("driver") or "peripheral")
            for p_num in w.get("physical") or []:
                self._wired_pin_owners[int(p_num)] = w_name

        self._paint_used_pins(st.get("confirmed_physical") or [])

        for child in self.confirmed_box.winfo_children():
            child.destroy()
        if not confirmed:
            self.ctk.CTkLabel(
                self.confirmed_box, text=self._tr("confirmed_empty"), text_color=_MUTED
            ).pack(anchor="w", padx=10, pady=10)
        for w in confirmed:
            row = self.ctk.CTkFrame(
                self.confirmed_box, fg_color=_CARD, corner_radius=8, border_width=1, border_color=_LINE
            )
            row.pack(fill="x", padx=6, pady=4)
            pins = ", ".join(map(str, w.get("physical") or [])) or "—"
            catalog_label = w.get("name") or w.get("driver") or "sensor"
            for c in self.catalog:
                if c.get("name") == w.get("name") and c.get("driver") == w.get("driver"):
                    catalog_label = c["label"]
                    break
            role = str(w.get("role") or "sensor")
            role_bg = _ACCENT_SOFT if role == "sensor" else "#E0E7FF"
            role_fg = _ACCENT_HOVER if role == "sensor" else "#3730A3"
            self.ctk.CTkLabel(
                row,
                text=role.upper(),
                corner_radius=6,
                fg_color=role_bg,
                text_color=role_fg,
                padx=8,
                pady=2,
                font=self.ctk.CTkFont(size=10, weight="bold"),
            ).pack(side="left", padx=(10, 6), pady=8)
            self.ctk.CTkLabel(
                row,
                text=f"{catalog_label}  ·  pins {pins}",
                text_color=_TEXT,
                anchor="w",
                wraplength=420,
                justify="left",
            ).pack(side="left", fill="x", expand=True, padx=4, pady=8)
            idx = int(w.get("index", -1))
            actions = self.ctk.CTkFrame(row, fg_color="transparent")
            actions.pack(side="right", padx=6, pady=4)
            if role == "sensor":
                self.ctk.CTkButton(
                    actions,
                    text=self._tr("view_stream"),
                    width=106,
                    height=28,
                    fg_color="transparent",
                    border_width=1,
                    border_color=_ACCENT,
                    text_color=_ACCENT,
                    hover_color=_ACCENT_SOFT,
                    font=self.ctk.CTkFont(size=11),
                    command=lambda i=idx, label=catalog_label: self._open_sensor_stream(i, label),
                ).pack(side="left", padx=(0, 6))
            self.ctk.CTkButton(
                actions,
                text=self._tr("remove"),
                width=70,
                height=28,
                fg_color="transparent",
                border_width=1,
                border_color=_LINE,
                text_color=_DANGER,
                hover_color="#FCEBEA",
                font=self.ctk.CTkFont(size=11),
                command=lambda i=idx: self._remove_confirmed(i),
            ).pack(side="left")

        if _alive(self.wiring_count_lbl):
            self.wiring_count_lbl.configure(
                text=self._tr("mapped_count", count=len(confirmed))
            )
        if _alive(self.finish_btn):
            self._set_btn(self.finish_btn, True, variant="primary")
            self.finish_btn.configure(
                text=self._tr("finish_setup") if confirmed else self._tr("finish_bridge_only")
            )

    def _open_sensor_stream(self, index: int, label: str) -> None:
        """Live readings sheet — no CTkToplevel/grab_set (freezes on Pi)."""
        ctk = self.ctk
        sheet = self._push_sheet()

        header = ctk.CTkFrame(sheet, fg_color="transparent")
        header.pack(fill="x", padx=22, pady=(18, 8))
        ctk.CTkLabel(
            header,
            text=self._tr("stream_title", label=label),
            font=ctk.CTkFont(size=18, weight="bold"),
            text_color=_TEXT,
            anchor="w",
        ).pack(fill="x")
        ctk.CTkLabel(
            header,
            text=self._tr("stream_sub"),
            text_color=_MUTED,
            wraplength=720,
            justify="left",
            anchor="w",
        ).pack(fill="x", pady=(4, 0))

        body = ctk.CTkFrame(sheet, fg_color="transparent")
        body.pack(fill="both", expand=True, padx=22, pady=(8, 0))

        value_lbl = ctk.CTkLabel(
            body, text="—", font=ctk.CTkFont(size=48, weight="bold"), text_color=_ACCENT
        )
        value_lbl.pack(anchor="center", pady=(16, 4))
        unit_lbl = ctk.CTkLabel(body, text="", text_color=_MUTED, font=ctk.CTkFont(size=14))
        unit_lbl.pack(anchor="center")
        status_lbl = ctk.CTkLabel(
            body,
            text=self._tr("stream_waiting"),
            text_color=_MUTED,
            wraplength=640,
            justify="center",
        )
        status_lbl.pack(anchor="center", pady=(10, 14))

        ctk.CTkLabel(
            body,
            text=self._tr("stream_history"),
            font=ctk.CTkFont(size=13, weight="bold"),
            text_color=_TEXT,
        ).pack(anchor="w")
        history = ctk.CTkTextbox(body, height=220, fg_color=_SUBCARD, state="disabled")
        history.pack(fill="both", expand=True, pady=(6, 12))

        footer = ctk.CTkFrame(sheet, fg_color="transparent")
        footer.pack(fill="x", padx=22, pady=(4, 18))

        poll_job: dict[str, Any] = {"id": None, "closed": False, "busy": False}

        def append_history(line: str) -> None:
            if not _alive(history):
                return
            history.configure(state="normal")
            history.insert("1.0", line + "\n")
            history.configure(state="disabled")

        def apply_reading(reading: dict[str, Any]) -> None:
            if poll_job["closed"] or not _alive(sheet):
                return
            unit = str(reading.get("unit") or "")
            unit_lbl.configure(text=unit)
            if reading.get("has_reading") and reading.get("value") is not None:
                val = float(reading["value"])
                shown = f"{val:.1f}" if unit == "°C" else f"{val:.3g}"
                value_lbl.configure(text=shown, text_color=_ACCENT)
                status_lbl.configure(text=self._tr("stream_live"), text_color=_MUTED)
                from datetime import datetime

                stamp = datetime.now().strftime("%H:%M:%S")
                suffix = f" {unit}" if unit else ""
                append_history(f"{stamp}  {shown}{suffix}")
            else:
                value_lbl.configure(text="—", text_color=_MUTED)
                status_lbl.configure(text=self._tr("stream_no_data"), text_color=_DANGER)

        def apply_error(exc: Exception) -> None:
            if poll_job["closed"] or not _alive(sheet):
                return
            value_lbl.configure(text="—")
            status_lbl.configure(text=str(exc), text_color=_DANGER)

        def schedule_next() -> None:
            if poll_job["closed"] or not _alive(self.root):
                return
            poll_job["id"] = self.root.after(1000, sample)

        def sample() -> None:
            if poll_job["closed"] or not _alive(sheet) or poll_job["busy"]:
                return
            poll_job["busy"] = True

            def ok(reading: dict[str, Any]) -> None:
                poll_job["busy"] = False
                if _alive(self.root):
                    self.root.after(0, lambda: (apply_reading(reading), schedule_next()))

            def err(exc: Exception) -> None:
                poll_job["busy"] = False
                if _alive(self.root):
                    self.root.after(0, lambda: (apply_error(exc), schedule_next()))

            # Hardware reads off the UI thread so the sheet stays responsive.
            _run_sync(lambda: services.gpio_read_wiring(index), on_ok=ok, on_err=err)

        def on_close() -> None:
            poll_job["closed"] = True
            job = poll_job.get("id")
            if job is not None and _alive(self.root):
                try:
                    self.root.after_cancel(job)
                except Exception:  # noqa: BLE001
                    pass
            self._dismiss_sheet()

        ctk.CTkButton(
            footer,
            text=self._tr("close"),
            height=36,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_MUTED,
            command=on_close,
        ).pack(side="left")
        sheet.bind("<Escape>", lambda _e: on_close())
        sample()

    def _remove_confirmed(self, index: int) -> None:
        try:
            services.gpio_remove_confirmed(index)
            self._refresh_wiring_view()
        except Exception as exc:  # noqa: BLE001
            self._set_banner(str(exc))

    def _clear_confirmed(self) -> None:
        try:
            services.gpio_clear_confirmed()
            self._refresh_wiring_view()
        except Exception as exc:  # noqa: BLE001
            self._set_banner(str(exc))

    def _dismiss_sheet(self, *, all_sheets: bool = False) -> None:
        while self._sheet_stack:
            sheet = self._sheet_stack.pop()
            if _alive(sheet):
                try:
                    sheet.destroy()
                except Exception:  # noqa: BLE001
                    pass
            if not all_sheets:
                break

    def _open_plan_sheet(self) -> None:
        """Plant wiring screen: the plan shared with the website (edit here or there)."""
        from bioversee_pi.wizard.plan_sheet import PlanSheet

        sheet = self._push_sheet()
        PlanSheet(self, sheet)

    def _push_sheet(self) -> Any:
        """In-window overlay — avoids CTkToplevel/grab_set freezes on Raspberry Pi."""
        ctk = self.ctk
        sheet = ctk.CTkFrame(self.root, fg_color=_BG, corner_radius=0)
        sheet.place(relx=0, rely=0, relwidth=1, relheight=1)
        sheet.lift()
        self._sheet_stack.append(sheet)
        sheet.bind("<Escape>", lambda _e: self._dismiss_sheet())
        return sheet

    def _category_label(self, category: str) -> str:
        key = f"catalog_cat_{category}"
        translated = self._tr(key)
        return translated if translated != key else category.replace("_", " ").title()

    def _picker_columns(self) -> int:
        try:
            width = int(self.root.winfo_width() or 0)
        except Exception:  # noqa: BLE001
            width = 0
        if width >= 1100:
            return 3
        if width >= 760:
            return 2
        return 1

    def _bus_label(self, bus: str) -> str:
        key = f"catalog_bus_{bus}"
        translated = self._tr(key)
        return translated if translated != key else (bus or "gpio").upper()

    def _fill_choice_list(
        self,
        body: Any,
        *,
        sections: list[tuple[str, list[tuple[str, Any]]]],
        on_pick: Callable[[Any], None],
        layout: str = "list",
    ) -> None:
        ctk = self.ctk
        columns = self._picker_columns() if layout == "grid" else 1

        for section_title, rows in sections:
            if section_title:
                ctk.CTkLabel(
                    body,
                    text=section_title,
                    font=ctk.CTkFont(size=12, weight="bold"),
                    text_color=_MUTED,
                    anchor="w",
                ).pack(fill="x", padx=4, pady=(12, 6))

            if layout != "grid" or columns <= 1:
                for label, value in rows:
                    ctk.CTkButton(
                        body,
                        text=label,
                        height=36,
                        anchor="w",
                        fg_color=_CARD,
                        hover_color=_ACCENT_SOFT,
                        text_color=_TEXT,
                        border_width=1,
                        border_color=_LINE,
                        font=ctk.CTkFont(size=13),
                        command=lambda v=value: on_pick(v),
                    ).pack(fill="x", pady=3, padx=2)
                continue

            grid = ctk.CTkFrame(body, fg_color="transparent")
            grid.pack(fill="x", padx=2, pady=(0, 4))
            for col in range(columns):
                grid.grid_columnconfigure(col, weight=1, uniform="picker")

            for index, (label, value) in enumerate(rows):
                row_i, col_i = divmod(index, columns)
                meta = ""
                title = label
                if isinstance(value, dict):
                    title = str(value.get("label") or label)
                    bus = str(value.get("bus") or "")
                    role = str(value.get("role") or "sensor")
                    role_txt = (
                        self._tr("catalog_role_sensor")
                        if role == "sensor"
                        else self._tr("catalog_role_actuator")
                    )
                    meta = " · ".join(
                        part for part in (self._bus_label(bus), role_txt) if part
                    )

                card = ctk.CTkFrame(
                    grid,
                    fg_color=_CARD,
                    corner_radius=10,
                    border_width=1,
                    border_color=_LINE,
                )
                card.grid(row=row_i, column=col_i, sticky="nsew", padx=4, pady=4)

                title_lbl = ctk.CTkLabel(
                    card,
                    text=title,
                    font=ctk.CTkFont(size=13, weight="bold"),
                    text_color=_TEXT,
                    anchor="w",
                    justify="left",
                    wraplength=260,
                )
                title_lbl.pack(fill="x", padx=12, pady=(10, 2))
                meta_lbl = ctk.CTkLabel(
                    card,
                    text=meta or " ",
                    font=ctk.CTkFont(size=11),
                    text_color=_MUTED,
                    anchor="w",
                )
                meta_lbl.pack(fill="x", padx=12, pady=(0, 10))

                def bind_pick(widget: Any, picked: Any = value) -> None:
                    widget.bind("<Button-1>", lambda _e, v=picked: on_pick(v))
                    widget.configure(cursor="hand2")

                bind_pick(card)
                bind_pick(title_lbl)
                bind_pick(meta_lbl)

                def on_enter(_e: Any, target: Any = card) -> None:
                    if _alive(target):
                        target.configure(fg_color=_ACCENT_SOFT, border_color=_ACCENT)

                def on_leave(_e: Any, target: Any = card) -> None:
                    if _alive(target):
                        target.configure(fg_color=_CARD, border_color=_LINE)

                for widget in (card, title_lbl, meta_lbl):
                    widget.bind("<Enter>", on_enter)
                    widget.bind("<Leave>", on_leave)

    def _open_list_picker(
        self,
        *,
        title: str,
        subtitle: str | None,
        options: list[tuple[str, Any]],
        on_pick: Callable[[Any], None],
        sections: list[tuple[str, list[tuple[str, Any]]]] | None = None,
        layout: str = "list",
    ) -> None:
        """Choice sheet inside the app window (grid or list)."""
        ctk = self.ctk
        sheet = self._push_sheet()

        header = ctk.CTkFrame(sheet, fg_color="transparent")
        header.pack(fill="x", padx=22, pady=(18, 8))
        ctk.CTkLabel(
            header,
            text=title,
            font=ctk.CTkFont(size=18, weight="bold"),
            text_color=_TEXT,
            anchor="w",
        ).pack(fill="x")
        if subtitle:
            ctk.CTkLabel(
                header,
                text=subtitle,
                text_color=_MUTED,
                wraplength=720,
                justify="left",
                anchor="w",
            ).pack(fill="x", pady=(4, 0))

        body = ctk.CTkScrollableFrame(sheet, fg_color="transparent")
        body.pack(fill="both", expand=True, padx=16, pady=(0, 8))

        status = ctk.CTkLabel(
            body,
            text=self._tr("working"),
            text_color=_MUTED,
            font=ctk.CTkFont(size=12),
        )
        status.pack(anchor="w", padx=4, pady=8)

        footer = ctk.CTkFrame(sheet, fg_color="transparent")
        footer.pack(fill="x", padx=22, pady=(4, 18))
        ctk.CTkButton(
            footer,
            text=self._tr("cancel"),
            height=34,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_MUTED,
            command=self._dismiss_sheet,
        ).pack(side="left")

        groups = sections if sections is not None else [("", options)]

        def pick(value: Any) -> None:
            self._dismiss_sheet()
            on_pick(value)

        def populate() -> None:
            if not _alive(body):
                return
            try:
                status.destroy()
            except Exception:  # noqa: BLE001
                pass
            self._fill_choice_list(
                body, sections=groups, on_pick=pick, layout=layout
            )

        # Let the click handler return before building dozens of widgets.
        self.root.after(1, populate)

    def _open_sensor_catalog_picker(self) -> None:
        if not self.catalog:
            try:
                data = services.gpio_header()
                self.catalog = data.get("catalog") or []
                self.pins = data.get("pins") or self.pins
            except Exception as exc:  # noqa: BLE001
                self._set_banner(str(exc))
                return
        if not self.catalog:
            self._set_banner(self._tr("catalog_empty"))
            return

        order = ("water_quality", "hydraulic", "general", "actuator")
        by_cat: dict[str, list[tuple[str, dict[str, Any]]]] = {}
        for item in self.catalog:
            cat = str(item.get("category") or "general")
            label = str(item.get("label") or item.get("id") or "sensor")
            by_cat.setdefault(cat, []).append((label, item))

        sections: list[tuple[str, list[tuple[str, Any]]]] = []
        seen: set[str] = set()
        for cat in order:
            rows = by_cat.get(cat) or []
            if rows:
                sections.append((self._category_label(cat), rows))
                seen.add(cat)
        for cat, rows in by_cat.items():
            if cat not in seen and rows:
                sections.append((self._category_label(cat), rows))

        self._open_list_picker(
            title=self._tr("choose_sensor_title"),
            subtitle=self._tr("choose_sensor_sub"),
            options=[],
            sections=sections,
            on_pick=self._open_manual_wiring_popup,
            layout="grid",
        )

    def _pin_choice_label(self, physical: int | None) -> str:
        if physical is None:
            return self._tr("manual_pick_pin")
        pin = self._pin_meta.get(physical) or next(
            (p for p in self.pins if int(p.get("physical") or -1) == physical),
            None,
        )
        if not pin:
            return f"Pin {physical}"
        return f"{physical} · {pin.get('label')}"

    def _occupied_signal_pins(self) -> set[int]:
        """GPIO pins already claimed by confirmed wiring (power/GND are shareable)."""
        occupied: set[int] = set()
        for physical, (meta) in list(self._pin_meta.items()):
            if physical not in self._wired_pin_owners:
                continue
            # Only exclusive signal GPIOs count as occupied.
            if meta.get("bcm") is not None and str(meta.get("kind") or "gpio") == "gpio":
                occupied.add(int(physical))
        if occupied:
            return occupied
        # Fallback if header board hasn't painted owners yet.
        try:
            st = services.gpio_wiring_snapshot()
        except Exception:  # noqa: BLE001
            return occupied
        by_phys = {
            int(p["physical"]): p for p in self.pins if p.get("physical") is not None
        }
        for num in st.get("confirmed_physical") or []:
            pin = by_phys.get(int(num))
            if pin and pin.get("bcm") is not None:
                occupied.add(int(num))
        return occupied

    def _default_pin_for_lead(
        self,
        item: dict[str, Any],
        lead: dict[str, Any],
        *,
        occupied: set[int] | None = None,
        reserved: set[int] | None = None,
    ) -> int | None:
        """Suggest pins for a new peripheral.

        Power / GND are shared rails — always suggest the usual ones.
        I2C SDA/SCL stay on the fixed bus pins (shared by multiple devices).
        Data / signal / trig / echo auto-pick the first free GPIO.
        """
        from bioversee_pi.gpio.header import BCM_TO_PHYSICAL, HEADER_PINS

        by_phys = {p.physical: p for p in HEADER_PINS}
        kind = str(lead.get("kind") or "")
        default_bcm = item.get("default_bcm")
        bus = str(item.get("bus") or "")
        taken = set(occupied or ())
        session = reserved if reserved is not None else set()

        # Shared power / ground — user wires these separately; reuse is fine.
        if kind == "power":
            return 2 if bus in ("ultrasonic", "analog") else 1
        if kind == "gnd":
            if default_bcm is not None:
                data_phys = BCM_TO_PHYSICAL.get(int(default_bcm))
                if data_phys:
                    for candidate in (data_phys + 2, data_phys - 1, data_phys + 1, 6, 9, 14):
                        pin = by_phys.get(candidate)
                        if pin and pin.kind == "gnd":
                            return candidate
            return 6

        # Shared I2C bus pins — multiple probes use the same SDA/SCL.
        if kind == "sda":
            return BCM_TO_PHYSICAL.get(2)
        if kind == "scl":
            return BCM_TO_PHYSICAL.get(3)

        # Exclusive signal GPIOs — auto-select a free pin.
        preferred: list[int] = []
        if kind in ("data", "signal", "trig") and default_bcm is not None:
            phys = BCM_TO_PHYSICAL.get(int(default_bcm))
            if phys is not None:
                preferred.append(phys)
        elif kind == "echo":
            if default_bcm is not None:
                phys = BCM_TO_PHYSICAL.get(int(default_bcm) + 1)
                if phys is not None:
                    preferred.append(phys)
            preferred.append(BCM_TO_PHYSICAL.get(24) or 18)

        # Prefer non-I2C GPIOs for general signals so the I2C bus stays clean.
        i2c_pins = {BCM_TO_PHYSICAL.get(2), BCM_TO_PHYSICAL.get(3)}
        gpio_order = [
            p.physical
            for p in HEADER_PINS
            if p.bcm is not None and p.physical not in i2c_pins
        ]
        # Fall back to I2C pins only if nothing else is free.
        gpio_order.extend(
            p.physical for p in HEADER_PINS if p.physical in i2c_pins and p.bcm is not None
        )

        candidates: list[int] = []
        for phys in preferred:
            if phys is not None and phys not in candidates:
                candidates.append(phys)
        for phys in gpio_order:
            if phys not in candidates:
                candidates.append(phys)

        for phys in candidates:
            if phys in taken or phys in session:
                continue
            pin = by_phys.get(phys)
            if not pin or pin.bcm is None:
                continue
            session.add(phys)
            return phys
        return None

    def _open_manual_wiring_popup(self, item: dict[str, Any]) -> None:
        ctk = self.ctk
        wires = item.get("wires") or []
        if not wires:
            try:
                services.gpio_manual(str(item["id"]))
                self._refresh_wiring_view()
            except Exception as exc:  # noqa: BLE001
                self._set_banner(str(exc))
            return

        if not self.pins:
            try:
                data = services.gpio_header()
                self.pins = data.get("pins") or []
                self._build_header_board()
            except Exception as exc:  # noqa: BLE001
                self._set_banner(str(exc))
                return

        sheet = self._push_sheet()

        header = ctk.CTkFrame(sheet, fg_color="transparent")
        header.pack(fill="x", padx=22, pady=(18, 8))
        ctk.CTkLabel(
            header,
            text=item.get("label") or item.get("id"),
            font=ctk.CTkFont(size=18, weight="bold"),
            text_color=_TEXT,
            anchor="w",
        ).pack(fill="x")
        ctk.CTkLabel(
            header,
            text=self._tr("manual_wiring_sub"),
            text_color=_MUTED,
            wraplength=640,
            justify="left",
            anchor="w",
        ).pack(fill="x", pady=(4, 0))

        body = ctk.CTkScrollableFrame(sheet, fg_color="transparent")
        body.pack(fill="both", expand=True, padx=18, pady=(0, 8))

        selections: dict[str, int | None] = {}
        pin_buttons: dict[str, Any] = {}
        err = ctk.CTkLabel(body, text="", text_color=_DANGER, wraplength=560, justify="left")
        occupied = self._occupied_signal_pins()
        reserved: set[int] = set()

        def refresh_btn(lead_id: str) -> None:
            btn = pin_buttons.get(lead_id)
            if not btn or not _alive(btn):
                return
            pin = selections.get(lead_id)
            btn.configure(
                text=self._pin_choice_label(pin),
                text_color=_TEXT if pin is not None else _MUTED,
            )

        def apply_pin(lead_id: str, physical: int | None) -> None:
            previous = selections.get(lead_id)
            if previous is not None:
                reserved.discard(previous)
            selections[lead_id] = physical
            if physical is not None:
                reserved.add(physical)
            refresh_btn(lead_id)
            if _alive(err):
                err.configure(text="")

        def open_pin_picker(lead_id: str, lead: dict[str, Any]) -> None:
            kind = str(lead.get("kind") or "")
            options: list[tuple[str, Any]] = [(self._tr("manual_clear_pin"), None)]
            for pin in self.pins:
                physical = int(pin["physical"])
                label = f"{physical} · {pin['label']}"
                is_gpio = pin.get("bcm") is not None
                # For exclusive signal leads, mark GPIOs already used elsewhere.
                if (
                    kind in ("data", "signal", "trig", "echo")
                    and is_gpio
                    and physical in occupied
                    and selections.get(lead_id) != physical
                ):
                    label = f"{label}  ·  {self._tr('pin_used')}"
                options.append((label, physical))
            self._open_list_picker(
                title=self._tr("manual_pin"),
                subtitle=str(lead.get("label") or lead_id),
                options=options,
                on_pick=lambda physical, lid=lead_id: apply_pin(lid, physical),
            )

        for lead in wires:
            lead_id = str(lead["id"])
            selections[lead_id] = self._default_pin_for_lead(
                item, lead, occupied=occupied, reserved=reserved
            )
            card = ctk.CTkFrame(
                body, fg_color=_CARD, corner_radius=10, border_width=1, border_color=_LINE
            )
            card.pack(fill="x", pady=5)
            req = " *" if lead.get("required", True) else ""
            ctk.CTkLabel(
                card,
                text=f"{lead.get('label')}{req}",
                font=ctk.CTkFont(size=13, weight="bold"),
                text_color=_TEXT,
                anchor="w",
            ).pack(fill="x", padx=12, pady=(10, 2))
            ctk.CTkLabel(
                card,
                text=self._tr("manual_pin"),
                text_color=_MUTED,
                font=ctk.CTkFont(size=11),
                anchor="w",
            ).pack(fill="x", padx=12)
            btn = ctk.CTkButton(
                card,
                text=self._pin_choice_label(selections[lead_id]),
                height=34,
                anchor="w",
                fg_color=_SUBCARD,
                hover_color=_ACCENT_SOFT,
                text_color=_TEXT if selections[lead_id] is not None else _MUTED,
                border_width=1,
                border_color=_LINE,
                font=ctk.CTkFont(size=12),
                command=lambda lid=lead_id, ld=lead: open_pin_picker(lid, ld),
            )
            btn.pack(fill="x", padx=12, pady=(4, 12))
            pin_buttons[lead_id] = btn

        err.pack(anchor="w", pady=(8, 0))

        actions = ctk.CTkFrame(sheet, fg_color="transparent")
        actions.pack(fill="x", padx=22, pady=(4, 18))

        def save() -> None:
            pin_map: dict[str, int] = {}
            for lead in wires:
                lead_id = str(lead["id"])
                pin = selections.get(lead_id)
                if pin is None:
                    if lead.get("required", True):
                        err.configure(text=self._tr("manual_need_pins"))
                        return
                    continue
                pin_map[lead_id] = int(pin)
            try:
                services.gpio_manual(str(item["id"]), pin_map=pin_map)
            except Exception as exc:  # noqa: BLE001
                err.configure(text=str(exc))
                return
            self._dismiss_sheet(all_sheets=True)
            self._refresh_wiring_view()

        ctk.CTkButton(
            actions,
            text=self._tr("cancel"),
            height=36,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_MUTED,
            command=lambda: self._dismiss_sheet(all_sheets=True),
        ).pack(side="left")
        ctk.CTkButton(
            actions,
            text=self._tr("manual_save"),
            height=36,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            command=save,
        ).pack(side="right")

    def _finish(self) -> None:
        self._clear_banner()
        self._set_btn(self.finish_btn, False, variant="primary")
        self._set_banner(self._tr("activating_bridge_progress"), kind="info")

        def ok(data: dict[str, Any]) -> None:
            self._clear_banner()
            self._set_btn(self.finish_btn, True, variant="primary")
            self._show_done(data)

        def err(exc: Exception) -> None:
            self._set_btn(self.finish_btn, True, variant="primary")
            self._set_banner(str(exc))

        _run_async(
            services.finish_setup(self.settings),
            on_ok=lambda data: self.root.after(0, lambda d=data: ok(d))
            if _alive(self.root)
            else None,
            on_err=lambda e: self.root.after(0, lambda exc=e: err(exc))
            if _alive(self.root)
            else None,
        )

    def _restart_bridge_from_done(self) -> None:
        self._set_banner(self._tr("working"), kind="info")
        _run_sync(
            lambda: services.agent_service_restart("bioversee-agent.service"),
            on_ok=lambda st: self.root.after(
                0,
                lambda s=st: (
                    self._apply_bridge_pill(s),
                    self._set_banner(self._tr("service_running"), kind="success"),
                ),
            )
            if _alive(self.root)
            else None,
            on_err=lambda e: self.root.after(0, lambda exc=e: self._set_banner(str(exc)))
            if _alive(self.root)
            else None,
        )

    def _show_done(self, data: dict[str, Any]) -> None:
        agent = data.get("agent") or {}
        if agent.get("enabled"):
            msg = self._tr("done_enabled")
        else:
            msg = agent.get("message") or self._tr("done_fallback")
        self.done_message.configure(text=msg)

        dev_label = data.get("device_name") or data.get("device_id") or "—"
        unit_label = data.get("active_unit") or agent.get("unit") or "bioversee-agent.service"
        state_txt = "ON (auto-start)" if agent.get("enabled") else str(agent.get("message") or "OFF")
        self.done_device_val.configure(text=str(dev_label))
        self.done_service_val.configure(text=f"{unit_label}\n{state_txt}")
        self.done_periph_val.configure(
            text=self._tr("mapped_count", count=int(data.get("wiring_count") or 0))
        )
        self.done_config_val.configure(text=str(data.get("config_path") or "—"))

        cloud_err = data.get("cloud_error")
        self.done_cloud_warn.configure(text=f"Cloud warning: {cloud_err}" if cloud_err else "")
        self._update_progress(setup_done=True)
        self._show("done")


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    import traceback

    from bioversee_pi.config import bootstrap_env_from_system

    bootstrap_env_from_system()

    if not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        raise SystemExit(
            "No display available. Bioversee is a desktop app — "
            "open it from the Raspberry Pi desktop, not over SSH without X."
        )
    try:
        WizardApp().run()
    except Exception as exc:  # noqa: BLE001
        log.exception("Bioversee failed to start")
        detail = f"{exc}\n\n{traceback.format_exc()}"
        try:
            import tkinter as tk
            from tkinter import messagebox

            root = tk.Tk()
            root.withdraw()
            messagebox.showerror("Bioversee failed to start", detail[:2000])
            root.destroy()
        except Exception:  # noqa: BLE001
            print(detail, file=sys.stderr)
        raise SystemExit(1) from exc


if __name__ == "__main__":
    main()
