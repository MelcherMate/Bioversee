/**
 * Geometry-aware P&ID layout & auto-orientation solver for Opi plant builds.
 *
 * Places series-connected reactors in a clean diagonal cascade so outlet->inlet
 * pipes run horizontally with zero overlap, tucks each reactor's dedicated utilities
 * into a tidy unit cell (jacket_utility centered underneath, air_compressor
 * lower-left outside the jacket elbow, dose_utility level with the dose valve past the wall),
 * aligns inline feed/drain chains to exact nozzle heights, and auto-rotates/flips
 * fittings to face their connected ports.
 */
import { layoutFromGeometry } from "../components/Canvas/bioreactorLayout";
import { EQUIPMENT_DRAW_SIZE } from "../components/process-equipment/geometry";
import { layoutProcessVessel } from "../components/process-vessel/processVesselLayout";
import {
  defaultProcessVesselConfig,
  applyProcessVesselSpec,
  isProcessVesselKind,
} from "./processVesselConfig";
import {
  defaultBioreactorConfig,
  defaultBioreactorGeometry,
  parseBioreactorConfig,
  type BioreactorConfig,
  type PipeDirection,
} from "./bioreactorGeometry";
import {
  defaultPipeFittingConfig,
  defaultPipeSensorConfig,
  fittingCanFlip,
  fittingHandlePoint,
  type PipeFittingConfig,
  type PipeFittingRotation,
  type PipeFittingTileKind,
} from "./pipeFittings";
import type { PortItemKind, PortSensorKind } from "./reactorPorts";

/** Shared scale factor matching ReactorNode.tsx and PipeFittingNode.tsx. */
const SCALE = 0.6;
const FITTING_BOX = EQUIPMENT_DRAW_SIZE * SCALE; // 144 x 144 px

export type LayoutUnit = {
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
  dose_side?: "left" | "right";
  inlet_dir?: PipeDirection;
  outlet_dir?: PipeDirection;
  rotation?: PipeFittingRotation;
  flip?: boolean;
};

export type LayoutEnd = { ref: string } | { device_id: string; kind: string };
export type LayoutPipe = {
  from: LayoutEnd;
  from_port: string;
  to: LayoutEnd;
  to_port: string;
};

export type LayoutPlan = {
  units: LayoutUnit[];
  pipes: LayoutPipe[];
};

export type SolvedPlacement = {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: PipeFittingRotation;
  flip: boolean;
  /** Nozzle directions chosen automatically for bioreactors when not fixed by the plan. */
  inletDir?: PipeDirection;
  outletDir?: PipeDirection;
};

export type ExistingNodeAnchor = {
  id: string;
  kind: string;
  x: number;
  y: number;
  config?: Record<string, unknown>;
};

export type SolvedLayout = {
  placements: Map<string, SolvedPlacement>;
  /** Human-readable strategy summary for the chat progress log. */
  strategy: "cascade" | "parallel" | "single" | "mixed";
  rotatedCount: number;
  flippedCount: number;
};

const isReactor = (kind: string) =>
  kind === "bioreactor" ||
  kind === "membrane_bioreactor" ||
  kind === "storage_tank" ||
  kind === "clarifier";

/** Builds lid port slots honoring requested dosing side (default right). */
export function buildReactorPorts(
  config: BioreactorConfig,
  measure?: string[],
  dosing?: boolean,
  doseSide: "left" | "right" = "right"
): BioreactorConfig["ports"] {
  const probes = (
    measure ?? ["pressure", "temperature", "ph"]
  ) as PortItemKind[];
  const wantDose = dosing !== false;
  const items: PortItemKind[] = !wantDose
    ? probes
    : doseSide === "left"
      ? ["dose", ...probes]
      : [...probes, "dose"];
  const count = Math.max(6, items.length);
  const slots: (PortItemKind | null)[] = Array(count).fill(null);
  if (!wantDose) {
    items.forEach((item, i) => {
      slots[i] = item;
    });
  } else if (doseSide === "left") {
    slots[0] = "dose";
    probes.forEach((p, i) => {
      if (i + 1 < count) slots[i + 1] = p;
    });
  } else {
    probes.forEach((p, i) => {
      if (i < count - 1) slots[i] = p;
    });
    slots[count - 1] = "dose";
  }
  return { count, slots };
}

