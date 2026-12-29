/**
 * Runs a plant build Opi proposed and the user allowed. The server checked the plan
 * (who may build where, kinds, ports, tags); here it is created with the same
 * functions the Add Plant button, the Add Device dialog and the device library use,
 * so every unit gets the app's normal defaults, a tag and a place on the canvas.
 */
import type { TFunction } from "i18next";
import {
  defaultBioreactorConfig,
  m3FromLiters,
  toBioreactorConfigPatch,
} from "./bioreactorGeometry";
import { createMyDevice, listAccessibleDevicesInPlant, updateMyDeviceConfig, type DeviceType } from "./devices";
import { defaultMembraneReactorConfig, toMembraneReactorConfigPatch, type MembraneArchitecture } from "./membraneReactorConfig";
import { notifyDevicesChanged } from "./onboarding";
import { checkPipeConnection, fixedPortRole, type NetworkDevice, type NetworkEdge } from "./pipeNetwork";
import {
  defaultPipeFittingConfig,
  defaultPipeSensorConfig,
  fittingDisplayNameKey,
  pipeFittingConfigPatch,
  type PipeFittingConfig,
  type PipeFittingTileKind,
} from "./pipeFittings";
import { createPlantConnection, listPlantConnections, listPlantLayouts, upsertPlantLayout } from "./plantGraph";
import { createMyPlant } from "./plants";
import {
  defaultTagTypeForDevice,
  nextFreeTagNumber,
  parsePlantTag,
  tagFromString,
  toPlantTagPatch,
  type PlantDeviceTag,
} from "./plantTags";
import { withCount, type PortItemKind, type PortSensorKind } from "./reactorPorts";

export type BuildUnit = {
  ref: string;
  kind: string;
  tag: string | null;
  service?: string;
  volume_l?: number;
  shape?: "capsule" | "slender";
  sensor_kind?: string;
  architecture?: string;
  measure?: string[];
  stirrer?: boolean;
  aerator?: boolean;
  thermal_jacket?: boolean;
  dosing?: boolean;
};
export type BuildEnd = { ref: string } | { device_id: string; kind: string };
export type BuildPipe = { from: BuildEnd; from_port: string; to: BuildEnd; to_port: string };
export type BuildPlan = {
  plant_id: string | null;
  new_plant_name: string | null;
  units: BuildUnit[];
  pipes: BuildPipe[];
};

export type BuildOutcome = {
  plantId: string | null;
  created: number;
  pipes: number;
  /** Units or pipes that could not be made (for an honest summary). */
  failedUnits: string[];
  failedPipes: string[];
  error?: string;
};

/** Canvas spacing: a reactor is about 360 x 520 on the canvas, a fitting about 100 x 100. */
const REACTOR_W = 480;
const REACTOR_H = 640;
const FITTING_W = 240;
const FITTING_H = 220;
const isReactorKind = (kind: string) => kind === "bioreactor" || kind === "membrane_bioreactor";

