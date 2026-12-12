"""A tiny stand-in for customtkinter: widgets that keep their options and children.

Lets the desktop screens run their real logic (loading, editing, review, save,
sync) in tests without a display. Nothing is drawn.
"""

from __future__ import annotations

import threading
from typing import Any, Callable


class Widget:
    def __init__(self, master: Any = None, **options: Any) -> None:
        self.master = master
        self.options: dict[str, Any] = dict(options)
        self.children: list[Widget] = []
        self.mapped = False
        self.destroyed = False
        self.value: str | None = None
        if isinstance(master, Widget):
            master.children.append(self)

    # geometry
    def pack(self, **_kw: Any) -> None:
        self.mapped = True

    def place(self, **_kw: Any) -> None:
        self.mapped = True

    def pack_forget(self) -> None:
        self.mapped = False

    def grid(self, **_kw: Any) -> None:
        self.mapped = True

    def grid_columnconfigure(self, *_a: Any, **_k: Any) -> None:
        pass

    def grid_rowconfigure(self, *_a: Any, **_k: Any) -> None:
        pass

    def winfo_width(self) -> int:
        return 1280

    def winfo_screenwidth(self) -> int:
        return 1280

    def lift(self) -> None:
        pass

    def bind(self, *_a: Any, **_k: Any) -> None:
        pass

    # state
    def configure(self, **options: Any) -> None:
        self.options.update(options)

    def cget(self, key: str) -> Any:
        return self.options.get(key, "")

    def destroy(self) -> None:
        self.destroyed = True
        self.mapped = False
        if isinstance(self.master, Widget) and self in self.master.children:
            self.master.children.remove(self)
        for child in list(self.children):
            child.destroy()

    def winfo_children(self) -> list[Widget]:
        return list(self.children)

    def winfo_exists(self) -> bool:
        return not self.destroyed

    def winfo_ismapped(self) -> bool:
        return self.mapped and not self.destroyed

    # option menu
    def set(self, value: str) -> None:
        self.value = value

    def get(self) -> str | None:
        return self.value

    def invoke(self) -> None:
        command = self.options.get("command")
        if callable(command):
            command()

    def choose(self, value: str) -> None:
        """Pick an option-menu entry as a user would."""
        self.value = value
        command = self.options.get("command")
        if callable(command):
            command(value)


class Root(Widget):
    """The window: `after` callbacks run when the test pumps the loop."""

    def __init__(self) -> None:
        super().__init__(None)
        self._lock = threading.Lock()
        self._due: list[tuple[float, Callable[[], None]]] = []
        self.now = 0.0

    def after(self, ms: int, fn: Callable[[], None]) -> str:
        with self._lock:
            self._due.append((self.now + ms / 1000.0, fn))
        return f"after#{len(self._due)}"

    def update(self, advance_s: float = 0.0) -> None:
        self.now += advance_s
        with self._lock:
            ready = [item for item in self._due if item[0] <= self.now]
            self._due = [item for item in self._due if item[0] > self.now]
        for _at, fn in ready:
            fn()


class CTkFont:
    def __init__(self, **_kw: Any) -> None:
        pass


class CTkCanvas(Widget):
    """Records what is drawn; `drawn_texts` lists every text item."""

    def __init__(self, master: Any = None, **options: Any) -> None:
        super().__init__(master, **options)
        self.items: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []

    def _add(self, kind: str, args: tuple[Any, ...], kw: dict[str, Any]) -> int:
        self.items.append((kind, args, kw))
        return len(self.items)

    def create_rectangle(self, *a: Any, **k: Any) -> int:
        return self._add("rect", a, k)

    def create_oval(self, *a: Any, **k: Any) -> int:
        return self._add("oval", a, k)

    def create_line(self, *a: Any, **k: Any) -> int:
        return self._add("line", a, k)

    def create_text(self, *a: Any, **k: Any) -> int:
        return self._add("text", a, k)

    @property
    def drawn_texts(self) -> list[str]:
        return [str(k.get("text", "")) for kind, _a, k in self.items if kind == "text"]


CTkFrame = Widget
CTkLabel = Widget
CTkButton = Widget
CTkScrollableFrame = Widget
CTkOptionMenu = Widget


def texts(widget: Widget) -> list[str]:
    """Every text of `widget` and its children (destroyed ones excluded)."""
    out: list[str] = []
    for child in widget.children:
        if child.destroyed:
            continue
        text = child.options.get("text")
        if isinstance(text, str) and text:
            out.append(text)
        out.extend(texts(child))
    return out


def find(widget: Widget, predicate: Callable[[Widget], bool]) -> list[Widget]:
    out: list[Widget] = []
    for child in widget.children:
        if child.destroyed:
            continue
        if predicate(child):
            out.append(child)
        out.extend(find(child, predicate))
    return out
