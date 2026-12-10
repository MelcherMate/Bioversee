import type { Node, XYPosition } from "@xyflow/react";
import { layoutFromGeometry } from "../../../components/Canvas/bioreactorLayout";
import { layoutMembraneReactor } from "../../../components/membrane-bioreactor/membraneReactorLayout";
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
} from "../../../lib/pipeFittings";
import { parsePlantTag } from "../../../lib/plantTags";
import type { CanvasLayer, CanvasLayerVisibility } from "./canvasLayers";

/**
 * Theoretical signal wiring of the plant PLC, in flow coordinates.
 *
 * Every unit that is switched or measured gets its own home-run cable from
 * the PLC cabinet. Reactors carry several instruments, so (as on a real
 * skid) each instrument is wired to a junction box on the reactor and one
 * multicore cable runs from the box to the PLC. Runs turn at right angles
 * like the pipes and fan out as nested staircases so they never cross.
 */

/** Canvas units per drawing px for reactor cards and fitting glyphs (= REACTOR_SCALE). */
const SCALE = FITTING_CANVAS_SCALE;
/** Gap between parallel runs leaving the PLC. */
const PLC_STEP = 6;
/** First run below / above the cabinet edge. */
const PLC_LEAD = 16;
const JB_STEP = 5;
const JB_LEAD = 7;
const JB_HEIGHT = 16;
/** Approach height above an instrument reached by a run around the vessel. */
const AROUND_APPROACH = 14;

export type SignalLine = { key: string; points: XYPosition[] };

export type SignalJunctionBox = {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string | null;
  /** Cable glands on the box bottom, one per instrument cable. */
  glands: number[];
  lines: SignalLine[];
};

export type PlcWiring = {
  key: string;
  lines: SignalLine[];
};

export type ControlScheme = { plcs: PlcWiring[]; boxes: SignalJunctionBox[] };

type DeviceNode = Pick<
  Node<{ device: AccessibleDevice }>,
  "id" | "position" | "hidden" | "data" | "measured"
>;

/* ------------------------------------------------------------------ */
/* Where cables land                                                   */
/* ------------------------------------------------------------------ */

/**
 * Where a unit's signal cable lands, in centered glyph coords before flip and
 * rotation: `top` is the actuator or controller head (cable from above),
 * `base` the bottom of the skid (cable from below).
 */
const FITTING_SIGNAL_POINTS: Partial<
  Record<PipeFittingKind, { top: XYPosition; base: XYPosition }>
