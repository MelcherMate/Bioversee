import type { Node, XYPosition } from "@xyflow/react";
import { layoutFromGeometry } from "../../../components/Canvas/bioreactorLayout";
import { layoutMembraneReactor } from "../../../components/membrane-bioreactor/membraneReactorLayout";
import { PIPE_OD } from "../../../components/pressure-vessel/pipe-style";
import { PLC_PLATE } from "../../../components/process-equipment/geometry";
import {
  defaultBioreactorGeometry,
  parseBioreactorConfig,
} from "../../../lib/bioreactorGeometry";
import type { AccessibleDevice } from "../../../lib/devices";
import {
  MEMBRANE_ARCHITECTURE_PRESETS,
  parseMembraneReactorConfig,
} from "../../../lib/membraneReactorConfig";
import {
  FITTING_CANVAS_SCALE,
  fittingDrawSize,
  isInlineFittingDevice,
  isJacketUtilityKind,
  parsePipeFittingConfig,
  rotateBoxPoint,
  type PipeFittingConfig,
  type PipeFittingKind,
  type PipeFittingRotation,
} from "../../../lib/pipeFittings";
import { THERMAL_TIP_OVERLAP } from "../../../lib/pipeMedia";
import { parsePlantTag } from "../../../lib/plantTags";
import type { CanvasLayer, CanvasLayerVisibility } from "./canvasLayers";

/**
 * Theoretical signal wiring of the plant PLC, in flow coordinates.
 *
 * Every unit that is switched or measured gets its own home-run cable from
 * the PLC cabinet. Reactors carry several instruments, so (as on a real
 * skid) each instrument is wired to a junction box on the reactor and one
 * multicore cable runs from the box to the PLC. Cables turn at right angles
 * like the pipes, run in columns beside the units instead of through them,
 * and fan out from the cabinet as nested steps so they do not cross.
 */

/** Canvas units per drawing px for reactor cards and fitting glyphs (= REACTOR_SCALE). */
const SCALE = FITTING_CANVAS_SCALE;
/** Gap between parallel cables leaving the PLC, and between shared columns. */
const PLC_STEP = 6;
/** First turn after leaving the cabinet's top edge. */
const PLC_LEAD = 16;
const JB_HEIGHT = 16;
/** Junction box clearance above the highest lid instrument. */
const JB_CLEAR = 16;
const JB_PAD = 8;
const JB_MIN_WIDTH = 34;
/** Spacing of cables leaving a junction box side. */
const JB_EXIT_STEP = 4;
/** Approach height above an instrument reached by a run around the vessel. */
const AROUND_APPROACH = 14;
/** Clearance between a cable column and the units it runs past. */
const COLUMN_GAP = 12;
/** Tag plate below a unit's box; cables keep clear of it. */
const FOOTER = 30;
/** Valve actuators rise above the unit box. */
const OVERHANG = 26;

export type SignalLine = { key: string; points: XYPosition[] };

export type CableGland = {
  x: number;
  y: number;
  side: "top" | "bottom" | "left" | "right";
};

export type SignalJunctionBox = {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string | null;
  /** One gland per cable: instrument cables below and at the sides, the PLC cable on top. */
  glands: CableGland[];
  lines: SignalLine[];
};

export type PlcWiring = { key: string; lines: SignalLine[] };

export type ControlScheme = { plcs: PlcWiring[]; boxes: SignalJunctionBox[] };

type DeviceNode = Pick<
  Node<{ device: AccessibleDevice }>,
  "id" | "position" | "hidden" | "data" | "measured"
>;

type Rect = { x0: number; y0: number; x1: number; y1: number };

/* ------------------------------------------------------------------ */
/* Where cables land on units                                          */
/* ------------------------------------------------------------------ */

type Approach = "left" | "right" | "top";

/**
 * Cable entry on each unit's drawing (centered glyph coords before flip and
 * rotation) and the side the cable arrives from. Entries sit on the part
 * that is wired and are clear of the rest of the drawing on that side.
 */
