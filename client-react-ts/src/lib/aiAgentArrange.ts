/**
 * Client runner for Opi's arrange_canvas proposal: re-lays out a whole plant in a
 * style (with the same geometry-aware solver new builds use) and/or moves single
 * units. Writes the same node layouts the canvas saves when units are dragged, so
 * pipes follow automatically.
 */
import { buildReactorPorts, nodeSize, solvePlantLayout, type LayoutPlan, type LayoutStyle, type LayoutUnit } from "./aiAgentLayout";
import { parseBioreactorConfig, toBioreactorConfigPatch } from "./bioreactorGeometry";
import { listAccessibleDevicesInPlant, updateMyDeviceConfig, type AccessibleDevice } from "./devices";
import { notifyDevicesChanged } from "./onboarding";
import { layoutMess, relieve, separate, type Box, type Handle, type Pipe } from "./aiAgentOverlap";
import { autoReactorPiping, reactorBody, reactorPortPoints, withPiping, type PipePeer } from "./reactorAutoPiping";
import {
  fittingCanFlip,
  fittingHandleOutward,
  fittingHandlePoint,
  parsePipeFittingConfig,
  pipeFittingConfigPatch,
} from "./pipeFittings";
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
    const probes = cfg.ports.slots.filter((k): k is NonNullable<typeof k> => Boolean(k) && k !== "dose");
    return {
      ref: d.id,
      kind,
      tag: null,
      measure: probes,
      dosing: cfg.ports.slots.includes("dose"),
      dose_side: "right",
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
  // Every unit is worked with as its solid part: for reactors the vessel and lid, not the
  // whole (mostly empty) node box, so a dosing unit may stand beside the lid. `off` is where
  // that part sits inside the node; positions are converted back when saved.
  const bodyCache = new Map<string, { dx: number; dy: number; w: number; h: number }>();
  const off = (d: AccessibleDevice) => {
    let b = bodyCache.get(d.id);
    if (!b) {
      b = isReactorType(d.type) ? reactorBody(d.type, d.config) : { dx: 0, dy: 0, ...nodeSize(kindOf(d), d.config) };
      bodyCache.set(d.id, b);
    }
    return b;
  };
  /** The solid box of a unit whose node's top-left is (x, y). */
  const solidAt = (d: AccessibleDevice, x: number, y: number): Box => {
    const b = off(d);
    return { x: x + b.dx, y: y + b.dy, w: b.w, h: b.h };
  };
  const sizeOf = (d: AccessibleDevice) => ({ w: off(d).w, h: off(d).h });
  const pos = new Map<string, Box>();
  for (const l of layouts) {
    const d = byId.get(l.device_id);
    if (d) pos.set(l.device_id, solidAt(d, l.x, l.y));
  }
  /** A reactor's config with its nozzles turned towards its pipes, for the units' current boxes. */
  const autoCache = new Map<string, Record<string, unknown>>();
  const autoConfig = (d: AccessibleDevice, boxes: Map<string, Box>): Record<string, unknown> => {
    const me = boxes.get(d.id);
    if (!me) return d.config;
    const peers: PipePeer[] = [];
    for (const c of connections) {
      const mine = c.source_device_id === d.id ? c.source_handle : c.target_device_id === d.id ? c.target_handle : null;
      if (mine !== "inlet" && mine !== "outlet" && mine !== "dose") continue;
      const other = boxes.get(c.source_device_id === d.id ? c.target_device_id : c.source_device_id);
      if (other) peers.push({ handle: mine, box: other });
    }
    const key = `${d.id}|${Math.round(me.x)},${Math.round(me.y)}|${peers.map((p) => `${p.handle}:${Math.round(p.box.x)},${Math.round(p.box.y)}`).join(";")}`;
    const hit = autoCache.get(key);
    if (hit) return hit;
    const next = autoReactorPiping(d.type, d.config, { x: me.x - off(d).dx, y: me.y - off(d).dy }, peers);
    const cfg = next ? withPiping(d.type, d.config, next) : d.config;
    autoCache.set(key, cfg);
    return cfg;
  };
  /** Where a handle sits on its unit and which way the pipe leaves it (unit-local canvas px). */
  const handleOf = (d: AccessibleDevice | undefined, id: string): Handle | ((boxes: Map<string, Box>) => Handle | undefined) | undefined => {
    if (!d) return undefined;
    if (isReactorType(d.type)) {
      return (boxes) => {
        const h = reactorPortPoints(d.type, autoConfig(d, boxes))[id];
        return h ? { ...h, x: h.x - off(d).dx, y: h.y - off(d).dy } : undefined;
      };
    }
    const saved = parsePipeFittingConfig(d.config);
    // A fitting faces the way the layout turns it (or the way it is saved).
    return () => {
      const o = plan.reorient ? orient.get(d.id) : undefined;
      const cfg = o
        ? { ...saved, ...(saved.kind !== "cross" ? { rotation: o.rotation as typeof saved.rotation } : {}), ...(fittingCanFlip(saved.kind) ? { flip: o.flip } : {}) }
        : saved;
      const seat = fittingHandlePoint(cfg, id);
      if (!seat) return undefined;
      const out = fittingHandleOutward(cfg, id);
      return { x: seat.x * 0.6, y: seat.y * 0.6, dx: Math.round(out.dx), dy: Math.round(out.dy) };
    };
  };
  /** Rotation and flip the layout gives each fitting (while trying styles, then the winner's). */
  const orient = new Map<string, { rotation: number; flip: boolean }>();
  const pipeLinks: Pipe[] = connections.map((c) => ({
    a: c.source_device_id,
    b: c.target_device_id,
    ha: handleOf(byId.get(c.source_device_id), c.source_handle),
    hb: handleOf(byId.get(c.target_device_id), c.target_handle),
  }));
  let usedStyle: LayoutStyle | null = null;
  const changed = new Set<string>();
  /** Reactors whose lid ports this request rearranged (saved with the nozzle directions). */
  const changedConfig = new Set<string>();
  // With a whole-plant style the dose valve sits on the right of the lid (feeds arrive from
  // the left), as the layout assumed.
  if (plan.style) {
    for (const reactor of devices) {
      if (reactor.type !== "bioreactor") continue;
      const cfg = parseBioreactorConfig(reactor.config);
      if (!cfg.ports.slots.includes("dose") || cfg.ports.slots[cfg.ports.slots.length - 1] === "dose") continue;
      const unit = toLayoutUnit(reactor);
      cfg.ports = buildReactorPorts(cfg, unit.measure, true, "right");
      reactor.config = { ...reactor.config, ...toBioreactorConfigPatch(cfg) };
      changedConfig.add(reactor.id);
    }
  }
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
            // Horizontal first: the canvas is wide. A single column is only used when asked for.
            { style: "row" },
            { style: "cascade" },
            ...[3, 4].filter((c) => c < reactorCount).map((columns) => ({ style: "grid" as const, columns })),
          ]
        : [{ style: plan.style, columns: plan.columns }];
    let best: { solved: ReturnType<typeof solvePlantLayout>; style: LayoutStyle; score: number } | null = null;
    for (const c of candidates) {
      const trial = solvePlantLayout(layoutPlan, [], c);
      orient.clear();
      for (const [id, at] of trial.placements) orient.set(id, { rotation: at.rotation, flip: at.flip });
      const boxes = new Map<string, Box>();
      for (const [id, at] of trial.placements) {
        const d = byId.get(id);
        if (d) boxes.set(id, solidAt(d, at.x, at.y));
      }
      const small = (id: string) => !isReactorType(byId.get(id)?.type ?? "");
      separate(boxes, small);
      relieve(boxes, pipeLinks, small);
      const mess = layoutMess(boxes, pipeLinks);
      // Prefer a landscape plant: every bit taller than 3:4 (height:width) costs like a crossing pipe.
      const all = [...boxes.values()];
      const width = Math.max(...all.map((b) => b.x + b.w)) - Math.min(...all.map((b) => b.x));
      const height = Math.max(...all.map((b) => b.y + b.h)) - Math.min(...all.map((b) => b.y));
      const tall = width > 0 ? Math.max(0, height / width - 0.75) : 0;
      const score = mess.score + tall * 60;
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
    orient.clear();
    for (const [id, at] of solved.placements) orient.set(id, { rotation: at.rotation, flip: at.flip });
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
    const here = pos.get(m.id) ?? solidAt(d, 80, 60);
    let { x, y } = here;
    if (m.next_to) {
      const n = byId.get(m.next_to.id);
      const at = pos.get(m.next_to.id);
      if (!n || !at) {
        outcome.failed.push(m.label);
        continue;
      }
      const me = here;
      const other = at;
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
    // Coordinates the user gives are the node's top-left on the canvas.
    if (m.x !== undefined) x = m.x + off(d).dx;
    if (m.y !== undefined) y = m.y + off(d).dy;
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
    const mayMove = (id: string) => (plan.style ? !isReactorType(byId.get(id)?.type ?? "") || movedByMe.has(id) : movedByMe.has(id));
    separate(pos, mayMove);
    // Small units that a pipe runs through are moved to the nearest clear spot.
    relieve(pos, pipeLinks, (id) => mayMove(id) && !isReactorType(byId.get(id)?.type ?? ""));
    for (const [id, b] of pos) if (before.get(id) !== `${b.x},${b.y}`) changed.add(id);
  }
  outcome.style = usedStyle;
  outcome.overlaps = layoutMess(pos, pipeLinks).overlaps;

  for (const id of changed) {
    const d = byId.get(id);
    const at = pos.get(id);
    if (!d || !at) continue;
    try {
      await upsertPlantLayout({ plantId, deviceId: id, x: Math.round(at.x - off(d).dx), y: Math.round(at.y - off(d).dy) });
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
  // Each reactor's inlet, outlet and dose inlet turn towards their pipes (as on the canvas).
  for (const reactor of devices) {
    if (!isReactorType(reactor.type)) continue;
    const auto = autoConfig(reactor, pos);
    const next = auto !== reactor.config ? auto : changedConfig.has(reactor.id) ? reactor.config : null;
    if (!next) continue;
    try {
      await updateMyDeviceConfig(reactor.id, next);
      outcome.doseTurned++;
    } catch {
      outcome.failed.push(label(reactor));
    }
  }
  notifyDevicesChanged();
  return outcome;
}