/** Exact node-local handle coords (in canvas px) for a bioreactor or process vessel config. */
function reactorGeometryMetrics(
  unit: LayoutUnit,
  inletDir: PipeDirection,
  outletDir: PipeDirection
) {
  if (isProcessVesselKind(unit.kind)) {
    const pv = applyProcessVesselSpec(defaultProcessVesselConfig(unit.kind), unit);
    pv.piping.inlet = inletDir;
    pv.piping.outlet =
      unit.kind === "clarifier" && outletDir === "straight" ? "right" : outletDir;
    pv.piping.sludge = outletDir;
    const l = layoutProcessVessel(pv);
    const pt = (p: { x: number; y: number }) => ({
      x: p.x * SCALE,
      y: p.y * SCALE,
    });
    const inPt = pt(l.ports.inlet);
    const outPt = pt(l.ports.outlet);
    const sludgePt = l.ports.sludge ? pt(l.ports.sludge) : outPt;
    return {
      w: l.cardWidth * SCALE,
      h: l.cardHeight * SCALE,
      centerX: (l.cardWidth / 2) * SCALE,
      vesselLeft: l.chamber.left * SCALE,
      vesselRight: (l.chamber.left + l.chamber.width) * SCALE,
      ports: {
        inlet: inPt,
        outlet: outPt,
        sludge: sludgePt,
        jacket_in: pt(l.ports.jacket_in),
        jacket_out: pt(l.ports.jacket_out),
        air: inPt,
        dose: pt(l.ports.dose),
      },
    };
  }
  const cfg = defaultBioreactorConfig();
  if (unit.shape) cfg.vessel_shape = unit.shape;
  cfg.piping.inlet = inletDir;
  cfg.piping.outlet = outletDir;
  if (typeof unit.stirrer === "boolean") cfg.equipment.stirrer = unit.stirrer;
  if (typeof unit.aerator === "boolean") cfg.equipment.aerator = unit.aerator;
  if (typeof unit.thermal_jacket === "boolean")
    cfg.equipment.thermal_jacket = unit.thermal_jacket;
  if (typeof unit.dosing === "boolean") cfg.equipment.dosing = unit.dosing;
  cfg.ports = buildReactorPorts(
    cfg,
    unit.measure,
    unit.dosing,
    unit.dose_side ?? "right"
  );
  const l = layoutFromGeometry(
    defaultBioreactorGeometry(),
    cfg.vessel_shape,
    cfg.piping,
    cfg.ports
  );
  const pt = (id: keyof typeof l.ports) => ({
    x: (l.wrapperMarginLeft + l.ports[id].x) * SCALE,
    y: (l.wrapperMarginTop + l.ports[id].y) * SCALE,
  });
  return {
    w: l.cardWidth * SCALE,
    h: l.cardHeight * SCALE,
    centerX: (l.wrapperMarginLeft + l.cardWidth / 2) * SCALE,
    /** Right and left outer wall of the vessel (node-local). */
    vesselRight: (l.wrapperMarginLeft + l.vessel.right) * SCALE,
    vesselLeft: (l.wrapperMarginLeft + l.vessel.left) * SCALE,
    ports: {
      inlet: pt("inlet"),
      outlet: pt("outlet"),
      jacket_in: pt("jacket_in"),
      jacket_out: pt("jacket_out"),
      air: pt("air"),
      dose: pt("dose"),
    },
  };
}

/**
 * Where a dosing unit goes so its line to the lid dose valve is one straight run: level
 * with the valve's sideways nipple, just past the vessel wall on the valve's side, its
 * outlet facing the valve. Returns the unit's top-left in the reactor's node coords.
 */
function doseUnitSpot(m: { ports: { dose: { x: number; y: number } }; centerX: number; vesselRight: number; vesselLeft: number }) {
  const onRight = m.ports.dose.x >= m.centerX;
  const cfg = { ...defaultPipeFittingConfig("dose_utility", "wide"), flip: onRight };
  const seat = fittingHandlePoint(cfg, "outlet");
  const outY = seat ? seat.y * SCALE : FITTING_BOX / 2;
  const outX = seat ? seat.x * SCALE : onRight ? 0 : FITTING_BOX;
  const GAP = 40;
  const x = onRight
    ? Math.max(m.ports.dose.x + 60, m.vesselRight + GAP) - outX
    : Math.min(m.ports.dose.x - 60, m.vesselLeft - GAP) - outX;
  return { x, y: m.ports.dose.y - outY, flip: onRight };
}

/** Default fitting config used purely for handle coordinate lookups. */
function baseFittingConfig(
  unit: LayoutUnit,
  rotation: PipeFittingRotation,
  flip: boolean
): PipeFittingConfig {
  const cfg =
    unit.kind === "sensor"
      ? defaultPipeSensorConfig((unit.sensor_kind ?? "temperature") as PortSensorKind)
      : defaultPipeFittingConfig(unit.kind as PipeFittingTileKind, "wide");
  return {
    ...cfg,
    rotation,
    ...(fittingCanFlip(cfg.kind) ? { flip } : {}),
  };
}

function handleOffset(
  unit: LayoutUnit,
  portId: string,
  rotation: PipeFittingRotation,
  flip: boolean,
  inletDir?: PipeDirection,
  outletDir?: PipeDirection
): { x: number; y: number } {
  if (isReactor(unit.kind)) {
    const m = reactorGeometryMetrics(
      unit,
      inletDir ?? unit.inlet_dir ?? "straight",
      outletDir ?? unit.outlet_dir ?? "straight"
    );
    const p = m.ports[portId as keyof typeof m.ports];
    return p ?? { x: m.w / 2, y: m.h / 2 };
  }
  const cfg = baseFittingConfig(unit, rotation, flip);
  const seat = fittingHandlePoint(cfg, portId);
  if (!seat) return { x: FITTING_BOX / 2, y: FITTING_BOX / 2 };
  return { x: seat.x * SCALE, y: seat.y * SCALE };
}

type Adj = {
  peer: string;
  myPort: string;
  peerPort: string;
  dir: "out" | "in";
};

function buildAdjacency(plan: LayoutPlan): Map<string, Adj[]> {
  const adj = new Map<string, Adj[]>(plan.units.map((u) => [u.ref, []]));
  for (const p of plan.pipes) {
    if (!("ref" in p.from) || !("ref" in p.to)) continue;
    adj.get(p.from.ref)?.push({
      peer: p.to.ref,
      myPort: p.from_port,
      peerPort: p.to_port,
      dir: "out",
    });
    adj.get(p.to.ref)?.push({
      peer: p.from.ref,
      myPort: p.to_port,
      peerPort: p.from_port,
      dir: "in",
    });
  }
  return adj;
}

