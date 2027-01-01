import { supabase } from "./supabase";

export type ActuatorKind = "switch" | "slider";

export type ActuatorChange = {
  kind: ActuatorKind;
  name: string;
  state: boolean | number;
  userId: string | null;
  /** True when emitted synchronously by this browser tab on local write. */
  localOptimistic?: boolean;
};

type ActuatorRow = {
  name?: string;
  state?: boolean | number | string;
  user_id?: string | null;
};

type Listener = (change?: ActuatorChange) => void;

type DeviceHub = {
  listeners: Set<Listener>;
  unsubscribeChannel: () => void;
};

type LocalActuatorGuard = {
  interacting: number;
  pendingWrites: number;
  settleUntil: number;
  writeSeq: number;
  lastValue: boolean | number | undefined;
  lastUserId: string | null;
};

const SETTLE_WHILE_IN_FLIGHT_MS = 4000;
const SETTLE_AFTER_COMMIT_MS = 2500;

const hubs = new Map<string, DeviceHub>();
const guards = new Map<string, LocalActuatorGuard>();

function guardKey(deviceId: string, kind: ActuatorKind, name: string): string {
  return `${deviceId.toLowerCase()}::${kind}::${name}`;
}

function getOrCreateGuard(
  deviceId: string,
  kind: ActuatorKind,
  name: string
): LocalActuatorGuard {
  const key = guardKey(deviceId, kind, name);
  let g = guards.get(key);
  if (!g) {
    g = {
      interacting: 0,
      pendingWrites: 0,
      settleUntil: 0,
      writeSeq: 0,
      lastValue: undefined,
      lastUserId: null,
    };
    guards.set(key, g);
  }
  return g;
}

/**
 * Mark an actuator as actively manipulated by the user (e.g. pointer drag or
 * wheel burst on a Knob/Slider) so background polls & delayed echoes never
 * snap the value back mid-gesture.
 */
export function beginActuatorInteraction(
  deviceId: string,
  kind: ActuatorKind,
  name: string
): void {
  if (!deviceId) return;
  const g = getOrCreateGuard(deviceId, kind, name);
  g.interacting += 1;
  g.writeSeq += 1;
}

export function endActuatorInteraction(
  deviceId: string,
  kind: ActuatorKind,
  name: string
): void {
  if (!deviceId) return;
  const g = guards.get(guardKey(deviceId, kind, name));
  if (!g) return;
  g.interacting = Math.max(0, g.interacting - 1);
  if (g.interacting === 0 && g.pendingWrites === 0) {
    g.settleUntil = Math.max(g.settleUntil, Date.now() + 600);
  }
}

/**
 * Register an outgoing local DB write and broadcast the optimistic value
 * immediately to in-tab subscribers so parent controllers and child controls
 * never diverge.
 */
export function beginActuatorLocalWrite(
  deviceId: string,
  kind: ActuatorKind,
  name: string,
  state: boolean | number,
  userId: string | null
): () => void {
  if (!deviceId) return () => {};
  const g = getOrCreateGuard(deviceId, kind, name);
  g.pendingWrites += 1;
  g.writeSeq += 1;
  g.lastValue = state;
  g.lastUserId = userId ? userId.toLowerCase() : null;
  g.settleUntil = Math.max(g.settleUntil, Date.now() + SETTLE_WHILE_IN_FLIGHT_MS);

  const hub = hubs.get(deviceId.toLowerCase());
  if (hub) {
    const optimistic: ActuatorChange = {
      kind,
      name,
      state,
      userId,
      localOptimistic: true,
    };
    for (const listener of hub.listeners) listener(optimistic);
  }

  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    g.pendingWrites = Math.max(0, g.pendingWrites - 1);
    g.settleUntil = Math.max(g.settleUntil, Date.now() + SETTLE_AFTER_COMMIT_MS);
  };
}

/** Monotonic counter incremented whenever this tab touches or writes the actuator. */
export function getActuatorWriteSeq(
  deviceId: string,
  kind: ActuatorKind,
  name: string
): number {
  return guards.get(guardKey(deviceId, kind, name))?.writeSeq ?? 0;
}

