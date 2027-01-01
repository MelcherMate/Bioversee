/**
 * Client runner for Opi's arrange_canvas proposal: re-lays out a whole plant in a
 * style (with the same geometry-aware solver new builds use) and/or moves single
 * units. Writes the same node layouts the canvas saves when units are dragged, so
 * pipes follow automatically.
 */
import { nodeSize, solvePlantLayout, type LayoutPlan, type LayoutStyle, type LayoutUnit } from "./aiAgentLayout";
import { parseBioreactorConfig } from "./bioreactorGeometry";
import { listAccessibleDevicesInPlant, updateMyDeviceConfig, type AccessibleDevice } from "./devices";
import { notifyDevicesChanged } from "./onboarding";
import { fittingCanFlip, parsePipeFittingConfig, pipeFittingConfigPatch } from "./pipeFittings";
import { listPlantConnections, listPlantLayouts, upsertPlantLayout } from "./plantGraph";

export type ArrangeMove = {
  id: string;
  label: string;
  next_to?: { id: string; label: string };
  side?: "left" | "right" | "above" | "below";
  gap?: number;
  dx?: number;
  dy?: number;
  x?: number;
  y?: number;
};
export type ArrangePlan = {
  plant_id: string;
  style: LayoutStyle | null;
  columns?: number;
  reorient: boolean;
  moves: ArrangeMove[];
};
export type ArrangeOutcome = { moved: number; turned: number; failed: string[] };

const isReactorType = (type: string) => type === "bioreactor" || type === "membrane_bioreactor";

/** The kind the layout solver expects for a saved unit. */
function kindOf(d: AccessibleDevice): string {
  if (isReactorType(d.type)) return d.type;
  const k = parsePipeFittingConfig(d.config)?.kind ?? "valve";
  if (k === "hot_water_source" || k === "cold_water_source") return "jacket_utility";
  if (k === "acid_source" || k === "base_source") return "dose_utility";
  return k;
}

/** A saved unit in the solver's words; reactors keep their real nozzle directions and shape. */
function toLayoutUnit(d: AccessibleDevice): LayoutUnit {
  const kind = kindOf(d);
  if (d.type === "bioreactor") {
    const cfg = parseBioreactorConfig(d.config);
    return {
      ref: d.id,
      kind,
      tag: null,
      shape: cfg.vessel_shape,
      inlet_dir: cfg.piping.inlet,
      outlet_dir: cfg.piping.outlet,
      aerator: cfg.equipment.aerator,
      thermal_jacket: cfg.equipment.thermal_jacket,
    };
  }
  return { ref: d.id, kind, tag: null };
}

export async function runArrangeCanvas(plan: ArrangePlan): Promise<ArrangeOutcome> {
  const outcome: ArrangeOutcome = { moved: 0, turned: 0, failed: [] };
  const plantId = plan.plant_id;
  const [devices, connections, layouts] = await Promise.all([
    listAccessibleDevicesInPlant(plantId),
    listPlantConnections(plantId),
    listPlantLayouts(plantId),
  ]);
  const byId = new Map(devices.map((d) => [d.id, d]));
  const label = (d: AccessibleDevice) => (typeof d.config?.tag === "object" && d.config?.tag && (d.config.tag as { full?: string }).full) || d.name;
  /** Where every unit ends up (starts from where it is now). */
  const pos = new Map<string, { x: number; y: number }>(layouts.map((l) => [l.device_id, { x: l.x, y: l.y }]));
  const changed = new Set<string>();
  const turns = new Map<string, { rotation: number; flip: boolean }>();

  if (plan.style) {
    const layoutPlan: LayoutPlan = {
      units: devices.map(toLayoutUnit),
      pipes: connections
        .filter((c) => byId.has(c.source_device_id) && byId.has(c.target_device_id))
        .map((c) => ({
          from: { ref: c.source_device_id },
          from_port: c.source_handle,
          to: { ref: c.target_device_id },
          to_port: c.target_handle,
        })),
    };
    const solved = solvePlantLayout(layoutPlan, [], { style: plan.style, columns: plan.columns });
    // Keep the plant where it was on the canvas: the new layout starts at its old top-left corner.
    const xs = [...pos.values()].map((p) => p.x);
    const ys = [...pos.values()].map((p) => p.y);
    const solvedList = [...solved.placements.values()];
    const shiftX = (xs.length ? Math.min(...xs) : 80) - Math.min(...solvedList.map((p) => p.x), 0);
    const shiftY = (ys.length ? Math.min(...ys) : 60) - Math.min(...solvedList.map((p) => p.y), 0);
    for (const [id, at] of solved.placements) {
      pos.set(id, { x: Math.round(at.x + shiftX), y: Math.round(at.y + shiftY) });
      changed.add(id);
      const d = byId.get(id);
      if (plan.reorient && d && d.type === "pipe_fitting") turns.set(id, { rotation: at.rotation, flip: at.flip });
    }
  }

  for (const m of plan.moves) {
    const d = byId.get(m.id);
    if (!d) {
      outcome.failed.push(m.label);
      continue;
    }
    const here = pos.get(m.id) ?? { x: 80, y: 60 };
    let { x, y } = here;
    if (m.next_to) {
      const n = byId.get(m.next_to.id);
      const at = pos.get(m.next_to.id);
      if (!n || !at) {
        outcome.failed.push(m.label);
        continue;
      }
      const me = nodeSize(d.type === "pipe_fitting" ? kindOf(d) : d.type, d.config);
      const other = nodeSize(n.type === "pipe_fitting" ? kindOf(n) : n.type, n.config);
      const gap = m.gap ?? 100;
      const side = m.side ?? "right";
      if (side === "right" || side === "left") {
        x = side === "right" ? at.x + other.w + gap : at.x - me.w - gap;
        y = at.y + (other.h - me.h) / 2;
      } else {
        y = side === "below" ? at.y + other.h + gap : at.y - me.h - gap;
        x = at.x + (other.w - me.w) / 2;
      }
    }
    if (m.x !== undefined) x = m.x;
    if (m.y !== undefined) y = m.y;
    x += m.dx ?? 0;
    y += m.dy ?? 0;
    pos.set(m.id, { x: Math.round(x), y: Math.round(y) });
    changed.add(m.id);
  }

  for (const id of changed) {
    const d = byId.get(id);
    const at = pos.get(id);
    if (!d || !at) continue;
    try {
      await upsertPlantLayout({ plantId, deviceId: id, x: at.x, y: at.y });
      outcome.moved++;
    } catch {
      outcome.failed.push(label(d));
    }
  }
  // Fittings turned to face their pipes (only when the arrangement changed their best direction).
  for (const [id, turn] of turns) {
    const d = byId.get(id);
    const cfg = d ? parsePipeFittingConfig(d.config) : null;
    if (!d || !cfg) continue;
    const rotation = cfg.kind === "cross" ? cfg.rotation : (turn.rotation as typeof cfg.rotation);
    const flip = fittingCanFlip(cfg.kind) ? turn.flip : cfg.flip;
    if (rotation === cfg.rotation && Boolean(flip) === Boolean(cfg.flip)) continue;
    try {
      await updateMyDeviceConfig(id, pipeFittingConfigPatch({ ...cfg, rotation, ...(flip !== undefined ? { flip } : {}) }));
      outcome.turned++;
    } catch {
      outcome.failed.push(label(d));
    }
  }
  notifyDevicesChanged();
  return outcome;
}
