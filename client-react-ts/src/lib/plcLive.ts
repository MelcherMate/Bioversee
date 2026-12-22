import { useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  parseOfflineBufferReport,
  type OfflineBufferReport,
} from "./edgeController";
import { supabase } from "./supabase";

export type InterlockReason = "dry_tank" | "over_tmp" | "overheat" | string;

export type PlcIoAck = {
  cmdId: string | null;
  kind: "switch" | "slider";
  name: string;
  desired: boolean | number;
  actual: boolean | number;
  interlocked: boolean;
  interlockReason: InterlockReason | null;
  rttMs: number | null;
  receivedAt: number;
};

export type PlcLiveSnapshot = {
  deviceId: string;
  channelSubscribed: boolean;
  /** True after the first Realtime presence sync for this hub. */
  presenceSynced: boolean;
  plcPresent: boolean;
  online: boolean;
  liveAuthReady: boolean;
  rttMs: number | null;
  lastStateAt: number | null;
  user: string | null;
  hostname: string | null;
  model: string | null;
  lanIp: string | null;
  platform: string | null;
  agentVersion: string | null;
  ptyActive: boolean;
  sensors: Record<string, number>;
  sensorTs: Record<string, string>;
  desiredSwitches: Record<string, boolean>;
  actualSwitches: Record<string, boolean>;
  desiredSliders: Record<string, number>;
  actualSliders: Record<string, number>;
  interlocks: Record<string, InterlockReason>;
  pendingCmds: Record<string, { desired: boolean | number; sentAt: number }>;
  lastAck: PlcIoAck | null;
  offlineBuffer: OfflineBufferReport | null;
};

export type PtyReadyEvent = {
  pty_active: boolean;
  session_id: string | null;
  user: string;
  hostname: string;
  model?: string | null;
  lan_ip: string | null;
  platform: string;
  os_info: string;
  cwd: string;
  home_dir: string;
  cols: number;
  rows: number;
  scrollback: string;
  seq: number;
  plc_ts: number;
};

export type PtyOutputEvent = {
  session_id: string | null;
  seq: number;
  data: string;
  cwd?: string;
  plc_ts: number;
};

export type PtyExitEvent = {
  session_id: string | null;
  exit_code: number;
  plc_ts: number;
};

export type PtyListener = {
  onReady?: (ev: PtyReadyEvent) => void;
  onOutput?: (ev: PtyOutputEvent) => void;
  onExit?: (ev: PtyExitEvent) => void;
  onAuthError?: (reason: string) => void;
};

type LiveTicket = {
  ticket: string;
  role: string;
  sid: string;
  exp: number;
  cryptoKey: CryptoKey;
};

type LiveListener = (snap: PlcLiveSnapshot) => void;

type PlcHub = {
  id: string;
  channel: RealtimeChannel;
  snapshot: PlcLiveSnapshot;
  listeners: Set<LiveListener>;
  /** At most one interactive terminal writer — duplicate listeners double-echo keystrokes. */
  ptyListener: PtyListener | null;
  ticket: LiveTicket | null;
  ticketPromise: Promise<LiveTicket | null> | null;
  ticketUnsupportedUntil: number;
  seq: number;
  lastPtyOutKey: string | null;
  lastPtyOutAt: number;
  pingTimer: number | null;
  teardownTimer: number | null;
  destroy: () => void;
};

const hubs = new Map<string, PlcHub>();
const VIEWER_KEY = `web-${Math.random().toString(36).slice(2, 10)}`;

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

async function hmacSha256Hex(key: CryptoKey, message: string): Promise<string> {
  const data = new TextEncoder().encode(message);
  const sig = await crypto.subtle.sign("HMAC", key, data);
  return bytesToHex(sig);
}

/** Keep "online" briefly after the last plc_state/pong so short blips don't flap. */
const STATE_FRESH_MS = 8_000;

