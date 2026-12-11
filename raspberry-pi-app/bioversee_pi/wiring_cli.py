"""`bioversee-wiring`: edit the plant wiring from the Pi's shell.

The wiring plan lives in the cloud (on this controller's device) and is shared
with the website: a change saved here shows up there within seconds, and the
other way round. Edits are checked against the plan's own channel list, shown
as a review, and only saved after you confirm.

    bioversee-wiring                      interactive editor
    bioversee-wiring list                 show the wiring
    bioversee-wiring set  <signal> <channel>    move a signal to another channel
    bioversee-wiring swap <signal> <channel>    move it and give the other signal its old channel
    bioversee-wiring remove <signal>      take a signal out of the wiring
    bioversee-wiring add <signal> [channel]     wire a signal that is not wired yet
    add --yes to skip the confirmation question

<signal> is the number shown by `list`, the channel name (symbol), or part of
its name ("acid", "BR-101 stirrer"). <channel> is a terminal such as O_3, AI2 or
GPIO17, or a full pin like `revpi_dio#2|O_3` when the name exists on several modules.
"""

from __future__ import annotations

import argparse
import asyncio
import re
import sys
from datetime import datetime
from typing import Any

from bioversee_pi import plan_edit
from bioversee_pi.cli_ui import Ui
from bioversee_pi.config import (
    DEFAULT_SUPABASE_ANON_KEY,
    DEFAULT_SUPABASE_URL,
    AppSettings,
    bootstrap_env_from_system,
    load_local_config,
)
from bioversee_pi.devices import (
    DevicesError,
    PlanConflict,
    close_ingest_client,
    plan_get,
    plan_set,
)
from bioversee_pi.plan_edit import ChannelOption, PlanError, signal_name
from bioversee_pi.version import display_version

EXIT_OK = 0
EXIT_ERROR = 1
EXIT_USAGE = 2
EXIT_CONFLICT = 3


class Session:
    """Credentials and the plan as last loaded."""

    def __init__(self, settings: AppSettings, api_key: str, device_name: str) -> None:
        self.settings = settings
        self.api_key = api_key
        self.device_name = device_name
        self.plan: dict[str, Any] | None = None

    async def reload(self) -> dict[str, Any] | None:
        self.plan = await plan_get(self.settings, self.api_key)
        return self.plan


def _norm(text: str) -> str:
    return re.sub(r"[\s_\-]+", "", text).lower()


# --- numbering ---------------------------------------------------------------


def numbered(plan: dict[str, Any]) -> list[tuple[int, str, dict[str, Any]]]:
    """Every signal with a number: wired ones first, then the unwired ones."""
    out: list[tuple[int, str, dict[str, Any]]] = []
    n = 1
    for _label, rows in plan_edit.group_by_module(plan):
        for row in rows:
            out.append((n, "wired", row))
            n += 1
    for item in plan_edit._skipped(plan):  # noqa: SLF001 - same package
        out.append((n, "unwired", item))
        n += 1
    return out


def resolve_signal(plan: dict[str, Any], text: str) -> tuple[str, dict[str, Any]]:
    """The signal a user means: its number, symbol, id or part of its name."""
    items = numbered(plan)
    query = text.strip()
    if not query:
        raise PlanError("Which signal? Give its number from `bioversee-wiring list`.")
    if query.isdigit():
        for n, kind, item in items:
            if n == int(query):
                return kind, item
        raise PlanError(f"There is no signal number {query}.")
    q = _norm(query)
    exact = [
        (kind, item)
        for _n, kind, item in items
        if q in (_norm(str(item.get("signal_id"))), _norm(str(item.get("symbol"))))
    ]
    if len(exact) == 1:
        return exact[0]
    found = [
        (kind, item) for _n, kind, item in items if q in _norm(signal_name(item) + str(item.get("symbol")))
    ]
    if len(found) == 1:
        return found[0]
    if not found:
        raise PlanError(f"No signal matches “{query}”.")
    names = ", ".join(signal_name(i) for _k, i in found[:5])
    raise PlanError(f"“{query}” matches {len(found)} signals ({names}). Use its number.")