const FITTING_SIGNAL_ENTRY: Partial<
  Record<PipeFittingKind, { x: number; y: number; from: Approach }>
> = {
  // Positioner, below its instrument-air tubing.
  valve: { x: 53, y: -76, from: "right" },
  // Motor terminal box.
  pump: { x: 71, y: -44, from: "right" },
  // Isolation valve handwheel.
  water_source: { x: 22, y: -68, from: "top" },
  // Drive motor terminal box.
  air_compressor: { x: -69, y: -41, from: "left" },
  // Temperature controller head.
  jacket_utility: { x: -46, y: -50, from: "left" },
  hot_water_source: { x: -46, y: -50, from: "left" },
  cold_water_source: { x: -46, y: -50, from: "left" },
  // Metering pump cabinet, beside its controller faceplate.
  dose_utility: { x: 54, y: 34, from: "right" },
  acid_source: { x: 54, y: 34, from: "right" },
  base_source: { x: 54, y: 34, from: "right" },
  // Module frame, below the permeate flange.
  membrane_cell: { x: 62, y: 44, from: "right" },
};

const APPROACH_DIR: Record<Approach, XYPosition> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
};

/** Kinds whose glyph mirrors left↔right with `flip` (matches FittingDrawing). */
function mirrorsGlyph(kind: PipeFittingKind): boolean {
  return (
    kind === "pump" ||
    kind === "water_source" ||
    kind === "water_sink" ||
    isJacketUtilityKind(kind)
  );
}

function rotateDir(d: XYPosition, rotation: PipeFittingRotation): XYPosition {
  switch (rotation) {
    case 90:
      return { x: -d.y, y: d.x };
    case 180:
      return { x: -d.x, y: -d.y };
    case 270:
      return { x: d.y, y: -d.x };
    default:
      return d;
  }
}

/**
 * Node-local cable entry of a unit and the direction the cable arrives from,
 * or null for passive fittings (forks, crosses, reducers, sinks).
 */
export function fittingSignalEntry(
  config: PipeFittingConfig
): { point: XYPosition; from: XYPosition } | null {
  const entry = FITTING_SIGNAL_ENTRY[config.kind];
  if (!entry) return null;
  const size = fittingDrawSize(config);
  let x = size / 2 + entry.x;
  const y = size / 2 + entry.y;
  let from = APPROACH_DIR[entry.from];
  if (config.flip && mirrorsGlyph(config.kind)) {
    x = size - x;
    from = { x: -from.x, y: from.y };
  }
  const point = rotateBoxPoint(x, y, size, config.rotation);
  return {
    point: { x: point.x * SCALE, y: point.y * SCALE },
    from: rotateDir(from, config.rotation),
  };
}

/* ------------------------------------------------------------------ */
/* Reactor instruments                                                 */
/* ------------------------------------------------------------------ */

type Instrument = {
  key: string;
  x: number;
  y: number;
  /** Hidden with this plant layer (the reactor part it sits on goes with it). */
  layer?: CanvasLayer;
  /**
   * drop: straight down from the junction box (lid instruments).
   * side: out of the box's side, over to the instrument and down onto it.
   * around: out of the box's side and down a column beside the vessel.
   */
  route: "drop" | "side" | "around";
  /** How an around-run reaches the instrument: from above, or from the side. */
  approach?: "top" | "side";
};

type ReactorWiring = {
  instruments: Instrument[];
  centerX: number;
  /** Columns beside the vessel for runs that go around it. */
  sideLeftX: number;
  sideRightX: number;
  /** Bottom of the vessel and its drain, for other cables to keep clear of. */
  bottomY: number;
};