function initialSnapshot(deviceId: string): PlcLiveSnapshot {
  return {
    deviceId,
    channelSubscribed: false,
    presenceSynced: false,
    plcPresent: false,
    online: false,
    liveAuthReady: false,
    rttMs: null,
    lastStateAt: null,
    user: null,
    hostname: null,
    model: null,
    lanIp: null,
    platform: null,
    agentVersion: null,
    ptyActive: false,
    sensors: {},
    sensorTs: {},
    desiredSwitches: {},
    actualSwitches: {},
    desiredSliders: {},
    actualSliders: {},
    interlocks: {},
    pendingCmds: {},
    lastAck: null,
    offlineBuffer: null,
  };
}

async function ensureRealtimeAuth(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.access_token) {
    await supabase.realtime.setAuth(data.session.access_token);
  }
}

async function ensureTicket(hub: PlcHub): Promise<LiveTicket | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (hub.ticket && hub.ticket.exp - nowSec > 180) {
    return hub.ticket;
  }
  if (Date.now() < hub.ticketUnsupportedUntil) {
    return null;
  }
  if (hub.ticketPromise) {
    return hub.ticketPromise;
  }

  hub.ticketPromise = (async () => {
    try {
      const { data, error } = await supabase.rpc("get_device_live_ticket", {
        p_device_id: hub.id,
      });
      if (error || !data || typeof data !== "object" || Array.isArray(data)) {
        if (error && /could not find|does not exist|schema cache/i.test(error.message)) {
          // Avoid spamming RPC for 45s if supabase/changes/plc_live_realtime.sql hasn't been executed yet.
          hub.ticketUnsupportedUntil = Date.now() + 45_000;
        }
        return null;
      }
      const raw = data as Record<string, unknown>;
      const ticket = typeof raw.ticket === "string" ? raw.ticket : "";
      const clientKeyHex = typeof raw.client_key === "string" ? raw.client_key : "";
      const role = typeof raw.role === "string" ? raw.role : "viewer";
      const sid = typeof raw.sid === "string" ? raw.sid : "";
      const exp = typeof raw.exp === "number" ? raw.exp : 0;
      if (!ticket || clientKeyHex.length < 32 || !exp) {
        return null;
      }
      const keyBytes = hexToBytes(clientKeyHex);
      const cryptoKey = await crypto.subtle.importKey(
        "raw",
        keyBytes.buffer as ArrayBuffer,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const built: LiveTicket = { ticket, role, sid, exp, cryptoKey };
      hub.ticket = built;
      return built;
    } catch {
      return null;
    } finally {
      hub.ticketPromise = null;
    }
  })();

  return hub.ticketPromise;
}

function notifyHub(hub: PlcHub) {
  const now = Date.now();
  const stateFresh =
    hub.snapshot.lastStateAt != null &&
    now - hub.snapshot.lastStateAt < STATE_FRESH_MS;

  // Expire stale pending commands > 2.5s
  let pendingChanged = false;
  const cleanedPending: PlcLiveSnapshot["pendingCmds"] = {};
  for (const [k, v] of Object.entries(hub.snapshot.pendingCmds)) {
    if (now - v.sentAt < 2500) {
      cleanedPending[k] = v;
    } else {
      pendingChanged = true;
    }
  }

  hub.snapshot = {
    ...hub.snapshot,
    online: hub.snapshot.plcPresent || stateFresh,
    ...(pendingChanged ? { pendingCmds: cleanedPending } : {}),
  };

  for (const listener of hub.listeners) {
    listener(hub.snapshot);
  }
}

