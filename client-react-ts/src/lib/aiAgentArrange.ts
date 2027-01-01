/**
 * Client runner for Opi's arrange_canvas proposal: re-lays out a whole plant in a
 * style (with the same geometry-aware solver new builds use) and/or moves single
 * units. Writes the same node layouts the canvas saves when units are dragged, so
 * pipes follow automatically.
 */
import { nodeSize, pickDoseDirection, solvePlantLayout, type LayoutPlan, type LayoutStyle, type LayoutUnit } from "./aiAgentLayout";
import { parseBioreactorConfig, toBioreactorConfigPatch } from "./bioreactorGeometry";
import { listAccessibleDevicesInPlant, updateMyDeviceConfig, type AccessibleDevice } from "./devices";
import { notifyDevicesChanged } from "./onboarding";
import { layoutMess, separate, type Box } from "./aiAgentOverlap";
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
  /** "auto" tries every style and keeps the one with the fewest overlaps and crossings. */
  style: LayoutStyle | "auto" | null;
  columns?: number;
  reorient: boolean;
  moves: ArrangeMove[];
};
export type ArrangeOutcome = {
  moved: number;
  turned: number;
  /** Reactors whose dose inlet was turned to face their dosing unit. */
  doseTurned: number;
  failed: string[];
  /** The style used (for "auto": the one that won). */
  style: LayoutStyle | null;
  /** Units still overlapping another unit afterwards (0 is the goal). */
  overlaps: number;
};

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
  const outcome: ArrangeOutcome = { moved: 0, turned: 0, doseTurned: 0, failed: [], style: null, overlaps: 0 };
  const plantId = plan.plant_id;
  const [devices, connections, layouts] = await Promise.all([
    listAccessibleDevicesInPlant(plantId),
    listPlantConnections(plantId),
    listPlantLayouts(plantId),
  ]);
  const byId = new Map(devices.map((d) => [d.id, d]));
  const label = (d: AccessibleDevice) => (typeof d.config?.tag === "object" && d.config?.tag && (d.config.tag as { full?: string }).full) || d.name;
  /** Where every unit ends up (starts from where it is now), with its real size on the canvas. */
  const sizeOf = (d: AccessibleDevice) => nodeSize(d.type === "pipe_fitting" ? kindOf(d) : d.type, d.config);
  const pos = new Map<string, Box>();
  for (const l of layouts) {
    const d = byId.get(l.device_id);
    if (d) pos.set(l.device_id, { x: l.x, y: l.y, ...sizeOf(d) });
  }
  const pipeLinks = connections.map((c) => ({ a: c.source_device_id, b: c.target_device_id }));
  let usedStyle: LayoutStyle | null = null;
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
    // "auto": try each style (and a few grid widths) and keep the tidiest result.
    const reactorCount = devices.filter((d) => isReactorType(d.type)).length;
    const candidates: { style: LayoutStyle; columns?: number }[] =
      plan.style === "auto"
        ? [
            { style: "cascade" },
            { style: "row" },
            { style: "column" },
            ...[2, 3, 4].filter((c) => c < reactorCount).map((columns) => ({ style: "grid" as const, columns })),
          ]
        : [{ style: plan.style, columns: plan.columns }];
    let best: { solved: ReturnType<typeof solvePlantLayout>; style: LayoutStyle; score: number } | null = null;
    for (const c of candidates) {
      const trial = solvePlantLayout(layoutPlan, [], c);
      const boxes = new Map<string, Box>();
      for (const [id, at] of trial.placements) {
        const d = byId.get(id);
        if (d) boxes.set(id, { x: at.x, y: at.y, ...sizeOf(d) });
      }
      separate(boxes, (id) => !isReactorType(byId.get(id)?.type ?? ""));
      const { score } = layoutMess(boxes, pipeLinks);
      if (!best || score < best.score) {
        for (const [id, b] of boxes) {
          const at = trial.placements.get(id)!;
          at.x = b.x;
          at.y = b.y;
        }
        best = { solved: trial, style: c.style, score };
      }
    }
    const solved = best!.solved;
    usedStyle = best!.style;
    // Keep the plant where it was on the canvas: the new layout starts at its old top-left corner.
    const xs = [...pos.values()].map((p) => p.x);
    const ys = [...pos.values()].map((p) => p.y);
    const solvedList = [...solved.placements.values()];
    const shiftX = (xs.length ? Math.min(...xs) : 80) - Math.min(...solvedList.map((p) => p.x), 0);
    const shiftY = (ys.length ? Math.min(...ys) : 60) - Math.min(...solvedList.map((p) => p.y), 0);
    for (const [id, at] of solved.placements) {
      const d0 = byId.get(id);
      if (!d0) continue;
      pos.set(id, { x: Math.round(at.x + shiftX), y: Math.round(at.y + shiftY), ...sizeOf(d0) });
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
    const here = pos.get(m.id) ?? { x: 80, y: 60, ...sizeOf(d) };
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
    pos.set(m.id, { x: Math.round(x), y: Math.round(y), w: here.w, h: here.h });
    changed.add(m.id);
  }

  // No unit may end up on top of another: push apart. Only units this request moved are
  // pushed; everything else stays where the user put it (unless all of them were re-laid out).
  if (changed.size) {
    const movedByMe = new Set(plan.moves.map((m) => m.id));
    const before = new Map([...pos].map(([id, b]) => [id, `${b.x},${b.y}`]));
    separate(pos, (id) => (plan.style ? !isReactorType(byId.get(id)?.type ?? "") || movedByMe.has(id) : movedByMe.has(id)));
    for (const [id, b] of pos) if (before.get(id) !== `${b.x},${b.y}`) changed.add(id);
  }
  outcome.style = usedStyle;
  outcome.overlaps = layoutMess(pos, pipeLinks).overlaps;

  for (const id of changed) {
    const d = byId.get(id);
    const at = pos.get(id);
    if (!d || !at) continue;
    try {
      await upsertPlantLayout({ plantId, deviceId: id, x: Math.round(at.x), y: Math.round(at.y) });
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
  // Each reactor's dose inlet points at its dosing unit (right, left or up), automatically.
  for (const c of connections) {
    const reactorId = c.target_handle === "dose" ? c.target_device_id : c.source_handle === "dose" ? c.source_device_id : null;
    if (!reactorId) continue;
    const unitId = reactorId === c.target_device_id ? c.source_device_id : c.target_device_id;
    const reactor = byId.get(reactorId);
    const r = pos.get(reactorId);
    const u = pos.get(unitId);
    if (!reactor || reactor.type !== "bioreactor" || !r || !u) continue;
    const cfg = parseBioreactorConfig(reactor.config);
    const want = pickDoseDirection({ x: r.x, y: r.y, config: reactor.config }, u);
    if ((cfg.piping.dose ?? "right") === want) continue;
    cfg.piping = { ...cfg.piping, dose: want };
    try {
      await updateMyDeviceConfig(reactorId, toBioreactorConfigPatch(cfg));
      outcome.doseTurned++;
    } catch {
      outcome.failed.push(label(reactor));
    }
  }
  notifyDevicesChanged();
  return outcome;
}