/** Head of a yellow pipe flowmeter (BioreactorCard `PipeFlowmeter`), relative to its center. */
function flowmeterHead(od: number, rotate: number) {
  const reach = od / 2 + 34;
  return rotate === 90
    ? // Head to the right of a vertical run.
      { top: { x: od / 2 + 26, y: -10 }, side: { x: reach, y: 0 } }
    : // Head above a horizontal run.
      { top: { x: 0, y: -reach }, side: { x: 10, y: -(reach - 8) } };
}

function bioreactorWiring(device: AccessibleDevice): ReactorWiring {
  const config = parseBioreactorConfig(device.config);
  const layout = layoutFromGeometry(
    defaultBioreactorGeometry(),
    config.vessel_shape,
    config.piping
  );
  const eq = config.equipment;
  const local = (x: number, y: number) => ({
    x: (layout.wrapperMarginLeft + x) * SCALE,
    y: (layout.wrapperMarginTop + y) * SCALE,
  });
  const sensors = layout.sensors;
  const list: Instrument[] = [];
  if (eq.sensor_temperature) {
    list.push({
      key: "TT",
      ...local(layout.wrapperWidth - sensors.right1 - sensors.width / 2, sensors.top),
      route: "drop",
    });
  }
  if (eq.sensor_ph) {
    list.push({
      key: "AT",
      ...local(layout.wrapperWidth - sensors.right2 - sensors.width / 2, sensors.top),
      route: "drop",
    });
  }
  if (eq.sensor_pressure) {
    list.push({
      key: "PT",
      ...local(sensors.pressureLeft + 15, sensors.pressureTop + 10),
      route: "drop",
    });
  }
  if (eq.stirrer) {
    list.push({
      key: "M",
      ...local(layout.agitator.left + layout.agitator.width / 2, layout.agitator.top),
      route: "drop",
    });
  }
  if (eq.dosing) {
    list.push({
      key: "XV-dose",
      ...local(layout.dose.tipX, layout.dose.svgTop + layout.dose.valveY - 12),
      route: "drop",
    });
  }
  const fill = layout.fillInlet;
  const fillHead = flowmeterHead(fill.pipeOd, fill.meter.rotate);
  list.push({
    key: "FT-in",
    ...local(
      fill.svgLeft + fill.meter.x + fillHead.top.x,
      fill.svgTop + fill.meter.y + fillHead.top.y
    ),
    layer: "water",
    route: "drop",
  });
  if (eq.thermal_jacket) {
    // Jacket supply flowmeter, placed as in BioreactorCard's ThermalJacket.
    const liquidStartX = layout.jacketSvg.gradX0 + 20 - THERMAL_TIP_OVERLAP;
    const midLeft = layout.vessel.left - layout.jacketThick / 2;
    const meterX = liquidStartX + (midLeft - liquidStartX) * 0.82;
    const head = flowmeterHead(PIPE_OD, 0);
    list.push({
      key: "FT-jacket",
      ...local(meterX + head.top.x, layout.jacketPipeY + head.top.y),
      layer: "thermal",
      route: "side",
    });
  }
  const out = layout.outflow;
  if (eq.outflow) {
    const head = flowmeterHead(out.pipeOd, out.meter.rotate);
    const straight = out.meter.rotate === 90;
    const at = straight ? head.side : head.top;
    list.push({
      key: "FT-out",
      ...local(out.svgLeft + out.meter.x + at.x, out.svgTop + out.meter.y + at.y),
      layer: "water",
      route: "around",
      approach: straight ? "side" : "top",
    });
  }
  const chamber = layout.chamber;
  const pad = layout.jacketThick + 34;
  const vesselBottom = chamber.top + chamber.height + layout.jacketThick + 8;
  return {
    instruments: list,
    centerX: (layout.wrapperMarginLeft + chamber.left + chamber.width / 2) * SCALE,
    sideLeftX: (layout.wrapperMarginLeft + chamber.left - pad) * SCALE,
    sideRightX:
      (layout.wrapperMarginLeft + chamber.left + chamber.width + pad) * SCALE,
    bottomY:
      (layout.wrapperMarginTop +
        Math.max(vesselBottom, eq.outflow ? out.svgTop + out.svgHeight : 0)) *
      SCALE,
  };
}