function syncPlcPresence(hub: PlcHub) {
  const state = hub.channel.presenceState<Record<string, unknown>>();
  const plcEntries = state.plc ?? [];
  let found = plcEntries.length > 0;
  let meta: Record<string, unknown> | null = plcEntries[0] ?? null;

  if (!found) {
    for (const list of Object.values(state)) {
      for (const entry of list) {
        if (entry && entry.role === "plc") {
          found = true;
          meta = entry;
          break;
        }
      }
      if (found) break;
    }
  }

  hub.snapshot = {
    ...hub.snapshot,
    presenceSynced: true,
    plcPresent: found,
    ...(meta
      ? {
          user:
            typeof meta.user === "string" && meta.user
              ? meta.user
              : hub.snapshot.user,
          hostname:
            typeof meta.hostname === "string" && meta.hostname
              ? meta.hostname
              : hub.snapshot.hostname,
          model:
            typeof meta.model === "string" && meta.model
              ? meta.model
              : hub.snapshot.model,
          lanIp:
            typeof meta.lan_ip === "string" && meta.lan_ip
              ? meta.lan_ip
              : hub.snapshot.lanIp,
          platform:
            typeof meta.platform === "string" && meta.platform
              ? meta.platform
              : hub.snapshot.platform,
          agentVersion:
            typeof meta.agent_version === "string" && meta.agent_version
              ? meta.agent_version
              : hub.snapshot.agentVersion,
          liveAuthReady: Boolean(meta.live_auth),
        }
      : {}),
  };
  notifyHub(hub);
}

