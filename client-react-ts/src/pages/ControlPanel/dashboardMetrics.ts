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
  kind:
    | "tmp_high"
    | "level_low"
    | "level_high"
    | "temp_band"
    | "ph_band"
    | "turbidity_high";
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

export function evaluateUnitAlerts(
  device: AccessibleDevice,
  snapshot: DeviceCardSnapshot | undefined
): ProcessAlert[] {
  const alerts: ProcessAlert[] = [];
  const metrics = extractMetricMap(snapshot);
  const tag = deviceDisplayTag(device);

  const tmp = metrics.get("tmp")?.value;
  if (tmp != null && tmp > 60) {
    alerts.push({
      id: `${device.id}-tmp`,
      deviceId: device.id,
      tag,
      severity: tmp > 80 ? "danger" : "warn",
      kind: "tmp_high",
      valueLabel: `${tmp.toFixed(1)} kPa`,
    });
  }

  const level = metrics.get("water_level")?.value;
  if (level != null && level > 95) {
    alerts.push({
      id: `${device.id}-lvl-hi`,
      deviceId: device.id,
      tag,
      severity: "warn",
      kind: "level_high",
      valueLabel: `${Math.round(level)}%`,
    });
  } else if (level != null && level > 0 && level < 10) {
    alerts.push({
      id: `${device.id}-lvl-lo`,
      deviceId: device.id,
      tag,
      severity: "warn",
      kind: "level_low",
      valueLabel: `${Math.round(level)}%`,
    });
  }

  const temp = metrics.get("temperature")?.value;
  if (temp != null && (temp > 45 || temp < 5)) {
    alerts.push({
      id: `${device.id}-temp`,
      deviceId: device.id,
      tag,
      severity: temp > 55 ? "danger" : "warn",
      kind: "temp_band",
      valueLabel: `${temp.toFixed(1)}°C`,
    });
  }

  const ph = metrics.get("ph")?.value;
  if (ph != null && ph > 0 && (ph < 4 || ph > 9.5)) {
    alerts.push({
      id: `${device.id}-ph`,
      deviceId: device.id,
      tag,
      severity: ph < 3 || ph > 10.5 ? "danger" : "warn",
      kind: "ph_band",
      valueLabel: ph.toFixed(2),
    });
  }

  const turbidity = metrics.get("turbidity")?.value;
  if (turbidity != null && turbidity > 80) {
    alerts.push({
      id: `${device.id}-turb`,
      deviceId: device.id,
      tag,
      severity: "warn",
      kind: "turbidity_high",
      valueLabel: `${Math.round(turbidity)} NTU`,
    });
  }

  return alerts;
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

export function evaluatePlantDiagnostics(
  unitControllers: PlantControllerRow[],
  snapById: Map<string, DeviceCardSnapshot>,
): PlantDiagnostic[] {
  const diagnostics: PlantDiagnostic[] = [];
  const coveredByPlan = new Set<string>();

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
      if (row.heartbeat === "offline") {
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

    if (row.heartbeat !== "offline") {
      const unitAlerts = evaluateUnitAlerts(
        row.device,
        snapById.get(row.device.id),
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