def resolve_channel(options: list[ChannelOption], text: str) -> ChannelOption:
    """The channel a user means: `O_3`, `GPIO17`, `AI 2` or a full pin."""
    query = text.strip()
    if not query:
        raise PlanError("Which channel?")
    for o in options:
        if o.pin.lower() == query.lower():
            return o
    q = _norm(query)
    matches = [
        o
        for o in options
        if q == _norm(o.channel_id) or _norm(o.terminal).startswith(q) and not q.isdigit()
    ]
    exact = [o for o in matches if q == _norm(o.channel_id)]
    matches = exact or matches
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise PlanError(f"No matching free or used channel “{query}” for this signal type.")
    where = ", ".join(f"{o.terminal} ({o.module_label})" for o in matches[:4])
    raise PlanError(f"“{query}” exists on several modules: {where}. Write it as module|channel.")


# --- display -----------------------------------------------------------------


def _fmt_time(raw: Any) -> str:
    try:
        return datetime.fromisoformat(str(raw).replace("Z", "+00:00")).astimezone().strftime("%H:%M:%S")
    except ValueError:
        return "–"


def show_header(ui: Ui, session: Session, plan: dict[str, Any] | None) -> None:
    ui.box("Bioversee Plant Wiring", display_version())
    ui.kv("Controller", session.device_name or "this controller")
    if plan is None:
        ui.kv("Wiring", "none yet")
        return
    state = "running" if plan.get("active") else "sent, controller off"
    who = "the Pi" if plan.get("updated_by") == "pi" else "the website"
    ui.kv("Wiring", f"{len(plan_edit._rows(plan))} channels · {state}")  # noqa: SLF001
    ui.kv(
        "Revision",
        f"{plan_edit.revision(plan) or 1} · last change on {who} at {_fmt_time(plan.get('updated_at'))}",
    )


def show_list(ui: Ui, plan: dict[str, Any]) -> None:
    items = numbered(plan)
    wired = [(n, item) for n, kind, item in items if kind == "wired"]
    unwired = [(n, item) for n, kind, item in items if kind == "unwired"]
    ui.section("Wired signals")
    if not wired:
        ui.dimmed("none")
    else:
        rows = []
        for n, item in wired:
            module = item.get("module") if isinstance(item.get("module"), dict) else {}
            pin = plan_edit.pin_of(item)
            fixed = not plan_edit.movable(plan, str(item.get("signal_id")))
            rows.append(
                [
                    str(n),
                    str(item.get("tag") or ""),
                    str(item.get("label") or item.get("key") or ""),
                    str(item.get("cls") or "").upper(),
                    plan_edit.terminal_of(plan, pin) + (" (fixed)" if fixed else ""),
                    str(module.get("key") or ""),
                ]
            )
        ui.table(["#", "Unit", "Signal", "Type", "Channel", "Module"], rows)
    if unwired:
        ui.section("Not wired")
        ui.table(
            ["#", "Unit", "Signal", "Type"],
            [
                [
                    str(n),
                    str(item.get("tag") or ""),
                    str(item.get("label") or item.get("key") or ""),
                    str(item.get("cls") or "").upper(),
                ]
                for n, item in unwired
            ],
        )


def show_options(ui: Ui, options: list[ChannelOption], plan: dict[str, Any], own_pin: str | None) -> None:
    rows = []
    colors = []
    for i, o in enumerate(options, start=1):
        if o.pin == own_pin:
            status = "← current"
            tint = ui.teal
        elif o.used_by:
            row = plan_edit.find_row(plan, o.used_by)
            status = "used by " + (signal_name(row) if row else o.used_by)
            tint = ui.dim
        else:
            status = "free"
            tint = ui.green
        rows.append([str(i), o.terminal, o.module_label, status])
        colors.append(tint)
    ui.table(["#", "Channel", "Module", ""], rows, colors=colors)


