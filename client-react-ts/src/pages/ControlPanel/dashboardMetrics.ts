import {
  litersFromM3,
  parseBioreactorConfig,
} from "../../lib/bioreactorGeometry";
import type { AccessibleDevice, DeviceCardSnapshot } from "../../lib/devices";
import { MEMBRANE_ARCHITECTURE_PRESETS, parseMembraneReactorConfig } from "../../lib/membraneReactorConfig";
import {
  fittingDisplayNameKey,
  isInlineFittingDevice,
  parsePipeFittingConfig,
} from "../../lib/pipeFittings";
import { formatReducerCallout } from "../../lib/pipeStandards";
import type { PlantConnection } from "../../lib/plantGraph";
import { parsePlantTag } from "../../lib/plantTags";

/** Fallback when live presence isn't synced yet — keep short so cards don't linger Online. */
export const ONLINE_MS = 45 * 1000;
export const STALE_MS = 3 * 60 * 1000;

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
