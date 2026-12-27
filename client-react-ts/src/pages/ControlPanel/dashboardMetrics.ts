import {
  litersFromM3,
  parseBioreactorConfig,
} from "../../lib/bioreactorGeometry";
import type { AccessibleDevice, DeviceCardSnapshot } from "../../lib/devices";
import {
  CONTROLLER_PLATFORM_BY_ID,
  DEFAULT_OFFLINE_POLICY,
  parseControllerConfig,
  parseDeviceOfflineBuffer,
  parsePiHostInfo,
  parsePiWiring,
  parseTerminalState,
  type ControllerOfflinePolicy,
  type ControllerPlatformMeta,
  type DeviceCredentialSummary,
  type EdgeControllerConfig,
  type OfflineBufferReport,
  type PiWiringEntry,
} from "../../lib/edgeController";
import { MEMBRANE_ARCHITECTURE_PRESETS, parseMembraneReactorConfig } from "../../lib/membraneReactorConfig";
import {
  fittingDisplayNameKey,
  isInlineFittingDevice,
  parsePipeFittingConfig,
} from "../../lib/pipeFittings";
import { formatReducerCallout } from "../../lib/pipeStandards";
import type { PlantConnection } from "../../lib/plantGraph";
import { parsePlantTag } from "../../lib/plantTags";
import { readDevicePlan } from "../../lib/plantWiringCloud";
import type { PlcLiveSnapshot } from "../../lib/plcLive";
import type { PlantControllerIds } from "../../lib/plcTags";
import type { CloudPlan } from "../../lib/plcWiringPlan";
import type { PlantAlarm } from "../../lib/alarms";
import {
  ALARM_RULES,
  channelOfAlarmKind,
  checkSignal,
  severityRank,
  type AlarmRule,
  type ProcessAlarmKind,
} from "../../../../supabase/functions/_shared/alarmRules.ts";

/** Fallback when live presence isn't synced yet — keep short so cards don't linger Online. */
export const ONLINE_MS = 45 * 1000;
export const STALE_MS = 3 * 60 * 1000;

export type ControllerHeartbeatState = "online" | "stale" | "offline" | "unbound";

export type ConnectedControllerDevice = {
  id: string;
  tag: string | null;
  name: string;
  isProcessUnit: boolean;
};

export type PlantControllerRow = {
  device: AccessibleDevice;
  cfg: EdgeControllerConfig;
  platform: ControllerPlatformMeta;
  wiring: PiWiringEntry[];
  creds: DeviceCredentialSummary[];
  sentPlan: CloudPlan | null;
  live: PlcLiveSnapshot | undefined;
  latestMs: number | null;
  heartbeat: ControllerHeartbeatState;
  online: boolean;
  bound: boolean;
  hasController: boolean;
  host: string | null;
  lanIp: string | null;
  rttMs: number | null;
  plcId: string | null;
  plcIdAssigned: boolean;
  offlinePolicy: ControllerOfflinePolicy;
  offlineBuffer: OfflineBufferReport | null;
  connectedDevices: ConnectedControllerDevice[];
};

export type ProcessAlert = {
  id: string;
  deviceId: string;
  tag: string;
  severity: "warn" | "danger";
  kind: ProcessAlarmKind;
  /** Sensor stream the reading came in on ("ph", "ph_p3"). */
  signal: string;
  valueLabel: string;
};

/**
 * How serious a diagnostic is, from "act now" to "for information":
 * - danger: a hard limit is crossed or a safety interlock tripped.
 * - warning: the plant needs action soon (PLC offline, PLC service failed).
 * - caution: a reading left its normal band or the PLC is answering late.
 * - notice: nothing is wrong with the process (no PLC yet, plan paused).
 */
export type PlantDiagnosticSeverity = "danger" | "warning" | "caution" | "notice";

/** All levels, most serious first (list order and the tile colour). */
export const DIAGNOSTIC_LEVELS: readonly PlantDiagnosticSeverity[] = [
  "danger",
  "warning",
  "caution",
  "notice",
];

export type PlantDiagnosticTarget =
  | "controllers"
  | "blueprint"
  | "wiring"
  | "service";