def show_changes(ui: Ui, changes: list[plan_edit.Change]) -> None:
    rows = []
    colors = []
    for c in changes:
        what = f"{c.tag} {c.label}".strip()
        if c.kind == "moved":
            where = f"{c.before} → {c.after}"
            tint = ui.yellow
        elif c.kind == "added":
            where = f"→ {c.after}"
            tint = ui.green
        else:
            where = f"{c.before} → ✕"
            tint = ui.red
        rows.append([c.kind.capitalize(), what, where])
        colors.append(tint)
    ui.table(["Change", "Signal", "Channel"], rows, colors=colors)


# --- saving -------------------------------------------------------------------


async def save_change(
    ui: Ui,
    session: Session,
    new_plan: dict[str, Any],
    *,
    assume_yes: bool,
) -> int:
    """Review → confirm → save. Returns an exit code."""
    current = session.plan or {}
    problems = plan_edit.check_plan(new_plan)
    if problems:
        for p in problems[:5]:
            ui.fail(p)
        return EXIT_ERROR
    changes = plan_edit.diff_plans(current, new_plan)
    if not changes:
        ui.info("Nothing to change.")
        return EXIT_OK

    ui.section("Review")
    show_changes(ui, changes)
    if current.get("active"):
        ui.blank()
        ui.warn("The controller is running. Outputs on moved or removed channels switch off,")
        ui.dimmed("everything else keeps running. Readings of a moved signal pause until its new channel is read.")
    ui.blank()
    if not assume_yes and not ui.confirm("Are you sure you want to change the wiring?"):
        ui.info("Cancelled. Nothing was changed.")
        return EXIT_OK

    try:
        saved = await plan_set(
            session.settings, session.api_key, new_plan, plan_edit.revision(current)
        )
    except PlanConflict as exc:
        ui.fail("The wiring was changed on the website while you were editing.")
        ui.dimmed("Nothing was saved. Reload and make your change again.")
        session.plan = exc.plan or await session.reload()
        return EXIT_CONFLICT
    except DevicesError as exc:
        ui.fail(f"Could not save the wiring: {exc}")
        return EXIT_ERROR

    session.plan = saved
    ui.ok(f"Saved as revision {plan_edit.revision(saved) or 1}.")
    ui.dimmed("The website shows the new wiring right away; this controller switches over within a few seconds.")
    return EXIT_OK


# --- commands ------------------------------------------------------------------


def _require_plan(ui: Ui, plan: dict[str, Any] | None) -> dict[str, Any] | None:
    if plan is None:
        ui.fail("This controller has no wiring yet. Send it from the website first (Controllers → Wiring).")
        return None
    if not plan_edit.has_catalog(plan):
        ui.fail("The wiring on this controller was sent by an older website version.")
        ui.dimmed("Open it on the website and press “Send to controller” once, then try again.")
        return None
    return plan


async def cmd_list(ui: Ui, session: Session) -> int:
    plan = await session.reload()
    show_header(ui, session, plan)
    if plan is None:
        ui.warn("Send a wiring from the website first (Controllers → Wiring).")
        return EXIT_OK
    show_list(ui, plan)
    return EXIT_OK


async def cmd_move(ui: Ui, session: Session, signal: str, channel: str, *, swap: bool, yes: bool) -> int:
    plan = _require_plan(ui, await session.reload())
    if plan is None:
        return EXIT_ERROR
    kind, item = resolve_signal(plan, signal)
    if kind != "wired":
        raise PlanError(f"{signal_name(item)} is not wired. Use `add` first.")
    option = resolve_channel(plan_edit.options_for(plan, str(item.get("signal_id"))), channel)
    new_plan = plan_edit.move_signal(plan, str(item.get("signal_id")), option.pin, swap=swap)
    ui.box("Move signal", signal_name(item))
    return await save_change(ui, session, new_plan, assume_yes=yes)