function getOrCreateHub(deviceId: string): PlcHub {
  const id = deviceId.trim().toLowerCase();
  const existing = hubs.get(id);
  if (existing) {
    if (existing.teardownTimer != null) {
      window.clearTimeout(existing.teardownTimer);
      existing.teardownTimer = null;
    }
    return existing;
  }

  const listeners = new Set<LiveListener>();
  const channel = supabase.channel(`plc-live:${id}`, {
    config: {
      broadcast: { ack: false, self: false },
      presence: { key: VIEWER_KEY, enabled: true },
    },
  });

  const hub: PlcHub = {
    id,
    channel,
    snapshot: initialSnapshot(id),
    listeners,
    ptyListener: null,
    ticket: null,
    ticketPromise: null,
    ticketUnsupportedUntil: 0,
    seq: 0,
    lastPtyOutKey: null,
    lastPtyOutAt: 0,
    pingTimer: null,
    teardownTimer: null,
    destroy: () => {
      if (hub.pingTimer != null) {
        window.clearInterval(hub.pingTimer);
        hub.pingTimer = null;
      }
      void supabase.removeChannel(channel);
      hubs.delete(id);
    },
  };

  channel
    .on("presence", { event: "sync" }, () => syncPlcPresence(hub))
    .on("presence", { event: "join" }, () => syncPlcPresence(hub))
    .on("presence", { event: "leave" }, () => syncPlcPresence(hub))
    .on("broadcast", { event: "plc_state" }, ({ payload }) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as Record<string, unknown>;
      const sensors: Record<string, number> = { ...hub.snapshot.sensors };
      if (p.sensors && typeof p.sensors === "object") {
        for (const [k, v] of Object.entries(p.sensors as Record<string, unknown>)) {
          const num = Number(v);
          if (Number.isFinite(num)) sensors[k] = num;
        }
      }
      const sensorTs: Record<string, string> = { ...hub.snapshot.sensorTs };
      if (p.sensor_ts && typeof p.sensor_ts === "object") {
        for (const [k, v] of Object.entries(p.sensor_ts as Record<string, unknown>)) {
          if (typeof v === "string") sensorTs[k] = v;
        }
      }
      const desiredSwitches: Record<string, boolean> = {};
      if (p.desired_switches && typeof p.desired_switches === "object") {
        for (const [k, v] of Object.entries(p.desired_switches as Record<string, unknown>)) {
          desiredSwitches[k] = Boolean(v);
        }
      }
      const actualSwitches: Record<string, boolean> = {};
      if (p.actual_switches && typeof p.actual_switches === "object") {
        for (const [k, v] of Object.entries(p.actual_switches as Record<string, unknown>)) {
          actualSwitches[k] = Boolean(v);
        }
      }
      const desiredSliders: Record<string, number> = {};
      if (p.desired_sliders && typeof p.desired_sliders === "object") {
        for (const [k, v] of Object.entries(p.desired_sliders as Record<string, unknown>)) {
          const num = Number(v);
          if (Number.isFinite(num)) desiredSliders[k] = num;
        }
      }
      const actualSliders: Record<string, number> = {};
      if (p.actual_sliders && typeof p.actual_sliders === "object") {
        for (const [k, v] of Object.entries(p.actual_sliders as Record<string, unknown>)) {
          const num = Number(v);
          if (Number.isFinite(num)) actualSliders[k] = num;
        }
      }
      const interlocks: Record<string, InterlockReason> = {};
      if (p.interlocks && typeof p.interlocks === "object") {
        for (const [k, v] of Object.entries(p.interlocks as Record<string, unknown>)) {
          if (typeof v === "string" && v) interlocks[k] = v;
        }
      }

      const liveOfflineBuf = parseOfflineBufferReport(p.offline_buffer);

      hub.snapshot = {
        ...hub.snapshot,
        lastStateAt: Date.now(),
        user:
          typeof p.user === "string" && p.user
            ? p.user
            : hub.snapshot.user,
        hostname:
          typeof p.hostname === "string" && p.hostname
            ? p.hostname
            : hub.snapshot.hostname,
        model:
          typeof p.model === "string" && p.model
            ? p.model
            : hub.snapshot.model,
        lanIp:
          typeof p.lan_ip === "string" && p.lan_ip
            ? p.lan_ip
            : hub.snapshot.lanIp,
        platform:
          typeof p.platform === "string" && p.platform
            ? p.platform
            : hub.snapshot.platform,
        agentVersion:
          typeof p.agent_version === "string" && p.agent_version
            ? p.agent_version
            : hub.snapshot.agentVersion,
        ptyActive: Boolean(p.pty_active),
        sensors,
        sensorTs,
        desiredSwitches,
        actualSwitches,
        desiredSliders,
        actualSliders,
        interlocks,
        ...(liveOfflineBuf ? { offlineBuffer: liveOfflineBuf } : {}),
      };
      notifyHub(hub);
    })
    .on("broadcast", { event: "io_ack" }, ({ payload }) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as Record<string, unknown>;
      const kind = p.kind === "slider" ? "slider" : "switch";
      const name = typeof p.name === "string" ? p.name : "";
      if (!name) return;
      const clientTs = typeof p.client_ts === "number" ? p.client_ts : null;
      const rtt =
        clientTs != null && clientTs > 0
          ? Math.max(1, Math.round(Date.now() - clientTs))
          : hub.snapshot.rttMs;
      const nextPending = { ...hub.snapshot.pendingCmds };
      delete nextPending[name];

      const interlocked = Boolean(p.interlocked);
      const interlockReason =
        typeof p.interlock_reason === "string" ? p.interlock_reason : null;
      const nextInterlocks = { ...hub.snapshot.interlocks };
      if (interlocked && interlockReason) {
        nextInterlocks[name] = interlockReason;
      } else {
        delete nextInterlocks[name];
      }

      const actualSwitches = { ...hub.snapshot.actualSwitches };
      const actualSliders = { ...hub.snapshot.actualSliders };
      if (kind === "switch") {
        actualSwitches[name] = Boolean(p.actual);
      } else if (typeof p.actual === "number" && Number.isFinite(p.actual)) {
        actualSliders[name] = p.actual;
      }

      hub.snapshot = {
        ...hub.snapshot,
        lastStateAt: Date.now(),
        rttMs: rtt,
        pendingCmds: nextPending,
        interlocks: nextInterlocks,
        actualSwitches,
        actualSliders,
        lastAck: {
          cmdId: typeof p.cmd_id === "string" ? p.cmd_id : null,
          kind,
          name,
          desired:
            kind === "switch" ? Boolean(p.desired) : Number(p.desired ?? 0),
          actual: kind === "switch" ? Boolean(p.actual) : Number(p.actual ?? 0),
          interlocked,
          interlockReason,
          rttMs: rtt,
          receivedAt: Date.now(),
        },
      };
      notifyHub(hub);
    })
    .on("broadcast", { event: "plc_pong" }, ({ payload }) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as Record<string, unknown>;
      const clientTs = typeof p.client_ts === "number" ? p.client_ts : null;
      if (clientTs != null && clientTs > 0) {
        hub.snapshot = {
          ...hub.snapshot,
          lastStateAt: Date.now(),
          rttMs: Math.max(1, Math.round(Date.now() - clientTs)),
          ptyActive:
            typeof p.pty_active === "boolean"
              ? p.pty_active
              : hub.snapshot.ptyActive,
        };
        notifyHub(hub);
      }
    })
    .on("broadcast", { event: "pty_ready" }, ({ payload }) => {
      if (!payload || typeof payload !== "object") return;
      const ev = payload as PtyReadyEvent;
      hub.snapshot = {
        ...hub.snapshot,
        lastStateAt: Date.now(),
        ptyActive: Boolean(ev.pty_active),
        user: ev.user || hub.snapshot.user,
        hostname: ev.hostname || hub.snapshot.hostname,
        model: ev.model || hub.snapshot.model,
        lanIp: ev.lan_ip || hub.snapshot.lanIp,
      };
      notifyHub(hub);
      hub.ptyListener?.onReady?.(ev);
    })
    .on("broadcast", { event: "pty_output" }, ({ payload }) => {
      if (!payload || typeof payload !== "object") return;
      const ev = payload as PtyOutputEvent;
      // Drop Realtime/WS redeliveries of the same session frame.
      const key =
        ev.session_id != null && ev.seq != null
          ? `${ev.session_id}:${ev.seq}`
          : null;
      if (key && hub.lastPtyOutKey === key) return;
      if (key) {
        hub.lastPtyOutKey = key;
        hub.lastPtyOutAt = Date.now();
      }
      hub.ptyListener?.onOutput?.(ev);
    })
    .on("broadcast", { event: "pty_exit" }, ({ payload }) => {
      if (!payload || typeof payload !== "object") return;
      const ev = payload as PtyExitEvent;
      hub.snapshot = { ...hub.snapshot, ptyActive: false };
      notifyHub(hub);
      hub.ptyListener?.onExit?.(ev);
    })
    .on("broadcast", { event: "auth_error" }, ({ payload }) => {
      if (!payload || typeof payload !== "object") return;
      const reason = String((payload as Record<string, unknown>).reason ?? "unauthorized");
      if (reason === "ticket_expired" || reason === "bad_ticket_sig" || reason === "replayed_seq") {
        hub.ticket = null;
      }
      hub.ptyListener?.onAuthError?.(reason);
    });

  const sendPing = () => {
    // Expire stateFresh after power loss even if presence already left.
    if (
      hub.snapshot.online &&
      !hub.snapshot.plcPresent &&
      hub.snapshot.lastStateAt != null
    ) {
      notifyHub(hub);
    }
    if (!hub.snapshot.channelSubscribed) return;
    void channel.send({
      type: "broadcast",
      event: "client_ping",
      payload: {
        client_ts: Date.now(),
        ping_id: Math.random().toString(36).slice(2, 8),
      },
    });
  };

  void ensureRealtimeAuth().then(() => {
    void ensureTicket(hub);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        hub.snapshot = { ...hub.snapshot, channelSubscribed: true };
        void channel.track({
          role: "viewer",
          online_at: new Date().toISOString(),
        });
        void channel.send({
          type: "broadcast",
          event: "client_hello",
          payload: { client_ts: Date.now() },
        });
        sendPing();
        notifyHub(hub);
      } else if (
        status === "CLOSED" ||
        status === "CHANNEL_ERROR" ||
        status === "TIMED_OUT"
      ) {
        hub.snapshot = {
          ...hub.snapshot,
          channelSubscribed: false,
          presenceSynced: false,
          plcPresent: false,
        };
        notifyHub(hub);
      }
    });
  });

  hub.pingTimer = window.setInterval(sendPing, 3000);
  hubs.set(id, hub);
  return hub;
}

