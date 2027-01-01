/**
 * Client runners for Opi's delete_devices and update_device_settings proposals.
 * Uses the exact same RPCs and config parsers/builders the manual UI uses, and
 * emits BuildProgress updates so the chat shows a live progress bar and step log.
 */
import type { TFunction } from "i18next";
import type { BuildProgress, BuildStepLog } from "./aiAgentBuild";
import { buildReactorPorts } from "./aiAgentLayout";
import {
  m3FromLiters,
  parseBioreactorConfig,
  toBioreactorConfigPatch,
  type PipeDirection,
} from "./bioreactorGeometry";
import {
  deleteMyDevice,
  listAccessibleDevicesInPlant,
  renameMyDevice,
  updateMyDeviceConfig,
} from "./devices";
import {
  parseMembraneReactorConfig,
  toMembraneReactorConfigPatch,
  type MembraneArchitecture,
} from "./membraneReactorConfig";
import { notifyDevicesChanged } from "./onboarding";
import {
  fittingCanFlip,
  parsePipeFittingConfig,
  pipeFittingConfigPatch,
  type PipeBore,
  type PipeFittingRotation,
} from "./pipeFittings";
import { deletePlantConnection, listPlantConnections } from "./plantGraph";
import { parsePlantTag, tagFromString, toPlantTagPatch } from "./plantTags";
import {
  applyProcessVesselSpec,
  isProcessVesselDevice,
  parseProcessVesselConfig,
  toProcessVesselConfigPatch,
} from "./processVesselConfig";
import type { PortSensorKind } from "./reactorPorts";

export type DeletePlan = {
  plant_id: string;
  devices: { id: string; label: string; type: string }[];
  pipe_count: number;
};

export type DeviceSettingsPatch = {
  tag?: string;
  service?: string;
  name?: string;
  volume_l?: number;
  shape?: "capsule" | "slender";
  measure?: string[];
  stirrer?: boolean;
  aerator?: boolean;
  thermal_jacket?: boolean;
  dosing?: boolean;
  dose_side?: "left" | "right";
  inlet_dir?: PipeDirection;
  outlet_dir?: PipeDirection;
  architecture?: string;
  rotation?: PipeFittingRotation;
  flip?: boolean;
  bore?: PipeBore;
  sensor_kind?: string;
};

export type UpdateSettingsPlan = {
  plant_id: string;
  devices: { id: string; label: string; type: string }[];
  settings: DeviceSettingsPatch;
};

export type ManageOutcome = {
  ok: number;
  failed: string[];
  pipesRemoved: number;
  steps: BuildStepLog[];
};

export async function runDeleteDevices(
  plan: DeletePlan,
  t: TFunction,
  onProgress?: (progress: BuildProgress) => void
): Promise<ManageOutcome> {
  const steps: BuildStepLog[] = [];
  const failed: string[] = [];
  let ok = 0;
  let pipesRemoved = 0;
  const targetIds = new Set(plan.devices.map((d) => d.id));
  const conns = await listPlantConnections(plan.plant_id).catch(() => []);
  const linked = conns.filter((c) => targetIds.has(c.source_device_id) || targetIds.has(c.target_device_id));
  const total = Math.max(1, linked.length + plan.devices.length);
  let completed = 0;

  const emit = (phase: BuildProgress["phase"], current: string) => {
    onProgress?.({
      kind: "delete",
      phase,
      completed,
      total,
      current,
      rotatedCount: 0,
      flippedCount: 0,
      unitsDone: ok + failed.length,
      unitsTotal: plan.devices.length,
      pipesDone: pipesRemoved,
      pipesTotal: linked.length,
      steps: [...steps],
    });
  };

  for (const c of linked) {
    emit("pipes", t("aiAgent.manage.removingPipe"));
    try {
      await deletePlantConnection(c.id);
      pipesRemoved++;
      steps.push({ id: `p:${c.id}`, group: "pipe", label: t("aiAgent.manage.pipeRemoved"), status: "ok" });
    } catch {
      // If FK cascade removes it with the device, deletion still succeeds.
    }
    completed++;
  }

  for (const d of plan.devices) {
    emit("units", t("aiAgent.manage.removingUnit", { unit: d.label }));
    try {
      await deleteMyDevice(d.id);
      ok++;
      steps.push({ id: `u:${d.id}`, group: "unit", label: d.label, detail: t("aiAgent.manage.removed"), status: "ok" });
    } catch (err) {
      failed.push(d.label);
      steps.push({
        id: `u:${d.id}`,
        group: "unit",
        label: d.label,
        detail: err instanceof Error ? err.message : undefined,
        status: "error",
      });
    }
    completed++;
    emit("units", d.label);
  }

  notifyDevicesChanged();
  emit(failed.length === plan.devices.length ? "error" : "done", t("aiAgent.manage.deleteDone", { count: ok }));
  return { ok, failed, pipesRemoved, steps };
}