export type PlantDiagnosticKind =
  | ProcessAlert["kind"]
  | "plc_offline"
  | "plc_stale"
  | "plc_service_error"
  | "plc_interlock"
  | "plc_plan_paused"
  | "plc_unbound";

export type PlantDiagnostic = {
  id: string;
  deviceId: string;
  tag: string;
  severity: PlantDiagnosticSeverity;
  kind: PlantDiagnosticKind;
  valueLabel: string;
  target: PlantDiagnosticTarget;
  /** Raised by the server: can be acknowledged, and was sent out. */
  alarm?: {
    id: string;
    ackedAt: string | null;
    ackedByName: string | null;
    canAck: boolean;
  };
};

export type FlowLineSummary = {
  id: string;
  sourceDeviceId: string;
  targetDeviceId: string;
  sourceTag: string;
  targetTag: string;
  sourceHandle: string;
  targetHandle: string;
  specLabel: string;
};

export function normalizeChannelName(name: string): string {
  const n = name.trim().toLowerCase();
  if (n === "p_h" || n === "ph") return "ph";
  if (n.includes("temp")) return "temperature";
  if (n === "water_level" || n.includes("level") || n.includes("percent")) {
    return "water_level";
  }
  if (n === "tmp" || n.includes("transmembrane")) return "tmp";
  if (n === "uvirradiance" || n === "uv_irradiance" || n === "uv") {
    return "uvIrradiance";
  }
  if (n.includes("turb")) return "turbidity";
  if (n.includes("press")) return "pressure";
  return n;
}

export function extractMetricMap(
  snapshot: DeviceCardSnapshot | undefined
): Map<string, { value: number; created_at: string }> {
  const map = new Map<string, { value: number; created_at: string }>();
  if (!snapshot) return map;
  for (const m of snapshot.metrics) {
    const key = normalizeChannelName(m.name);
    if (!Number.isFinite(m.value)) continue;
    const prev = map.get(key);
    if (!prev || Date.parse(m.created_at) >= Date.parse(prev.created_at)) {
      map.set(key, { value: m.value, created_at: m.created_at });
    }
  }
  return map;
}

export function snapshotLatestMs(
  snapshot: DeviceCardSnapshot | undefined
): number | null {
  if (!snapshot) return null;
  const times = [
    snapshot.updated_at,
    ...snapshot.metrics.map((m) => m.created_at),
  ]
    .map((ts) => Date.parse(ts))
    .filter((n) => Number.isFinite(n));
  if (times.length === 0) return null;
  return Math.max(...times);
}

export function isSnapshotLive(
  snapshot: DeviceCardSnapshot | undefined
): boolean {
  const latest = snapshotLatestMs(snapshot);
  if (latest == null) return false;
  return Date.now() - latest < ONLINE_MS;
}