function scheduleMaybeDestroy(hub: PlcHub) {
  if (hub.listeners.size > 0 || hub.ptyListener) return;
  if (hub.teardownTimer != null) window.clearTimeout(hub.teardownTimer);
  // Grace window keeps the WebSocket open across StrictMode double-mounts & tab switches.
  hub.teardownTimer = window.setTimeout(() => {
    hub.teardownTimer = null;
    if (hub.listeners.size === 0 && !hub.ptyListener) {
      hub.destroy();
    }
  }, 1800);
}

export function subscribePlcLive(
  deviceId: string,
  listener: LiveListener,
): () => void {
  if (!deviceId) return () => undefined;
  const hub = getOrCreateHub(deviceId);
  hub.listeners.add(listener);
  listener(hub.snapshot);
  return () => {
    hub.listeners.delete(listener);
    scheduleMaybeDestroy(hub);
  };
}

export function usePlcLive(deviceId: string | null | undefined): PlcLiveSnapshot | null {
  const [snap, setSnap] = useState<PlcLiveSnapshot | null>(() =>
    deviceId ? getOrCreateHub(deviceId).snapshot : null,
  );

  useEffect(() => {
    if (!deviceId) {
      setSnap(null);
      return;
    }
    return subscribePlcLive(deviceId, setSnap);
  }, [deviceId]);

  return snap;
}