export async function runUpdateDeviceSettings(
  plan: UpdateSettingsPlan,
  t: TFunction,
  onProgress?: (progress: BuildProgress) => void
): Promise<ManageOutcome> {
  const steps: BuildStepLog[] = [];
  const failed: string[] = [];
  let ok = 0;
  const total = Math.max(1, plan.devices.length);
  let completed = 0;
  const existing = await listAccessibleDevicesInPlant(plan.plant_id).catch(() => []);
  const byId = new Map(existing.map((d) => [d.id, d] as const));

  const emit = (phase: BuildProgress["phase"], current: string) => {
    onProgress?.({
      kind: "update",
      phase,
      completed,
      total,
      current,
      rotatedCount: 0,
      flippedCount: 0,
      unitsDone: ok + failed.length,
      unitsTotal: plan.devices.length,
      pipesDone: 0,
      pipesTotal: 0,
      steps: [...steps],
    });
  };

  const s = plan.settings;
  for (const target of plan.devices) {
    emit("units", t("aiAgent.manage.updatingUnit", { unit: target.label }));
    const device = byId.get(target.id);
    if (!device) {
      failed.push(target.label);
      completed++;
      steps.push({ id: `u:${target.id}`, group: "unit", label: target.label, detail: t("aiAgent.manage.notFound"), status: "error" });
      continue;
    }
    try {
      const notes: string[] = [];
      let patch: Record<string, unknown> = {};
      if (device.type === "bioreactor") {
        const cfg = parseBioreactorConfig(device.config);
        if (s.volume_l !== undefined) {
          cfg.volume_m3 = m3FromLiters(s.volume_l);
          notes.push(`${s.volume_l} L`);
        }
        if (s.shape) {
          cfg.vessel_shape = s.shape;
          notes.push(s.shape);
        }
        if (typeof s.stirrer === "boolean") {
          cfg.equipment.stirrer = s.stirrer;
          notes.push(`stirrer:${s.stirrer ? "on" : "off"}`);
        }
        if (typeof s.aerator === "boolean") {
          cfg.equipment.aerator = s.aerator;
          notes.push(`aerator:${s.aerator ? "on" : "off"}`);
        }
        if (typeof s.thermal_jacket === "boolean") {
          cfg.equipment.thermal_jacket = s.thermal_jacket;
          notes.push(`jacket:${s.thermal_jacket ? "on" : "off"}`);
        }
        if (typeof s.dosing === "boolean") {
          cfg.equipment.dosing = s.dosing;
          notes.push(`dosing:${s.dosing ? "on" : "off"}`);
        }
        if (s.inlet_dir) {
          cfg.piping.inlet = s.inlet_dir;
          notes.push(`in:${s.inlet_dir}`);
        }
        if (s.outlet_dir) {
          cfg.piping.outlet = s.outlet_dir;
          notes.push(`out:${s.outlet_dir}`);
        }
        if (s.measure || s.dose_side || typeof s.dosing === "boolean") {
          const existingProbes = cfg.ports.slots.filter((p): p is PortSensorKind => Boolean(p && p !== "dose"));
          const probes = s.measure ?? (existingProbes.length ? existingProbes : ["pressure", "temperature", "ph"]);
          const doseSlot = cfg.ports.slots.indexOf("dose");
          const currentSide: "left" | "right" =
            doseSlot >= 0 && doseSlot < cfg.ports.count / 2 ? "left" : "right";
          const side = s.dose_side ?? currentSide;
          const wantDose = typeof s.dosing === "boolean" ? s.dosing : doseSlot >= 0 || cfg.equipment.dosing;
          cfg.ports = buildReactorPorts(cfg, probes, wantDose, side);
          if (s.measure) notes.push(`probes:${s.measure.join(",")}`);
          if (s.dose_side) notes.push(`dose:${s.dose_side}`);
        }
        patch = { ...patch, ...toBioreactorConfigPatch(cfg) };
      } else if (device.type === "membrane_bioreactor") {
        const cfg = parseMembraneReactorConfig(device.config);
        if (s.volume_l !== undefined) {
          cfg.volume_m3 = m3FromLiters(s.volume_l);
          notes.push(`${s.volume_l} L`);
        }
        if (s.architecture) {
          cfg.architecture = s.architecture as MembraneArchitecture;
          notes.push(s.architecture);
        }
        patch = { ...patch, ...toMembraneReactorConfigPatch(cfg) };
      } else if (isProcessVesselDevice(device)) {
        const pv = parseProcessVesselConfig(device.config);
        if (s.volume_l !== undefined) {
          pv.volume_m3 = m3FromLiters(s.volume_l);
          notes.push(`${s.volume_l} L`);
        }
        const next = applyProcessVesselSpec(pv, {
          shape: s.shape,
          architecture: s.architecture,
          measure: s.measure,
          dosing: s.dosing,
          thermal_jacket: s.thermal_jacket,
          stirrer: s.stirrer,
        });
        if (next.storage_variant !== pv.storage_variant && pv.kind === "storage_tank") notes.push(next.storage_variant);
        if (next.clarifier_variant !== pv.clarifier_variant && pv.kind === "clarifier") notes.push(next.clarifier_variant);
        if (s.measure) notes.push(s.measure.join(" "));
        if (typeof s.dosing === "boolean") notes.push(`dosing:${s.dosing ? "on" : "off"}`);
        if (typeof s.thermal_jacket === "boolean") notes.push(`jacket:${s.thermal_jacket ? "on" : "off"}`);
        Object.assign(pv, next);
        if (s.inlet_dir) {
          pv.piping.inlet = s.inlet_dir;
          notes.push(`in:${s.inlet_dir}`);
        }
        if (s.outlet_dir) {
          pv.piping.outlet =
            pv.kind === "clarifier" && s.outlet_dir === "straight" ? "right" : s.outlet_dir;
          pv.piping.sludge = s.outlet_dir;
          notes.push(`out:${s.outlet_dir}`);
        }
        if (typeof s.stirrer === "boolean" && pv.kind === "storage_tank") {
          notes.push(`agitator:${s.stirrer ? "on" : "off"}`);
        }
        patch = { ...patch, ...toProcessVesselConfigPatch(pv) };
      } else {
        const cfg = parsePipeFittingConfig(device.config);
        if (cfg) {
          if (s.rotation !== undefined && cfg.kind !== "cross") {
            cfg.rotation = s.rotation;
            notes.push(`${s.rotation}°`);
          }
          if (s.flip !== undefined && fittingCanFlip(cfg.kind)) {
            cfg.flip = s.flip;
            notes.push(s.flip ? "flipped" : "unflipped");
          }
          if (s.bore) {
            cfg.bore = s.bore;
            notes.push(s.bore);
          }
          if (s.sensor_kind && cfg.kind === "sensor") {
            cfg.sensorKind = s.sensor_kind as PortSensorKind;
            notes.push(s.sensor_kind);
          }
          patch = { ...patch, ...pipeFittingConfigPatch(cfg) };
        }
      }

      if (s.tag || s.service !== undefined) {
        const currentTag = parsePlantTag(device.config);
        const nextTag = s.tag
          ? tagFromString(s.tag) ?? currentTag
          : currentTag;
        if (nextTag) {
          const merged = {
            ...nextTag,
            ...(s.service !== undefined ? { service: s.service || undefined } : {}),
          };
          patch = { ...patch, ...toPlantTagPatch(merged) };
          if (s.tag) notes.push(`tag:${nextTag.full}`);
          if (s.service !== undefined) notes.push(`service:${s.service || "—"}`);
        }
      }

      if (Object.keys(patch).length > 0) {
        await updateMyDeviceConfig(device.id, patch);
      }
      if (s.name) {
        await renameMyDevice(device.id, s.name);
        notes.push(`name:${s.name}`);
      } else if (s.tag && (device.type === "bioreactor" || device.type === "membrane_bioreactor")) {
        await renameMyDevice(device.id, s.tag);
      }

      ok++;
      steps.push({ id: `u:${target.id}`, group: "unit", label: target.label, detail: notes.join(" · ") || undefined, status: "ok" });
    } catch (err) {
      failed.push(target.label);
      steps.push({
        id: `u:${target.id}`,
        group: "unit",
        label: target.label,
        detail: err instanceof Error ? err.message : undefined,
        status: "error",
      });
    }
    completed++;
    emit("units", target.label);
  }

  notifyDevicesChanged();
  emit(failed.length === plan.devices.length ? "error" : "done", t("aiAgent.manage.updateDone", { count: ok }));
  return { ok, failed, pipesRemoved: 0, steps };
}