async def cmd_remove(ui: Ui, session: Session, signal: str, *, yes: bool) -> int:
    plan = _require_plan(ui, await session.reload())
    if plan is None:
        return EXIT_ERROR
    kind, item = resolve_signal(plan, signal)
    if kind != "wired":
        raise PlanError(f"{signal_name(item)} is already not wired.")
    new_plan = plan_edit.remove_signal(plan, str(item.get("signal_id")))
    ui.box("Remove signal", signal_name(item))
    return await save_change(ui, session, new_plan, assume_yes=yes)


async def cmd_add(ui: Ui, session: Session, signal: str, channel: str | None, *, yes: bool) -> int:
    plan = _require_plan(ui, await session.reload())
    if plan is None:
        return EXIT_ERROR
    kind, item = resolve_signal(plan, signal)
    if kind != "unwired":
        raise PlanError(f"{signal_name(item)} is already wired. Use `set` to move it.")
    pin = None
    if channel:
        pin = resolve_channel(plan_edit.options_for(plan, str(item.get("signal_id"))), channel).pin
    new_plan = plan_edit.add_signal(plan, str(item.get("signal_id")), pin)
    ui.box("Add signal", signal_name(item))
    return await save_change(ui, session, new_plan, assume_yes=yes)


async def cmd_interactive(ui: Ui, session: Session, *, yes: bool) -> int:
    plan = await session.reload()
    show_header(ui, session, plan)
    if _require_plan(ui, plan) is None:
        return EXIT_ERROR
    code = EXIT_OK
    while True:
        plan = session.plan or {}
        show_list(ui, plan)
        ui.blank()
        answer = ui.ask("Signal number to change, [r]eload, [q]uit: ").lower()
        if answer in ("q", "quit", "exit", ""):
            ui.info("Bye.")
            return code
        if answer in ("r", "reload"):
            await session.reload()
            ui.ok("Reloaded from the cloud.")
            continue
        try:
            kind, item = resolve_signal(plan, answer)
            code = await _edit_one(ui, session, kind, item, yes=yes)
        except PlanError as exc:
            ui.fail(str(exc))
        except DevicesError as exc:
            ui.fail(str(exc))


async def _edit_one(ui: Ui, session: Session, kind: str, item: dict[str, Any], *, yes: bool) -> int:
    plan = session.plan or {}
    sid = str(item.get("signal_id"))
    ui.box(signal_name(item), str(item.get("cls") or "").upper())
    if kind == "wired" and not plan_edit.movable(plan, sid):
        ui.warn("This probe sits on the 1-Wire bus; its channel is numbered by the bus.")
        action = ui.ask("[x] remove from the wiring, [b]ack: ").lower()
        if action in ("x", "remove"):
            return await save_change(ui, session, plan_edit.remove_signal(plan, sid), assume_yes=yes)
        return EXIT_OK

    options = plan_edit.options_for(plan, sid)
    own = plan_edit.pin_of(item) if kind == "wired" else None
    if kind == "wired":
        ui.info(f"Now on {plan_edit.terminal_of(plan, own or '')}.")
    else:
        ui.info("Not wired yet.")
    show_options(ui, options, plan, own)
    hint = "Channel number (Enter = first free), [b]ack: " if kind == "unwired" else "New channel number, [x] remove, [b]ack: "
    answer = ui.ask(hint).lower()
    if answer in ("b", "back"):
        return EXIT_OK
    if kind == "wired" and answer in ("x", "remove"):
        return await save_change(ui, session, plan_edit.remove_signal(plan, sid), assume_yes=yes)
    if answer == "" and kind == "unwired":
        return await save_change(ui, session, plan_edit.add_signal(plan, sid), assume_yes=yes)
    if not answer.isdigit() or not 1 <= int(answer) <= len(options):
        ui.fail("Enter a number from the list.")
        return EXIT_OK
    option = options[int(answer) - 1]
    if kind == "unwired":
        return await save_change(ui, session, plan_edit.add_signal(plan, sid, option.pin), assume_yes=yes)
    if option.pin == own:
        ui.info("That is where it already is.")
        return EXIT_OK
    swap = False
    if option.used_by:
        other = plan_edit.find_row(plan, option.used_by)
        swap = ui.confirm(
            f"{option.terminal} is used by {signal_name(other or {'signal_id': option.used_by})}. Swap the two?"
        )
        if not swap:
            ui.info("Cancelled. Nothing was changed.")
            return EXIT_OK
    return await save_change(ui, session, plan_edit.move_signal(plan, sid, option.pin, swap=swap), assume_yes=yes)