/** True while this tab is actively turning, writing, or settling an actuator. */
export function isActuatorBusyLocally(
  deviceId: string,
  kind: ActuatorKind,
  name: string
): boolean {
  const g = guards.get(guardKey(deviceId, kind, name));
  if (!g) return false;
  return (
    g.interacting > 0 ||
    g.pendingWrites > 0 ||
    Date.now() < g.settleUntil
  );
}

function shouldDropRealtimeEcho(
  deviceId: string,
  change: ActuatorChange
): boolean {
  const g = guards.get(guardKey(deviceId, change.kind, change.name));
  if (!g) return false;
  if (g.interacting > 0 || g.pendingWrites > 0) {
    return true;
  }
  if (Date.now() < g.settleUntil) {
    const incomingUser = change.userId ? change.userId.toLowerCase() : null;
    const sameUser =
      incomingUser != null &&
      g.lastUserId != null &&
      incomingUser === g.lastUserId;
    if (sameUser || change.state === g.lastValue) {
      return true;
    }
    // Genuine write from a different user/controller — let it through immediately.
    g.settleUntil = 0;
  }
  return false;
}

function parseSwitchState(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  if (typeof raw === "string") {
    const v = raw.trim().toLowerCase();
    if (v === "true" || v === "t" || v === "1") return true;
    if (v === "false" || v === "f" || v === "0") return false;
  }
  return Boolean(raw);
}

function parseRow(
  kind: ActuatorChange["kind"],
  row: ActuatorRow | undefined
): ActuatorChange | undefined {
  if (!row?.name) return undefined;
  const raw = row.state;
  if (raw === undefined || raw === null) return undefined;
  const state = kind === "switch" ? parseSwitchState(raw) : Number(raw);
  if (kind === "slider" && !Number.isFinite(state as number)) return undefined;
  return {
    kind,
    name: String(row.name),
    state,
    userId: row.user_id ?? null,
  };
}

async function ensureRealtimeAuth() {
  const { data } = await supabase.auth.getSession();
  if (data.session?.access_token) {
    await supabase.realtime.setAuth(data.session.access_token);
  }
}

function ensureHub(deviceId: string): DeviceHub {
  const id = deviceId.toLowerCase();
  const existing = hubs.get(id);
  if (existing) return existing;

  const listeners = new Set<Listener>();

  const notify = (change?: ActuatorChange) => {
    for (const listener of listeners) listener(change);
  };

  const channel = supabase
    .channel(`actuators-sync:${id}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "actuator_switches",
        filter: `device_id=eq.${id}`,
      },
      (payload) => {
        const row = (payload.new ?? payload.old) as ActuatorRow | undefined;
        const parsed = parseRow("switch", row);
        if (!parsed || shouldDropRealtimeEcho(id, parsed)) return;
        notify(parsed);
      }
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "actuator_sliders",
        filter: `device_id=eq.${id}`,
      },
      (payload) => {
        const row = (payload.new ?? payload.old) as ActuatorRow | undefined;
        const parsed = parseRow("slider", row);
        if (!parsed || shouldDropRealtimeEcho(id, parsed)) return;
        notify(parsed);
      }
    );

  void ensureRealtimeAuth().then(() => {
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") return;
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.warn("[actuators] realtime status:", status);
      }
    });
  });

  // Backup if Realtime JWT/RLS drops events (common after cold session restore).
  const interval = window.setInterval(() => notify(), 2500);

  const onVisible = () => {
    if (document.visibilityState === "visible") notify();
  };
  document.addEventListener("visibilitychange", onVisible);

  const hub: DeviceHub = {
    listeners,
    unsubscribeChannel: () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    },
  };
  hubs.set(id, hub);
  return hub;
}

/**
 * Live sync for one device's switches + sliders.
 * Shared per deviceId so multiple controls reuse one Realtime channel.
 */
export function subscribeDeviceActuators(
  deviceId: string,
  onChange: Listener
): () => void {
  const id = deviceId.toLowerCase();
  const hub = ensureHub(id);
  hub.listeners.add(onChange);

  return () => {
    hub.listeners.delete(onChange);
    if (hub.listeners.size === 0) {
      hub.unsubscribeChannel();
      hubs.delete(id);
    }
  };
}