function membraneWiring(device: AccessibleDevice): ReactorWiring | null {
  const config = parseMembraneReactorConfig(device.config);
  const layout = layoutMembraneReactor(config.architecture, config.piping);
  const eq = config.equipment;
  const internal =
    MEMBRANE_ARCHITECTURE_PRESETS[config.architecture].hasInternalMembrane;
  const local = (x: number, y: number) => ({ x: x * SCALE, y: y * SCALE });
  const chamber = layout.chamber;
  const list: Instrument[] = [];
  if (eq.sensor_temperature) {
    list.push({
      key: "TT",
      ...local(chamber.left + 44, chamber.top - 28),
      route: "drop",
    });
  }
  if (eq.sensor_ph) {
    list.push({
      key: "AT",
      ...local(chamber.left + 74, chamber.top - 28),
      route: "drop",
    });
  }
  if (internal && eq.sensor_tmp) {
    const permeate = layout.ports.permeate;
    list.push({
      key: "PDT",
      ...local(permeate.x - 86, permeate.y - 62),
      route: "around",
      approach: "top",
    });
  }
  if (list.length === 0) return null;
  return {
    instruments: list,
    centerX: (chamber.left + chamber.width / 2) * SCALE,
    sideLeftX: (chamber.left - 48) * SCALE,
    sideRightX: (chamber.left + chamber.width + 48) * SCALE,
    bottomY: (chamber.top + chamber.height + 40) * SCALE,
  };
}

const wiringCache = new WeakMap<AccessibleDevice, ReactorWiring | null>();

function reactorWiring(device: AccessibleDevice): ReactorWiring | null {
  if (wiringCache.has(device)) return wiringCache.get(device) ?? null;
  const wiring =
    device.type === "bioreactor"
      ? bioreactorWiring(device)
      : device.type === "membrane_bioreactor"
        ? membraneWiring(device)
        : null;
  wiringCache.set(device, wiring);
  return wiring;
}

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */

function spread(from: number, to: number, count: number): number[] {
  const step = (to - from) / Math.max(1, count);
  return Array.from({ length: count }, (_, i) => from + step * (i + 0.5));
}

/** Drops repeated points and merges straight continuations. */
function simplify(points: XYPosition[]): XYPosition[] {
  const out: XYPosition[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) {
      continue;
    }
    const prev = out[out.length - 2];
    if (
      last &&
      prev &&
      ((Math.abs(prev.x - last.x) < 0.01 && Math.abs(last.x - p.x) < 0.01) ||
        (Math.abs(prev.y - last.y) < 0.01 && Math.abs(last.y - p.y) < 0.01))
    ) {
      out[out.length - 1] = p;
      continue;
    }
    out.push(p);
  }
  return out;
}

/** Moves a vertical cable column outward until it clears every obstacle on its span. */
function clearColumn(
  x: number,
  outward: 1 | -1,
  ya: number,
  yb: number,
  obstacles: Rect[]
): number {
  const lo = Math.min(ya, yb);
  const hi = Math.max(ya, yb);
  let col = x;
  for (let i = 0; i < 12; i++) {
    const hit = obstacles.find(
      (r) => col > r.x0 && col < r.x1 && hi > r.y0 && lo < r.y1
    );
    if (!hit) break;
    col = outward > 0 ? hit.x1 : hit.x0;
  }
  return col;
}

/* ------------------------------------------------------------------ */
/* Home runs from the PLC                                              */
/* ------------------------------------------------------------------ */

type HomeRunTarget = {
  key: string;
  /** Node the cable belongs to; its own box is not an obstacle for it. */
  nodeId: string;
  /** Unit or reactor center; decides the cabinet edge and the nearest PLC. */
  center: XYPosition;
  /** Where the cable lands. */
  entry: XYPosition;
  /** Direction the cable arrives from (unit vector along x or y). */
  from: XYPosition;
  /** The cable runs around this box: columns sit COLUMN_GAP outside it. */
  around: Rect;
};