async function sendSignedBroadcast(
  hub: PlcHub,
  event: string,
  body: Record<string, unknown>,
): Promise<boolean> {
  if (!hub.snapshot.channelSubscribed) return false;
  const ticket = await ensureTicket(hub);
  if (!ticket) return false;

  hub.seq += 1;
  const seq = hub.seq;
  const ts = Date.now();
  const raw = JSON.stringify(body);
  const mac = await hmacSha256Hex(
    ticket.cryptoKey,
    `${ticket.ticket}|${ts}|${seq}|${event}|${raw}`,
  );

  const res = await hub.channel.send({
    type: "broadcast",
    event,
    payload: {
      ticket: ticket.ticket,
      ts,
      seq,
      raw,
      mac,
    },
  });
  return res === "ok";
}

export async function nudgePlcDbWake(deviceId: string): Promise<void> {
  if (!deviceId) return;
  const hub = getOrCreateHub(deviceId);
  if (!hub.snapshot.channelSubscribed) return;
  await hub.channel.send({
    type: "broadcast",
    event: "db_wake",
    payload: { client_ts: Date.now() },
  });
}

export async function sendLiveActuatorCommand(
  deviceId: string,
  cmd: {
    kind: "switch" | "slider";
    name: string;
    state: boolean | number;
  },
): Promise<boolean> {
  if (!deviceId) return false;
  const hub = getOrCreateHub(deviceId);
  const sentAt = Date.now();
  const cmdId = `io-${sentAt}-${Math.random().toString(36).slice(2, 7)}`;

  hub.snapshot = {
    ...hub.snapshot,
    pendingCmds: {
      ...hub.snapshot.pendingCmds,
      [cmd.name]: { desired: cmd.state, sentAt },
    },
  };
  notifyHub(hub);

  const sentSigned = await sendSignedBroadcast(hub, "actuator_cmd", {
    kind: cmd.kind,
    name: cmd.name,
    state: cmd.state,
    cmd_id: cmdId,
    client_ts: sentAt,
  });

  if (!sentSigned && hub.snapshot.channelSubscribed) {
    // Fallback: immediately break the PLC's poll sleep so it pulls the RLS-verified DB write.
    void nudgePlcDbWake(deviceId);
  }
  return sentSigned;
}