/**
 * Picks clean rotation/flip for a fitting based on the relative positions of
 * its connected neighbors (respecting any explicit rotation/flip set by Opi).
 */
function pickFittingOrientation(
  unit: LayoutUnit,
  pos: { x: number; y: number },
  peers: Adj[],
  placements: Map<string, SolvedPlacement>,
  unitByRef: Map<string, LayoutUnit>
): { rotation: PipeFittingRotation; flip: boolean } {
  const explicitRot = unit.rotation;
  const explicitFlip = unit.flip;
  if (explicitRot !== undefined && explicitFlip !== undefined) {
    return { rotation: explicitRot, flip: fittingCanFlip(unit.kind as PipeFittingTileKind) && explicitFlip };
  }
  const myCx = pos.x + FITTING_BOX / 2;
  const myCy = pos.y + FITTING_BOX / 2;

  const peerCenter = (a: Adj) => {
    const pp = placements.get(a.peer);
    const pu = unitByRef.get(a.peer);
    if (!pp || !pu) return null;
    const h = handleOffset(pu, a.peerPort, pp.rotation, pp.flip, pp.inletDir, pp.outletDir);
    return { x: pp.x + h.x, y: pp.y + h.y };
  };

  // Forks: orient stem toward stem neighbor and branches toward branch centroid.
  if (unit.kind === "fork2" || unit.kind === "fork3") {
    const stemEdge = peers.find((a) => a.myPort === "stem");
    const branchEdges = peers.filter((a) => a.myPort !== "stem");
    const stemPt = stemEdge ? peerCenter(stemEdge) : null;
    const bPts = branchEdges.map(peerCenter).filter((x): x is { x: number; y: number } => Boolean(x));
    let dx = 0;
    let dy = 1;
    if (stemPt && bPts.length) {
      const bx = bPts.reduce((s, p) => s + p.x, 0) / bPts.length;
      const by = bPts.reduce((s, p) => s + p.y, 0) / bPts.length;
      dx = bx - stemPt.x;
      dy = by - stemPt.y;
    } else if (stemPt) {
      dx = myCx - stemPt.x;
      dy = myCy - stemPt.y;
    } else if (bPts.length) {
      const bx = bPts.reduce((s, p) => s + p.x, 0) / bPts.length;
      const by = bPts.reduce((s, p) => s + p.y, 0) / bPts.length;
      dx = bx - myCx;
      dy = by - myCy;
    }
    let rot: PipeFittingRotation = 0;
    let flip = false;
    if (Math.abs(dx) > Math.abs(dy)) {
      // Branches right -> stem left (270°); branches left -> stem right (90°).
      rot = dx >= 0 ? 270 : 90;
      flip = false;
    } else if (dy < 0) {
      // Branches above -> flip stem down.
      rot = 0;
      flip = true;
    }
    return {
      rotation: explicitRot ?? rot,
      flip: explicitFlip ?? flip,
    };
  }

  // Single-port sources: point outlet toward target.
  if (
    unit.kind === "water_source" ||
    unit.kind === "air_compressor" ||
    unit.kind === "dose_utility" ||
    unit.kind === "coagulant_utility"
  ) {
    const out = peers[0];
    const pt = out ? peerCenter(out) : null;
    if (pt) {
      const dx = pt.x - myCx;
      return {
        rotation: explicitRot ?? 0,
        flip: explicitFlip ?? dx < -12,
      };
    }
  }

  // Single-port sink: point inlet toward source.
  if (unit.kind === "water_sink") {
    const inc = peers[0];
    const pt = inc ? peerCenter(inc) : null;
    if (pt) {
      const dx = pt.x - myCx;
      return {
        rotation: explicitRot ?? 0,
        flip: explicitFlip ?? dx > 12,
      };
    }
  }

  // Jacket utility: mirror horizontally if return/supply ports would cross.
  if (unit.kind === "jacket_utility") {
    const inEdge = peers.find((a) => a.myPort === "inlet");
    const outEdge = peers.find((a) => a.myPort === "outlet");
    const inPt = inEdge ? peerCenter(inEdge) : null;
    const outPt = outEdge ? peerCenter(outEdge) : null;
    let flip = false;
    if (inPt && outPt && outPt.x > inPt.x + 10) {
      flip = true;
    }
    return {
      rotation: explicitRot ?? 0,
      flip: explicitFlip ?? flip,
    };
  }

  // Inline equipment (pump, valve, sensor, storage_tank, uv_reactor, clarifier, membrane_cell): orient along flow direction.
  if (
    unit.kind === "pump" ||
    unit.kind === "valve" ||
    unit.kind === "sensor" ||
    unit.kind === "storage_tank" ||
    unit.kind === "uv_reactor" ||
    unit.kind === "clarifier" ||
    unit.kind === "membrane_cell"
  ) {
    const inEdge = peers.find((a) => a.myPort === "inlet" || a.dir === "in");
    const outEdge = peers.find((a) => a.myPort === "outlet" || a.dir === "out");
    const inPt = inEdge ? peerCenter(inEdge) : null;
    const outPt = outEdge ? peerCenter(outEdge) : null;
    if (inPt && outPt) {
      const dx = outPt.x - inPt.x;
      const dy = outPt.y - inPt.y;
      if (unit.kind === "valve" || unit.kind === "sensor" || unit.kind === "uv_reactor") {
        if (Math.abs(dy) > Math.abs(dx) * 1.3) {
          return {
            rotation: explicitRot ?? (dy >= 0 ? 90 : 270),
            flip: explicitFlip ?? false,
          };
        }
        return {
          rotation: explicitRot ?? (dx < -20 ? 180 : 0),
          flip: explicitFlip ?? false,
        };
      }
      // Pump, storage_tank, clarifier, membrane_cell: keep upright and mirror horizontally if flow runs right->left.
      return {
        rotation: explicitRot ?? 0,
        flip: explicitFlip ?? dx < -20,
      };
    }
  }

  return {
    rotation: explicitRot ?? 0,
    flip: fittingCanFlip(unit.kind as PipeFittingTileKind) ? Boolean(explicitFlip) : false,
  };
}