export function formatSnapshotAge(
  snapshot: DeviceCardSnapshot | undefined
): string {
  const latest = snapshotLatestMs(snapshot);
  if (latest == null) return "—";
  const diffSec = Math.max(0, Math.round((Date.now() - latest) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h`;
  return `${Math.round(diffHr / 24)}d`;
}

export function deviceDisplayTag(device: AccessibleDevice): string {
  const tag = parsePlantTag(device.config);
  return tag?.full || device.name;
}

export function deviceCapacityL(device: AccessibleDevice): number | null {
  if (device.type === "bioreactor") {
    const cfg = parseBioreactorConfig(device.config);
    return cfg.volume_m3 != null ? litersFromM3(cfg.volume_m3) : 1000;
  }
  if (device.type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(device.config);
    return cfg.volume_m3 != null ? litersFromM3(cfg.volume_m3) : 2.5;
  }
  return null;
}

export function devicePipeSpecLabel(device: AccessibleDevice): string {
  if (device.type === "bioreactor") {
    const cfg = parseBioreactorConfig(device.config);
    const std = cfg.piping.standard ?? "DIN";
    return `${std} · ${cfg.piping.inletSize ?? "DN15"} / ${cfg.piping.outletSize ?? "DN50"}`;
  }
  if (device.type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(device.config);
    const std = cfg.piping.standard ?? "LAB";
    const hasMem =
      MEMBRANE_ARCHITECTURE_PRESETS[cfg.architecture].hasInternalMembrane;
    const perm = hasMem && cfg.piping.permeateSize ? ` / ${cfg.piping.permeateSize}` : "";
    return `${std} · ${cfg.piping.inletSize ?? "8 mm"} / ${cfg.piping.outletSize ?? "12 mm"}${perm}`;
  }
  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    if (cfg.kind === "reducer") {
      return `${cfg.standard} · ${formatReducerCallout(cfg)}`;
    }
    return fittingDisplayNameKey(cfg);
  }
  return "";
}

/** Newest reading of each sensor stream in a snapshot. */
function latestPerStream(
  snapshot: DeviceCardSnapshot | undefined
): Map<string, number> {
  const latest = new Map<string, { value: number; at: number }>();
  for (const m of snapshot?.metrics ?? []) {
    if (!Number.isFinite(m.value)) continue;
    const at = Date.parse(m.created_at);
    const prev = latest.get(m.name);
    if (!prev || at >= prev.at) latest.set(m.name, { value: m.value, at });
  }
  return new Map([...latest].map(([name, { value }]) => [name, value]));
}

const RULE_ORDER = new Map<string, number>(
  ALARM_RULES.map((rule, i) => [rule.kind, i])
);

/**
 * Limit checks of a unit's newest readings, with the same limits the server
 * alarms use (supabase/functions/_shared/alarmRules.ts).
 */
export function evaluateUnitAlerts(
  device: AccessibleDevice,
  snapshot: DeviceCardSnapshot | undefined,
  alarmRules: readonly AlarmRule[] = ALARM_RULES,
): ProcessAlert[] {
  const tag = deviceDisplayTag(device);
  const alerts: ProcessAlert[] = [];
  for (const [name, value] of latestPerStream(snapshot)) {
    const raising = checkSignal(name, value, alarmRules).filter((c) => c.raise);
    if (raising.length === 0) continue;
    // When both Low/High (caution) and High-High (danger) are exceeded on the
    // same sensor stream, surface the High-High alert so the unit shows one
    // clear severity per stream.
    raising.sort(
      (a, b) => severityRank(b.severity) - severityRank(a.severity),
    );
    const top = raising[0]!;
    alerts.push({
      id: `${device.id}-${top.kind}-${name}`,
      deviceId: device.id,
      tag,
      severity: top.severity === "danger" ? "danger" : "warn",
      kind: top.kind,
      signal: name,
      valueLabel: top.valueLabel,
    });
  }
  return alerts.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "danger" ? -1 : 1) ||
      (RULE_ORDER.get(a.kind) ?? 0) - (RULE_ORDER.get(b.kind) ?? 0) ||
      a.signal.localeCompare(b.signal)
  );
}

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

function describeConnectedDevice(device: AccessibleDevice): ConnectedControllerDevice {
  const tag = parsePlantTag(device.config);
  return {
    id: device.id,
    tag: tag?.full || null,
    name: tag?.service || device.name,
    isProcessUnit: !isInlineFittingDevice(device),
  };
}

export function resolvePlantUnitControllers(params: {
  processDevices: AccessibleDevice[];
  allDevices: AccessibleDevice[];
  snapshots: DeviceCardSnapshot[];
  credentials: DeviceCredentialSummary[];
  controllerIds: PlantControllerIds;
  liveByDevice: Record<string, PlcLiveSnapshot>;
}): PlantControllerRow[] {
  const {
    processDevices,
    allDevices,
    snapshots,
    credentials,
    controllerIds,
    liveByDevice,
  } = params;

  const snapById = new Map(snapshots.map((s) => [s.id, s]));
  const allById = new Map(allDevices.map((d) => [d.id, d]));
  const credsByDevice = new Map<string, DeviceCredentialSummary[]>();
  for (const c of credentials) {
    const list = credsByDevice.get(c.device_id) ?? [];
    list.push(c);
    credsByDevice.set(c.device_id, list);
  }

  return processDevices.map((device) => {
    const cfg = parseControllerConfig(device.config);
    const platform = CONTROLLER_PLATFORM_BY_ID[cfg.platform];
    const wiring = parsePiWiring(device.config);
    const creds = credsByDevice.get(device.id) ?? [];
    const termState = parseTerminalState(device.config);
    const piHost = parsePiHostInfo(device.config);
    const sentPlan = readDevicePlan(device.config);
    const live = liveByDevice[device.id];

    const bound =
      creds.length > 0 ||
      wiring.length > 0 ||
      Boolean(cfg.host) ||
      Boolean(piHost.hostname);

    const hasExplicitControllerObj =
      "controller" in device.config &&
      Boolean(device.config.controller) &&
      typeof device.config.controller === "object";

    const hasController =
      bound ||
      Boolean(cfg.unit_id) ||
      Boolean(sentPlan) ||
      hasExplicitControllerObj;

    const credTimes = creds
      .map((c) => (c.last_used_at ? Date.parse(c.last_used_at) : NaN))
      .filter((n) => Number.isFinite(n));
    const snapMs = snapshotLatestMs(snapById.get(device.id));
    const liveMs = live?.lastStateAt ?? null;
    const latestMs =
      credTimes.length > 0 || snapMs != null || liveMs != null
        ? Math.max(
            ...credTimes,
            ...(snapMs != null ? [snapMs] : []),
            ...(liveMs != null ? [liveMs] : []),
          )
        : null;

    let heartbeat: ControllerHeartbeatState = "unbound";
    if (hasController) {
      if (live?.channelSubscribed && live.presenceSynced) {
        heartbeat = live.online ? "online" : "offline";
      } else if (live?.online) {
        heartbeat = "online";
      } else if (latestMs != null) {
        const ageMs = Date.now() - latestMs;
        if (ageMs < ONLINE_MS) heartbeat = "online";
        else if (ageMs < STALE_MS) heartbeat = "stale";
        else heartbeat = "offline";
      } else {
        heartbeat = "offline";
      }
    }

    const online = heartbeat === "online";
    const host =
      live?.hostname ||
      termState?.hostname ||
      piHost.hostname ||
      cfg.host ||
      creds[0]?.label ||
      null;
    const hostIpFallback =
      cfg.host && IPV4_RE.test(cfg.host.trim()) ? cfg.host.trim() : null;
    const lanIp =
      live?.lanIp ||
      termState?.lan_ip ||
      piHost.lan_ip ||
      cfg.lan_ip ||
      hostIpFallback ||
      null;
    const rttMs = live?.online ? live.rttMs : null;

    const shownId = controllerIds.byDevice.get(device.id);
    const plcId = shownId?.id ?? cfg.unit_id ?? null;
    const plcIdAssigned = shownId ? shownId.assigned : Boolean(cfg.unit_id);

    const seenIds = new Set<string>([device.id]);
    const anchorEntry = describeConnectedDevice(device);
    const extraProcess: ConnectedControllerDevice[] = [];
    const extraInline: ConnectedControllerDevice[] = [];

    if (sentPlan) {
      for (const planRow of sentPlan.rows) {
        if (!planRow.device_id || seenIds.has(planRow.device_id)) continue;
        seenIds.add(planRow.device_id);
        const target = allById.get(planRow.device_id);
        if (target) {
          const entry = describeConnectedDevice(target);
          if (entry.isProcessUnit) extraProcess.push(entry);
          else extraInline.push(entry);
        } else if (planRow.tag) {
          extraProcess.push({
            id: planRow.device_id,
            tag: planRow.tag,
            name: planRow.tag,
            isProcessUnit: true,
          });
        }
      }
    }

    const offlinePolicy = cfg.offline ?? DEFAULT_OFFLINE_POLICY;
    const offlineBuffer =
      live?.offlineBuffer ?? parseDeviceOfflineBuffer(device.config);

    return {
      device,
      cfg,
      platform,
      wiring,
      creds,
      sentPlan,
      live,
      latestMs,
      heartbeat,
      online,
      bound,
      hasController,
      host,
      lanIp,
      rttMs,
      plcId,
      plcIdAssigned,
      offlinePolicy,
      offlineBuffer,
      connectedDevices: [anchorEntry, ...extraProcess, ...extraInline],
    };
  });
}

export function isProcessUnitOnline(
  deviceId: string,
  snapById: Map<string, DeviceCardSnapshot>,
  unitControllers: PlantControllerRow[],
): boolean {
  const own = unitControllers.find((r) => r.device.id === deviceId);
  if (own?.hasController) {
    return own.online;
  }
  const activePlanHost = unitControllers.find(
    (r) =>
      r.hasController &&
      r.sentPlan?.active &&
      r.sentPlan.rows.some((row) => row.device_id === deviceId),
  );
  if (activePlanHost) {
    return activePlanHost.online;
  }
  return isSnapshotLive(snapById.get(deviceId));
}

/**
 * `serverAlarms`: open alarms raised by the server (null while the alarm SQL
 * isn't installed). Units fed by a PLC then show those, with their ACK state;
 * units without one keep the local check, which sends nothing.
 */
export function evaluatePlantDiagnostics(
  unitControllers: PlantControllerRow[],
  snapById: Map<string, DeviceCardSnapshot>,
  serverAlarms: PlantAlarm[] | null = null,
  alarmRules: readonly AlarmRule[] = ALARM_RULES,
): PlantDiagnostic[] {
  const diagnostics: PlantDiagnostic[] = [];
  const coveredByPlan = new Set<string>();
  const serverOffline = new Set(
    (serverAlarms ?? [])
      .filter((a) => a.kind === "plc_offline")
      .map((a) => a.deviceId)
  );

  for (const row of unitControllers) {
    if (!row.hasController || !row.sentPlan) continue;
    coveredByPlan.add(row.device.id);
    for (const planRow of row.sentPlan.rows) {
      if (planRow.device_id) coveredByPlan.add(planRow.device_id);
    }
  }

  for (const row of unitControllers) {
    const unitTag = deviceDisplayTag(row.device);
    const plcTag = row.plcId || unitTag;

    if (row.hasController) {
      if (serverOffline.has(row.device.id)) {
        // Shown from the server alarm below (with its ACK state).
      } else if (row.heartbeat === "offline") {
        diagnostics.push({
          id: `${row.device.id}-plc-offline`,
          deviceId: row.device.id,
          tag: plcTag,
          severity: "warning",
          kind: "plc_offline",
          valueLabel: unitTag,
          target: "controllers",
        });
      } else if (row.heartbeat === "stale") {
        diagnostics.push({
          id: `${row.device.id}-plc-stale`,
          deviceId: row.device.id,
          tag: plcTag,
          severity: "caution",
          kind: "plc_stale",
          valueLabel: unitTag,
          target: "controllers",
        });
      }

      if (row.cfg.service?.apply_error) {
        diagnostics.push({
          id: `${row.device.id}-plc-svc-err`,
          deviceId: row.device.id,
          tag: plcTag,
          severity: "warning",
          kind: "plc_service_error",
          valueLabel: row.cfg.service.unit || ".service",
          target: "service",
        });
      }

      if (row.online && row.sentPlan && !row.sentPlan.active) {
        diagnostics.push({
          id: `${row.device.id}-plc-plan-paused`,
          deviceId: row.device.id,
          tag: plcTag,
          severity: "notice",
          kind: "plc_plan_paused",
          valueLabel: row.sentPlan.setup_name || unitTag,
          target: "wiring",
        });
      }

      if (
        row.online &&
        row.live &&
        Object.keys(row.live.interlocks).length > 0
      ) {
        const reasons = Array.from(
          new Set(Object.values(row.live.interlocks)),
        ).join(", ");
        diagnostics.push({
          id: `${row.device.id}-plc-interlock`,
          deviceId: row.device.id,
          tag: unitTag,
          severity: "danger",
          kind: "plc_interlock",
          valueLabel: reasons,
          target: "blueprint",
        });
      }
    } else if (!coveredByPlan.has(row.device.id)) {
      diagnostics.push({
        id: `${row.device.id}-plc-unbound`,
        deviceId: row.device.id,
        tag: unitTag,
        severity: "notice",
        kind: "plc_unbound",
        valueLabel: row.device.name,
        target: "controllers",
      });
    }

    const fedByPlc = row.hasController || coveredByPlan.has(row.device.id);
    if (row.heartbeat !== "offline" && !(serverAlarms && fedByPlc)) {
      const unitAlerts = evaluateUnitAlerts(
        row.device,
        snapById.get(row.device.id),
        alarmRules,
      );
      for (const alert of unitAlerts) {
        diagnostics.push({
          id: alert.id,
          deviceId: alert.deviceId,
          tag: alert.tag,
          severity: alert.severity === "danger" ? "danger" : "caution",
          kind: alert.kind,
          valueLabel: alert.valueLabel,
          target: "blueprint",
        });
      }
    }
  }

  const rowById = new Map(unitControllers.map((r) => [r.device.id, r]));
  const dangerStreamKeys = new Set<string>();
  for (const alarm of serverAlarms ?? []) {
    if (alarm.kind !== "plc_offline" && alarm.severity === "danger") {
      dangerStreamKeys.add(
        `${alarm.deviceId}:${alarm.signal ?? channelOfAlarmKind(alarm.kind)}`,
      );
    }
  }
  for (const alarm of serverAlarms ?? []) {
    const row = rowById.get(alarm.deviceId);
    if (!row) continue;
    const offline = alarm.kind === "plc_offline";
    // The dashboard already hears the PLC again; the watchdog clears it within a minute.
    if (offline && row.heartbeat === "online") continue;
    if (alarm.kind !== "plc_offline" && alarm.severity !== "danger") {
      const streamKey = `${alarm.deviceId}:${
        alarm.signal ?? channelOfAlarmKind(alarm.kind)
      }`;
      const needsAck = alarm.canAck && !alarm.ackedAt;
      if (dangerStreamKeys.has(streamKey) && !needsAck) {
        continue;
      }
    }
    diagnostics.push({
      id: `alarm-${alarm.id}`,
      deviceId: alarm.deviceId,
      tag: offline ? row.plcId || deviceDisplayTag(row.device) : deviceDisplayTag(row.device),
      severity: alarm.severity,
      kind: alarm.kind,
      valueLabel: offline
        ? deviceDisplayTag(row.device)
        : (alarm.valueLabel ?? ""),
      target: offline ? "controllers" : "blueprint",
      alarm: {
        id: alarm.id,
        ackedAt: alarm.ackedAt,
        ackedByName: alarm.ackedByName,
        canAck: alarm.canAck,
      },
    });
  }

  return diagnostics.sort(
    (a, b) =>
      DIAGNOSTIC_LEVELS.indexOf(a.severity) -
      DIAGNOSTIC_LEVELS.indexOf(b.severity),
  );
}

function resolveHandleSizeLabel(
  device: AccessibleDevice | undefined,
  handleId: string
): string {
  if (!device) return "";
  if (device.type === "bioreactor") {
    const cfg = parseBioreactorConfig(device.config);
    const size =
      handleId === "inlet"
        ? cfg.piping.inletSize
        : handleId === "outlet"
          ? cfg.piping.outletSize
          : undefined;
    return size ? `${cfg.piping.standard ?? "DIN"} ${size}` : "";
  }
  if (device.type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(device.config);
    const size =
      handleId === "inlet"
        ? cfg.piping.inletSize
        : handleId === "outlet"
          ? cfg.piping.outletSize
          : handleId === "permeate"
            ? cfg.piping.permeateSize
            : undefined;
    return size ? `${cfg.piping.standard ?? "LAB"} ${size}` : "";
  }
  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    if (cfg.kind === "reducer") {
      return `${cfg.standard} ${
        handleId === "out" ? cfg.smallSize : cfg.largeSize
      }`;
    }
  }
  return "";
}

export function buildFlowLines(
  connections: PlantConnection[],
  devices: AccessibleDevice[]
): FlowLineSummary[] {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const result: FlowLineSummary[] = [];
  for (const conn of connections) {
    const src = byId.get(conn.source_device_id);
    const dst = byId.get(conn.target_device_id);
    if (!src || !dst) continue;
    const specLabel =
      resolveHandleSizeLabel(src, conn.source_handle) ||
      resolveHandleSizeLabel(dst, conn.target_handle) ||
      "Process line";
    result.push({
      id: conn.id,
      sourceDeviceId: src.id,
      targetDeviceId: dst.id,
      sourceTag: deviceDisplayTag(src),
      targetTag: deviceDisplayTag(dst),
      sourceHandle: conn.source_handle,
      targetHandle: conn.target_handle,
      specLabel,
    });
  }
  return result;
}