type PlannedRun = {
  target: HomeRunTarget;
  colX: number;
  outward: 1 | -1;
  /** Where the column ends and the cable turns toward the entry. */
  turnY: number;
  /** Points after (colX, turnY), ending on the entry. */
  rest: XYPosition[];
};

/** Column, turn and landing for one cable leaving the cabinet edge in direction `dir`. */
function planRun(t: HomeRunTarget, dir: 1 | -1, plateCx: number): PlannedRun {
  const { around, entry, from } = t;
  if (from.x !== 0) {
    const right = from.x > 0;
    return {
      target: t,
      colX: right ? around.x1 + COLUMN_GAP : around.x0 - COLUMN_GAP,
      outward: right ? 1 : -1,
      turnY: entry.y,
      rest: [entry],
    };
  }
  const fromAbove = from.y < 0;
  const turnY = fromAbove
    ? around.y0 - COLUMN_GAP
    : around.y1 + COLUMN_GAP + FOOTER;
  // Coming from the cabinet's side of the entry: drop straight onto it.
  const straight = fromAbove ? dir === 1 : dir === -1;
  const towardPlcLeft = plateCx < t.center.x;
  const colX = straight
    ? entry.x
    : towardPlcLeft
      ? around.x0 - COLUMN_GAP
      : around.x1 + COLUMN_GAP;
  const outward: 1 | -1 = straight
    ? entry.x >= t.center.x
      ? 1
      : -1
    : towardPlcLeft
      ? -1
      : 1;
  return {
    target: t,
    colX,
    outward,
    turnY,
    rest: [{ x: entry.x, y: turnY }, entry],
  };
}

/**
 * Cables leaving one cabinet edge (dir 1 = bottom, -1 = top). Each cable
 * steps out to its own level next to the cabinet, runs over to its column
 * and along it to the unit. Columns are placed shortest run first and
 * pushed clear of other units and of columns already placed.
 *
 * Levels and terminals are then assigned per side so cables never cross:
 * cables that continue away from the cabinet nest as steps (outermost
 * column turns first); cables to units beside the cabinet turn back across
 * the levels, so they take the levels nearest the cabinet and the outer
 * terminals, outermost column on the farthest of those levels.
 */
