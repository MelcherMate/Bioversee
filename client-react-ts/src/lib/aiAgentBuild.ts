/**
 * Runs a plant build Opi proposed and the user allowed. The server checked the plan
 * (who may build where, kinds, ports, tags); here it is created with the same
 * functions the Add Plant button, the Add Device dialog and the device library use,
 * laid out with the geometry-aware P&ID solver (aiAgentLayout.ts), and streamed back
 * as live progress updates so the chat shows every device, orientation and pipe.
 */
import type { TFunction } from "i18next";
import {
  buildReactorPorts,
  pickDoseDirection,
  solvePlantLayout,
  type ExistingNodeAnchor,
  type SolvedLayout,
} from "./aiAgentLayout";
import {
  defaultBioreactorConfig,
  m3FromLiters,
  toBioreactorConfigPatch,
  type PipeDirection,
} from "./bioreactorGeometry";
import { createMyDevice, listAccessibleDevicesInPlant, updateMyDeviceConfig, type DeviceType } from "./devices";
import { defaultMembraneReactorConfig, toMembraneReactorConfigPatch, type MembraneArchitecture } from "./membraneReactorConfig";
import { notifyDevicesChanged } from "./onboarding";
import { checkPipeConnection, fixedPortRole, type NetworkDevice, type NetworkEdge } from "./pipeNetwork";
import {
  defaultPipeFittingConfig,
  defaultPipeSensorConfig,
  fittingCanFlip,
  fittingDisplayNameKey,
  pipeFittingConfigPatch,
  type PipeFittingConfig,
  type PipeFittingRotation,
  type PipeFittingTileKind,
} from "./pipeFittings";
import { createPlantConnection, listPlantConnections, listPlantLayouts, upsertPlantLayout } from "./plantGraph";
import { createMyPlant, getCachedPlantSettings, listMyPlants } from "./plants";
import {
  applyPlantSettingsToBioreactor,
  applyPlantSettingsToMembraneReactor,
  applyPlantSettingsToProcessVessel,
  inferPlantSettingsFromVolumesL,
  type PlantSettings,
} from "./plantSettings";
import {
  composePlantTag,
  defaultTagTypeForDevice,
  nextFreeTagNumber,
  parsePlantTag,
  tagFromString,
  toPlantTagPatch,
  type PlantDeviceTag,
} from "./plantTags";
import {
  defaultProcessVesselConfig,
  applyProcessVesselSpec,
  isProcessVesselKind,
  toProcessVesselConfigPatch,
} from "./processVesselConfig";
import type { PortSensorKind } from "./reactorPorts";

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
  with_heat_exchanger?: boolean;
  with_dosing_unit?: boolean;
  with_air_compressor?: boolean;
  dose_side?: "left" | "right";
  inlet_dir?: PipeDirection;
  outlet_dir?: PipeDirection;
  rotation?: PipeFittingRotation;
  flip?: boolean;
};
export type BuildEnd = { ref: string } | { device_id: string; kind: string };
export type BuildPipe = { from: BuildEnd; from_port: string; to: BuildEnd; to_port: string };
export type BuildPlan = {
  plant_id: string | null;
  new_plant_name: string | null;
  units: BuildUnit[];
  pipes: BuildPipe[];
};

export type BuildStepLog = {
  id: string;
  group: "plant" | "layout" | "unit" | "pipe";
  label: string;
  detail?: string;
  status: "ok" | "error";
};

export type BuildProgress = {
  kind?: "build" | "delete" | "update";
  phase: "plant" | "layout" | "units" | "pipes" | "done" | "error";
  completed: number;
  total: number;
  current: string;
  strategy?: SolvedLayout["strategy"];
  rotatedCount: number;
  flippedCount: number;
  unitsDone: number;
  unitsTotal: number;
  pipesDone: number;
  pipesTotal: number;
  steps: BuildStepLog[];
};

export type BuildOutcome = {
  plantId: string | null;
  created: number;
  pipes: number;
  rotated: number;
  flipped: number;
  strategy: SolvedLayout["strategy"];
  /** Units or pipes that could not be made (for an honest summary). */
  failedUnits: string[];
  failedPipes: string[];
  steps: BuildStepLog[];
  error?: string;
};

/** Gap below existing plant units when appending to a plant. */
const EXISTING_GAP_Y = 260;

function fittingConfig(
  unit: BuildUnit,
  rotation: PipeFittingRotation,
  flip: boolean
): PipeFittingConfig {
  const base =
    unit.kind === "sensor"
      ? defaultPipeSensorConfig((unit.sensor_kind ?? "temperature") as PortSensorKind)
      : defaultPipeFittingConfig(unit.kind as PipeFittingTileKind, "wide");
  return {
    ...base,
    rotation,
    ...(fittingCanFlip(base.kind) ? { flip } : {}),
  };
}