/** Pushes apart any accidentally overlapping bounding boxes without disturbing anchored reactors. */
function resolveOverlaps(
  placements: Map<string, SolvedPlacement>,
  fixedRefs: Set<string>
) {
  const keys = [...placements.keys()];
  const pad = 28;
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const aKey = keys[i]!;
        const bKey = keys[j]!;
        const a = placements.get(aKey)!;
        const b = placements.get(bKey)!;
        const aFix = fixedRefs.has(aKey);
        const bFix = fixedRefs.has(bKey);
        if (aFix && bFix) continue;
        const overlapX = Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y, b.y);
        if (overlapX > 0 && overlapY > 0) {
          const pushTarget = aFix ? b : bFix ? a : b;
          const other = pushTarget === b ? a : b;
          if (overlapY <= overlapX) {
            const sign = pushTarget.y + pushTarget.h / 2 >= other.y + other.h / 2 ? 1 : -1;
            pushTarget.y += sign * (overlapY + 8);
          } else {
            const sign = pushTarget.x + pushTarget.w / 2 >= other.x + other.w / 2 ? 1 : -1;
            pushTarget.x += sign * (overlapX + 8);
          }
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
}

/** Computes node-local metrics for an existing reactor using its actual saved config. */
function existingReactorMetrics(anchor: ExistingNodeAnchor, dose?: "right" | "left" | "up") {
  const cfg = parseBioreactorConfig(anchor.config ?? {});
  const l = layoutFromGeometry(
    defaultBioreactorGeometry(),
    cfg.vessel_shape,
    dose ? { ...cfg.piping, dose } : cfg.piping,
    cfg.ports
  );
  const pt = (id: keyof typeof l.ports) => ({
    x: (l.wrapperMarginLeft + l.ports[id].x) * SCALE,
    y: (l.wrapperMarginTop + l.ports[id].y) * SCALE,
  });
  return {
    w: l.cardWidth * SCALE,
    h: l.cardHeight * SCALE,
    centerX: (l.wrapperMarginLeft + l.cardWidth / 2) * SCALE,
    vesselRight: (l.wrapperMarginLeft + l.vessel.right) * SCALE,
    vesselLeft: (l.wrapperMarginLeft + l.vessel.left) * SCALE,
    ports: {
      inlet: pt("inlet"),
      outlet: pt("outlet"),
      jacket_in: pt("jacket_in"),
      jacket_out: pt("jacket_out"),
      air: pt("air"),
      dose: pt("dose"),
    },
  };
}

/**
 * How reactors are arranged:
 * - cascade: one stage per column, each stage lower than the last (the default; series
 *   lines run cleanly from one outlet to the next inlet);
 * - row: every reactor side by side in one row;
 * - column: every reactor in one column;
 * - grid: rows of `columns` reactors (default: about square).
 * Each reactor keeps its own utilities (jacket, air, dosing) around it in every style.
 */
export type LayoutStyle = "cascade" | "row" | "column" | "grid";
export type LayoutOptions = { style?: LayoutStyle; columns?: number };

type DoseDir = "right" | "left" | "up";
const DOSE_DIRS: { dir: DoseDir; d: [number, number] }[] = [
  { dir: "up", d: [0, -1] },
  { dir: "right", d: [1, 0] },
  { dir: "left", d: [-1, 0] },
];

/**
 * Which way a reactor's lid dose inlet should point (right, left, or turned 90° up) so the
 * pipe to its dosing unit has the fewest corners. Pipes on the canvas run orthogonally out
 * of a port, so: 0 corners when the unit lies straight ahead of the nipple, 1 when it is
 * ahead and off to one side, 2 when it is behind. On a tie "up" wins (a sideways pipe
 * runs past the other lid instruments), then the way that does not cross under the
 * stirrer motor, then the shorter pipe.
 * `reactor` is the reactor's top-left on the canvas; `unit` the dosing unit's box.
 */
export function pickDoseDirection(
  reactor: { x: number; y: number; config?: Record<string, unknown> },
  unit: { x: number; y: number; w: number; h: number }
): DoseDir {
  let best: { dir: DoseDir; score: number } | null = null;
  for (const { dir, d } of DOSE_DIRS) {
    const m = existingReactorMetrics({ id: "", kind: "bioreactor", x: 0, y: 0, config: reactor.config }, dir);
    const px = reactor.x + m.ports.dose.x;
    const py = reactor.y + m.ports.dose.y;
    // Where the dosing unit's pipe would join: the side of its box facing the port.
    const tx = Math.min(Math.max(px, unit.x), unit.x + unit.w);
    const ty = unit.y + unit.h / 2;
    const vx = tx - px;
    const vy = ty - py;
    const along = vx * d[0] + vy * d[1];
    const across = Math.abs(vx * d[1] - vy * d[0]);
    const corners = along > 12 ? (across < 8 ? 0 : 1) : 2;
    // A sideways nipple that points at the reactor centre runs under the stirrer motor.
    const valveX = reactor.x + m.ports.dose.x - (dir === "right" ? 34 : dir === "left" ? -34 : 0);
    const centre = reactor.x + m.centerX;
    const crossesMotor =
      (dir === "right" && valveX < centre && tx > centre) || (dir === "left" && valveX > centre && tx < centre);
    // Fewest corners first. On a tie, rising up wins: a pipe leaving sideways at valve
    // height runs past the other lid instruments.
    const sideways = dir === "up" ? 0 : 10;
    const score = corners * 100 + sideways + (crossesMotor ? 30 : 0) + (Math.abs(vx) + Math.abs(vy)) / 100;
    if (!best || score < best.score) best = { dir, score };
  }
  return best!.dir;
}

