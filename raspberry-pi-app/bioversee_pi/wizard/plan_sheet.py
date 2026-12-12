"""Plant wiring screen of the desktop app.

Shows the wiring plan of this controller (the same plan the website edits),
lets you move a signal to another channel, remove it or wire a missing one,
and saves after a review and a confirmation. A change made on the website
shows up here within seconds, and a saved change shows up there.

It is an in-window sheet (like the other pop-ups of the app), not a separate
window, because separate Tk windows with a grab can freeze on a Raspberry Pi.
"""

from __future__ import annotations

import copy
from datetime import datetime
from typing import Any, Awaitable, Callable

from bioversee_pi import plan_edit
from bioversee_pi.plan_edit import PlanError
from bioversee_pi.wizard import board_draw, services
from bioversee_pi.wizard.gui import (
    _ACCENT,
    _ACCENT_HOVER,
    _ACCENT_SOFT,
    _BG,
    _CARD,
    _DANGER,
    _DANGER_SOFT,
    _INFO_BG,
    _INFO_FG,
    _LINE,
    _MUTED,
    _OK_BG,
    _OK_FG,
    _SUBCARD,
    _TEXT,
    _WARN_BG,
    _WARN_FG,
    _alive,
    _run_async,
)

POLL_MS = 4000
MENU_W = 176
# Class pill colours, the same as on the website (light background, dark text).
CLASS_PILL = {
    "do": ("#DBF0FB", "#0369A1"),
    "di": ("#EDE7FD", "#6D28D9"),
    "ao": ("#FDF0D5", "#B45309"),
    "ai": ("#DCF5E4", "#15803D"),
    "rtd": ("#FDE2E2", "#B91C1C"),
}
LoadFn = Callable[[], Awaitable[dict[str, Any] | None]]
SaveFn = Callable[[dict[str, Any], int], Awaitable[dict[str, Any]]]


