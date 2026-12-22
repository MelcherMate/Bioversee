"""Autonomous offline policy, persistent state cache, and SQLite telemetry ring buffer.

Uses only the Python standard library (``sqlite3``) so Raspberry Pi and KUNBUS
Revolution Pi controllers need no extra packages. WAL mode + ``NORMAL`` sync
keep writes crash-safe while minimizing SD-card / eMMC flash wear.
"""

from __future__ import annotations

import copy
import json
import logging
import sqlite3
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Literal

log = logging.getLogger("bioversee.offline")

OfflineMode = Literal["hold", "shutdown"]
BufferScope = Literal["single", "plant"]

DEFAULT_OFFLINE_MODE: OfflineMode = "hold"
DEFAULT_GRACE_SEC = 120
MIN_GRACE_SEC = 10
MAX_GRACE_SEC = 3600

# 0 = hold indefinitely while local hardware safety interlocks stay active.
DEFAULT_MAX_HOLD_MIN = 0
MAX_HOLD_MIN_CAP = 10080  # 7 days

DEFAULT_BUFFER_MAX_ROWS = 50_000
MIN_BUFFER_MAX_ROWS = 200
MAX_BUFFER_MAX_ROWS = 250_000

DEFAULT_FLUSH_BATCH_SIZE = 250


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _clamp_int(value: Any, low: int, high: int, fallback: int) -> int:
    try:
        num = int(round(float(value)))
    except (TypeError, ValueError):
        return fallback
    return max(low, min(high, num))


@dataclass(frozen=True)
class OfflinePolicy:
    """What the edge agent should do while cloud contact is lost."""

    mode: OfflineMode = DEFAULT_OFFLINE_MODE
    grace_sec: int = DEFAULT_GRACE_SEC
    max_hold_min: int = DEFAULT_MAX_HOLD_MIN
    buffer_max_rows: int = DEFAULT_BUFFER_MAX_ROWS

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "grace_sec": self.grace_sec,
            "max_hold_min": self.max_hold_min,
            "buffer_max_rows": self.buffer_max_rows,
        }


def parse_offline_policy(raw: Any) -> OfflinePolicy:
    if not isinstance(raw, dict):
        return OfflinePolicy()
    mode_raw = str(raw.get("mode") or DEFAULT_OFFLINE_MODE).strip().lower()
    mode: OfflineMode = "shutdown" if mode_raw == "shutdown" else "hold"
    grace_sec = _clamp_int(
        raw.get("grace_sec"), MIN_GRACE_SEC, MAX_GRACE_SEC, DEFAULT_GRACE_SEC
    )
    max_hold_min = _clamp_int(
        raw.get("max_hold_min"), 0, MAX_HOLD_MIN_CAP, DEFAULT_MAX_HOLD_MIN
    )
    buffer_max_rows = _clamp_int(
        raw.get("buffer_max_rows"),
        MIN_BUFFER_MAX_ROWS,
        MAX_BUFFER_MAX_ROWS,
        DEFAULT_BUFFER_MAX_ROWS,
    )
    return OfflinePolicy(
        mode=mode,
        grace_sec=grace_sec,
        max_hold_min=max_hold_min,
        buffer_max_rows=buffer_max_rows,
    )


def extract_offline_policy(device_config: Any) -> OfflinePolicy | None:
    """Extract ``config.controller.offline`` when present on a device config dict."""
    if not isinstance(device_config, dict):
        return None
    ctrl = device_config.get("controller")
    if not isinstance(ctrl, dict):
        return None
    offline_raw = ctrl.get("offline")
    if not isinstance(offline_raw, dict):
        return None
    return parse_offline_policy(offline_raw)


def extract_offline_policy_from_plant_state(state: Any) -> OfflinePolicy | None:
    """Extract the anchor controller's offline policy from a ``plant_state`` bundle."""
    if not isinstance(state, dict):
        return None
    anchor_id = str(state.get("anchor_device_id") or "")
    if not anchor_id:
        return None
    for dev in state.get("devices") or []:
        if isinstance(dev, dict) and str(dev.get("id") or "") == anchor_id:
            return extract_offline_policy(dev.get("config"))
    return None


