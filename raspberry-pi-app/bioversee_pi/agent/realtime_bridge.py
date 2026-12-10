"""Persistent Supabase Realtime WebSocket Broadcast + Presence bridge for Bioversee PLCs."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import time
from collections import OrderedDict
from typing import Any, Awaitable, Callable
from urllib.parse import quote

log = logging.getLogger("bioversee.realtime")

# Keep short so Controllers Online flips promptly after power/network loss.
HEARTBEAT_INTERVAL_S = 10.0
MAX_CLOCK_SKEW_MS = 180_000
MAX_TRACKED_SESSIONS = 128

EventHandler = Callable[[str, dict[str, Any], str | None], Awaitable[None]]


def _ws_url_from_supabase(supabase_url: str, anon_key: str) -> str:
    base = supabase_url.strip().rstrip("/")
    if base.startswith("https://"):
        ws_base = "wss://" + base[len("https://") :]
    elif base.startswith("http://"):
        ws_base = "ws://" + base[len("http://") :]
    else:
        ws_base = "wss://" + base
    return f"{ws_base}/realtime/v1/websocket?apikey={quote(anon_key)}&vsn=1.0.0"


async def _open_websocket(url: str) -> Any:
    try:
        from websockets.asyncio.client import connect as ws_connect  # type: ignore

        return await ws_connect(
            url,
            open_timeout=10.0,
            close_timeout=3.0,
            ping_interval=8.0,
            ping_timeout=8.0,
            max_size=1_048_576,
        )
    except ImportError:
        import websockets  # type: ignore

        return await websockets.connect(
            url,
            open_timeout=10.0,
            close_timeout=3.0,
            ping_interval=8.0,
            ping_timeout=8.0,
            max_size=1_048_576,
        )


class HmacTicketVerifier:
    """Constant-time verifier for capability tickets minted by get_device_live_ticket."""

    def __init__(self, device_id: str, secret_hex: str | None = None) -> None:
        self.device_id = device_id.strip().lower()
        self._secret_bytes: bytes | None = None
        self._last_seq_by_sid: OrderedDict[str, int] = OrderedDict()
        self.set_secret(secret_hex)

    @property
    def has_secret(self) -> bool:
        return self._secret_bytes is not None

    def set_secret(self, secret_hex: str | None) -> None:
        if not secret_hex or not isinstance(secret_hex, str):
            self._secret_bytes = None
            return
        cleaned = secret_hex.strip()
        try:
            raw = bytes.fromhex(cleaned)
            self._secret_bytes = raw if len(raw) >= 16 else None
        except ValueError:
            self._secret_bytes = None

    def verify_signed_envelope(
        self,
        event: str,
        envelope: dict[str, Any],
    ) -> tuple[bool, str | None, dict[str, Any] | None, str | None]:
        """
        Verify a signed client broadcast envelope:
          { "ticket": "<payload>.<sig>", "ts": ms, "seq": int, "raw": "<json>", "mac": "<hex>" }
        Returns (ok, role, parsed_body, error_reason).
        """
        if self._secret_bytes is None:
            return False, None, None, "no_live_secret"

        ticket = envelope.get("ticket")
        ts = envelope.get("ts")
        seq = envelope.get("seq")
        raw = envelope.get("raw")
        mac = envelope.get("mac")

        if (
            not isinstance(ticket, str)
            or "." not in ticket
            or not isinstance(ts, (int, float))
            or not isinstance(seq, int)
            or not isinstance(raw, str)
            or not isinstance(mac, str)
        ):
            return False, None, None, "malformed_envelope"

        now_ms = int(time.time() * 1000)
        if abs(now_ms - int(ts)) > MAX_CLOCK_SKEW_MS:
            return False, None, None, "clock_skew"

        payload_str, _, ticket_sig = ticket.rpartition(".")
        parts = payload_str.split(":")
        if len(parts) != 5:
            return False, None, None, "malformed_ticket"

        t_device_id, _t_uid, t_role, t_sid, t_exp_str = parts
        if t_device_id.strip().lower() != self.device_id:
            return False, None, None, "wrong_device"

        try:
            exp_s = int(t_exp_str)
        except ValueError:
            return False, None, None, "invalid_exp"
        if exp_s < int(time.time()):
            return False, None, None, "ticket_expired"

        expected_ticket_sig = hmac.new(
            self._secret_bytes,
            payload_str.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        if not hmac.compare_digest(expected_ticket_sig, ticket_sig):
            return False, None, None, "bad_ticket_sig"

        client_key_hex = hmac.new(
            self._secret_bytes,
            f"client:{ticket}".encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        signing_input = f"{ticket}|{int(ts)}|{seq}|{event}|{raw}".encode("utf-8")
        expected_mac = hmac.new(
            bytes.fromhex(client_key_hex),
            signing_input,
            hashlib.sha256,
        ).hexdigest()
        if not hmac.compare_digest(expected_mac, mac):
            return False, None, None, "bad_frame_mac"

        prev_seq = self._last_seq_by_sid.get(t_sid, 0)
        if seq <= prev_seq:
            return False, None, None, "replayed_seq"
        self._last_seq_by_sid[t_sid] = seq
        self._last_seq_by_sid.move_to_end(t_sid)
        while len(self._last_seq_by_sid) > MAX_TRACKED_SESSIONS:
            self._last_seq_by_sid.popitem(last=False)

        try:
            parsed = json.loads(raw)
        except ValueError:
            return False, None, None, "invalid_body_json"

        if not isinstance(parsed, dict):
            return False, None, None, "body_not_object"

        return True, t_role, parsed, None


class PlcRealtimeBridge:
    """Maintains an always-on Phoenix WebSocket to Supabase Realtime for <60ms I/O & PTY."""

    def __init__(
        self,
        *,
        supabase_url: str,
        anon_key: str,
        device_id: str,
        live_secret: str | None,
        presence_meta_fn: Callable[[], dict[str, Any]],
        on_event: EventHandler,
    ) -> None:
        self.supabase_url = supabase_url
        self.anon_key = anon_key
        self.device_id = device_id.strip().lower()
        self.topic = f"realtime:plc-live:{self.device_id}"
        self.verifier = HmacTicketVerifier(self.device_id, live_secret)
        self._presence_meta_fn = presence_meta_fn
        self._on_event = on_event

        self._ws: Any = None
        self._joined = False
        self._ref = 0
        self._join_ref = "1"
        self._send_lock = asyncio.Lock()
        self._stop_event = asyncio.Event()
        self._task: asyncio.Task[None] | None = None

        self._presence_keys: set[str] = set()
        self._last_client_hello_mono: float = 0.0

    @property
    def is_connected(self) -> bool:
        return self._ws is not None and self._joined

    @property
    def has_active_viewers(self) -> bool:
        non_plc = [k for k in self._presence_keys if k != "plc"]
        if non_plc:
            return True
        return (time.monotonic() - self._last_client_hello_mono) < 45.0

    def note_viewer_activity(self) -> None:
        self._last_client_hello_mono = time.monotonic()

    def update_credentials(
        self,
        *,
        supabase_url: str,
        anon_key: str,
        live_secret: str | None = None,
    ) -> None:
        self.supabase_url = supabase_url
        self.anon_key = anon_key
        if live_secret:
            self.verifier.set_secret(live_secret)

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._stop_event.clear()
            self._task = asyncio.create_task(self._run_forever(), name="plc-realtime-ws")

    async def stop(self) -> None:
        self._stop_event.set()
        ws = self._ws
        self._ws = None
        self._joined = False
        if ws is not None:
            try:
                await ws.close()
            except Exception:  # noqa: BLE001
                pass
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
            self._task = None

    def _next_ref(self) -> str:
        self._ref += 1
        return str(self._ref)

    async def _send_frame(self, frame: dict[str, Any]) -> bool:
        ws = self._ws
        if ws is None:
            return False
        raw = json.dumps(frame, separators=(",", ":"))
        async with self._send_lock:
            try:
                await ws.send(raw)
                return True
            except Exception as exc:  # noqa: BLE001
                log.debug("Realtime WS send failed: %s", exc)
                return False

    async def broadcast(self, event: str, payload: dict[str, Any]) -> bool:
        if not self.is_connected:
            return False
        return await self._send_frame(
            {
                "topic": self.topic,
                "event": "broadcast",
                "payload": {
                    "type": "broadcast",
                    "event": event,
                    "payload": payload,
                },
                "ref": self._next_ref(),
                "join_ref": self._join_ref,
            }
        )

    async def track_presence(self) -> None:
        if not self.is_connected:
            return
        await self._send_frame(
            {
                "topic": self.topic,
                "event": "presence",
                "payload": {
                    "type": "presence",
                    "event": "track",
                    "payload": self._presence_meta_fn(),
                },
                "ref": self._next_ref(),
                "join_ref": self._join_ref,
            }
        )

    async def _run_forever(self) -> None:
        backoff = 0.6
        while not self._stop_event.is_set():
            url = _ws_url_from_supabase(self.supabase_url, self.anon_key)
            try:
                ws = await _open_websocket(url)
                self._ws = ws
                self._joined = False
                self._presence_keys.clear()
                self._join_ref = self._next_ref()

                join_ok = await self._send_frame(
                    {
                        "topic": self.topic,
                        "event": "phx_join",
                        "payload": {
                            "config": {
                                "broadcast": {"ack": False, "self": False},
                                "presence": {"key": "plc", "enabled": True},
                                "private": False,
                            }
                        },
                        "ref": self._join_ref,
                        "join_ref": self._join_ref,
                    }
                )
                if not join_ok:
                    raise ConnectionError("Could not send phx_join")

                backoff = 0.6
                hb_task = asyncio.create_task(self._heartbeat_loop(ws))
                try:
                    async for raw_msg in ws:
                        if self._stop_event.is_set():
                            break
                        if isinstance(raw_msg, bytes):
                            raw_msg = raw_msg.decode("utf-8", errors="replace")
                        await self._handle_raw_message(raw_msg)
                finally:
                    hb_task.cancel()
                    try:
                        await hb_task
                    except (asyncio.CancelledError, Exception):  # noqa: BLE001
                        pass
            except asyncio.CancelledError:
                break
            except Exception as exc:  # noqa: BLE001
                log.warning("Realtime WS disconnected (%s); reconnecting in %.1fs", exc, backoff)
            finally:
                old_ws = self._ws
                self._ws = None
                self._joined = False
                if old_ws is not None:
                    try:
                        await old_ws.close()
                    except Exception:  # noqa: BLE001
                        pass

            if not self._stop_event.is_set():
                await asyncio.sleep(backoff)
                backoff = min(8.0, backoff * 1.7)

    async def _heartbeat_loop(self, ws: Any) -> None:
        while not self._stop_event.is_set() and self._ws is ws:
            await asyncio.sleep(HEARTBEAT_INTERVAL_S)
            if self._ws is not ws:
                break
            await self._send_frame(
                {
                    "topic": "phoenix",
                    "event": "heartbeat",
                    "payload": {},
                    "ref": self._next_ref(),
                }
            )

    async def _handle_raw_message(self, raw_msg: str) -> None:
        try:
            msg = json.loads(raw_msg)
        except ValueError:
            return
        if not isinstance(msg, dict):
            return

        event = msg.get("event")
        topic = msg.get("topic")
        payload = msg.get("payload")

        if topic == self.topic and event == "phx_reply":
            if isinstance(payload, dict) and payload.get("status") == "ok":
                if not self._joined:
                    self._joined = True
                    log.info("Joined live Realtime channel %s", self.topic)
                    await self.track_presence()
                    await self._on_event("__joined__", {}, None)
            return

        if topic == self.topic and event == "presence_state" and isinstance(payload, dict):
            self._presence_keys = set(payload.keys())
            if self.has_active_viewers:
                await self._on_event("__viewer_join__", {}, None)
            return

        if topic == self.topic and event == "presence_diff" and isinstance(payload, dict):
            joins = payload.get("joins")
            leaves = payload.get("leaves")
            had_join = False
            if isinstance(leaves, dict):
                for k in leaves:
                    self._presence_keys.discard(k)
            if isinstance(joins, dict):
                for k in joins:
                    self._presence_keys.add(k)
                    if k != "plc":
                        had_join = True
            if had_join:
                self.note_viewer_activity()
                await self._on_event("__viewer_join__", {}, None)
            return

        if topic == self.topic and event == "broadcast" and isinstance(payload, dict):
            user_event = payload.get("event")
            inner = payload.get("payload")
            if not isinstance(user_event, str) or not isinstance(inner, dict):
                return

            # Public read-only liveness/snapshot request (never mutates hardware or shell)
            if user_event in ("client_ping", "client_hello"):
                self.note_viewer_activity()
                await self._on_event(user_event, inner, "viewer")
                return

            # Authenticated frames (actuator_cmd, pty_*)
            if "ticket" in inner and "mac" in inner:
                ok, role, verified_body, err = self.verifier.verify_signed_envelope(
                    user_event, inner
                )
                if not ok or verified_body is None:
                    log.warning(
                        "Rejected signed Realtime frame %s: %s", user_event, err
                    )
                    await self.broadcast(
                        "auth_error",
                        {
                            "event": user_event,
                            "reason": err or "unauthorized",
                            "plc_ts": int(time.time() * 1000),
                        },
                    )
                    # Let the agent immediately refresh live_secret from pi-ingest.
                    if err == "no_live_secret":
                        await self._on_event("__need_live_secret__", {}, None)
                    return
                self.note_viewer_activity()
                await self._on_event(user_event, verified_body, role)
                return

            # Unsigned wake nudge (used only to break poll sleep & pull RLS-verified DB state)
            if user_event == "db_wake":
                self.note_viewer_activity()
                await self._on_event("db_wake", inner, None)