class PlanSheet:
    """Builds and runs the wiring screen inside `sheet` (a frame placed over the window)."""

    def __init__(
        self,
        app: Any,
        sheet: Any,
        *,
        load: LoadFn = services.plan_load,
        save: SaveFn = services.plan_save,
        poll_ms: int = POLL_MS,
        embedded: bool = False,
        on_plan: Callable[[bool], None] | None = None,
        target: Callable[[], dict[str, str]] | None = services.plan_target,
    ) -> None:
        self.app = app
        # Embedded: drawn inside the Wiring step (no own title / close button).
        self.embedded = embedded
        self._target = target
        self._on_plan = on_plan  # told once whether this controller has a wiring plan
        self._plan_reported = False
        self.ctk = app.ctk
        self.root = app.root
        self.sheet = sheet
        self._load = load
        self._save = save
        self._poll_ms = poll_ms
        self.base: dict[str, Any] | None = None  # as stored in the cloud
        self.draft: dict[str, Any] | None = None  # what is being edited
        self.incoming: dict[str, Any] | None = None  # newer plan while the draft has edits
        self.busy = False
        self.message: tuple[str, str] | None = None  # (kind, text)
        self._menus: dict[str, tuple[Any, dict[str, str]]] = {}
        self._review: Any = None
        self._closed = False
        self._build()
        self.reload(initial=True)
        self._schedule_poll()

    # --- helpers ---------------------------------------------------------

    def tr(self, key: str, **kwargs: object) -> str:
        return self.app._tr(key, **kwargs)  # noqa: SLF001

    def _ui(self, fn: Callable[[], None]) -> None:
        """Run on the Tk thread (network callbacks arrive on worker threads)."""
        try:
            self.root.after(0, lambda: fn() if self.alive else None)
        except Exception:  # noqa: BLE001 - window already gone
            pass

    @property
    def alive(self) -> bool:
        return not self._closed and _alive(self.sheet)

    def has_edits(self) -> bool:
        return bool(self.base and self.draft and plan_edit.diff_plans(self.base, self.draft))

    # --- skeleton ----------------------------------------------------------

    def _build(self) -> None:
        ctk = self.ctk
        pad = 4 if self.embedded else 22
        head = ctk.CTkFrame(self.sheet, fg_color="transparent")
        head.pack(fill="x", padx=pad, pady=(4 if self.embedded else 18, 4))
        titles = ctk.CTkFrame(head, fg_color="transparent")
        titles.pack(side="left", fill="x", expand=True)
        if not self.embedded:
            ctk.CTkLabel(
                titles,
                text=self.tr("pw_title"),
                font=ctk.CTkFont(size=18, weight="bold"),
                text_color=_TEXT,
                anchor="w",
            ).pack(fill="x")
        self.status_lbl = ctk.CTkLabel(
            titles, text=self.tr("pw_loading"), text_color=_MUTED, anchor="w", justify="left",
            wraplength=860,
        )
        self.status_lbl.pack(fill="x", pady=(2, 0))
        if not self.embedded:
            ctk.CTkButton(
                head,
                text=self.tr("pw_close"),
                width=84,
                height=32,
                fg_color="transparent",
                border_width=1,
                border_color=_LINE,
                text_color=_TEXT,
                hover_color=_SUBCARD,
                command=self.close,
            ).pack(side="right")

        self.banner = ctk.CTkFrame(self.sheet, fg_color=_WARN_BG, corner_radius=10)
        self.note = ctk.CTkLabel(
            self.sheet, text="", anchor="w", justify="left", corner_radius=8, wraplength=720
        )

        # Signals on the left, the boards on the right (like the website).
        self.columns = ctk.CTkFrame(self.sheet, fg_color="transparent")
        self.columns.pack(fill="both", expand=True, padx=pad - 4 if self.embedded else 18, pady=(4, 6))
        self.columns.grid_columnconfigure(0, weight=1)
        self.columns.grid_columnconfigure(1, weight=0)
        self.columns.grid_rowconfigure(0, weight=1)
        self.body = ctk.CTkScrollableFrame(self.columns, fg_color="transparent")
        self.body.grid(row=0, column=0, sticky="nsew", padx=(0, 6))
        self.board_w = self._board_width()
        self.boards_box = ctk.CTkScrollableFrame(
            self.columns, fg_color="transparent", width=self.board_w + 24
        )
        self.boards_box.grid(row=0, column=1, sticky="nsew")

        foot = ctk.CTkFrame(self.sheet, fg_color=_SUBCARD, corner_radius=0)
        foot.pack(fill="x", side="bottom")
        ctk.CTkFrame(foot, height=1, fg_color=_LINE).pack(fill="x", side="top")
        row = ctk.CTkFrame(foot, fg_color="transparent")
        row.pack(fill="x", padx=18, pady=10)
        self.edits_lbl = ctk.CTkLabel(row, text="", text_color=_MUTED, anchor="w")
        self.edits_lbl.pack(side="left")
        self.save_btn = ctk.CTkButton(
            row,
            text=self.tr("pw_review"),
            height=36,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            command=self.open_review,
        )
        self.save_btn.pack(side="right")
        self.discard_btn = ctk.CTkButton(
            row,
            text=self.tr("pw_discard"),
            height=36,
            width=96,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_TEXT,
            hover_color=_BG,
            command=self.discard,
        )
        self.discard_btn.pack(side="right", padx=(0, 8))

    def close(self) -> None:
        if self.has_edits() and not self._confirm_leave():
            return
        self._closed = True
        self.app._dismiss_sheet()  # noqa: SLF001

    def stop(self) -> None:
        """Stop syncing (the Wiring step was rebuilt or left the window)."""
        self._closed = True

    def _confirm_leave(self) -> bool:
        try:
            from tkinter import messagebox

            return bool(messagebox.askyesno(self.tr("pw_title"), self.tr("pw_leave"), parent=self.root))
        except Exception:  # noqa: BLE001
            return True

    # --- data ----------------------------------------------------------------

    def reload(self, *, initial: bool = False) -> None:
        if self.busy:
            return

        def ok(plan: dict[str, Any] | None) -> None:
            self._ui(lambda: self._on_remote(plan, initial=initial))

        def err(exc: Exception) -> None:
            self._ui(lambda: self._show_error(exc, initial=initial))

        _run_async(self._load(), ok, err)

    def _show_error(self, exc: Exception, *, initial: bool) -> None:
        if initial:
            self.status_lbl.configure(text=self.error_text(exc), text_color=_DANGER)

    def where(self) -> str:
        """`Project x.supabase.co · paired device BR-101 (1a2b3c4d)`, or empty."""
        try:
            info = self._target() if self._target else {}
        except Exception:  # noqa: BLE001
            info = {}
        if not info.get("host"):
            return ""
        return self.tr("pw_where", host=info["host"], device=info.get("device") or "—")

    def error_text(self, exc: Exception) -> str:
        """A cloud error the user can act on (not the raw response)."""
        raw = str(exc)
        if "Unknown action" in raw and "plan_" in raw:
            text = self.tr("pw_cloud_outdated")
        elif "Could not find the function" in raw or "save_device_plc_plan" in raw:
            text = self.tr("pw_cloud_sql")
        else:
            text = raw
        where = self.where()
        return f"{text}\n{where}" if where else text

    def _on_remote(self, remote: dict[str, Any] | None, *, initial: bool = False) -> None:
        if remote is None:
            if initial or self.base is None:
                self.base = self.draft = None
                self.render()
            return
        if self.base is None:
            self._adopt(remote, announce=False)
            return
        newer = plan_edit.revision(remote) > plan_edit.revision(self.base)
        if newer:
            if self.has_edits():
                self.incoming = remote
                self._render_banner()
            else:
                self._adopt(remote, announce=True)
            return
        # Same wiring; the run switch may have changed.
        if remote.get("active") != self.base.get("active") and self.draft is not None:
            self.base["active"] = remote.get("active")
            self.draft["active"] = remote.get("active")
            self._render_status()

    def _adopt(self, plan: dict[str, Any], *, announce: bool) -> None:
        previous = self.base
        self.base = copy.deepcopy(plan)
        self.draft = copy.deepcopy(plan)
        self.incoming = None
        if announce:
            count = len(plan_edit.diff_plans(previous, plan)) if previous else 0
            who = "pw_by_pi" if plan.get("updated_by") == "pi" else "pw_by_web"
            self.message = ("info", self.tr("pw_updated", who=self.tr(who), count=count))
        self.render()

    def _schedule_poll(self) -> None:
        if not self.alive:
            return

        def tick() -> None:
            if not self.alive:
                return
            if not self.busy:
                _run_async(
                    self._load(),
                    lambda plan: self._ui(lambda: self._on_remote(plan)),
                    # Until a wiring loaded, keep the shown error current.
                    lambda exc: self._ui(
                        lambda: self._show_error(exc, initial=True) if self.base is None else None
                    ),
                )
            self._schedule_poll()

        self.root.after(self._poll_ms, tick)

    # --- rendering -------------------------------------------------------------

    def render(self) -> None:
        if self._on_plan is not None and not self._plan_reported:
            self._plan_reported = True
            try:
                self._on_plan(self.base is not None)
            except Exception:  # noqa: BLE001 - the host screen may be gone
                pass
        self._render_status()
        self._render_banner()
        self._render_note()
        self._render_body()
        self._render_footer()

    def _render_status(self) -> None:
        plan = self.base
        if plan is None:
            where = self.where()
            text = self.tr("pw_none") + (f"\n{where}" if where else "")
            self.status_lbl.configure(text=text, text_color=_MUTED)
            return
        state = self.tr("pw_running") if plan.get("active") else self.tr("pw_off")
        who = self.tr("pw_by_pi") if plan.get("updated_by") == "pi" else self.tr("pw_by_web")
        self.status_lbl.configure(
            text=self.tr(
                "pw_status",
                count=len(plan_edit._rows(plan)),  # noqa: SLF001
                state=state,
                rev=plan_edit.revision(plan) or 1,
                who=who,
                time=_fmt_time(plan.get("updated_at")),
            ),
            text_color=_MUTED,
        )

    def _render_banner(self) -> None:
        ctk = self.ctk
        for child in self.banner.winfo_children():
            child.destroy()
        if self.incoming is None:
            self.banner.pack_forget()
            return
        self.banner.pack(fill="x", padx=4 if self.embedded else 22, pady=(4, 4), before=self.columns)
        ctk.CTkLabel(
            self.banner,
            text=self.tr("pw_incoming"),
            text_color=_WARN_FG,
            font=ctk.CTkFont(size=12, weight="bold"),
            anchor="w",
        ).pack(side="left", padx=(12, 8), pady=8)
        ctk.CTkButton(
            self.banner,
            text=self.tr("pw_keep_mine"),
            width=110,
            height=28,
            fg_color="transparent",
            border_width=1,
            border_color=_WARN_FG,
            text_color=_WARN_FG,
            hover_color=_WARN_BG,
            command=self._keep_mine,
        ).pack(side="right", padx=(0, 10), pady=6)
        ctk.CTkButton(
            self.banner,
            text=self.tr("pw_load_new"),
            width=120,
            height=28,
            fg_color=_WARN_FG,
            hover_color="#7C2D12",
            command=lambda: self._adopt(self.incoming or {}, announce=True),
        ).pack(side="right", padx=(0, 6), pady=6)

    def _keep_mine(self) -> None:
        """Keep the draft; the next save knowingly replaces what the website saved."""
        if self.incoming is not None and self.base is not None:
            self.base["revision"] = self.incoming.get("revision")
            self.base["rows"] = copy.deepcopy(self.incoming.get("rows") or [])
            self.base["active"] = self.incoming.get("active")
        self.incoming = None
        self.render()

    def _render_note(self) -> None:
        if self.message is None:
            self.note.pack_forget()
            return
        kind, text = self.message
        colors = {
            "ok": (_OK_BG, _OK_FG),
            "error": (_DANGER_SOFT, _DANGER),
            "info": (_INFO_BG, _INFO_FG),
        }
        bg, fg = colors.get(kind, colors["info"])
        self.note.configure(text=f"  {text}  ", fg_color=bg, text_color=fg)
        self.note.pack(fill="x", padx=4 if self.embedded else 22, pady=(2, 4), before=self.columns)

    def _render_footer(self) -> None:
        edits = len(plan_edit.diff_plans(self.base, self.draft)) if self.base and self.draft else 0
        self.edits_lbl.configure(text=self.tr("pw_edits", count=edits) if edits else "")
        state = "normal" if edits and not self.busy else "disabled"
        self.save_btn.configure(state=state)
        self.discard_btn.configure(state=state)

    def _render_body(self) -> None:
        ctk = self.ctk
        for child in self.body.winfo_children():
            child.destroy()
        self._menus.clear()
        plan = self.draft
        self._render_boards(None)
        if plan is None:
            ctk.CTkLabel(
                self.body, text=self.tr("pw_no_plan"), text_color=_MUTED, wraplength=640, justify="left"
            ).pack(anchor="w", padx=6, pady=20)
            return
        if not plan_edit.has_catalog(plan):
            ctk.CTkLabel(
                self.body, text=self.tr("pw_old_plan"), text_color=_DANGER, wraplength=640, justify="left"
            ).pack(anchor="w", padx=6, pady=20)
            return

        # One card per device, wired and unwired signals together (as on the website).
        groups: dict[str, dict[str, list[dict[str, Any]]]] = {}
        for row in plan_edit._rows(plan):  # noqa: SLF001
            groups.setdefault(str(row.get("tag") or ""), {"wired": [], "unwired": []})["wired"].append(row)
        for item in plan_edit._skipped(plan):  # noqa: SLF001
            groups.setdefault(str(item.get("tag") or ""), {"wired": [], "unwired": []})["unwired"].append(item)
        ctk.CTkLabel(
            self.body, text=self.tr("pw_wired"), font=ctk.CTkFont(size=14, weight="bold"), text_color=_TEXT
        ).pack(anchor="w", padx=4, pady=(4, 6))
        for tag in sorted(groups, key=_natural_key):
            group = groups[tag]
            total = len(group["wired"]) + len(group["unwired"])
            card = ctk.CTkFrame(self.body, fg_color=_CARD, corner_radius=12, border_width=1, border_color=_LINE)
            card.pack(fill="x", padx=2, pady=(0, 10))
            head = ctk.CTkFrame(card, fg_color="transparent")
            head.pack(fill="x", padx=12, pady=(8, 2))
            ctk.CTkLabel(
                head,
                text=tag or "—",
                font=ctk.CTkFont(family="Courier", size=13, weight="bold"),
                text_color=_TEXT,
                anchor="w",
            ).pack(side="left")
            ctk.CTkLabel(
                head,
                text=self.tr("pw_group_count", wired=len(group["wired"]), total=total),
                text_color=_MUTED,
                font=ctk.CTkFont(size=11),
            ).pack(side="right")
            for row in group["wired"]:
                self._wired_row(card, plan, row)
            if group["unwired"]:
                ctk.CTkLabel(
                    card,
                    text=self.tr("pw_unwired"),
                    text_color=_MUTED,
                    font=ctk.CTkFont(size=11, weight="bold"),
                    anchor="w",
                ).pack(fill="x", padx=12, pady=(4, 0))
                for item in group["unwired"]:
                    self._unwired_row(card, plan, item)
        self._render_boards(plan)

    def _board_width(self) -> int:
        """Width of the board column: the full drawing on a wide window, smaller on a small screen."""
        try:
            width = int(self.root.winfo_width())
        except Exception:  # noqa: BLE001
            width = 0
        if width < 200:  # not laid out yet
            try:
                width = int(self.root.winfo_screenwidth())
            except Exception:  # noqa: BLE001
                width = 1280
        return int(max(330, min(board_draw.W, width * 0.42)))

    def _render_boards(self, plan: dict[str, Any] | None) -> None:
        """Every module drawn as the real board, with the wires this plan needs."""
        ctk = self.ctk
        for child in self.boards_box.winfo_children():
            child.destroy()
        boards = board_draw.plan_boards(plan) if plan else []
        if not boards:
            return
        ctk.CTkLabel(
            self.boards_box,
            text=self.tr("pw_board_heading"),
            font=ctk.CTkFont(size=14, weight="bold"),
            text_color=_TEXT,
        ).pack(anchor="w", padx=4, pady=(8, 0))
        hint = self.tr("pw_board_hint")
        if str(plan.get("platform") or "").startswith("revpi"):
            hint = f"{hint} {self.tr('pw_board_piBridge')}"
        ctk.CTkLabel(
            self.boards_box, text=hint, text_color=_MUTED, anchor="w", justify="left",
            wraplength=self.board_w,
        ).pack(anchor="w", padx=4, pady=(0, 6))

        def tr(key: str, **kwargs: object) -> str:
            return self.tr(key, **kwargs)

        canvas_cls = getattr(ctk, "CTkCanvas", None)
        if canvas_cls is None:  # pragma: no cover - every customtkinter has it
            import tkinter

            canvas_cls = tkinter.Canvas
        for board in boards:
            card = ctk.CTkFrame(self.boards_box, fg_color=_CARD, corner_radius=12, border_width=1, border_color=_LINE)
            card.pack(fill="x", padx=2, pady=(0, 10))
            used = sum(1 for c in board.channels.values() if c.used)
            title = board.label + (f"  ·  I²C {board.address}" if board.address else "")
            ctk.CTkLabel(
                card,
                text=f"{title}  ·  {used}/{len(board.channels)}",
                font=ctk.CTkFont(size=12, weight="bold"),
                text_color=_MUTED,
                anchor="w",
            ).pack(fill="x", padx=12, pady=(8, 2))
            if board.type == "mcp4728" and board_draw.module_index(board.key) > 1:
                ctk.CTkLabel(
                    card,
                    text=self.tr("pw_board_dacAddress", addr=board.address or ""),
                    text_color=_WARN_FG,
                    anchor="w",
                    justify="left",
                    wraplength=self.board_w,
                ).pack(fill="x", padx=12)
            scale = self.board_w / board_draw.W
            height = board_draw.measure_module(board, tr=tr, modules=boards)
            canvas = canvas_cls(
                card, width=self.board_w, height=int(height * scale) + 2, bg=_CARD, highlightthickness=0
            )
            canvas.pack(anchor="w", padx=8, pady=(0, 8))
            board_draw.draw_module(board_draw.TkPainter(canvas, scale), board, tr=tr, modules=boards)

    def _wired_row(self, card: Any, plan: dict[str, Any], row: dict[str, Any]) -> None:
        ctk = self.ctk
        sid = str(row.get("signal_id"))
        line = ctk.CTkFrame(card, fg_color="transparent")
        line.pack(fill="x", padx=10, pady=3)
        base_pin = None
        if self.base is not None:
            old = plan_edit.find_row(self.base, sid)
            base_pin = plan_edit.pin_of(old) if old else None
        changed = base_pin != plan_edit.pin_of(row)
        ctk.CTkLabel(
            line,
            text=str(row.get("label") or row.get("key") or ""),
            anchor="w",
            text_color=_TEXT,
        ).pack(side="left", fill="x", expand=True)
        bg, fg = CLASS_PILL.get(str(row.get("cls") or ""), (_ACCENT_SOFT, _ACCENT_HOVER))
        ctk.CTkLabel(
            line,
            text=f" {str(row.get('cls') or '').upper()} ",
            corner_radius=6,
            fg_color=bg,
            text_color=fg,
            font=ctk.CTkFont(size=11, weight="bold"),
        ).pack(side="left", padx=(6, 8))
        if not plan_edit.movable(plan, sid):
            ctk.CTkLabel(
                line,
                text=plan_edit.terminal_of(plan, plan_edit.pin_of(row)) + " · " + self.tr("pw_fixed"),
                text_color=_MUTED,
                width=MENU_W,
                anchor="e",
            ).pack(side="left")
        else:
            labels = self._option_labels(plan, sid)
            current = next((lab for lab, pin in labels.items() if pin == plan_edit.pin_of(row)), "")
            menu = ctk.CTkOptionMenu(
                line,
                values=list(labels.keys()),
                width=MENU_W,
                height=30,
                fg_color=_ACCENT_SOFT if not changed else _WARN_BG,
                button_color=_ACCENT,
                button_hover_color=_ACCENT_HOVER,
                text_color=_TEXT,
                dropdown_text_color=_TEXT,
                dynamic_resizing=False,
                command=lambda value, s=sid, m=labels: self._on_pick(s, m.get(value)),
            )
            menu.set(current)
            menu.pack(side="left")
            self._menus[sid] = (menu, labels)
        ctk.CTkButton(
            line,
            text="✕",
            width=30,
            height=30,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_DANGER,
            hover_color=_DANGER_SOFT,
            command=lambda s=sid: self._on_remove(s),
        ).pack(side="left", padx=(8, 0))

    def _unwired_row(self, card: Any, plan: dict[str, Any], item: dict[str, Any]) -> None:
        ctk = self.ctk
        sid = str(item.get("signal_id"))
        line = ctk.CTkFrame(card, fg_color="transparent")
        line.pack(fill="x", padx=10, pady=3)
        ctk.CTkLabel(
            line, text=str(item.get("label") or item.get("key") or ""), anchor="w", text_color=_MUTED
        ).pack(side="left", fill="x", expand=True)
        ctk.CTkLabel(
            line,
            text=f" {str(item.get('cls') or '').upper()} ",
            corner_radius=6,
            fg_color=_SUBCARD,
            text_color=_MUTED,
            font=ctk.CTkFont(size=11, weight="bold"),
        ).pack(side="left", padx=(6, 8))
        labels = {self.tr("pw_first_free"): ""}
        labels.update(
            {
                self._option_text(plan, o): o.pin
                for o in plan_edit.options_for(plan, sid)
                if o.used_by is None
            }
        )
        choice = {"pin": ""}
        menu = ctk.CTkOptionMenu(
            line,
            values=list(labels.keys()),
            width=MENU_W,
            height=30,
            fg_color=_SUBCARD,
            button_color=_ACCENT,
            button_hover_color=_ACCENT_HOVER,
            text_color=_TEXT,
            dropdown_text_color=_TEXT,
            dynamic_resizing=False,
            command=lambda value, m=labels, c=choice: c.__setitem__("pin", m.get(value, "")),
        )
        menu.set(self.tr("pw_first_free"))
        menu.pack(side="left")
        ctk.CTkButton(
            line,
            text=self.tr("pw_add"),
            width=64,
            height=30,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            command=lambda s=sid, c=choice: self._on_add(s, c["pin"] or None),
        ).pack(side="left", padx=(8, 0))

    def _option_text(
        self, plan: dict[str, Any], option: plan_edit.ChannelOption, own: str | None = None
    ) -> str:
        if option.used_by and option.used_by != own:
            other = plan_edit.find_row(plan, option.used_by)
            name = plan_edit.signal_name(other) if other else option.used_by
            return self.tr("pw_swap", terminal=option.terminal, name=name)
        return option.terminal

    def _option_labels(self, plan: dict[str, Any], sid: str) -> dict[str, str]:
        out: dict[str, str] = {}
        for o in plan_edit.options_for(plan, sid):
            text = self._option_text(plan, o, own=sid)
            if text in out:  # same terminal on two modules
                text = f"{text} ({o.module_label})"
            out[text] = o.pin
        return out

    # --- editing -----------------------------------------------------------------

    def _apply(self, fn: Callable[[], dict[str, Any]]) -> None:
        try:
            self.draft = fn()
            self.message = None
        except PlanError as exc:
            self.message = ("error", self.error_text(exc))
        self.render()

    def _on_pick(self, sid: str, pin: str | None) -> None:
        if not pin or self.draft is None:
            return
        draft = self.draft
        taken = plan_edit.used_pins(draft).get(pin)
        self._apply(lambda: plan_edit.move_signal(draft, sid, pin, swap=bool(taken and taken != sid)))

    def _on_remove(self, sid: str) -> None:
        if self.draft is None:
            return
        draft = self.draft
        self._apply(lambda: plan_edit.remove_signal(draft, sid))

    def _on_add(self, sid: str, pin: str | None) -> None:
        if self.draft is None:
            return
        draft = self.draft
        self._apply(lambda: plan_edit.add_signal(draft, sid, pin))

    def discard(self) -> None:
        if self.base is not None:
            self.draft = copy.deepcopy(self.base)
            self.message = None
            self.render()

    # --- review & save -------------------------------------------------------------

    def open_review(self) -> None:
        if self.busy or not self.base or not self.draft:
            return
        problems = plan_edit.check_plan(self.draft)
        if problems:
            self.message = ("error", problems[0])
            self.render()
            return
        changes = plan_edit.diff_plans(self.base, self.draft)
        if not changes:
            return
        ctk = self.ctk
        self._close_review()
        shade = ctk.CTkFrame(self.sheet, fg_color="#1A2B28", corner_radius=0)
        shade.place(relx=0, rely=0, relwidth=1, relheight=1)
        shade.lift()
        box = ctk.CTkFrame(shade, fg_color=_CARD, corner_radius=14, border_width=1, border_color=_LINE)
        box.place(relx=0.5, rely=0.5, anchor="center")
        ctk.CTkLabel(
            box, text=self.tr("pw_review_title"), font=ctk.CTkFont(size=17, weight="bold"), text_color=_TEXT
        ).pack(anchor="w", padx=20, pady=(18, 6))
        ctk.CTkLabel(
            box,
            text=self.tr("pw_review_intro", count=len(changes)),
            text_color=_MUTED,
            wraplength=520,
            justify="left",
        ).pack(anchor="w", padx=20)
        listing = ctk.CTkScrollableFrame(box, fg_color=_SUBCARD, width=540, height=min(260, 34 * len(changes) + 10))
        listing.pack(padx=20, pady=10)
        kinds = {"moved": "pw_moved", "added": "pw_added", "removed": "pw_removed"}
        for c in changes:
            where = {
                "moved": f"{c.before} → {c.after}",
                "added": f"→ {c.after}",
                "removed": f"{c.before} → ✕",
            }[c.kind]
            ctk.CTkLabel(
                listing,
                text=f"{self.tr(kinds[c.kind])}   {c.tag} {c.label}   {where}",
                anchor="w",
                text_color=_TEXT,
                font=ctk.CTkFont(size=12),
            ).pack(fill="x", padx=6, pady=2)
        if self.base.get("active"):
            ctk.CTkLabel(
                box,
                text=self.tr("pw_review_running"),
                text_color=_WARN_FG,
                fg_color=_WARN_BG,
                corner_radius=8,
                wraplength=520,
                justify="left",
            ).pack(fill="x", padx=20, pady=(0, 8), ipady=6)
        buttons = ctk.CTkFrame(box, fg_color="transparent")
        buttons.pack(fill="x", padx=20, pady=(0, 18))
        ctk.CTkButton(
            buttons,
            text=self.tr("pw_confirm"),
            height=36,
            fg_color=_ACCENT,
            hover_color=_ACCENT_HOVER,
            command=self.confirm_save,
        ).pack(side="right")
        ctk.CTkButton(
            buttons,
            text=self.tr("pw_cancel"),
            height=36,
            width=90,
            fg_color="transparent",
            border_width=1,
            border_color=_LINE,
            text_color=_TEXT,
            hover_color=_BG,
            command=self._close_review,
        ).pack(side="right", padx=(0, 8))
        self._review = shade

    def _close_review(self) -> None:
        if _alive(self._review):
            self._review.destroy()
        self._review = None

    def confirm_save(self) -> None:
        if self.busy or not self.base or not self.draft:
            return
        self._close_review()
        self.busy = True
        self._render_footer()
        draft, revision = self.draft, plan_edit.revision(self.base)

        def ok(saved: dict[str, Any]) -> None:
            def apply() -> None:
                self.busy = False
                self.base = copy.deepcopy(saved)
                self.draft = copy.deepcopy(saved)
                self.incoming = None
                self.message = ("ok", self.tr("pw_saved", rev=plan_edit.revision(saved) or 1))
                self.render()

            self._ui(apply)

        def err(exc: Exception) -> None:
            def apply() -> None:
                self.busy = False
                if isinstance(exc, services.PlanConflict):
                    self.incoming = exc.plan
                    self.message = ("error", self.tr("pw_conflict"))
                else:
                    self.message = ("error", self.error_text(exc))
                self.render()

            self._ui(apply)

        _run_async(self._save(draft, revision), ok, err)


def _fmt_time(raw: Any) -> str:
    try:
        return datetime.fromisoformat(str(raw).replace("Z", "+00:00")).astimezone().strftime("%H:%M:%S")
    except ValueError:
        return "–"


def _natural_key(text: str) -> list[Any]:
    """`BR-2` before `BR-10`."""
    import re

    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", text)]