def should_enter_failsafe(policy: OfflinePolicy, offline_seconds: float) -> bool:
    """Return True when outputs must transition to fail-safe (all loads off).

    * ``mode == "shutdown"``: safe shutdown once ``offline_seconds > grace_sec``.
    * ``mode == "hold"``: autonomous closed-loop control continues indefinitely when
      ``max_hold_min == 0``, or up to ``max(grace_sec, max_hold_min * 60)`` seconds.
    """
    if offline_seconds < 0:
        return False
    if policy.mode == "shutdown":
        return offline_seconds > float(policy.grace_sec)
    if policy.max_hold_min <= 0:
        return False
    limit_s = max(float(policy.grace_sec), float(policy.max_hold_min) * 60.0)
    return offline_seconds > limit_s


@dataclass(frozen=True)
class BufferedReading:
    id: int
    scope: BufferScope
    device_id: str
    name: str
    value: float
    created_at: str


@dataclass(frozen=True)
class BufferStats:
    queued_count: int
    single_count: int
    plant_count: int
    oldest_created_at: str | None
    newest_created_at: str | None
    dropped_total: int
    flushed_total: int
    last_flush_at: str | None
    db_bytes: int

    def to_report_dict(
        self,
        *,
        policy: OfflinePolicy,
        holding_offline: bool = False,
        failsafe_active: bool = False,
    ) -> dict[str, Any]:
        return {
            "queued": self.queued_count,
            "single_queued": self.single_count,
            "plant_queued": self.plant_count,
            "oldest_at": self.oldest_created_at,
            "newest_at": self.newest_created_at,
            "dropped_total": self.dropped_total,
            "flushed_total": self.flushed_total,
            "last_flush_at": self.last_flush_at,
            "db_bytes": self.db_bytes,
            "policy_mode": policy.mode,
            "grace_sec": policy.grace_sec,
            "max_hold_min": policy.max_hold_min,
            "buffer_max_rows": policy.buffer_max_rows,
            "holding_offline": holding_offline,
            "failsafe_active": failsafe_active,
            "reported_at": _utc_iso(),
        }


def sanitize_plant_state_for_cache(state: dict[str, Any]) -> dict[str, Any]:
    """Strip transient 5-second loop-check overrides so they never stick offline."""
    cloned = copy.deepcopy(state)
    devices = cloned.get("devices")
    if isinstance(devices, list):
        for dev in devices:
            if not isinstance(dev, dict):
                continue
            cfg = dev.get("config")
            if isinstance(cfg, dict):
                pi = cfg.get("pi")
                if isinstance(pi, dict) and "plant_test" in pi:
                    pi.pop("plant_test", None)
    return cloned