> = {
  // Diaphragm actuator cap / bottom of the globe body.
  valve: { top: { x: 0, y: -160 }, base: { x: 0, y: 33 } },
  // Motor terminal box / skid baseplate.
  pump: { top: { x: 56, y: -51 }, base: { x: 0, y: 73 } },
  // Isolation valve handwheel / skid baseplate.
  water_source: { top: { x: 22, y: -68 }, base: { x: -12, y: 70 } },
  // Drive motor / skid baseplate.
  air_compressor: { top: { x: -59, y: -35 }, base: { x: -22, y: 68 } },
  // Temperature controller head / skid baseplate.
  jacket_utility: { top: { x: -29, y: -58 }, base: { x: 0, y: 66 } },
  hot_water_source: { top: { x: -29, y: -58 }, base: { x: 0, y: 66 } },
  cold_water_source: { top: { x: -29, y: -58 }, base: { x: 0, y: 66 } },
  // Metering pump cabinet roof / skid baseplate.
  dose_utility: { top: { x: 40, y: -36 }, base: { x: -16, y: 66 } },
  acid_source: { top: { x: 40, y: -36 }, base: { x: -16, y: 66 } },
  base_source: { top: { x: 40, y: -36 }, base: { x: -16, y: 66 } },
  // Module frame (clear of the retentate riser) / bottom tie-rod.
  membrane_cell: { top: { x: 44, y: -66 }, base: { x: 0, y: 76 } },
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

/** Node-local cable landing points of a unit, or null for passive fittings. */
export function fittingSignalPoints(
  config: PipeFittingConfig,
): { top: XYPosition; base: XYPosition } | null {
  const points = FITTING_SIGNAL_POINTS[config.kind];
  if (!points) return null;
  const size = fittingDrawSize(config);
  const place = (p: XYPosition) => {
    let x = size / 2 + p.x;
    const y = size / 2 + p.y;
    if (config.flip && mirrorsGlyph(config.kind)) x = size - x;
    const rotated = rotateBoxPoint(x, y, size, config.rotation);
    return { x: rotated.x * SCALE, y: rotated.y * SCALE };
  };
  return { top: place(points.top), base: place(points.base) };
}

type Instrument = {
  key: string;
  x: number;
  y: number;
  /** Hidden with this plant layer (the reactor part it sits on goes with it). */
  layer?: CanvasLayer;
  /** Below the lid: the cable runs down beside the vessel instead of through it. */
  around?: boolean;
  /** How an around-run reaches the instrument: from above, or from the side. */
  approach?: "top" | "side";
};

type ReactorWiring = {
  instruments: Instrument[];
  centerX: number;
  sideLeftX: number;
  sideRightX: number;
};

function bioreactorWiring(device: AccessibleDevice): ReactorWiring | null {
  const config = parseBioreactorConfig(device.config);
  const layout = layoutFromGeometry(
    defaultBioreactorGeometry(),
    config.vessel_shape,
    config.piping,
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
      ...local(
        layout.wrapperWidth - sensors.right1 - sensors.width / 2,
        sensors.top,
      ),
    });
  }
  if (eq.sensor_ph) {
    list.push({
      key: "AT",
      ...local(
        layout.wrapperWidth - sensors.right2 - sensors.width / 2,
        sensors.top,
      ),
    });
  }
  if (eq.sensor_pressure) {
    list.push({
      key: "PT",
      ...local(sensors.pressureLeft + 16, sensors.pressureTop + 10),
    });
  }
  if (eq.stirrer) {
    list.push({
      key: "M",
      ...local(
        layout.agitator.left + layout.agitator.width / 2,
        layout.agitator.top,
      ),
    });
  }
  if (eq.dosing) {
    list.push({
      key: "XV-dose",
      ...local(layout.dose.tipX, layout.dose.svgTop + layout.dose.valveY - 12),
    });
  }
  if (eq.aerator) {
    list.push({
      key: "FCV-air",
      ...local(layout.aerator.dropX, layout.aerator.topRunY),
      layer: "air",
    });
  }
  const fill = layout.fillInlet;
  list.push({
    key: "FT-in",
    // Beside the riser so the cable is not hidden behind the pipe.
    ...local(fill.svgLeft + fill.meter.x + 11, fill.svgTop + fill.meter.y),
    layer: "water",
  });
  if (eq.outflow) {
    const out = layout.outflow;
    const mx = out.svgLeft + out.meter.x;
    const my = out.svgTop + out.meter.y;
    const straight = out.meter.rotate === 90;
    list.push({
      key: "FT-out",
      ...(straight ? local(mx + 12, my) : local(mx, my - 10)),
      layer: "water",
      around: true,
      approach: straight ? "side" : "top",
    });
  }
  const chamber = layout.chamber;
  const pad = layout.jacketThick + 34;
  return {
    instruments: list,
    centerX:
      (layout.wrapperMarginLeft + chamber.left + chamber.width / 2) * SCALE,
    sideLeftX: (layout.wrapperMarginLeft + chamber.left - pad) * SCALE,
    sideRightX:
      (layout.wrapperMarginLeft + chamber.left + chamber.width + pad) * SCALE,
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
    list.push({ key: "TT", ...local(chamber.left + 44, chamber.top - 28) });
  }
  if (eq.sensor_ph) {
    list.push({ key: "AT", ...local(chamber.left + 74, chamber.top - 28) });
  }
  if (internal && eq.sensor_tmp) {
    const permeate = layout.ports.permeate;
    list.push({
      key: "PDT",
      ...local(permeate.x - 86, permeate.y - 62),
      around: true,
      approach: "top",
    });
  }
  if (list.length === 0) return null;
  return {
    instruments: list,
    centerX: (chamber.left + chamber.width / 2) * SCALE,
    sideLeftX: (chamber.left - 48) * SCALE,
    sideRightX: (chamber.left + chamber.width + 48) * SCALE,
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
/* Routing                                                             */
/* ------------------------------------------------------------------ */

type Run = {
  key: string;
  /** Sort position along the cabinet edge (outermost runs sort outermost). */
  sortX: number;
  /** Final landing point. */
  anchor: XYPosition;
  /** Points after the run's horizontal level (`y`), ending at the anchor. */
  tail: (y: number) => XYPosition[];
};

function straightTail(anchor: XYPosition) {
  return (y: number) => [
    { x: anchor.x, y },
    { x: anchor.x, y: anchor.y },
  ];
}

function spread(from: number, to: number, count: number): number[] {
  const step = (to - from) / Math.max(1, count);
  return Array.from({ length: count }, (_, i) => from + step * (i + 0.5));
}

/** Drops repeated points and merges straight continuations. */
function simplify(points: XYPosition[]): XYPosition[] {
  const out: XYPosition[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (
      last &&
      Math.abs(last.x - p.x) < 0.01 &&
      Math.abs(last.y - p.y) < 0.01
    ) {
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

/**
 * Runs leaving an edge downward to targets below it. Terminals follow the
 * targets' order; on each side the outermost run turns first, so the runs
 * nest like a staircase and never cross.
 */
function staircase(
  runs: Run[],
  left: number,
  right: number,
  edgeY: number,
  lead: number,
  step: number,
  centerX: number,
): SignalLine[] {
  const sorted = [...runs].sort((a, b) => a.sortX - b.sortX);
  const terminals = spread(left, right, sorted.length);
  const lefts = sorted.filter((r) => r.sortX < centerX);
  const rights = sorted.filter((r) => r.sortX >= centerX).reverse();
  const level = new Map<string, number>();
  lefts.forEach((r, k) => level.set(r.key, edgeY + lead + k * step));
  rights.forEach((r, k) => level.set(r.key, edgeY + lead + k * step));
  return sorted.map((run, i) => {
    const x = terminals[i]!;
    const y = level.get(run.key) ?? edgeY + lead;
    return {
      key: run.key,
      points: simplify([{ x, y: edgeY }, { x, y }, ...run.tail(y)]),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Scheme                                                              */
/* ------------------------------------------------------------------ */

type Plate = { x: number; y: number; width: number; height: number };

type HomeRunTarget = {
  key: string;
  /** Unit or reactor center; decides the cabinet edge and fan-out order. */
  center: XYPosition;
  /** Points after the run's level `y` near the cabinet, ending on the target. */
  land: (y: number, plate: Plate) => XYPosition[];
};

/**
 * Home runs leaving one cabinet edge (dir 1 = bottom, -1 = top). Each run
 * steps out to its own level next to the cabinet, crosses to the target's
 * column, then runs straight to it. Outermost targets turn first, so the
 * runs nest and never cross.
 */
function comb(
  targets: HomeRunTarget[],
  plate: Plate,
  dir: 1 | -1,
): SignalLine[] {
  const edgeY = dir === 1 ? plate.y + plate.height : plate.y;
  const centerX = plate.x + plate.width / 2;
  const sorted = [...targets].sort((a, b) => a.center.x - b.center.x);
  const margin = 14;
  const terminals = spread(
    plate.x + margin,
    plate.x + plate.width - margin,
    sorted.length,
  );
  const lefts = sorted.filter((t) => t.center.x < centerX);
  const rights = sorted.filter((t) => t.center.x >= centerX).reverse();
  const level = new Map<string, number>();
  lefts.forEach((t, k) =>
    level.set(t.key, edgeY + dir * (PLC_LEAD + k * PLC_STEP)),
  );
  rights.forEach((t, k) =>
    level.set(t.key, edgeY + dir * (PLC_LEAD + k * PLC_STEP)),
  );
  return sorted.map((target, i) => {
    const x = terminals[i]!;
    const y = level.get(target.key) ?? edgeY + dir * PLC_LEAD;
    return {
      key: target.key,
      points: simplify([{ x, y: edgeY }, { x, y }, ...target.land(y, plate)]),
    };
  });
}

/** Lands on the actuator from above, or on the base from below, whichever the level allows. */
function unitLanding(top: XYPosition, base: XYPosition) {
  return (y: number): XYPosition[] => {
    if (top.y > y + 2) return [{ x: top.x, y }, top];
    if (base.y < y - 2) return [{ x: base.x, y }, base];
    // The level crosses the unit: the cable enters its side.
    return [{ x: top.x, y }];
  };
}

function isPlcNode(node: DeviceNode): boolean {
  const device = node.data.device;
  return (
    isInlineFittingDevice(device) &&
    parsePipeFittingConfig(device.config, device).kind === "plc"
  );
}

function plcPlate(node: DeviceNode) {
  const half = fittingDrawSize({ kind: "plc" }) / 2;
  const x = node.position.x + (half + PLC_PLATE.left) * SCALE;
  const y = node.position.y + (half + PLC_PLATE.top) * SCALE;
  return {
    x,
    y,
    width: (PLC_PLATE.right - PLC_PLATE.left) * SCALE,
    height: (PLC_PLATE.bottom - PLC_PLATE.top) * SCALE,
  };
}

function junctionBoxFor(
  node: DeviceNode,
  wiring: ReactorWiring,
  layers: CanvasLayerVisibility,
): { box: SignalJunctionBox; target: HomeRunTarget } | null {
  const ox = node.position.x;
  const oy = node.position.y;
  const instruments = wiring.instruments
    .filter((i) => !i.layer || layers[i.layer])
    .map((i) => ({ ...i, x: ox + i.x, y: oy + i.y }));
  if (instruments.length === 0) return null;
  const cx = ox + wiring.centerX;
  const runs: Run[] = instruments.map((inst) => {
    if (!inst.around) {
      return {
        key: inst.key,
        sortX: inst.x,
        anchor: inst,
        tail: straightTail(inst),
      };
    }
    const sideX = ox + (inst.x >= cx ? wiring.sideRightX : wiring.sideLeftX);
    return {
      key: inst.key,
      sortX: sideX,
      anchor: inst,
      tail: (y: number) =>
        inst.approach === "side"
          ? [
              { x: sideX, y },
              { x: sideX, y: inst.y },
              { x: inst.x, y: inst.y },
            ]
          : [
              { x: sideX, y },
              { x: sideX, y: inst.y - AROUND_APPROACH },
              { x: inst.x, y: inst.y - AROUND_APPROACH },
              { x: inst.x, y: inst.y },
            ],
    };
  });
  const lidY = Math.min(
    oy + 8,
    ...instruments.filter((i) => !i.around).map((i) => i.y),
  );
  const perSide = Math.max(
    runs.filter((r) => r.sortX < cx).length,
    runs.filter((r) => r.sortX >= cx).length,
  );
  const bottom = lidY - JB_LEAD - Math.max(0, perSide - 1) * JB_STEP - 8;
  const width = Math.max(30, runs.length * 7 + 10);
  const left = cx - width / 2;
  const lines = staircase(
    runs,
    left + 4,
    left + width - 4,
    bottom,
    JB_LEAD,
    JB_STEP,
    cx,
  );
  const tag = parsePlantTag(node.data.device.config);
  const boxTop = bottom - JB_HEIGHT;
  // The PLC cable climbs beside the vessel (outside the instrument runs)
  // unless it can come straight down onto the box.
  const climbLeft = ox + wiring.sideLeftX - 8;
  const climbRight = ox + wiring.sideRightX + 8;
  const target: HomeRunTarget = {
    key: node.id,
    center: { x: cx, y: oy + (node.measured?.height ?? 0) / 2 },
    land: (y, plate) => {
      if (y < boxTop - 6) {
        return [
          { x: cx, y },
          { x: cx, y: boxTop },
        ];
      }
      const side = plate.x + plate.width / 2 < cx ? climbLeft : climbRight;
      const over = boxTop - 10;
      return [
        { x: side, y },
        { x: side, y: over },
        { x: cx, y: over },
        { x: cx, y: boxTop },
      ];
    },
  };
  return {
    target,
    box: {
      key: `${node.id}:jb`,
      x: left,
      y: bottom - JB_HEIGHT,
      width,
      height: JB_HEIGHT,
      label: tag?.number ? `JB-${tag.number}` : "JB",
      glands: lines.map((l) => l.points[0]!.x),
      lines: lines.map((l) => ({ ...l, key: `${node.id}:${l.key}` })),
    },
  };
}

export function buildControlScheme(
  nodes: DeviceNode[],
  layers: CanvasLayerVisibility,
): ControlScheme | null {
  const shown = nodes.filter((n) => !n.hidden && n.data?.device);
  const plcs = shown.filter(isPlcNode);
  if (plcs.length === 0) return null;

  const boxes: SignalJunctionBox[] = [];
  const targets: HomeRunTarget[] = [];
  for (const node of shown) {
    if (plcs.includes(node)) continue;
    const device = node.data.device;
    if (isInlineFittingDevice(device)) {
      const config = parsePipeFittingConfig(device.config, device);
      const points = fittingSignalPoints(config);
      if (!points) continue;
      const at = (p: XYPosition) => ({
        x: node.position.x + p.x,
        y: node.position.y + p.y,
      });
      const half = (fittingDrawSize(config) * SCALE) / 2;
      targets.push({
        key: node.id,
        center: { x: node.position.x + half, y: node.position.y + half },
        land: unitLanding(at(points.top), at(points.base)),
      });
      continue;
    }
    const wiring = reactorWiring(device);
    if (!wiring) continue;
    const jb = junctionBoxFor(node, wiring, layers);
    if (!jb) continue;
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
      const cx = entry.plate.x + entry.plate.width / 2;
      const cy = entry.plate.y + entry.plate.height / 2;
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
    const midY = plate.y + plate.height / 2;
    const lines = [
      ...comb(
        mine.filter((t) => t.center.y >= midY),
        plate,
        1,
      ),
      ...comb(
        mine.filter((t) => t.center.y < midY),
        plate,
        -1,
      ),
    ].map((line) => ({ ...line, key: `${node.id}:${line.key}` }));
    return { key: node.id, lines };
  });

  return { plcs: wirings, boxes };
}