/** Columns from the pipe direction (sources left, sinks right), rows in order of appearance. */
function layout(plan: BuildPlan): Map<string, { x: number; y: number }> {
  const refs = plan.units.map((u) => u.ref);
  const next = new Map<string, string[]>(refs.map((r) => [r, []]));
  const indeg = new Map<string, number>(refs.map((r) => [r, 0]));
  for (const p of plan.pipes) {
    if (!("ref" in p.from) || !("ref" in p.to)) continue;
    next.get(p.from.ref)?.push(p.to.ref);
    indeg.set(p.to.ref, (indeg.get(p.to.ref) ?? 0) + 1);
  }
  const col = new Map<string, number>();
  const queue = refs.filter((r) => (indeg.get(r) ?? 0) === 0);
  for (const r of queue) col.set(r, 0);
  // Longest path, but never more passes than units (loops such as a jacket circuit).
  for (let guard = 0; guard < refs.length * refs.length && queue.length; guard++) {
    const r = queue.shift()!;
    for (const n of next.get(r) ?? []) {
      const c = (col.get(r) ?? 0) + 1;
      if (c > (col.get(n) ?? -1) && c < refs.length) {
        col.set(n, c);
        queue.push(n);
      }
    }
  }
  // Each column is as wide as its widest unit; units stack downwards in it.
  const kindOf = new Map(plan.units.map((u) => [u.ref, u.kind]));
  const widths = new Map<number, number>();
  for (const r of refs) {
    const c = col.get(r) ?? 0;
    widths.set(c, Math.max(widths.get(c) ?? 0, isReactorKind(kindOf.get(r) ?? "") ? REACTOR_W : FITTING_W));
  }
  const xOf = new Map<number, number>();
  let x = 0;
  for (const c of [...widths.keys()].sort((a, b) => a - b)) {
    xOf.set(c, x);
    x += widths.get(c)!;
  }
  const filled = new Map<number, number>();
  const out = new Map<string, { x: number; y: number }>();
  for (const r of refs) {
    const c = col.get(r) ?? 0;
    const reactor = isReactorKind(kindOf.get(r) ?? "");
    const y = filled.get(c) ?? 0;
    filled.set(c, y + (reactor ? REACTOR_H : FITTING_H));
    // Fittings sit a bit lower, next to a reactor's side nozzles rather than its lid.
    out.set(r, { x: xOf.get(c)! + (reactor ? 0 : 40), y: y + (reactor ? 0 : 120) });
  }
  return out;
}

function fittingConfig(unit: BuildUnit): PipeFittingConfig {
  if (unit.kind === "sensor") return defaultPipeSensorConfig((unit.sensor_kind ?? "temperature") as PortSensorKind);
  return defaultPipeFittingConfig(unit.kind as PipeFittingTileKind, "wide");
}