class OfflineStore:
    """Thread-safe SQLite store-and-forward ring buffer & control state cache."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self._lock = threading.RLock()
        self._conn: sqlite3.Connection | None = None
        self._ensure_open()

    def _ensure_open(self) -> sqlite3.Connection:
        if self._conn is not None:
            return self._conn
        raw_path = str(self.db_path)
        if raw_path != ":memory:":
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(
            raw_path,
            timeout=5.0,
            check_same_thread=False,
        )
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS buffered_readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scope TEXT NOT NULL,
                device_id TEXT NOT NULL,
                name TEXT NOT NULL,
                value REAL NOT NULL,
                created_at TEXT NOT NULL,
                queued_at REAL NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_buffered_scope_id
                ON buffered_readings (scope, id ASC);

            CREATE INDEX IF NOT EXISTS idx_buffered_scope_dev_id
                ON buffered_readings (scope, device_id, id ASC);

            CREATE TABLE IF NOT EXISTS cached_state (
                key TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS buffer_meta (
                key TEXT PRIMARY KEY,
                int_val INTEGER NOT NULL DEFAULT 0,
                text_val TEXT
            );
            """
        )
        conn.commit()
        self._conn = conn
        return conn

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.close()
                except sqlite3.Error:
                    pass
                self._conn = None

    def __del__(self) -> None:
        try:
            self.close()
        except Exception:  # noqa: BLE001
            pass

    # --- Telemetry ring buffer ------------------------------------------

    def enqueue_readings(
        self,
        scope: BufferScope,
        rows: Iterable[dict[str, Any]],
        *,
        default_device_id: str = "",
        max_rows: int = DEFAULT_BUFFER_MAX_ROWS,
    ) -> int:
        """Append sensor rows to the durable ring buffer, evicting oldest on cap."""
        cap = _clamp_int(
            max_rows, MIN_BUFFER_MAX_ROWS, MAX_BUFFER_MAX_ROWS, DEFAULT_BUFFER_MAX_ROWS
        )
        now_ts = time.time()
        fallback_iso = _utc_iso()
        prepared: list[tuple[str, str, str, float, str, float]] = []

        for raw in rows:
            if not isinstance(raw, dict):
                continue
            dev_id = str(raw.get("device_id") or default_device_id or "").strip()
            name = str(raw.get("name") or "").strip()
            if not dev_id or not name:
                continue
            try:
                val = float(raw.get("value"))  # type: ignore[arg-type]
            except (TypeError, ValueError):
                continue
            if val != val:  # NaN guard
                continue
            created_at = str(raw.get("created_at") or fallback_iso).strip() or fallback_iso
            prepared.append((scope, dev_id, name, val, created_at, now_ts))

        if not prepared:
            return 0

        with self._lock:
            conn = self._ensure_open()
            with conn:
                conn.executemany(
                    """
                    INSERT INTO buffered_readings
                        (scope, device_id, name, value, created_at, queued_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    prepared,
                )
                (total_count,) = conn.execute(
                    "SELECT COUNT(*) FROM buffered_readings"
                ).fetchone()
                overflow = int(total_count) - cap
                if overflow > 0:
                    conn.execute(
                        """
                        DELETE FROM buffered_readings
                        WHERE id IN (
                            SELECT id FROM buffered_readings
                            ORDER BY id ASC
                            LIMIT ?
                        )
                        """,
                        (overflow,),
                    )
                    self._add_meta_int(conn, "dropped_total", overflow)
        return len(prepared)

    def peek_batch(
        self,
        scope: BufferScope,
        *,
        limit: int = DEFAULT_FLUSH_BATCH_SIZE,
        device_id: str | None = None,
    ) -> list[BufferedReading]:
        """Read the oldest queued readings without removing them yet."""
        lim = max(1, min(1000, int(limit)))
        with self._lock:
            conn = self._ensure_open()
            if device_id:
                cur = conn.execute(
                    """
                    SELECT id, scope, device_id, name, value, created_at
                    FROM buffered_readings
                    WHERE scope = ? AND device_id = ?
                    ORDER BY id ASC
                    LIMIT ?
                    """,
                    (scope, device_id, lim),
                )
            else:
                cur = conn.execute(
                    """
                    SELECT id, scope, device_id, name, value, created_at
                    FROM buffered_readings
                    WHERE scope = ?
                    ORDER BY id ASC
                    LIMIT ?
                    """,
                    (scope, lim),
                )
            return [
                BufferedReading(
                    id=int(r[0]),
                    scope=scope,
                    device_id=str(r[2]),
                    name=str(r[3]),
                    value=float(r[4]),
                    created_at=str(r[5]),
                )
                for r in cur.fetchall()
            ]

    def ack_batch(self, ids: Iterable[int]) -> int:
        """Delete buffered readings after cloud ingestion succeeds (HTTP 200)."""
        id_list = [int(i) for i in ids]
        if not id_list:
            return 0
        placeholders = ",".join("?" for _ in id_list)
        now_iso = _utc_iso()
        with self._lock:
            conn = self._ensure_open()
            with conn:
                cur = conn.execute(
                    f"DELETE FROM buffered_readings WHERE id IN ({placeholders})",
                    id_list,
                )
                deleted = int(cur.rowcount or 0)
                if deleted > 0:
                    self._add_meta_int(conn, "flushed_total", deleted)
                    self._set_meta_text(conn, "last_flush_at", now_iso)
        return deleted

    def prune_unowned_devices(
        self, scope: BufferScope, allowed_device_ids: Iterable[str]
    ) -> int:
        """Remove buffered rows for devices deleted while the controller was offline."""
        allowed = [str(d).strip() for d in allowed_device_ids if str(d).strip()]
        if not allowed:
            return 0
        placeholders = ",".join("?" for _ in allowed)
        with self._lock:
            conn = self._ensure_open()
            with conn:
                cur = conn.execute(
                    f"""
                    DELETE FROM buffered_readings
                    WHERE scope = ? AND device_id NOT IN ({placeholders})
                    """,
                    [scope, *allowed],
                )
                removed = int(cur.rowcount or 0)
                if removed > 0:
                    self._add_meta_int(conn, "dropped_total", removed)
        return removed

    def count_queued(
        self, scope: BufferScope | None = None, *, device_id: str | None = None
    ) -> int:
        with self._lock:
            conn = self._ensure_open()
            if scope and device_id:
                (cnt,) = conn.execute(
                    "SELECT COUNT(*) FROM buffered_readings WHERE scope = ? AND device_id = ?",
                    (scope, device_id),
                ).fetchone()
            elif scope:
                (cnt,) = conn.execute(
                    "SELECT COUNT(*) FROM buffered_readings WHERE scope = ?",
                    (scope,),
                ).fetchone()
            else:
                (cnt,) = conn.execute(
                    "SELECT COUNT(*) FROM buffered_readings"
                ).fetchone()
            return int(cnt)

    def stats(self) -> BufferStats:
        with self._lock:
            conn = self._ensure_open()
            (total_cnt,) = conn.execute(
                "SELECT COUNT(*) FROM buffered_readings"
            ).fetchone()
            oldest_row = conn.execute(
                "SELECT created_at FROM buffered_readings ORDER BY id ASC LIMIT 1"
            ).fetchone()
            newest_row = conn.execute(
                "SELECT created_at FROM buffered_readings ORDER BY id DESC LIMIT 1"
            ).fetchone()
            oldest = oldest_row[0] if oldest_row else None
            newest = newest_row[0] if newest_row else None
            (single_cnt,) = conn.execute(
                "SELECT COUNT(*) FROM buffered_readings WHERE scope = 'single'"
            ).fetchone()
            (plant_cnt,) = conn.execute(
                "SELECT COUNT(*) FROM buffered_readings WHERE scope = 'plant'"
            ).fetchone()
            dropped = self._get_meta_int(conn, "dropped_total")
            flushed = self._get_meta_int(conn, "flushed_total")
            last_flush = self._get_meta_text(conn, "last_flush_at")

        try:
            db_bytes = self.db_path.stat().st_size if self.db_path.exists() else 0
        except OSError:
            db_bytes = 0

        return BufferStats(
            queued_count=int(total_cnt or 0),
            single_count=int(single_cnt or 0),
            plant_count=int(plant_cnt or 0),
            oldest_created_at=str(oldest) if oldest else None,
            newest_created_at=str(newest) if newest else None,
            dropped_total=dropped,
            flushed_total=flushed,
            last_flush_at=last_flush,
            db_bytes=int(db_bytes),
        )

    # --- Persistent control state cache (survives offline reboots) ------

    def save_single_snapshot(
        self,
        device_id: str,
        *,
        switches: dict[str, bool],
        sliders: dict[str, float],
        policy: OfflinePolicy,
    ) -> None:
        if not device_id:
            return
        payload = {
            "device_id": device_id,
            "switches": {str(k): bool(v) for k, v in switches.items()},
            "sliders": {str(k): float(v) for k, v in sliders.items()},
            "policy": policy.to_dict(),
        }
        self._put_cached(f"single:{device_id}", payload)

    def load_single_snapshot(
        self, device_id: str
    ) -> tuple[dict[str, bool], dict[str, float], OfflinePolicy] | None:
        if not device_id:
            return None
        raw = self._get_cached(f"single:{device_id}")
        if not isinstance(raw, dict):
            return None
        sw_raw = raw.get("switches")
        sl_raw = raw.get("sliders")
        switches = (
            {str(k): bool(v) for k, v in sw_raw.items()}
            if isinstance(sw_raw, dict)
            else {}
        )
        sliders: dict[str, float] = {}
        if isinstance(sl_raw, dict):
            for k, v in sl_raw.items():
                try:
                    sliders[str(k)] = float(v)
                except (TypeError, ValueError):
                    pass
        policy = parse_offline_policy(raw.get("policy"))
        return switches, sliders, policy

    def save_plant_snapshot(
        self,
        anchor_device_id: str,
        *,
        state: dict[str, Any],
        policy: OfflinePolicy,
    ) -> None:
        if not anchor_device_id or not isinstance(state, dict):
            return
        payload = {
            "anchor_device_id": anchor_device_id,
            "state": sanitize_plant_state_for_cache(state),
            "policy": policy.to_dict(),
        }
        self._put_cached(f"plant:{anchor_device_id}", payload)

    def load_plant_snapshot(
        self, anchor_device_id: str
    ) -> tuple[dict[str, Any], OfflinePolicy] | None:
        if not anchor_device_id:
            return None
        raw = self._get_cached(f"plant:{anchor_device_id}")
        if not isinstance(raw, dict):
            return None
        state = raw.get("state")
        if not isinstance(state, dict):
            return None
        policy = parse_offline_policy(raw.get("policy"))
        return state, policy

    # --- internal helpers -----------------------------------------------

    def _put_cached(self, key: str, payload: dict[str, Any]) -> None:
        encoded = json.dumps(payload, sort_keys=True, default=str)
        now_iso = _utc_iso()
        with self._lock:
            conn = self._ensure_open()
            with conn:
                conn.execute(
                    """
                    INSERT INTO cached_state (key, payload_json, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET
                        payload_json = excluded.payload_json,
                        updated_at = excluded.updated_at
                    """,
                    (key, encoded, now_iso),
                )

    def _get_cached(self, key: str) -> dict[str, Any] | None:
        with self._lock:
            conn = self._ensure_open()
            row = conn.execute(
                "SELECT payload_json FROM cached_state WHERE key = ?",
                (key,),
            ).fetchone()
        if not row or not row[0]:
            return None
        try:
            parsed = json.loads(str(row[0]))
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None

    @staticmethod
    def _add_meta_int(conn: sqlite3.Connection, key: str, delta: int) -> None:
        conn.execute(
            """
            INSERT INTO buffer_meta (key, int_val)
            VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET int_val = buffer_meta.int_val + excluded.int_val
            """,
            (key, int(delta)),
        )

    @staticmethod
    def _set_meta_text(conn: sqlite3.Connection, key: str, value: str) -> None:
        conn.execute(
            """
            INSERT INTO buffer_meta (key, int_val, text_val)
            VALUES (?, 0, ?)
            ON CONFLICT(key) DO UPDATE SET text_val = excluded.text_val
            """,
            (key, value),
        )

    @staticmethod
    def _get_meta_int(conn: sqlite3.Connection, key: str) -> int:
        row = conn.execute(
            "SELECT int_val FROM buffer_meta WHERE key = ?", (key,)
        ).fetchone()
        return int(row[0]) if row and row[0] is not None else 0

    @staticmethod
    def _get_meta_text(conn: sqlite3.Connection, key: str) -> str | None:
        row = conn.execute(
            "SELECT text_val FROM buffer_meta WHERE key = ?", (key,)
        ).fetchone()
        return str(row[0]) if row and row[0] else None


def default_offline_db_path() -> Path:
    """Place ``offline_buffer.sqlite3`` beside the active ``config.toml``."""
    from bioversee_pi.config import _resolve_readable_config_path

    cfg_path = _resolve_readable_config_path()
    return cfg_path.parent / "offline_buffer.sqlite3"