function orientationNote(rotation: PipeFittingRotation, flip: boolean): string | undefined {
  const parts: string[] = [];
  if (rotation !== 0) parts.push(`${rotation}°`);
  if (flip) parts.push("flipped");
  return parts.length ? parts.join(", ") : undefined;
}

export async function runPlantBuild(
  plan: BuildPlan,
  t: TFunction,
  onProgress?: (progress: BuildProgress) => void
): Promise<BuildOutcome> {
  const needsNewPlant = !plan.plant_id;
  const total = (needsNewPlant ? 1 : 0) + plan.units.length + plan.pipes.length;
  const steps: BuildStepLog[] = [];
  let completed = 0;
  let unitsDone = 0;
  let pipesDone = 0;
  const emit = (
    phase: BuildProgress["phase"],
    current: string,
    solved?: { strategy: SolvedLayout["strategy"]; rotatedCount: number; flippedCount: number }
  ) => {
    onProgress?.({
      phase,
      completed,
      total: Math.max(1, total),
      current,
      strategy: solved?.strategy,
      rotatedCount: solved?.rotatedCount ?? 0,
      flippedCount: solved?.flippedCount ?? 0,
      unitsDone,
      unitsTotal: plan.units.length,
      pipesDone,
      pipesTotal: plan.pipes.length,
      steps: [...steps],
    });
  };

  let plantId = plan.plant_id;
  let plantSettings: PlantSettings = inferPlantSettingsFromVolumesL(
    plan.units
      .map((u) => u.volume_l)
      .filter((v): v is number => typeof v === "number" && v > 0),
  );
  const outcome: BuildOutcome = {
    plantId: plan.plant_id,
    created: 0,
    pipes: 0,
    rotated: 0,
    flipped: 0,
    strategy: "mixed",
    failedUnits: [],
    failedPipes: [],
    steps,
  };
  try {
    if (!plantId) {
      const pName = plan.new_plant_name || t("aiAgent.build.defaultPlantName");
      emit("plant", t("aiAgent.build.stepPlant", { name: pName }));
      plantId = await createMyPlant(pName, plantSettings);
      outcome.plantId = plantId;
      completed++;
      steps.push({ id: "plant", group: "plant", label: pName, detail: t("aiAgent.build.stepPlantDone"), status: "ok" });
      emit("layout", t("aiAgent.build.stepLayout"));
    } else {
      const knownPlants = await listMyPlants().catch(() => []);
      plantSettings =
        knownPlants.find((p) => p.id === plantId)?.settings ??
        getCachedPlantSettings(plantId);
    }
  } catch (err) {
    outcome.error = err instanceof Error ? err.message : String(err);
    steps.push({ id: "plant", group: "plant", label: plan.new_plant_name || t("aiAgent.build.defaultPlantName"), detail: outcome.error, status: "error" });
    emit("error", t("aiAgent.build.failed"));
    return outcome;
  }

  // What is on the plant already: tags (for numbering), positions (to anchor new utilities or place builds below), pipes.
  const existing = plan.plant_id ? await listAccessibleDevicesInPlant(plantId).catch(() => []) : [];
  const usedTags: PlantDeviceTag[] = existing
    .map((d) => parsePlantTag(d.config))
    .filter((x): x is PlantDeviceTag => Boolean(x));
  const layouts = plan.plant_id ? await listPlantLayouts(plantId).catch(() => []) : [];
  const layoutById = new Map(layouts.map((l) => [l.device_id, l]));
  const existingAnchors: ExistingNodeAnchor[] = [];
  for (const d of existing) {
    const l = layoutById.get(d.id);
    if (l) existingAnchors.push({ id: d.id, kind: d.type, x: l.x, y: l.y, config: d.config });
  }

  const solved = solvePlantLayout(plan, existingAnchors);
  outcome.rotated = solved.rotatedCount;
  outcome.flipped = solved.flippedCount;
  outcome.strategy = solved.strategy;

  // Record the solved layout & orientation strategy cleanly in the log.
  steps.push({
    id: "layout",
    group: "layout",
    label: t(`aiAgent.build.strategy.${solved.strategy}`),
    detail:
      solved.rotatedCount || solved.flippedCount
        ? t("aiAgent.build.orientSummary", { rotated: solved.rotatedCount, flipped: solved.flippedCount })
        : undefined,
    status: "ok",
  });

  // When anchoring utilities directly to existing reactors, solved coordinates are already absolute.
  const anchorsExistingOnly =
    existingAnchors.length > 0 &&
    plan.units.every((u) => u.kind !== "bioreactor" && u.kind !== "membrane_bioreactor") &&
    plan.pipes.some((p) => "device_id" in p.from || "device_id" in p.to);
  const top = anchorsExistingOnly ? 0 : layouts.length ? Math.max(...layouts.map((l) => l.y)) + 520 + EXISTING_GAP_Y : 0;
  const left = anchorsExistingOnly ? 0 : layouts.length ? Math.min(...layouts.map((l) => l.x)) : 0;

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
  const tagOfRef = new Map<string, string>();
  for (const unit of plan.units) {
    const at = solved.placements.get(unit.ref) ?? { x: 80, y: 60, w: 144, h: 144, rotation: 0 as PipeFittingRotation, flip: false };
    const reactor = unit.kind === "bioreactor" || unit.kind === "membrane_bioreactor";
    const processVessel = isProcessVesselKind(unit.kind);
    const type: DeviceType = reactor ? (unit.kind as DeviceType) : "pipe_fitting";
    const fallbackLabel = unit.tag ?? unit.ref;
    emit(
      "units",
      t("aiAgent.build.stepUnit", { unit: fallbackLabel, kind: t(`aiAgent.lines.kind_${unit.kind}`) }),
      solved
    );
    try {
      let patch: Record<string, unknown>;
      let orientDetail: string | undefined;
      if (processVessel) {
        const pv = applyProcessVesselSpec(
          applyPlantSettingsToProcessVessel(
            defaultProcessVesselConfig(unit.kind as "storage_tank" | "clarifier"),
            plantSettings,
          ),
          unit,
        );
        if (unit.volume_l) pv.volume_m3 = m3FromLiters(unit.volume_l);
        if (at.inletDir) pv.piping.inlet = at.inletDir;
        if (at.outletDir) {
          pv.piping.outlet =
            pv.kind === "clarifier" && at.outletDir === "straight"
              ? "right"
              : at.outletDir;
          pv.piping.sludge = at.outletDir;
        }
        patch = toProcessVesselConfigPatch(pv);
        orientDetail = unit.volume_l ? `${unit.volume_l} L` : undefined;
      } else if (unit.kind === "bioreactor") {
        const config = applyPlantSettingsToBioreactor(
          defaultBioreactorConfig(),
          plantSettings,
        );
        if (unit.shape) config.vessel_shape = unit.shape;
        if (unit.volume_l) config.volume_m3 = m3FromLiters(unit.volume_l);
        if (typeof unit.stirrer === "boolean") config.equipment.stirrer = unit.stirrer;
        if (typeof unit.aerator === "boolean") config.equipment.aerator = unit.aerator;
        if (typeof unit.thermal_jacket === "boolean") config.equipment.thermal_jacket = unit.thermal_jacket;
        if (typeof unit.dosing === "boolean") config.equipment.dosing = unit.dosing;
        if (at.inletDir) config.piping.inlet = at.inletDir;
        if (at.outletDir) config.piping.outlet = at.outletDir;
        config.ports = buildReactorPorts(config, unit.measure, unit.dosing, unit.dose_side ?? "right");
        // Point the lid dose inlet at this reactor's dosing unit (right, left or up).
        const dosePipe = plan.pipes.find(
          (p) =>
            ("ref" in p.to && p.to.ref === unit.ref && p.to_port === "dose") ||
            ("ref" in p.from && p.from.ref === unit.ref && p.from_port === "dose"),
        );
        const doseRef = dosePipe ? ("ref" in dosePipe.to && dosePipe.to.ref === unit.ref ? dosePipe.from : dosePipe.to) : null;
        const doseAt = doseRef && "ref" in doseRef ? solved.placements.get(doseRef.ref) : undefined;
        if (doseAt) {
          const dir = pickDoseDirection({ x: at.x, y: at.y, config: toBioreactorConfigPatch(config) }, doseAt);
          if (dir !== "right") config.piping.dose = dir;
        }
        patch = toBioreactorConfigPatch(config);
        const bits: string[] = [];
        if (unit.volume_l) bits.push(`${unit.volume_l} L`);
        if (unit.dosing !== false) bits.push(`dose:${unit.dose_side ?? "right"}`);
        orientDetail = bits.length ? bits.join(" · ") : undefined;
      } else if (unit.kind === "membrane_bioreactor") {
        const config = applyPlantSettingsToMembraneReactor(
          defaultMembraneReactorConfig((unit.architecture as MembraneArchitecture) || undefined),
          plantSettings,
        );
        if (unit.volume_l) config.volume_m3 = m3FromLiters(unit.volume_l);
        patch = toMembraneReactorConfigPatch(config);
        orientDetail = unit.volume_l ? `${unit.volume_l} L` : undefined;
      } else {
        patch = pipeFittingConfigPatch(fittingConfig(unit, at.rotation, at.flip));
        orientDetail = orientationNote(at.rotation, at.flip);
      }

      // The tag the user gave, or the next free number for this kind (BR-101, P-102 ...).
      let tag = unit.tag ? tagFromString(unit.tag) : null;
      if (!tag) {
        const typeCode = defaultTagTypeForDevice({ type, config: patch, name: "" } as never);
        const area = plantSettings.areaCode || undefined;
        const number = nextFreeTagNumber(usedTags, typeCode, area);
        const full = composePlantTag({ area, type: typeCode, number });
        tag = { ...(area ? { area } : {}), type: typeCode, number, full };
      }
      if (unit.service) tag = { ...tag, service: unit.service };
      usedTags.push(tag);
      const name = reactor || processVessel ? tag.full : t(fittingDisplayNameKey(fittingConfig(unit, at.rotation, at.flip)));
      const id = await createMyDevice({ type, name, plantId });
      const config = { ...patch, ...toPlantTagPatch(tag) };
      await updateMyDeviceConfig(id, config);
      await upsertPlantLayout({ plantId, deviceId: id, x: left + at.x, y: top + at.y });
      idOfRef.set(unit.ref, id);
      tagOfRef.set(unit.ref, tag.full);
      network.push({ id, type, name, config });
      outcome.created++;
      unitsDone++;
      completed++;
      steps.push({
        id: `u:${unit.ref}`,
        group: "unit",
        label: `${tag.full} · ${t(`aiAgent.lines.kind_${unit.kind}`)}`,
        detail: orientDetail,
        status: "ok",
      });
    } catch (err) {
      completed++;
      unitsDone++;
      outcome.failedUnits.push(fallbackLabel);
      steps.push({
        id: `u:${unit.ref}`,
        group: "unit",
        label: `${fallbackLabel} · ${t(`aiAgent.lines.kind_${unit.kind}`)}`,
        detail: err instanceof Error ? err.message : undefined,
        status: "error",
      });
    }
    emit("units", `${tagOfRef.get(unit.ref) ?? fallbackLabel}`, solved);
  }

  const idOf = (end: BuildEnd) => ("ref" in end ? idOfRef.get(end.ref) : end.device_id);
  const label = (end: BuildEnd) => {
    if (!("ref" in end)) return end.device_id.slice(0, 6);
    const resolved = tagOfRef.get(end.ref);
    if (resolved) return resolved;
    const u = plan.units.find((x) => x.ref === end.ref);
    return u?.tag ?? end.ref;
  };
  for (let i = 0; i < plan.pipes.length; i++) {
    const pipe = plan.pipes[i]!;
    const what = `${label(pipe.from)}.${pipe.from_port} → ${label(pipe.to)}.${pipe.to_port}`;
    emit("pipes", t("aiAgent.build.stepPipe", { pipe: what }), solved);
    let source = idOf(pipe.from);
    let target = idOf(pipe.to);
    let sh = pipe.from_port;
    let th = pipe.to_port;
    if (!source || !target) {
      outcome.failedPipes.push(what);
      completed++;
      pipesDone++;
      steps.push({ id: `p:${i}`, group: "pipe", label: what, detail: t("aiAgent.build.missingEnd"), status: "error" });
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
      completed++;
      pipesDone++;
      steps.push({ id: `p:${i}`, group: "pipe", label: what, detail: t("aiAgent.build.invalidConnection"), status: "error" });
      continue;
    }
    if (check.forward === false) [source, target, sh, th] = [target, source, th, sh];
    try {
      const c = await createPlantConnection({ plantId, sourceDeviceId: source, targetDeviceId: target, sourceHandle: sh, targetHandle: th });
      edges.push({ id: c.id, source, sourceHandle: sh, target, targetHandle: th });
      outcome.pipes++;
      completed++;
      pipesDone++;
      steps.push({ id: `p:${i}`, group: "pipe", label: what, status: "ok" });
    } catch (err) {
      outcome.failedPipes.push(what);
      completed++;
      pipesDone++;
      steps.push({ id: `p:${i}`, group: "pipe", label: what, detail: err instanceof Error ? err.message : undefined, status: "error" });
    }
    emit("pipes", what, solved);
  }
  notifyDevicesChanged();
  emit("done", t("aiAgent.build.doneShort", { units: outcome.created, pipes: outcome.pipes }), solved);
  return outcome;
}
