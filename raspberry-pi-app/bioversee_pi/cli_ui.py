"""Terminal output in the style of the Bioversee installer.

Teal boxed headers, `✓` / `!` / `✗` result lines and aligned tables. Colors
switch off when output is not a terminal or NO_COLOR is set. The Remote Shell
on the website is an xterm, so it shows them as well.
"""

from __future__ import annotations

import os
import shutil
import sys
from typing import Iterable, Sequence, TextIO


def _use_color(stream: TextIO) -> bool:
    if os.environ.get("NO_COLOR"):
        return False
    if os.environ.get("BIOVERSEE_FORCE_COLOR"):
        return True
    return bool(getattr(stream, "isatty", lambda: False)())


class Ui:
    """Prints installer-style messages to `out` (stdout by default)."""

    def __init__(self, out: TextIO | None = None, err: TextIO | None = None) -> None:
        self.out = out or sys.stdout
        self.err = err or sys.stderr
        color = _use_color(self.out)
        self.reset = "\033[0m" if color else ""
        self.bold = "\033[1m" if color else ""
        self.dim = "\033[2m" if color else ""
        self.teal = "\033[38;5;37m" if color else ""
        self.green = "\033[32m" if color else ""
        self.yellow = "\033[33m" if color else ""
        self.red = "\033[31m" if color else ""

    @property
    def width(self) -> int:
        return max(40, min(shutil.get_terminal_size((78, 24)).columns, 100))

    # --- building blocks -----------------------------------------------

    def box(self, title: str, subtitle: str = "", *, color: str | None = None) -> None:
        """Boxed header, like the installer's."""
        edge = color if color is not None else self.teal
        inner = 62
        line = "─" * inner
        self._print(f"\n{edge}┌{line}┐{self.reset}")
        text = f"  {self.bold}{title}{self.reset}"
        if subtitle:
            text += f"  {edge}{subtitle}{self.reset}"
        self._print(f"{edge}│{self.reset}{text}")
        self._print(f"{edge}└{line}┘{self.reset}")

    def step(self, n: int, total: int, text: str) -> None:
        self._print(f"\n{self.teal}{self.bold}[{n}/{total}]{self.reset} {self.bold}{text}{self.reset}")

    def section(self, text: str) -> None:
        self._print(f"\n{self.bold}{text}{self.reset}")

    def info(self, text: str) -> None:
        self._print(f"      {self.teal}•{self.reset} {text}")

    def ok(self, text: str) -> None:
        self._print(f"      {self.green}✓{self.reset} {text}")

    def warn(self, text: str) -> None:
        self._print(f"      {self.yellow}!{self.reset} {text}")

    def fail(self, text: str) -> None:
        print(f"      {self.red}✗{self.reset} {text}", file=self.err, flush=True)

    def kv(self, key: str, value: str, width: int = 11) -> None:
        self.info(f"{key.ljust(width)}: {value}")

    def dimmed(self, text: str) -> None:
        self._print(f"      {self.dim}{text}{self.reset}")

    def blank(self) -> None:
        self._print("")

    # --- tables ----------------------------------------------------------

    def table(
        self,
        header: Sequence[str],
        rows: Iterable[Sequence[str]],
        *,
        indent: int = 6,
        colors: Sequence[str] | None = None,
    ) -> None:
        """Aligned columns; `colors[i]` (an ANSI prefix) tints row i."""
        rows = [list(r) for r in rows]
        widths = [len(h) for h in header]
        for r in rows:
            for i, cell in enumerate(r):
                widths[i] = max(widths[i], len(cell))
        pad = " " * indent
        head = "  ".join(h.ljust(widths[i]) for i, h in enumerate(header))
        self._print(f"{pad}{self.dim}{head}{self.reset}")
        for n, r in enumerate(rows):
            tint = colors[n] if colors and n < len(colors) else ""
            cells = "  ".join(c.ljust(widths[i]) for i, c in enumerate(r))
            end = self.reset if tint else ""
            self._print(f"{pad}{tint}{cells}{end}")

    # --- input -------------------------------------------------------------

    def ask(self, prompt: str) -> str:
        """Read one answer; end of input behaves like an empty answer."""
        try:
            return input(f"      {self.teal}›{self.reset} {prompt}").strip()
        except EOFError:
            return ""

    def confirm(self, prompt: str, *, default: bool = False) -> bool:
        suffix = "[Y/n]" if default else "[y/N]"
        answer = self.ask(f"{prompt} {suffix} ").lower()
        if not answer:
            return default
        return answer in ("y", "yes", "j", "ja", "i", "igen")

    def _print(self, text: str) -> None:
        print(text, file=self.out, flush=True)
