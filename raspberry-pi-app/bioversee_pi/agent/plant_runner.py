"""Plant-wide PLC loop.

While the website has an *active* wiring plan for the plant, this runner takes
over every wired channel: it reads the plant state from pi-ingest, decides what
each output should do (``plant_control``), drives the hardware (``plant_io``),
pushes sensor readings to the devices they belong to, and reports each
channel's state back for the loop-check screen.

The single-device agent loop keeps working as before; it just stops scanning
its own wiring while this runner is active, so the two never drive the same pin.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from bioversee_pi.agent.offline_store import (
    DEFAULT_FLUSH_BATCH_SIZE,
    OfflinePolicy,
    OfflineStore,
    extract_offline_policy_from_plant_state,
    sanitize_plant_state_for_cache,
    should_enter_failsafe,
)
from bioversee_pi.agent.plant_control import (
    IoPoint,
    compute_outputs,
    parse_plan,
)
from bioversee_pi.agent.plant_io import PlantIO

log = logging.getLogger("bioversee.plant")

STATE_POLL_S = 2.0
# Without a state update for this long, loads are switched off.
STALE_FAILSAFE_S = 120.0
STATUS_HEARTBEAT_S = 10.0
SENSOR_HEARTBEAT_S = 10.0
SENSOR_DEADBAND = 0.05
OUTPUT_REASSERT_S = 10.0
TEST_MAX_S = 30.0
AO_TOLERANCE = 1.5
OFFLINE_RETRY_MAX_S = 5.0
MAX_DRAIN_BATCHES_PER_CYCLE = 3


class PlantModeFlag:
    """Shared with the single-device loop: True while this runner owns the wiring."""

    def __init__(self) -> None:
        self.active = False
        self.holding_offline = False
        self.failsafe_active = False
        self.policy = OfflinePolicy()


@dataclass
class StepResult:
    active: bool
    status: dict[str, dict[str, Any]] = field(default_factory=dict)
    sensor_rows: list[dict[str, Any]] = field(default_factory=list)


def _plan_signature(plan: Any) -> str:
    rows = plan.get("rows") if isinstance(plan, dict) else None
    return json.dumps(rows, sort_keys=True, default=str)


class PlantRunner:
    def __init__(
        self,
        *,
        simulate: bool,
        io_factory: Callable[[list[IoPoint]], PlantIO] | None = None,
    ) -> None:
        self.simulate = simulate
        self._io_factory = io_factory or (
            lambda points: PlantIO(points, simulate=simulate)
        )
        self.points: list[IoPoint] = []
        self.io: PlantIO | None = None
        self._signature: str | None = None
        self.readings: dict[tuple[str, str], float] = {}
        self._written: dict[str, tuple[bool | float, float]] = {}
        self._pushed: dict[tuple[str, str], tuple[float, float]] = {}
        self._test_id: str | None = None
        self._test_until = 0.0

    async def fail_safe(self) -> None:
        """Switch every load off (lost contact with the cloud)."""
        if self.io is not None:
            await asyncio.to_thread(self.io.release_all)
            self._written.clear()

    async def sample_offline_sensors(
        self, state: dict[str, Any], now: float
    ) -> list[dict[str, Any]]:
        """Ensure outputs are in fail-safe while continuing to sample input probes."""
        plan = state.get("plan")
        active = bool(
            isinstance(plan, dict)
            and plan.get("active")
            and isinstance(plan.get("rows"), list)
            and plan["rows"]
        )
        if not active:
            await self.fail_safe()
            return []

        signature = _plan_signature(plan)
        if signature != self._signature or self.io is None:
            new_points = parse_plan(plan)
            if self.io is not None:
                await asyncio.to_thread(self.io.release_all)
            self.io = self._io_factory(new_points)
            self.points = new_points
            self._signature = signature
            self._written.clear()

        await self.fail_safe()
        inputs = await asyncio.to_thread(self._read_inputs, self.io)
        return self._sensor_rows(inputs, now)

    async def step(self, state: dict[str, Any], now: float) -> StepResult:
        plan = state.get("plan")
        active = bool(
            isinstance(plan, dict)
            and plan.get("active")
            and isinstance(plan.get("rows"), list)
            and plan["rows"]
        )
        if not active:
            if self.io is not None:
                await asyncio.to_thread(self.io.release_all)
            self.io = None
            self.points = []
            self._signature = None
            self._written.clear()
            return StepResult(active=False)

        signature = _plan_signature(plan)
        if signature != self._signature or self.io is None:
            new_points = parse_plan(plan)
            update = getattr(self.io, "update_points", None)
            if self.io is not None and callable(update):
                # Wiring edited while running: only channels that moved or were
                # removed are released, everything else keeps its state.
                old_points = self.points
                released = await asyncio.to_thread(update, new_points)
                touched = {p.symbol for p in released}
                touched |= {p.symbol for p in new_points} - {p.symbol for p in old_points}
                for symbol in touched:
                    self._written.pop(symbol, None)
                for p in old_points:
                    if p.symbol in touched and not p.is_output and not p.feedback:
                        self.readings.pop((p.device_id, p.agent_name), None)
                log.info(
                    "Plant plan updated: %d I/O points, %d channels changed",
                    len(new_points),
                    len(touched),
                )
            else:
                if self.io is not None:
                    await asyncio.to_thread(self.io.release_all)
                self.io = self._io_factory(new_points)
                self._written.clear()
                log.info("Plant plan loaded: %d I/O points", len(new_points))
            self.points = new_points
            self._signature = signature

        io = self.io
        inputs = await asyncio.to_thread(self._read_inputs, io)
        desired = compute_outputs(self.points, state, self.readings)
        values = dict(desired.values)
        notes = dict(desired.notes)
        self._apply_test_override(state, values, notes, now)

        await asyncio.to_thread(self._write_changed, io, values, now)
        outputs = await asyncio.to_thread(self._read_back, io)

        status: dict[str, dict[str, Any]] = {}
        for p in self.points:
            if p.is_output:
                want = values.get(p.symbol)
                actual = outputs.get(p.symbol)
                status[p.symbol] = {
                    "o": want,
                    "v": actual,
                    "ok": _output_ok(p, want, actual),
                    **_note(notes.get(p.symbol) or io.fault(p.symbol)),
                }
            else:
                value = inputs.get(p.symbol)
                status[p.symbol] = {
                    "v": value,
                    "ok": value is not None,
                    **_note(io.fault(p.symbol)),
                }
        return StepResult(
            active=True,
            status=status,
            sensor_rows=self._sensor_rows(inputs, now),
        )

    # --- pieces ---------------------------------------------------------

    def _read_inputs(self, io: PlantIO) -> dict[str, bool | float | None]:
        out: dict[str, bool | float | None] = {}
        for p in self.points:
            if p.is_output:
                continue
            value = io.read(p)
            out[p.symbol] = value
            if (
                value is not None
                and not isinstance(value, bool)
                and not p.feedback
                and p.cls in ("ai", "rtd")
            ):
                self.readings[(p.device_id, p.agent_name)] = float(value)
            elif value is None and not p.feedback:
                # A dead probe must not keep driving control from an old value.
                self.readings.pop((p.device_id, p.agent_name), None)
        return out

    def _write_changed(
        self, io: PlantIO, values: dict[str, bool | float], now: float
    ) -> None:
        for p in self.points:
            if not p.is_output or p.symbol not in values:
                continue
            want = values[p.symbol]
            last = self._written.get(p.symbol)
            if last is not None and last[0] == want and now - last[1] < OUTPUT_REASSERT_S:
                continue
            io.write(p, want)
            self._written[p.symbol] = (want, now)

    def _read_back(self, io: PlantIO) -> dict[str, bool | float | None]:
        return {p.symbol: io.readback(p) for p in self.points if p.is_output}

    def _apply_test_override(
        self,
        state: dict[str, Any],
        values: dict[str, bool | float],
        notes: dict[str, str],
        now: float,
    ) -> None:
        """Loop check: the website asks to drive one output for a few seconds."""
        anchor = str(state.get("anchor_device_id") or "")
        request: Any = None
        for d in state.get("devices") or []:
            if isinstance(d, dict) and str(d.get("id")) == anchor:
                cfg = d.get("config")
                pi = cfg.get("pi") if isinstance(cfg, dict) else None
                request = pi.get("plant_test") if isinstance(pi, dict) else None
        if isinstance(request, dict):
            test_id = str(request.get("id") or "")
            if test_id and test_id != self._test_id:
                self._test_id = test_id
                try:
                    seconds = float(request.get("seconds") or 5.0)
                except (TypeError, ValueError):
                    seconds = 5.0
                self._test_until = now + max(1.0, min(TEST_MAX_S, seconds))
        if now >= self._test_until or not isinstance(request, dict):
            return
        symbol = str(request.get("symbol") or "")
        if symbol not in values:
            return
        point = next((p for p in self.points if p.symbol == symbol), None)
        if point is None:
            return
        if point.cls == "do":
            values[symbol] = bool(request.get("value"))
        else:
            try:
                values[symbol] = max(0.0, min(100.0, float(request.get("value"))))
            except (TypeError, ValueError):
                return
        notes[symbol] = "test"

    def _sensor_rows(
        self, inputs: dict[str, bool | float | None], now: float
    ) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        sample_iso = datetime.now(timezone.utc).isoformat()
        for p in self.points:
            if p.is_output or p.feedback or p.cls not in ("ai", "rtd", "di"):
                continue
            value = inputs.get(p.symbol)
            if value is None:
                continue
            if isinstance(value, bool):
                # A switch on the lid (float level switch) is a 0 / 1 data stream.
                if p.cls != "di":
                    continue
                value = 1.0 if value else 0.0
            elif p.cls == "di":
                continue
            key = (p.device_id, p.agent_name)
            last = self._pushed.get(key)
            if (
                last is None
                or abs(last[0] - float(value)) > SENSOR_DEADBAND
                or now - last[1] >= SENSOR_HEARTBEAT_S
            ):
                self._pushed[key] = (float(value), now)
                rows.append(
                    {
                        "device_id": p.device_id,
                        "name": p.agent_name,
                        "value": float(value),
                        "created_at": sample_iso,
                    }
                )
        return rows


def _output_ok(p: IoPoint, want: Any, actual: Any) -> bool | None:
    if actual is None:
        return None
    if p.cls == "do":
        return bool(want) == bool(actual)
    try:
        return abs(float(want) - float(actual)) <= AO_TOLERANCE
    except (TypeError, ValueError):
        return None


def _note(text: str | None) -> dict[str, str | None]:
    # Always present: the status is deep-merged into the device config, so an
    # absent key would leave an old note behind.
    return {"n": text or None}


def _status_signature(status: dict[str, dict[str, Any]]) -> str:
    """Status without noisy decimals, to decide when a push is worth it."""
    slim = {
        sym: (
            round(float(s["v"]), 1) if isinstance(s.get("v"), float) else s.get("v"),
            s.get("o"),
            s.get("ok"),
            s.get("n"),
        )
        for sym, s in status.items()
    }
    return json.dumps(slim, sort_keys=True, default=str)


async def _flush_plant_sensors(
    pi_ingest_fn: Callable[..., Any],
    error_cls: type[Exception],
    settings: Any,
    api_key: str,
    store: OfflineStore,
    new_rows: list[dict[str, Any]],
    max_rows: int,
) -> None:
    """Push live plant sensor rows or drain SQLite backlog in strict FIFO order."""
    queued = await asyncio.to_thread(store.count_queued, "plant")
    if queued == 0:
        if not new_rows:
            return
        try:
            await pi_ingest_fn(
                settings,
                api_key,
                {"action": "plant_sensors", "readings": new_rows},
            )
            return
        except error_cls as exc:
            log.warning("Plant sensors push failed, buffering %d rows: %s", len(new_rows), exc)
            await asyncio.to_thread(
                store.enqueue_readings, "plant", new_rows, max_rows=max_rows
            )
            return

    # Backlog exists: append new readings behind queued rows to preserve chronological order.
    if new_rows:
        await asyncio.to_thread(
            store.enqueue_readings, "plant", new_rows, max_rows=max_rows
        )

    for _ in range(MAX_DRAIN_BATCHES_PER_CYCLE):
        batch = await asyncio.to_thread(
            store.peek_batch, "plant", limit=DEFAULT_FLUSH_BATCH_SIZE
        )
        if not batch:
            break
        payload_rows = [
            {
                "device_id": r.device_id,
                "name": r.name,
                "value": r.value,
                "created_at": r.created_at,
            }
            for r in batch
        ]
        try:
            await pi_ingest_fn(
                settings,
                api_key,
                {"action": "plant_sensors", "readings": payload_rows},
            )
        except error_cls as exc:
            log.warning("Plant backlog flush deferred (%d queued): %s", len(batch), exc)
            break
        await asyncio.to_thread(store.ack_batch, [r.id for r in batch])


async def run_plant_loop(
    settings: Any,
    get_cfg: Callable[[], Any],
    flag: PlantModeFlag,
    store: OfflineStore | None = None,
) -> None:
    """Background task of the agent: serve the whole plant while a plan is active."""
    from bioversee_pi.config import should_simulate
    from bioversee_pi.devices import DevicesError, pi_ingest

    own_store = store is None
    active_store = store if store is not None else OfflineStore(Path(":memory:"))
    runner = PlantRunner(simulate=should_simulate(settings))
    last_ok = time.monotonic()
    last_cloud_try = 0.0
    last_sig = ""
    last_push = 0.0
    unsupported_logged = False
    cached_state: dict[str, Any] | None = None
    policy = OfflinePolicy()
    was_offline = False
    failsafe_logged = False

    try:
        while True:
            cfg = get_cfg()
            if not (cfg.api_key and cfg.device_id):
                await asyncio.sleep(2.0)
                continue

            now = time.monotonic()
            anchor_id = str(cfg.device_id)
            retry_interval = min(OFFLINE_RETRY_MAX_S, max(STATE_POLL_S, STATE_POLL_S * 2.5))

            state: dict[str, Any] | None = None
            should_try_cloud = (not was_offline) or (now - last_cloud_try >= retry_interval)

            if should_try_cloud:
                last_cloud_try = now
                try:
                    fetched = await pi_ingest(
                        settings, cfg.api_key, {"action": "plant_state"}
                    )
                    if isinstance(fetched, dict):
                        state = fetched
                    last_ok = now
                    if was_offline:
                        log.info("Cloud contact restored for plant controller %s", anchor_id)
                    was_offline = False
                    failsafe_logged = False
                    flag.holding_offline = False
                    flag.failsafe_active = False
                except DevicesError as exc:
                    if "Unknown action" in str(exc):
                        if not unsupported_logged:
                            log.info("pi-ingest has no plant_state yet; plant mode off")
                            unsupported_logged = True
                        flag.active = False
                        flag.holding_offline = False
                        flag.failsafe_active = False
                        await asyncio.sleep(60.0)
                        continue
                    if not was_offline:
                        log.warning("Plant state fetch failed (entering offline mode): %s", exc)
                    else:
                        log.debug("Plant state still unreachable: %s", exc)
                    was_offline = True

            # --- Offline execution path (autonomous hold or fail-safe) ------
            if state is None:
                if cached_state is None:
                    loaded = await asyncio.to_thread(
                        active_store.load_plant_snapshot, anchor_id
                    )
                    if loaded is not None:
                        cached_state, policy = loaded
                        flag.policy = policy
                        log.info(
                            "Restored cached plant wiring plan for %s (policy=%s)",
                            anchor_id,
                            policy.mode,
                        )

                offline_for = now - last_ok
                if cached_state is None:
                    # Never received a plan yet; fall back to stale timer if somehow active.
                    if offline_for > STALE_FAILSAFE_S and flag.active:
                        await runner.fail_safe()
                        flag.failsafe_active = True
                    await asyncio.sleep(STATE_POLL_S)
                    continue

                if should_enter_failsafe(policy, offline_for):
                    if not failsafe_logged:
                        log.warning(
                            "Offline policy (%s) reached limit after %.0f s: switching loads off",
                            policy.mode,
                            offline_for,
                        )
                        failsafe_logged = True
                    try:
                        offline_rows = await runner.sample_offline_sensors(
                            cached_state, now
                        )
                    except Exception:  # noqa: BLE001
                        log.exception("Offline sensor scan failed during fail-safe")
                        await runner.fail_safe()
                        offline_rows = []
                    flag.holding_offline = False
                    flag.failsafe_active = True
                    if offline_rows:
                        await asyncio.to_thread(
                            active_store.enqueue_readings,
                            "plant",
                            offline_rows,
                            max_rows=policy.buffer_max_rows,
                        )
                    await asyncio.sleep(STATE_POLL_S)
                    continue

                # Autonomous local hold: evaluate live closed-loop duties & safety interlocks!
                try:
                    result = await runner.step(cached_state, now)
                except Exception:  # noqa: BLE001
                    log.exception("Offline plant control step failed")
                    await runner.fail_safe()
                    flag.holding_offline = False
                    flag.failsafe_active = True
                    await asyncio.sleep(STATE_POLL_S)
                    continue

                flag.active = result.active
                flag.holding_offline = result.active
                flag.failsafe_active = False
                if result.active and result.sensor_rows:
                    await asyncio.to_thread(
                        active_store.enqueue_readings,
                        "plant",
                        result.sensor_rows,
                        max_rows=policy.buffer_max_rows,
                    )
                await asyncio.sleep(STATE_POLL_S)
                continue

            # --- Online execution path --------------------------------------
            extracted_policy = extract_offline_policy_from_plant_state(state)
            if extracted_policy is not None:
                policy = extracted_policy
            flag.policy = policy
            cached_state = sanitize_plant_state_for_cache(state)
            await asyncio.to_thread(
                active_store.save_plant_snapshot,
                anchor_id,
                state=cached_state,
                policy=policy,
            )

            plant_dev_ids = [
                str(d.get("id"))
                for d in (state.get("devices") or [])
                if isinstance(d, dict) and d.get("id")
            ]
            if plant_dev_ids and await asyncio.to_thread(
                active_store.count_queued, "plant"
            ) > 0:
                await asyncio.to_thread(
                    active_store.prune_unowned_devices, "plant", plant_dev_ids
                )

            try:
                result = await runner.step(state, now)
            except Exception:  # noqa: BLE001
                log.exception("Plant step failed")
                await runner.fail_safe()
                await asyncio.sleep(STATE_POLL_S)
                continue
            flag.active = result.active

            if result.active:
                await _flush_plant_sensors(
                    pi_ingest,
                    DevicesError,
                    settings,
                    cfg.api_key,
                    active_store,
                    result.sensor_rows,
                    policy.buffer_max_rows,
                )
                buf_stats = await asyncio.to_thread(active_store.stats)
                sig = f"{_status_signature(result.status)}|q:{buf_stats.queued_count}"
                if sig != last_sig or now - last_push >= STATUS_HEARTBEAT_S:
                    try:
                        await pi_ingest(
                            settings,
                            cfg.api_key,
                            {
                                "action": "config",
                                "config": {
                                    "pi": {
                                        "plant_io": result.status,
                                        "plant_io_at": datetime.now(timezone.utc).isoformat(),
                                        "plant_sim": runner.simulate,
                                        "offline_buffer": buf_stats.to_report_dict(
                                            policy=policy,
                                            holding_offline=False,
                                            failsafe_active=False,
                                        ),
                                    }
                                },
                            },
                        )
                        last_sig = sig
                        last_push = now
                    except DevicesError as exc:
                        log.warning("Plant status push failed: %s", exc)
            await asyncio.sleep(STATE_POLL_S)
    finally:
        if own_store:
            active_store.close()