/** Canvas size of a saved unit (reactors from their real config, fittings a fixed box). */
export function nodeSize(kind: string, config?: Record<string, unknown>): { w: number; h: number } {
  if (!isReactor(kind)) return { w: FITTING_BOX, h: FITTING_BOX };
  const m = existingReactorMetrics({ id: "", kind, x: 0, y: 0, config });
  return { w: m.w, h: m.h };
}

export function solvePlantLayout(
  plan: LayoutPlan,
  existingAnchors: ExistingNodeAnchor[] = [],
  options: LayoutOptions = {}
): SolvedLayout {
  const unitByRef = new Map(plan.units.map((u) => [u.ref, u]));
  const adj = buildAdjacency(plan);
  const placements = new Map<string, SolvedPlacement>();
  const reactors = plan.units.filter((u) => isReactor(u.kind));
  const existingById = new Map(existingAnchors.map((a) => [a.id, a]));

  // Check if new units attach directly to existing reactors (e.g. attach_utilities).
  const existingAttached = new Map<string, { anchor: ExistingNodeAnchor; role: "jacket" | "air" | "dose" }>();
  if (existingById.size > 0) {
    for (const u of plan.units) {
      if (isReactor(u.kind)) continue;
      if (
        u.kind !== "jacket_utility" &&
        u.kind !== "dose_utility" &&
        u.kind !== "coagulant_utility" &&
        u.kind !== "air_compressor"
      )
        continue;
      for (const p of plan.pipes) {
        const fromExisting = "device_id" in p.from ? existingById.get(p.from.device_id) : undefined;
        const toExisting = "device_id" in p.to ? existingById.get(p.to.device_id) : undefined;
        const fromIsMe = "ref" in p.from && p.from.ref === u.ref;
        const toIsMe = "ref" in p.to && p.to.ref === u.ref;
        const target = fromIsMe && toExisting && isReactor(toExisting.kind)
          ? toExisting
          : toIsMe && fromExisting && isReactor(fromExisting.kind)
            ? fromExisting
            : undefined;
        if (target) {
          const role =
            u.kind === "jacket_utility"
              ? "jacket"
              : u.kind === "dose_utility" || u.kind === "coagulant_utility"
                ? "dose"
                : "air";
          existingAttached.set(u.ref, { anchor: target, role });
          break;
        }
      }
    }
  }

  // If all new units are utilities attached to existing reactors, place each directly beside/under its reactor!
  if (reactors.length === 0 && existingAttached.size > 0) {
    for (const u of plan.units) {
      const info = existingAttached.get(u.ref);
      if (!info) continue;
      const m = existingReactorMetrics(info.anchor);
      const rx = info.anchor.x;
      const ry = info.anchor.y;
      if (info.role === "jacket") {
        const flipAuto = m.ports.jacket_in.x > m.ports.jacket_out.x;
        placements.set(u.ref, {
          x: Math.round(rx + m.centerX - FITTING_BOX / 2),
          y: Math.round(ry + m.h + 110),
          w: FITTING_BOX,
          h: FITTING_BOX,
          rotation: u.rotation ?? 0,
          flip: u.flip ?? flipAuto,
        });
      } else if (info.role === "air") {
        const onRight = m.ports.air.x > m.centerX;
        placements.set(u.ref, {
          x: Math.round(onRight ? rx + m.w + 70 : rx - FITTING_BOX - 70),
          y: Math.round(ry + m.h - 40),
          w: FITTING_BOX,
          h: FITTING_BOX,
          rotation: u.rotation ?? 0,
          flip: u.flip ?? onRight,
        });
      } else {
        const spot = doseUnitSpot(m);
        const onRight = spot.flip;
        placements.set(u.ref, {
          x: Math.round(rx + spot.x),
          y: Math.round(ry + spot.y),
          w: FITTING_BOX,
          h: FITTING_BOX,
          rotation: u.rotation ?? 0,
          flip: u.flip ?? onRight,
        });
      }
    }
    const maxY = Math.max(...existingAnchors.map((a) => a.y + 520), 0);
    let extraX = 80;
    for (const u of plan.units) {
      if (placements.has(u.ref)) continue;
      placements.set(u.ref, {
        x: extraX,
        y: maxY + 180,
        w: FITTING_BOX,
        h: FITTING_BOX,
        rotation: u.rotation ?? 0,
        flip: fittingCanFlip(u.kind as PipeFittingTileKind) ? Boolean(u.flip) : false,
      });
      extraX += FITTING_BOX + 70;
    }
    return {
      placements,
      strategy: "mixed",
      rotatedCount: [...placements.values()].filter((p) => p.rotation !== 0).length,
      flippedCount: [...placements.values()].filter((p) => p.flip).length,
    };
  }

  // If there are no reactors at all, fall back to a crisp horizontal flow chain.
  if (reactors.length === 0) {
    const col = new Map<string, number>();
    const queue = plan.units
      .filter((u) => !(adj.get(u.ref) ?? []).some((a) => a.dir === "in"))
      .map((u) => u.ref);
    if (!queue.length && plan.units[0]) queue.push(plan.units[0].ref);
    for (const r of queue) col.set(r, 0);
    for (let guard = 0; guard < plan.units.length * plan.units.length && queue.length; guard++) {
      const r = queue.shift()!;
      for (const a of adj.get(r) ?? []) {
        if (a.dir !== "out") continue;
        const c = (col.get(r) ?? 0) + 1;
        if (c > (col.get(a.peer) ?? -1) && c < plan.units.length) {
          col.set(a.peer, c);
          queue.push(a.peer);
        }
      }
    }
    const rowFill = new Map<number, number>();
    for (const u of plan.units) {
      const c = col.get(u.ref) ?? 0;
      const r = rowFill.get(c) ?? 0;
      rowFill.set(c, r + 1);
      placements.set(u.ref, {
        x: c * (FITTING_BOX + 70),
        y: r * (FITTING_BOX + 56),
        w: FITTING_BOX,
        h: FITTING_BOX,
        rotation: u.rotation ?? 0,
        flip: fittingCanFlip(u.kind as PipeFittingTileKind) ? Boolean(u.flip) : false,
      });
    }
    for (const u of plan.units) {
      const p = placements.get(u.ref)!;
      const o = pickFittingOrientation(u, p, adj.get(u.ref) ?? [], placements, unitByRef);
      p.rotation = o.rotation;
      p.flip = o.flip;
    }
    return {
      placements,
      strategy: "parallel",
      rotatedCount: [...placements.values()].filter((p) => p.rotation !== 0).length,
      flippedCount: [...placements.values()].filter((p) => p.flip).length,
    };
  }

  // 1. Identify local utilities belonging to a single reactor (jacket, air, dose).
  const localParent = new Map<string, { reactor: string; role: "jacket" | "air" | "dose" }>();
  for (const u of plan.units) {
    if (isReactor(u.kind)) continue;
    const peers = adj.get(u.ref) ?? [];
    const reactorPeers = [...new Set(peers.filter((a) => isReactor(unitByRef.get(a.peer)?.kind ?? "")).map((a) => a.peer))];
    if (reactorPeers.length !== 1) continue;
    const rRef = reactorPeers[0]!;
    if (
      u.kind === "jacket_utility" &&
      peers.every((a) => a.peer === rRef && (a.peerPort === "jacket_in" || a.peerPort === "jacket_out"))
    ) {
      localParent.set(u.ref, { reactor: rRef, role: "jacket" });
    } else if (
      u.kind === "air_compressor" &&
      peers.every((a) => a.peer === rRef && a.peerPort === "air")
    ) {
      localParent.set(u.ref, { reactor: rRef, role: "air" });
    } else if (
      u.kind === "dose_utility" &&
      peers.every((a) => a.peer === rRef && a.peerPort === "dose")
    ) {
      localParent.set(u.ref, { reactor: rRef, role: "dose" });
    }
  }

  // 2. Build reactor-to-reactor directed graph (walking through inline fittings).
  const reactorSet = new Set(reactors.map((r) => r.ref));
  const rNext = new Map<string, string[]>(reactors.map((r) => [r.ref, []]));
  const rPrev = new Map<string, string[]>(reactors.map((r) => [r.ref, []]));
  const findDownstreamReactors = (start: string): string[] => {
    const found: string[] = [];
    const seen = new Set<string>([start]);
    const stack: string[] = [];
    for (const a of adj.get(start) ?? []) {
      if (a.dir === "out" && a.myPort !== "jacket_out") stack.push(a.peer);
    }
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      if (reactorSet.has(cur)) {
        found.push(cur);
        continue;
      }
      if (localParent.has(cur)) continue;
      for (const a of adj.get(cur) ?? []) {
        if (a.dir === "out") stack.push(a.peer);
      }
    }
    return found;
  };
  for (const r of reactors) {
    for (const target of findDownstreamReactors(r.ref)) {
      if (!rNext.get(r.ref)!.includes(target)) {
        rNext.get(r.ref)!.push(target);
        rPrev.get(target)!.push(r.ref);
      }
    }
  }

  // 3. Assign reactor stages (longest-path depth) and parallel rows.
  const stage = new Map<string, number>();
  const rQueue = reactors.filter((r) => (rPrev.get(r.ref)?.length ?? 0) === 0).map((r) => r.ref);
  if (!rQueue.length) rQueue.push(reactors[0]!.ref);
  for (const r of rQueue) stage.set(r, 0);
  for (let guard = 0; guard < reactors.length * reactors.length && rQueue.length; guard++) {
    const r = rQueue.shift()!;
    for (const n of rNext.get(r) ?? []) {
      const c = (stage.get(r) ?? 0) + 1;
      if (c > (stage.get(n) ?? -1) && c < reactors.length) {
        stage.set(n, c);
        rQueue.push(n);
      }
    }
  }
  for (const r of reactors) {
    if (!stage.has(r.ref)) stage.set(r.ref, 0);
  }
  const byStage = new Map<number, LayoutUnit[]>();
  for (const r of reactors) {
    const s = stage.get(r.ref) ?? 0;
    const list = byStage.get(s) ?? [];
    list.push(r);
    byStage.set(s, list);
  }
  const sortedStages = [...byStage.keys()].sort((a, b) => a - b);
  const maxStageCount = sortedStages.length;
  const maxParallel = Math.max(...[...byStage.values()].map((l) => l.length));
  const strategy: SolvedLayout["strategy"] =
    reactors.length === 1
      ? "single"
      : maxStageCount > 1 && maxParallel === 1
        ? "cascade"
        : maxStageCount === 1
          ? "parallel"
          : "mixed";

  // 4. Compute smart default nozzle directions for each reactor.
  const dirs = new Map<string, { inlet: PipeDirection; outlet: PipeDirection }>();
  for (const r of reactors) {
    const hasPrev = (rPrev.get(r.ref)?.length ?? 0) > 0;
    const hasNext = (rNext.get(r.ref)?.length ?? 0) > 0;
    const hasAnyIn = (adj.get(r.ref) ?? []).some((a) => a.peerPort === "inlet" || a.myPort === "inlet");
    const hasAnyOut = (adj.get(r.ref) ?? []).some((a) => a.peerPort === "outlet" || a.myPort === "outlet");
    const inlet: PipeDirection =
      r.inlet_dir ?? (hasPrev || hasAnyIn ? "left" : "straight");
    const outlet: PipeDirection =
      r.outlet_dir ?? (hasNext || hasAnyOut ? "right" : "straight");
    dirs.set(r.ref, { inlet, outlet });
  }

  // 5. Place reactors — diagonal cascade across stages so outlet->inlet pipes never overlap!
  const reactorFixed = new Set<string>();
  const maxVesselW = reactors.reduce((acc, r) => {
    const d = dirs.get(r.ref) ?? { inlet: "left" as const, outlet: "right" as const };
    return Math.max(acc, reactorGeometryMetrics(r, d.inlet, d.outlet).w);
  }, 480);
  const maxVesselH = reactors.reduce((acc, r) => {
    const d = dirs.get(r.ref) ?? { inlet: "left" as const, outlet: "right" as const };
    return Math.max(acc, reactorGeometryMetrics(r, d.inlet, d.outlet).h);
  }, 560);
  const CELL_STEP_X = Math.max(720, Math.round(maxVesselW + 240));
  const CASCADE_STEP_Y = Math.max(460, Math.round(maxVesselH * 0.78));
  const PARALLEL_STEP_Y = Math.max(980, Math.round(maxVesselH + 420));

  const hasAnyJacket = [...localParent.values()].some((v) => v.role === "jacket");
  const hasAnyDoseRight = reactors.some((r) => (r.dose_side ?? "right") === "right");
  const hasAnyAir = [...localParent.values()].some((v) => v.role === "air");
  const stageStepX =
    CELL_STEP_X +
    (hasAnyDoseRight ? 80 : 0) +
    (hasAnyAir ? 60 : 0);

  const startX = 280; // Leave clean space on the left for upstream feed source / air compressor
  const startY = 80;
  // Row / column / grid: reactors in flow order, placed on a regular grid instead of the cascade.
  const style = options.style ?? "cascade";
  const gridSlot = new Map<string, { col: number; row: number }>();
  if (style !== "cascade") {
    const ordered = sortedStages.flatMap((st) => byStage.get(st)!);
    const cols =
      style === "row"
        ? ordered.length
        : style === "column"
          ? 1
          : Math.max(1, Math.min(ordered.length, options.columns ?? Math.ceil(Math.sqrt(ordered.length))));
    ordered.forEach((r, i) => gridSlot.set(r.ref, { col: i % cols, row: Math.floor(i / cols) }));
  }

  for (const s of sortedStages) {
    const list = byStage.get(s)!;
    // Slight barycenter sort within each stage to keep series lines straight.
    if (s > 0 && list.length > 1) {
      list.sort((a, b) => {
        const avgY = (u: LayoutUnit) => {
          const ps = (rPrev.get(u.ref) ?? []).map((p) => placements.get(p)?.y ?? 0);
          return ps.length ? ps.reduce((x, y) => x + y, 0) / ps.length : 0;
        };
        return avgY(a) - avgY(b);
      });
    }
    const baseY = startY + s * CASCADE_STEP_Y;
    const stepY = PARALLEL_STEP_Y + (hasAnyJacket ? 40 : 0);
    list.forEach((r, rowIdx) => {
      const d = dirs.get(r.ref)!;
      const m = reactorGeometryMetrics(r, d.inlet, d.outlet);
      const slot = gridSlot.get(r.ref);
      const rx = slot ? startX + slot.col * stageStepX : startX + s * stageStepX;
      const ry = slot ? startY + slot.row * stepY : baseY + rowIdx * stepY;
      placements.set(r.ref, {
        x: rx,
        y: ry,
        w: m.w,
        h: m.h,
        rotation: 0,
        flip: false,
        inletDir: d.inlet,
        outletDir: d.outlet,
      });
      reactorFixed.add(r.ref);

      // Place local utilities tucked cleanly around this reactor (matching reference layout).
      for (const [uRef, info] of localParent.entries()) {
        if (info.reactor !== r.ref) continue;
        const u = unitByRef.get(uRef)!;
        if (info.role === "jacket") {
          // Centered directly underneath the reactor; clear of the bottom outlet run.
          const jx = rx + m.centerX - FITTING_BOX / 2;
          const jy = ry + m.h + 110;
          const flipAuto = m.ports.jacket_in.x > m.ports.jacket_out.x;
          placements.set(uRef, {
            x: jx,
            y: jy,
            w: FITTING_BOX,
            h: FITTING_BOX,
            rotation: u.rotation ?? 0,
            flip: u.flip ?? flipAuto,
          });
          reactorFixed.add(uRef);
        } else if (info.role === "air") {
          const onRight = m.ports.air.x > m.centerX;
          const ax = onRight ? rx + m.w + 70 : rx - FITTING_BOX - 70;
          const ay = ry + m.h - 40;
          placements.set(uRef, {
            x: ax,
            y: ay,
            w: FITTING_BOX,
            h: FITTING_BOX,
            rotation: u.rotation ?? 0,
            flip: u.flip ?? onRight,
          });
          reactorFixed.add(uRef);
        } else if (info.role === "dose") {
          // Level with the dose valve, just past the vessel wall: one straight line.
          const spot = doseUnitSpot(m);
          const onRight = spot.flip;
          placements.set(uRef, {
            x: rx + spot.x,
            y: ry + spot.y,
            w: FITTING_BOX,
            h: FITTING_BOX,
            rotation: u.rotation ?? 0,
            // Its outlet faces the valve.
            flip: u.flip ?? onRight,
          });
          reactorFixed.add(uRef);
        }
      }
    });
  }

  // 6. Place remaining units (feed chains, drain chains, forks, manifolds, shared equipment).
  // Use iterative anchor placement from already-placed neighbors so chains line up straight!
  const remaining = plan.units.filter((u) => !placements.has(u.ref));
  const placedSet = new Set(placements.keys());

  for (let round = 0; round < remaining.length + 2; round++) {
    let placedAny = false;
    for (const u of remaining) {
      if (placements.has(u.ref)) continue;
      const peers = adj.get(u.ref) ?? [];
      const placedPeers = peers.filter((a) => placedSet.has(a.peer));
      if (!placedPeers.length) continue;

      // Average target port position of placed neighbors.
      const anchorPts = placedPeers.map((a) => {
        const pp = placements.get(a.peer)!;
        const pu = unitByRef.get(a.peer)!;
        const h = handleOffset(pu, a.peerPort, pp.rotation, pp.flip, pp.inletDir, pp.outletDir);
        return { adj: a, x: pp.x + h.x, y: pp.y + h.y, p: pp, pu };
      });

      let x = 0;
      let y = 0;

      if (anchorPts.length === 1) {
        const ap = anchorPts[0]!;
        const goingOut = ap.adj.dir === "out"; // This unit feeds INTO peer
        const isTopInlet = ap.adj.peerPort === "inlet" && isReactor(ap.pu.kind);
        const isBottomOutlet =
          (ap.adj.peerPort === "outlet" || ap.adj.peerPort === "permeate") &&
          isReactor(ap.pu.kind);
        if (goingOut) {
          // Place upstream (left) aligned to peer's port Y.
          const gapX = isTopInlet ? 210 : 120;
          x = ap.x - FITTING_BOX - gapX;
          y = ap.y - FITTING_BOX / 2;
        } else {
          // Place downstream (right) aligned to peer's port Y.
          const gapX = isBottomOutlet ? 180 : 120;
          x = ap.x + gapX;
          y = ap.y - FITTING_BOX / 2;
        }
      } else {
        // Fork or multi-connected junction: place near centroid of connected ports.
        const avgX = anchorPts.reduce((s, a) => s + a.x, 0) / anchorPts.length;
        const avgY = anchorPts.reduce((s, a) => s + a.y, 0) / anchorPts.length;
        x = avgX - FITTING_BOX / 2;
        y = avgY - FITTING_BOX / 2;
      }

      const prelim = { x, y };
      const orient = pickFittingOrientation(u, prelim, peers, placements, unitByRef);
      placements.set(u.ref, {
        x,
        y,
        w: FITTING_BOX,
        h: FITTING_BOX,
        rotation: orient.rotation,
        flip: orient.flip,
      });
      placedSet.add(u.ref);
      placedAny = true;
    }
    if (!placedAny) break;
  }

  // Any completely disconnected units go in a clean row below everything.
  const unplaced = plan.units.filter((u) => !placements.has(u.ref));
  if (unplaced.length) {
    const maxY = Math.max(...[...placements.values()].map((p) => p.y + p.h), 0);
    unplaced.forEach((u, i) => {
      placements.set(u.ref, {
        x: startX + i * (FITTING_BOX + 72),
        y: maxY + 140,
        w: FITTING_BOX,
        h: FITTING_BOX,
        rotation: u.rotation ?? 0,
        flip: fittingCanFlip(u.kind as PipeFittingTileKind) ? Boolean(u.flip) : false,
      });
    });
  }

  // 7. Gentle overlap resolution for free-placed fittings, then final orientation polish.
  resolveOverlaps(placements, reactorFixed);
  for (const u of plan.units) {
    if (isReactor(u.kind)) continue;
    if (localParent.has(u.ref)) continue;
    const p = placements.get(u.ref)!;
    const o = pickFittingOrientation(u, p, adj.get(u.ref) ?? [], placements, unitByRef);
    p.rotation = o.rotation;
    p.flip = o.flip;
  }

  // 8. Normalize so minimum x, y sits cleanly near (80, 60).
  const minX = Math.min(...[...placements.values()].map((p) => p.x));
  const minY = Math.min(...[...placements.values()].map((p) => p.y));
  const shiftX = 80 - minX;
  const shiftY = 60 - minY;
  for (const p of placements.values()) {
    p.x = Math.round(p.x + shiftX);
    p.y = Math.round(p.y + shiftY);
  }

  return {
    placements,
    strategy,
    rotatedCount: [...placements.values()].filter((p) => p.rotation !== 0).length,
    flippedCount: [...placements.values()].filter((p) => p.flip).length,
  };
}