function homeRuns(
  targets: HomeRunTarget[],
  plate: Rect,
  dir: 1 | -1,
  lead: number,
  obstacles: Map<string, Rect>,
  plcId: string
): SignalLine[] {
  if (targets.length === 0) return [];
  const edgeY = dir === 1 ? plate.y1 : plate.y0;
  const plateCx = (plate.x0 + plate.x1) / 2;
  const baseLevel = edgeY + dir * lead;
  const plans = targets
    .map((t) => planRun(t, dir, plateCx))
    .sort(
      (a, b) => Math.abs(a.turnY - baseLevel) - Math.abs(b.turnY - baseLevel)
    );
  const placed: Rect[] = [];
  for (const plan of plans) {
    const others = [...obstacles]
      .filter(([id]) => id !== plan.target.nodeId && id !== plcId)
      .map(([, rect]) => rect);
    plan.colX = clearColumn(plan.colX, plan.outward, baseLevel, plan.turnY, [
      ...others,
      ...placed,
    ]);
    placed.push({
      x0: plan.colX - PLC_STEP,
      x1: plan.colX + PLC_STEP,
      y0: Math.min(baseLevel, plan.turnY),
      y1: Math.max(baseLevel, plan.turnY),
    });
  }

  const sorted = [...plans].sort((a, b) => a.colX - b.colX);
  const margin = 14;
  const terminals = spread(plate.x0 + margin, plate.x1 - margin, sorted.length);
  // Each side lists its cables and terminals outermost first.
  const leftSide = sorted.filter((p) => p.colX < plateCx);
  const rightSide = sorted.filter((p) => p.colX >= plateCx).reverse();
  const leftTerms = terminals.slice(0, leftSide.length);
  const rightTerms = terminals.slice(leftSide.length).reverse();
  const slot = new Map<PlannedRun, { x: number; y: number }>();
  const assignSide = (side: PlannedRun[], terms: number[]) => {
    const reach = lead + side.length * PLC_STEP;
    const away = (p: PlannedRun) => dir * (p.turnY - edgeY) > reach;
    const back = side.filter((p) => !away(p));
    const onward = side.filter(away);
    back.forEach((p, k) => {
      const i = back.length - 1 - k;
      slot.set(p, { x: terms[i]!, y: edgeY + dir * (lead + i * PLC_STEP) });
    });
    onward.forEach((p, k) => {
      const i = back.length + k;
      slot.set(p, { x: terms[i]!, y: edgeY + dir * (lead + i * PLC_STEP) });
    });
  };
  assignSide(leftSide, leftTerms);
  assignSide(rightSide, rightTerms);

  return sorted.map((plan) => {
    const { x, y } = slot.get(plan) ?? { x: plateCx, y: baseLevel };
    return {
      key: plan.target.key,
      points: simplify([
        { x, y: edgeY },
        { x, y },
        { x: plan.colX, y },
        { x: plan.colX, y: plan.turnY },
        ...plan.rest,
      ]),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Scheme                                                              */
/* ------------------------------------------------------------------ */

function isPlcNode(node: DeviceNode): boolean {
  const device = node.data.device;
  return (
    isInlineFittingDevice(device) &&
    parsePipeFittingConfig(device.config, device).kind === "plc"
  );
}

function plcPlate(node: DeviceNode): Rect {
  const half = fittingDrawSize({ kind: "plc" }) / 2;
  return {
    x0: node.position.x + (half + PLC_PLATE.left) * SCALE,
    y0: node.position.y + (half + PLC_PLATE.top) * SCALE,
    x1: node.position.x + (half + PLC_PLATE.right) * SCALE,
    y1: node.position.y + (half + PLC_PLATE.bottom) * SCALE,
  };
}

/**
 * Junction box on the reactor: a terminal strip above the lid. Lid
 * instruments drop straight down from it; instruments beside or below the
 * vessel leave through its sides (outermost highest, so they do not cross);
 * the multicore cable to the PLC lands on its top.
 */
function junctionBoxFor(
  node: DeviceNode,
  wiring: ReactorWiring,
  layers: CanvasLayerVisibility
): { box: SignalJunctionBox; target: HomeRunTarget; obstacle: Rect } | null {
  const ox = node.position.x;
  const oy = node.position.y;
  const instruments = wiring.instruments
    .filter((i) => !i.layer || layers[i.layer])
    .map((i) => ({ ...i, x: ox + i.x, y: oy + i.y }));
  if (instruments.length === 0) return null;
  const vesselCx = ox + wiring.centerX;
  const drops = instruments.filter((i) => i.route === "drop");
  const exits = instruments.filter((i) => i.route !== "drop");

  let x0 = drops.length ? Math.min(...drops.map((i) => i.x)) - JB_PAD : vesselCx;
  let x1 = drops.length ? Math.max(...drops.map((i) => i.x)) + JB_PAD : vesselCx;
  if (x1 - x0 < JB_MIN_WIDTH) {
    const mid = (x0 + x1) / 2;
    x0 = mid - JB_MIN_WIDTH / 2;
    x1 = mid + JB_MIN_WIDTH / 2;
  }
  const boxCx = (x0 + x1) / 2;

  const columnOf = (i: Instrument) =>
    i.route === "side"
      ? i.x
      : ox + (i.x >= vesselCx ? wiring.sideRightX : wiring.sideLeftX);
  const lefts = exits
    .filter((i) => columnOf(i) < boxCx)
    .sort((a, b) => columnOf(a) - columnOf(b));
  const rights = exits
    .filter((i) => columnOf(i) >= boxCx)
    .sort((a, b) => columnOf(b) - columnOf(a));
  const height = Math.max(
    JB_HEIGHT,
    Math.max(lefts.length, rights.length) * JB_EXIT_STEP + 8
  );
  const bottom = Math.min(oy + 8, ...drops.map((i) => i.y)) - JB_CLEAR;
  const boxTop = bottom - height;

  const glands: CableGland[] = [];
  const lines: SignalLine[] = drops.map((i) => {
    glands.push({ x: i.x, y: bottom, side: "bottom" });
    return {
      key: i.key,
      points: [
        { x: i.x, y: bottom },
        { x: i.x, y: i.y },
      ],
    };
  });
  const exitRun = (i: Instrument, edgeX: number, y: number): XYPosition[] => {
    const col = columnOf(i);
    if (i.route === "side") {
      return [
        { x: edgeX, y },
        { x: col, y },
        { x: i.x, y: i.y },
      ];
    }
    return i.approach === "side"
      ? [
          { x: edgeX, y },
          { x: col, y },
          { x: col, y: i.y },
          { x: i.x, y: i.y },
        ]
      : [
          { x: edgeX, y },
          { x: col, y },
          { x: col, y: i.y - AROUND_APPROACH },
          { x: i.x, y: i.y - AROUND_APPROACH },
          { x: i.x, y: i.y },
        ];
  };
  lefts.forEach((i, k) => {
    const y = boxTop + 4 + k * JB_EXIT_STEP;
    glands.push({ x: x0, y, side: "left" });
    lines.push({ key: i.key, points: simplify(exitRun(i, x0, y)) });
  });
  rights.forEach((i, k) => {
    const y = boxTop + 4 + k * JB_EXIT_STEP;
    glands.push({ x: x1, y, side: "right" });
    lines.push({ key: i.key, points: simplify(exitRun(i, x1, y)) });
  });
  glands.push({ x: boxCx, y: boxTop, side: "top" });

  const tag = parsePlantTag(node.data.device.config);
  // The PLC cable climbs beside the vessel, outside the instrument runs,
  // goes over the box and drops onto its top gland.
  const climbLeft = ox + wiring.sideLeftX - 8;
  const climbRight = ox + wiring.sideRightX + 8;
  const over = boxTop - 10;
  const nodeHeight = node.measured?.height ?? 0;
  return {
    box: {
      key: `${node.id}:jb`,
      x: x0,
      y: boxTop,
      width: x1 - x0,
      height,
      label: tag?.number ? `JB-${tag.number}` : "JB",
      glands,
      lines: lines.map((l) => ({ ...l, key: `${node.id}:${l.key}` })),
    },
    target: {
      key: node.id,
      nodeId: node.id,
      center: { x: vesselCx, y: oy + nodeHeight / 2 },
      entry: { x: boxCx, y: boxTop },
      from: { x: 0, y: -1 },
      around: {
        x0: climbLeft + COLUMN_GAP,
        x1: climbRight - COLUMN_GAP,
        y0: over + COLUMN_GAP,
        y1: oy + wiring.bottomY,
      },
    },
    obstacle: {
      x0: Math.min(x0, ox + wiring.sideLeftX) - COLUMN_GAP,
      x1: Math.max(x1, ox + wiring.sideRightX) + COLUMN_GAP,
      y0: boxTop - COLUMN_GAP,
      y1: oy + wiring.bottomY + COLUMN_GAP,
    },
  };
}

/** Area other cables keep clear of: the unit drawing and its tag plate. */
function unitObstacle(node: DeviceNode): Rect | null {
  const device = node.data.device;
  const { x, y } = node.position;
  if (isInlineFittingDevice(device)) {
    const size =
      fittingDrawSize(parsePipeFittingConfig(device.config, device)) * SCALE;
    return {
      x0: x - COLUMN_GAP,
      y0: y - OVERHANG - COLUMN_GAP,
      x1: x + size + COLUMN_GAP,
      y1: y + size + FOOTER + COLUMN_GAP,
    };
  }
  const width = node.measured?.width ?? 0;
  const height = node.measured?.height ?? 0;
  if (!width || !height) return null;
  return {
    x0: x - COLUMN_GAP,
    y0: y - COLUMN_GAP,
    x1: x + width + COLUMN_GAP,
    y1: y + height + COLUMN_GAP,
  };
}

export function buildControlScheme(
  nodes: DeviceNode[],
  layers: CanvasLayerVisibility
): ControlScheme | null {
  const shown = nodes.filter((n) => !n.hidden && n.data?.device);
  const plcs = shown.filter(isPlcNode);
  if (plcs.length === 0) return null;

  const boxes: SignalJunctionBox[] = [];
  const targets: HomeRunTarget[] = [];
  const obstacles = new Map<string, Rect>();
  for (const node of shown) {
    const device = node.data.device;
    if (plcs.includes(node)) {
      const rect = unitObstacle(node);
      if (rect) obstacles.set(node.id, rect);
      continue;
    }
    if (isInlineFittingDevice(device)) {
      const config = parsePipeFittingConfig(device.config, device);
      const rect = unitObstacle(node);
      if (rect) obstacles.set(node.id, rect);
      const entry = fittingSignalEntry(config);
      if (!entry) continue;
      const size = fittingDrawSize(config) * SCALE;
      const { x, y } = node.position;
      targets.push({
        key: node.id,
        nodeId: node.id,
        center: { x: x + size / 2, y: y + size / 2 },
        entry: { x: x + entry.point.x, y: y + entry.point.y },
        from: entry.from,
        around: { x0: x, y0: y, x1: x + size, y1: y + size },
      });
      continue;
    }
    const wiring = reactorWiring(device);
    const jb = wiring ? junctionBoxFor(node, wiring, layers) : null;
    if (!jb) {
      const rect = unitObstacle(node);
      if (rect) obstacles.set(node.id, rect);
      continue;
    }
    obstacles.set(node.id, jb.obstacle);
    boxes.push(jb.box);
    targets.push(jb.target);
  }

  // With several PLCs, each unit wires to the nearest cabinet.
  const plates = plcs.map((node) => ({ node, plate: plcPlate(node) }));
  const byPlc = new Map<string, HomeRunTarget[]>(plcs.map((p) => [p.id, []]));
  for (const target of targets) {
    let best = plates[0]!;
    let bestDist = Infinity;
    for (const entry of plates) {
      const cx = (entry.plate.x0 + entry.plate.x1) / 2;
      const cy = (entry.plate.y0 + entry.plate.y1) / 2;
      const dist = Math.hypot(target.center.x - cx, target.center.y - cy);
      if (dist < bestDist) {
        bestDist = dist;
        best = entry;
      }
    }
    byPlc.get(best.node.id)!.push(target);
  }

  const wirings: PlcWiring[] = plates.map(({ node, plate }) => {
    const mine = byPlc.get(node.id) ?? [];
    const midY = (plate.y0 + plate.y1) / 2;
    // Below the cabinet, cables turn under its tag plate.
    const nodeBottom =
      node.position.y + fittingDrawSize({ kind: "plc" }) * SCALE;
    const bottomLead = Math.max(PLC_LEAD, nodeBottom + FOOTER + 4 - plate.y1);
    const lines = [
      ...homeRuns(
        mine.filter((t) => t.center.y >= midY),
        plate,
        1,
        bottomLead,
        obstacles,
        node.id
      ),
      ...homeRuns(
        mine.filter((t) => t.center.y < midY),
        plate,
        -1,
        PLC_LEAD,
        obstacles,
        node.id
      ),
    ].map((line) => ({ ...line, key: `${node.id}:${line.key}` }));
    return { key: node.id, lines };
  });

  return { plcs: wirings, boxes };
}