# --- entry ----------------------------------------------------------------------


def _session(ui: Ui) -> Session | None:
    bootstrap_env_from_system()
    cfg = load_local_config()
    if not (cfg.api_key and cfg.device_id):
        ui.fail("This Pi is not connected to Bioversee yet.")
        ui.dimmed("Install with the command from the website (Controllers → Add new PLC), or run `sudo bioversee-pair login`.")
        return None
    settings = AppSettings()
    settings.supabase_url = (cfg.supabase_url or settings.supabase_url or DEFAULT_SUPABASE_URL).strip()
    settings.supabase_anon_key = (
        cfg.supabase_anon_key or settings.supabase_anon_key or DEFAULT_SUPABASE_ANON_KEY
    ).strip()
    return Session(settings, cfg.api_key, cfg.device_name or "")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="bioversee-wiring",
        description="Edit the plant wiring of this controller. Changes sync with the website.",
    )
    parser.add_argument("--yes", "-y", action="store_true", help="skip the confirmation question")
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("list", help="show the wiring")
    for name, helptext in (("set", "move a signal to another channel"), ("swap", "move a signal and swap with the one on that channel")):
        p = sub.add_parser(name, help=helptext)
        p.add_argument("signal")
        p.add_argument("channel")
    rm = sub.add_parser("remove", help="take a signal out of the wiring")
    rm.add_argument("signal")
    add = sub.add_parser("add", help="wire a signal that is not wired yet")
    add.add_argument("signal")
    add.add_argument("channel", nargs="?")
    sub.add_parser("edit", help="interactive editor (default)")
    return parser


async def run(argv: list[str] | None = None, ui: Ui | None = None) -> int:
    ui = ui or Ui()
    args = build_parser().parse_args(argv)
    session = _session(ui)
    if session is None:
        return EXIT_ERROR
    try:
        cmd = args.command or "edit"
        if cmd == "list":
            return await cmd_list(ui, session)
        if cmd in ("set", "swap"):
            return await cmd_move(ui, session, args.signal, args.channel, swap=(cmd == "swap"), yes=args.yes)
        if cmd == "remove":
            return await cmd_remove(ui, session, args.signal, yes=args.yes)
        if cmd == "add":
            return await cmd_add(ui, session, args.signal, args.channel, yes=args.yes)
        if not sys.stdin.isatty() and argv is None:
            ui.fail("The interactive editor needs a terminal. Use `bioversee-wiring list` or a command.")
            return EXIT_USAGE
        return await cmd_interactive(ui, session, yes=args.yes)
    except PlanError as exc:
        ui.fail(str(exc))
        return EXIT_ERROR
    except DevicesError as exc:
        ui.fail(f"Could not reach Bioversee: {exc}")
        return EXIT_ERROR
    finally:
        await close_ingest_client()


def main(argv: list[str] | None = None) -> None:
    try:
        code = asyncio.run(run(argv))
    except KeyboardInterrupt:
        print()
        code = EXIT_ERROR
    raise SystemExit(code)


if __name__ == "__main__":
    main()