export async function runPlantBuild(plan: BuildPlan, t: TFunction): Promise<BuildOutcome> {
  const outcome: BuildOutcome = { plantId: plan.plant_id, created: 0, pipes: 0, failedUnits: [], failedPipes: [] };
  let plantId = plan.plant_id;
  try {
    if (!plantId) {
      plantId = await createMyPlant(plan.new_plant_name || t("aiAgent.build.defaultPlantName"));
      outcome.plantId = plantId;
    }
  } catch (err) {
    outcome.error = err instanceof Error ? err.message : String(err);
    return outcome;
  }

  // What is on the plant already: tags (for numbering), positions (to place the build below), pipes.
  const existing = plan.plant_id ? await listAccessibleDevicesInPlant(plantId).catch(() => []) : [];
  const usedTags: PlantDeviceTag[] = existing.map((d) => parsePlantTag(d.config)).filter((x): x is PlantDeviceTag => Boolean(x));
  const layouts = plan.plant_id ? await listPlantLayouts(plantId).catch(() => []) : [];
  const top = layouts.length ? Math.max(...layouts.map((l) => l.y)) + REACTOR_H : 60;
  const left = layouts.length ? Math.min(...layouts.map((l) => l.x)) : 80;
  const grid = layout(plan);

  const network: NetworkDevice[] = existing.map((d) => ({ id: d.id, type: d.type, name: d.name, config: d.config }));
  const edges: NetworkEdge[] = plan.plant_id
    ? (await listPlantConnections(plantId).catch(() => [])).map((c) => ({
        id: c.id,
        source: c.source_device_id,
        sourceHandle: c.source_handle,
        target: c.target_device_id,
        targetHandle: c.target_handle,
      }))
    : [];

  const idOfRef = new Map<string, string>();
  for (const unit of plan.units) {
    try {
      const reactor = unit.kind === "bioreactor" || unit.kind === "membrane_bioreactor";
      const type: DeviceType = reactor ? (unit.kind as DeviceType) : "pipe_fitting";
      let patch: Record<string, unknown>;
      if (unit.kind === "bioreactor") {
        const config = defaultBioreactorConfig();
        if (unit.shape) config.vessel_shape = unit.shape;
        if (unit.volume_l) config.volume_m3 = m3FromLiters(unit.volume_l);
        if (typeof unit.stirrer === "boolean") config.equipment.stirrer = unit.stirrer;
        if (typeof unit.aerator === "boolean") config.equipment.aerator = unit.aerator;
        if (typeof unit.thermal_jacket === "boolean") config.equipment.thermal_jacket = unit.thermal_jacket;
        // Lid probes and the dosing port live in the lid ports, like in the Add Device dialog.
        if (unit.measure || typeof unit.dosing === "boolean") {
          const probes = (unit.measure ?? ["pressure", "temperature", "ph"]) as PortItemKind[];
          const items: PortItemKind[] = unit.dosing === false ? probes : [...probes.slice(0, 1), "dose", ...probes.slice(1)];
          config.ports = withCount({ count: items.length, slots: items }, Math.max(6, items.length));
        }
        patch = toBioreactorConfigPatch(config);
      } else if (unit.kind === "membrane_bioreactor") {
        const config = defaultMembraneReactorConfig((unit.architecture as MembraneArchitecture) || undefined);
        if (unit.volume_l) config.volume_m3 = m3FromLiters(unit.volume_l);
        patch = toMembraneReactorConfigPatch(config);
      } else {
        patch = pipeFittingConfigPatch(fittingConfig(unit));
      }
      // The tag the user gave, or the next free number for this kind (BR-101, P-102 ...).
      let tag = unit.tag ? tagFromString(unit.tag) : null;
      if (!tag) {
        const typeCode = defaultTagTypeForDevice({ type, config: patch, name: "" } as never);
        const number = nextFreeTagNumber(usedTags, typeCode);
        tag = { type: typeCode, number, full: `${typeCode}-${number}` };
      }
      if (unit.service) tag = { ...tag, service: unit.service };
      usedTags.push(tag);
      const name = reactor ? tag.full : t(fittingDisplayNameKey(fittingConfig(unit)));
      const id = await createMyDevice({ type, name, plantId });
      const config = { ...patch, ...toPlantTagPatch(tag) };
      await updateMyDeviceConfig(id, config);
      const at = grid.get(unit.ref) ?? { x: 0, y: 0 };
      await upsertPlantLayout({ plantId, deviceId: id, x: left + at.x, y: top + at.y });
      idOfRef.set(unit.ref, id);
      network.push({ id, type, name, config });
      outcome.created++;
    } catch {
      outcome.failedUnits.push(unit.tag ?? unit.ref);
    }
  }

  const idOf = (end: BuildEnd) => ("ref" in end ? idOfRef.get(end.ref) : end.device_id);
  const label = (end: BuildEnd) => {
    if (!("ref" in end)) return end.device_id.slice(0, 6);
    const u = plan.units.find((x) => x.ref === end.ref);
    return u?.tag ?? end.ref;
  };
  for (const pipe of plan.pipes) {
    const what = `${label(pipe.from)} → ${label(pipe.to)}`;
    let source = idOf(pipe.from);
    let target = idOf(pipe.to);
    let sh = pipe.from_port;
    let th = pipe.to_port;
    if (!source || !target) {
      outcome.failedPipes.push(what);
      continue;
    }
    // Same checks as drawing the pipe by hand: direction and the rest of the network.
    const byId = (id: string) => network.find((d) => d.id === id);
    if (fixedPortRole(byId(source), sh) === "in" || fixedPortRole(byId(target), th) === "out") {
      [source, target, sh, th] = [target, source, th, sh];
    }
    const check = checkPipeConnection(network, edges, { deviceId: source, handleId: sh }, { deviceId: target, handleId: th });
    if (!check.ok) {
      outcome.failedPipes.push(what);
      continue;
    }
    if (check.forward === false) [source, target, sh, th] = [target, source, th, sh];
    try {
      const c = await createPlantConnection({ plantId, sourceDeviceId: source, targetDeviceId: target, sourceHandle: sh, targetHandle: th });
      edges.push({ id: c.id, source, sourceHandle: sh, target, targetHandle: th });
      outcome.pipes++;
    } catch {
      outcome.failedPipes.push(what);
    }
  }
  notifyDevicesChanged();
  return outcome;
}