export function subscribePlcPty(
  deviceId: string,
  listener: PtyListener,
): () => void {
  if (!deviceId) return () => undefined;
  const hub = getOrCreateHub(deviceId);
  // Replace any previous terminal writer (StrictMode / HMR must not stack listeners).
  hub.ptyListener = listener;
  return () => {
    if (hub.ptyListener === listener) {
      hub.ptyListener = null;
    }
    scheduleMaybeDestroy(hub);
  };
}

/** Drop cached live ticket so the next shell/IO attempt can remint after SQL deploy. */
export function resetPlcLiveAuth(deviceId: string): void {
  if (!deviceId) return;
  const hub = hubs.get(deviceId.trim().toLowerCase());
  if (!hub) return;
  hub.ticket = null;
  hub.ticketPromise = null;
  hub.ticketUnsupportedUntil = 0;
  hub.seq = 0;
}

export async function sendPtyOpen(
  deviceId: string,
  opts: { cols: number; rows: number; reset?: boolean },
): Promise<boolean> {
  const hub = getOrCreateHub(deviceId);
  return sendSignedBroadcast(hub, "pty_open", {
    cols: opts.cols,
    rows: opts.rows,
    reset: Boolean(opts.reset),
  });
}

export async function sendPtyInput(
  deviceId: string,
  data: string,
): Promise<boolean> {
  if (!data) return true;
  const hub = getOrCreateHub(deviceId);
  return sendSignedBroadcast(hub, "pty_input", { data });
}

export async function sendPtyResize(
  deviceId: string,
  cols: number,
  rows: number,
): Promise<boolean> {
  const hub = getOrCreateHub(deviceId);
  return sendSignedBroadcast(hub, "pty_resize", { cols, rows });
}

export async function sendPtySignal(
  deviceId: string,
  sig: "SIGINT" | "SIGTERM" | "SIGHUP" = "SIGINT",
): Promise<boolean> {
  const hub = getOrCreateHub(deviceId);
  return sendSignedBroadcast(hub, "pty_signal", { sig });
}

export async function sendPtyClose(deviceId: string): Promise<boolean> {
  const hub = getOrCreateHub(deviceId);
  return sendSignedBroadcast(hub, "pty_close", {});
}

export function formatInterlockLabel(reason: InterlockReason | undefined): string | null {
  if (!reason) return null;
  if (reason === "dry_tank") return "INTERLOCK · LOW LEVEL";
  if (reason === "over_tmp") return "INTERLOCK · MAX TMP";
  if (reason === "overheat") return "INTERLOCK · OVERHEAT";
  return `INTERLOCK · ${reason.toUpperCase()}`;
}

export async function mintHeadlessPairingKey(
  deviceId: string,
  label = "Headless PLC",
): Promise<{ api_key: string; credential_id: string; device_id: string; label: string }> {
  // Prefer direct Postgres SECURITY DEFINER RPC (works even if mint-device-key Edge Fn isn't deployed).
  const { data, error } = await supabase.rpc("mint_device_credential", {
    p_device_id: deviceId,
    p_label: label,
  });
  if (!error && data && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    if (typeof obj.api_key === "string" && obj.api_key.startsWith("bvpi_")) {
      return {
        api_key: obj.api_key,
        credential_id: String(obj.credential_id ?? ""),
        device_id: String(obj.device_id ?? deviceId),
        label: String(obj.label ?? label),
      };
    }
  }

  // Fallback to mint-device-key Edge Function
  const fnRes = await supabase.functions.invoke("mint-device-key", {
    body: { device_id: deviceId, label },
  });
  if (fnRes.error) {
    throw new Error(error?.message || fnRes.error.message || "Could not mint pairing key");
  }
  const body = fnRes.data as Record<string, unknown> | null;
  if (!body || typeof body.api_key !== "string") {
    throw new Error("Unexpected mint-device-key response");
  }
  return {
    api_key: body.api_key,
    credential_id: String(body.credential_id ?? ""),
    device_id: String(body.device_id ?? deviceId),
    label: String(body.label ?? label),
  };
}
