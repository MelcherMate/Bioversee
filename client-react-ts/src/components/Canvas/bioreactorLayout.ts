import type { CSSProperties } from "react";
import type {
  BioreactorGeometry,
  BioreactorPiping,
  PipeDirection,
  VesselShapeId,
} from "../../lib/bioreactorGeometry";
import {
  defaultBioreactorGeometry,
  defaultPiping,
  vesselShapePreset,
} from "../../lib/bioreactorGeometry";
import {
  AIR_PIPE_OD,
  DOSE_PIPE_OD,
  THERMAL_PIPE_OD,
} from "../../lib/pipeMedia";
import { pipeSizeDrawOd } from "../../lib/pipeStandards";
import {
  defaultPorts,
  type PortItemKind,
  type ReactorPorts,
} from "../../lib/reactorPorts";

/** Jacket centerline offset from the vessel wall (pipe sits against the shell). */
export const JACKET_THICK = 18;
/**
 * The tank is drawn 1.5× its preset size so the lid has room for the ports.
 * Instruments (probes, stirrer, sparger, valves) keep their size; only the
 * parts that reach into the liquid get longer.
 */
export const TANK_SCALE = 1.5;

/** Fitting size caps (px). */
const MAX_AGITATOR_WIDTH = 210;
const MIN_AGITATOR_WIDTH = 90;
const MAX_SENSOR_WIDTH = 18;
const MIN_SENSOR_WIDTH = 12;
const IMPELLER_SCALE = 1.35;
const MAX_BLADE_SPAN = Math.round(190 * IMPELLER_SCALE);
/** Stirrer shaft width (px). */
const SHAFT_W = 9;

/** Pipe bores (px); pipes joined to these ends size their fittings from them. */
export const FILL_PIPE_OD = 16;
export const OUTFLOW_PIPE_OD = 30;
/** Water stroke inside the vessel outflow / wide plant pipes (drawing px). */
export const OUTFLOW_WATER_WIDTH = Math.max(8, OUTFLOW_PIPE_OD - 10);

/**
 * Water stroke for a bore, matching the outflow fill ratio (20/30) so thin
 * pipes keep the same wall clearance relative to their OD.
 */
export function waterWidthForOd(od: number): number {
  return Math.max(2, od * (OUTFLOW_WATER_WIDTH / OUTFLOW_PIPE_OD));
}

/** Point in a pipe SVG's local coordinates. */
type LocalPoint = { x: number; y: number };

export type PipePortSide = "left" | "right" | "top" | "bottom";

/** Open pipe end another unit's pipe can join, in wrapper coords. */
export type PipePort = {
  x: number;
  y: number;
  /** Way the open end faces. */
  side: PipePortSide;
  pipeOd: number;
};

/** Inline flowmeter placement; `rotate: 90` turns the head to the right of a vertical run. */
export type PipeMeterPlacement = LocalPoint & {
  rotate: number;
  /** Distance along the centerline from where water enters the pipe. */
  distance: number;
};

/**
 * A vessel water pipe (fill inlet, drain, permeate line) in the local coords
 * of its own SVG, which sits at (svgLeft, svgTop) in the parent drawing.
 */
export type VesselPipeRun = {
  pipeOd: number;
  /** Metal pipe centerline length, from where water enters to where it leaves. */
  pipePathLength: number;
  svgLeft: number;
  svgTop: number;
  svgWidth: number;
  svgHeight: number;
  /** Orthogonal polyline for swept-elbow metal (matches plant water pipes). */
  points: LocalPoint[];
  /** Where the pipe passes through the vessel shell (flange). */
  joint: LocalPoint;
  meter: PipeMeterPlacement;
};

/** Standardized sanitary port weld-neck sleeve & flange dimensions (px). */
export const LID_PORT_SLEEVE_W = 16;
export const LID_PORT_FLANGE_W = 24;
export const LID_PORT_FLANGE_H = 4.5;
export const LID_PORT_MIN_EXPOSED_SLEEVE = 6;

export type RoundedChamberBox = {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
};

/** Top contour Y at `x` for a rounded rectangle (flat middle + circular corner arcs). */
export function roundedBoxTopY(box: RoundedChamberBox, x: number): number {
  const r = Math.max(0, Math.min(box.radius, box.width / 2, box.height / 2));
  const cl = box.left + r;
  const cr = box.left + box.width - r;
  const d = x < cl ? cl - x : x > cr ? x - cr : 0;
  return box.top + r - Math.sqrt(Math.max(0, r * r - Math.min(d, r) ** 2));
}

/** Bottom contour Y at `x` for a rounded rectangle (flat middle + circular corner arcs). */
export function roundedBoxBottomY(box: RoundedChamberBox, x: number): number {
  const r = Math.max(0, Math.min(box.radius, box.width / 2, box.height / 2));
  const cl = box.left + r;
  const cr = box.left + box.width - r;
  const d = x < cl ? cl - x : x > cr ? x - cr : 0;
  return (
    box.top +
    box.height -
    r +
    Math.sqrt(Math.max(0, r * r - Math.min(d, r) ** 2))
  );
}

/** Flange seating elevation for a vertical lid port at `x` so it clears uphill dome slope. */
export function lidPortFlangeY(
  outerBox: RoundedChamberBox,
  x: number,
  sleeveW = LID_PORT_SLEEVE_W,
  flangeW = LID_PORT_FLANGE_W,
  flangeH = LID_PORT_FLANGE_H,
): {
  yHigh: number;
  yLow: number;
  flangeBottomY: number;
  flangeTopY: number;
} {
  const rf = flangeW / 2;
  const rs = sleeveW / 2;
  const yHigh = Math.min(
    roundedBoxTopY(outerBox, x - rf),
    roundedBoxTopY(outerBox, x),
    roundedBoxTopY(outerBox, x + rf),
  );
  const yLow = Math.max(
    roundedBoxTopY(outerBox, x - rs),
    roundedBoxTopY(outerBox, x),
    roundedBoxTopY(outerBox, x + rs),
  );
  const flangeBottomY = yHigh - LID_PORT_MIN_EXPOSED_SLEEVE;
  const flangeTopY = flangeBottomY - flangeH;
  return { yHigh, yLow, flangeBottomY, flangeTopY };
}

/** One nozzle on the lid, in wrapper coordinates. */
export type LidPort = {
  index: number;
  item: PortItemKind | null;
  /** Nozzle centre. */
  x: number;
  /** Outer lid surface under the nozzle. */
  lidY: number;
  /** Inner boiler ceiling surface under the nozzle. */
  innerLidY: number;
  /** Bottom of the horizontal sanitary port flange. */
  flangeBottomY: number;
  /** Top of the horizontal sanitary port flange. */
  flangeTopY: number;
  /** Lowest outer dome Y across the weld-neck sleeve width. */
  sleeveMaxOuterY: number;
  /** Inner tank floor under the nozzle (for stems that reach the bottom). */
  floorY: number;
};

export type BioreactorLayout = {
  /** Nozzles on the lid, left to right. */
  lidPorts: LidPort[];
  /** Depth the measuring probes reach: just above the upper impeller. */
  probeTipY: number;
  /** Top of the liquid at 100 % fill. */
  waterTopY: number;
  /** Card host size */
  cardWidth: number;
  cardHeight: number;
  /** Wrapper box (relative origin for absolute children) */
  wrapperWidth: number;
  wrapperHeight: number;
  wrapperMarginTop: number;
  wrapperMarginLeft: number;
  /** Chamber outer (border-box), relative to wrapper */
  chamber: {
    left: number;
    top: number;
    width: number;
    height: number;
    border: number;
    radius: number;
  };
  /** Inner water clip */
  waterClip: {
    left: number;
    top: number;
    width: number;
    height: number;
    radius: number;
  };
  /** Jacket / VESSEL outer box (matches historical VESSEL constants) */
  vessel: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    radius: number;
  };
  jacketThick: number;
  jacketPipeY: number;
  jacketSvg: {
    left: number;
    top: number;
    width: number;
    height: number;
    viewBox: string;
    gradX0: number;
    gradX1: number;
    pathEndX: number;
  };
  agitator: {
    left: number;
    top: number;
    width: number;
    height: number;
    shaftHeight: number;
    /** Local Y of the outer vessel lid inside `.agitator` (motor mount datum). */
    lidOffsetPx: number;
    stageWidth: number;
    stageHeight: number;
    upperTop: number;
    lowerTop: number;
    cavitationWidth: number;
  };
  /** Impeller disc Y offsets from water-clip bottom (for bubble field). */
  impeller: {
    /** Rushton stages on the shaft (always dual for current silhouettes). */
    stages: 1 | 2;
    lowerFromBottom: number;
    upperFromBottom: number;
    clipHeight: number;
    /** Fill % below which even the lower Rushton disc is dry. */
    minFillPercent: number;
  };
  sensors: {
    top: number;
    width: number;
    height: number;
    right1: number;
    right2: number;
    /** Headspace pressure transmitter on the lid. */
    pressureLeft: number;
    pressureTop: number;
    /** Fill % below which pH / temperature tips are dry. */
    minFillPercent: number;
  };
  outflow: {
    direction: PipeDirection;
    centerX: number;
    vesselBottom: number;
    drop: number;
    /** Horizontal run after the elbow; 0 when the pipe goes straight down. */
    run: number;
    pipeOd: number;
    /** Metal pipe centerline length (nozzle → open end). */
    pipePathLength: number;
    /** Rising-column height scale (water clip height). */
    columnHeight: number;
    svgLeft: number;
    svgTop: number;
    svgWidth: number;
    svgHeight: number;
    /** Nozzle → (elbow →) open end, in SVG-local coords. */
    centerline: string;
    /** Orthogonal polyline for swept-elbow metal (matches plant water pipes). */
    points: LocalPoint[];
    joint: LocalPoint;
    meter: PipeMeterPlacement;
  };
  aerator: {
    spargerWidth: number;
    spargerY: number;
    spargerLeft: number;
    dropX: number;
    pipeEndX: number;
    /** Absolute Y of the top horizontal supply run (wrapper coords). */
    topRunY: number;
    viewBox: string;
    svgLeft: number;
    svgTop: number;
    svgWidth: number;
    svgHeight: number;
    spawnBottomPctAtFull: number;
    /** Fill % below which the sparger is uncovered. */
    minFillPercent: number;
    /** Bubble spawn band over the sparger, as % of the water width. */
    spawnLeftRange?: [number, number];
  };
  /**
   * Lid injection valve — compact chem valve on the flat lid with a short
   * drip tip into the headspace. Plant pipe joins the inlet nipple.
   */
  dose: {
    /** Absolute X of the valve/drip centerline (wrapper coords). */
    tipX: number;
    /** Centerline X in dose SVG local coords. */
    centerX: number;
    /** Tip Y in dose SVG local coords. */
    tipY: number;
    /** Outer lid penetration Y in dose SVG local coords. */
    lidY: number;
    /** Inner boiler ceiling Y in dose SVG local coords. */
    innerLidY: number;
    /** Top of the standardized sanitary port flange in dose SVG local coords. */
    flangeTopY: number;
    /** Bottom of the standardized sanitary port flange in dose SVG local coords. */
    flangeBottomY: number;
    /** Lowest outer dome Y across the port sleeve in dose SVG local coords. */
    sleeveMaxOuterY: number;
    /** Valve body center Y in dose SVG local coords. */
    valveY: number;
    /** Inlet nipple open-end X in dose SVG local coords. */
    inletX: number;
    /** Inlet nipple center Y in dose SVG local coords. */
    /** Way the inlet nipple points (right, left, or up over the handwheel). */
    direction?: "right" | "left" | "up";
    /** Turns the valve head (body, nipple, handwheel) for the chosen direction. */
    headTransform?: string;
    /** SVG path of the inlet nipple in the head's own (nipple-right) coords. */
    nipplePath?: string;
    /** Path the dose liquid takes: open end -> valve -> drip tip, local coords. */
    flowPath?: string;
    /** Length of flowPath in px. */
    flowLength?: number;
    inletY: number;
    svgLeft: number;
    svgTop: number;
    svgWidth: number;
    svgHeight: number;
    viewBox: string;
    dripTravel: number;
  };
  /**
   * Lid fill nozzle — vertical penetration on the flat apex (inner + outer
   * walls still horizontal), just clear of the agitator shaft.
   */
  fillInlet: {
    direction: PipeDirection;
    /** Pipe centerline X in wrapper coords. */
    centerX: number;
    /** Y where the vertical run meets the outer lid. */
    lidY: number;
    /** Y of the open tip inside the headspace. */
    tipY: number;
    /** Y of the top elbow / horizontal run (open end when straight). */
    elbowY: number;
    /** Open square end of the supply run (= centerX when straight). */
    runEndX: number;
    pipeOd: number;
    /** Metal pipe centerline length (open end → tip). */
    pipePathLength: number;
    /** Falling-column height scale (water clip height). */
    columnHeight: number;
    svgLeft: number;
    svgTop: number;
    svgWidth: number;
    svgHeight: number;
    viewBox: string;
    centerline: string;
    /** Orthogonal polyline for swept-elbow metal (matches plant water pipes). */
    points: LocalPoint[];
    joint: LocalPoint;
    meter: PipeMeterPlacement;
  };
  /** Open ends of the fill inlet, drain, and utility joins. */
  ports: {
    inlet: PipePort;
    outlet: PipePort;
    jacket_in: PipePort;
    jacket_out: PipePort;
    air: PipePort;
    dose: PipePort;
  };
  /** CSS custom properties for Bioreactor.css */
  cssVars: Record<string, string>;
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Elbow runs keep the original right-hand size; "left" mirrors it about the nozzle. */
function runSign(direction: PipeDirection): number {
  if (direction === "straight") return 0;
  return direction === "left" ? -1 : 1;
}

function portSide(sign: number, straight: PipePortSide): PipePortSide {
  if (sign === 0) return straight;
  return sign < 0 ? "left" : "right";
}

/** Height of the lengthened stirrer shaft above the outer vessel lid. */
export const STIRRER_SHAFT_ABOVE_LID = 62;
/** Total height of the overhead stirrer motor assembly above the outer lid. */
export const STIRRER_MOTOR_TOP_ABOVE_LID = 120;
/** Height of the fill riser's elbow above the lid (clears the overhead stirrer motor). */
export const FILL_RISER_ABOVE_LID = 136;
/** Bottom drain: vertical drop below the vessel before the elbow. */
const OUTFLOW_DROP = 100;

/**
 * Lid fill nozzle: a vertical drop through the lid with a flowmeter high on
 * the riser, plus a short supply run to the left or right unless the inlet
 * comes straight down. Coordinates are in the parent drawing's space.
 */
export function buildLidFillInlet({
  centerX,
  lidY,
  tipY,
  elbowY,
  direction,
  pipeOd,
  columnHeight,
}: {
  centerX: number;
  /** Y where the riser passes through the outer lid. */
  lidY: number;
  /** Y of the open tip at the inner lid face. */
  tipY: number;
  /** Y of the top elbow / horizontal run (open end when straight). */
  elbowY: number;
  direction: PipeDirection;
  pipeOd: number;
  columnHeight: number;
}): { fillInlet: BioreactorLayout["fillInlet"]; port: PipePort } {
  // Straight inlets keep only the vertical leg, ending at the elbow height.
  const fillSign = runSign(direction);
  const fillHoriz = 72 * Math.abs(fillSign);
  const fillRunEndX = centerX + fillSign * fillHoriz;
  const fillPad = Math.max(20, Math.ceil(pipeOd / 2 + 10));
  const fillSvgLeft = Math.min(centerX, fillRunEndX) - fillPad;
  const fillSvgTop = elbowY - fillPad;
  const fillSvgW = fillHoriz + fillPad * 2 + pipeOd;
  const fillSvgH = tipY - elbowY + fillPad * 2;
  const fillLocalX = centerX - fillSvgLeft;
  const fillLocalElbowY = fillPad;
  const fillLocalLidY = lidY - fillSvgTop;
  const fillLocalTipY = tipY - fillSvgTop;
  const fillLocalRunEndX = fillRunEndX - fillSvgLeft;
  const fillVert = tipY - elbowY;
  // Open end → elbow → tip (matches inlet fill advance direction).
  const fillCenterline = [
    `M ${fillLocalRunEndX} ${fillLocalElbowY}`,
    ...(fillHoriz > 0 ? [`L ${fillLocalX} ${fillLocalElbowY}`] : []),
    `L ${fillLocalX} ${fillLocalTipY}`,
  ].join(" ");
  // Flowmeter high on the vertical riser (just under the elbow / top of a
  // straight drop) so it does not collide with the dose valve on the lid.
  const fillMeterAlongVert = Math.max(14, (lidY - elbowY) * 0.18);
  return {
    fillInlet: {
      direction,
      centerX,
      lidY,
      tipY,
      elbowY,
      runEndX: fillRunEndX,
      pipeOd,
      pipePathLength: fillHoriz + fillVert,
      columnHeight,
      svgLeft: fillSvgLeft,
      svgTop: fillSvgTop,
      svgWidth: fillSvgW,
      svgHeight: fillSvgH,
      viewBox: `0 0 ${fillSvgW} ${fillSvgH}`,
      centerline: fillCenterline,
      points:
        fillHoriz > 0
          ? [
              { x: fillLocalRunEndX, y: fillLocalElbowY },
              { x: fillLocalX, y: fillLocalElbowY },
              { x: fillLocalX, y: fillLocalTipY },
            ]
          : [
              { x: fillLocalX, y: fillLocalElbowY },
              { x: fillLocalX, y: fillLocalTipY },
            ],
      joint: { x: fillLocalX, y: fillLocalLidY },
      meter: {
        x: fillLocalX,
        y: fillLocalElbowY + fillMeterAlongVert,
        rotate: 90,
        distance: fillHoriz + fillMeterAlongVert,
      },
    },
    port: {
      x: fillRunEndX,
      y: elbowY,
      side: portSide(fillSign, "top"),
      pipeOd,
    },
  };
}

/**
 * Bottom drain: fixed drop from the vessel bottom, then the run leaves the
 * elbow to the left or right (or the drop ends straight down), with a
 * flowmeter on the run. Coordinates are in the parent drawing's space.
 */
export function buildBottomOutflow({
  centerX,
  vesselBottom,
  direction,
  pipeOd,
  columnHeight,
}: {
  centerX: number;
  /** Y of the outer vessel bottom where the nozzle leaves the shell. */
  vesselBottom: number;
  direction: PipeDirection;
  pipeOd: number;
  columnHeight: number;
}): { outflow: BioreactorLayout["outflow"]; port: PipePort } {
  const outflowSign = runSign(direction);
  const outflowRun = 110 * Math.abs(outflowSign);
  const outflowPad = Math.max(28, Math.ceil(pipeOd / 2 + 12));
  const outflowEndX = centerX + outflowSign * outflowRun;
  const outflowSvgLeft = Math.min(centerX, outflowEndX) - outflowPad;
  const outflowSvgTop = vesselBottom - 4;
  const outflowX0 = centerX - outflowSvgLeft;
  const outflowX1 = outflowEndX - outflowSvgLeft;
  // Start flush at the outer vessel bottom (`y = 4.5` -> `vesselBottom + 0.5`)
  // so `.br-outflow` can paint above the thermal jacket without overlapping the 20 px wall.
  const outflowY0 = 4.5;
  const outflowY1 = 4 + OUTFLOW_DROP;
  const outflowCenterline = [
    `M ${outflowX0} ${outflowY0}`,
    `L ${outflowX0} ${outflowY1}`,
    ...(outflowRun > 0 ? [`L ${outflowX1} ${outflowY1}`] : []),
  ].join(" ");
  // Flowmeter rides the run; on a straight drain it sits on the drop, head to the right.
  const outflowMeter: PipeMeterPlacement =
    outflowRun > 0
      ? {
          x: outflowX0 + (outflowX1 - outflowX0) * 0.62,
          y: outflowY1,
          rotate: 0,
          distance: OUTFLOW_DROP + outflowRun * 0.62,
        }
      : {
          x: outflowX0,
          y: outflowY0 + OUTFLOW_DROP * 0.62,
          rotate: 90,
          distance: OUTFLOW_DROP * 0.62,
        };
  return {
    outflow: {
      direction,
      centerX,
      vesselBottom,
      drop: OUTFLOW_DROP,
      run: outflowRun,
      pipeOd,
      pipePathLength: OUTFLOW_DROP + outflowRun,
      columnHeight,
      svgLeft: outflowSvgLeft,
      svgTop: outflowSvgTop,
      svgWidth: outflowRun + outflowPad * 2 + 8,
      svgHeight: OUTFLOW_DROP + 48,
      centerline: outflowCenterline,
      points:
        outflowRun > 0
          ? [
              { x: outflowX0, y: outflowY0 },
              { x: outflowX0, y: outflowY1 },
              { x: outflowX1, y: outflowY1 },
            ]
          : [
              { x: outflowX0, y: outflowY0 },
              { x: outflowX0, y: outflowY1 },
            ],
      joint: { x: outflowX0, y: outflowY0 },
      meter: outflowMeter,
    },
    port: {
      x: outflowEndX,
      y: outflowSvgTop + outflowY1,
      side: portSide(outflowSign, "bottom"),
      pipeOd,
    },
  };
}

/** Dose valve centerline beside a lid fill nozzle (clear of its run and flowmeter). */
export function doseTipXBesideFill(
  fillCenterX: number,
  fillPipeOd: number,
): number {
  const doseClearFromFill = 18;
  return fillCenterX + fillPipeOd / 2 + doseClearFromFill + 9;
}

/**
 * Lid injection valve with a short drip tip into the headspace; the inlet
 * nipple faces right for the plant dose pipe. Coordinates are in the parent
 * drawing's space.
 */
export function buildLidDoseValve({
  tipX,
  lidY,
  innerLidAbsY,
  flangeTopAbsY,
  flangeBottomAbsY,
  sleeveMaxOuterAbsY,
  tipAbsY,
  dripTravel,
  direction = "right",
}: {
  /** Way the inlet nipple points (default right). */
  direction?: "right" | "left" | "up";
  /** Valve / drip centerline X. */
  tipX: number;
  /** Y where the neck passes through the outer lid. */
  lidY: number;
  /** Y where the drip tip emerges from the inner boiler ceiling. */
  innerLidAbsY?: number;
  /** Top of the standardized sanitary port flange in wrapper coords. */
  flangeTopAbsY?: number;
  /** Bottom of the standardized sanitary port flange in wrapper coords. */
  flangeBottomAbsY?: number;
  /** Lowest outer dome Y across the port sleeve in wrapper coords. */
  sleeveMaxOuterAbsY?: number;
  /** Y of the drip tip (in the headspace). */
  tipAbsY: number;
  dripTravel: number;
}): { dose: BioreactorLayout["dose"]; port: PipePort } {
  const effFlangeBottomAbsY =
    flangeBottomAbsY ?? lidY - LID_PORT_MIN_EXPOSED_SLEEVE;
  const effFlangeTopAbsY =
    flangeTopAbsY ?? effFlangeBottomAbsY - LID_PORT_FLANGE_H;
  const effSleeveMaxOuterAbsY = sleeveMaxOuterAbsY ?? lidY;
  const effInnerLidAbsY = innerLidAbsY ?? tipAbsY - 10;
  // Seat the compact forged valve body cleanly on the sanitary port flange.
  const valveAbsY = effFlangeTopAbsY - 10.5;
  const doseSvgPad = 18;
  const doseInletLen = 24;
  // The valve head (body, inlet nipple, handwheel) is one part drawn with the nipple
  // pointing right and the handwheel up. "up" turns it 90° (nipple up) with the handwheel
  // on the right, where the lid has more room; "left" mirrors it (nipple left, handwheel
  // up) with a shorter nipple that stays clear of the lid instrument on that side. The pipe
  // then leaves straight in that direction, so the line to the dosing unit needs as few
  // corners as possible.
  const reach = 10 + (direction === "left" ? 14 : doseInletLen);
  const WHEEL_REACH = 36;
  const upAbove = direction === "up" ? reach : WHEEL_REACH;
  const extraLeft = direction === "left" ? reach + 2 : 0;
  const extraRight = direction === "left" ? -(doseInletLen - 8) : 0;
  const doseSvgTop = valveAbsY - Math.max(WHEEL_REACH, upAbove) - doseSvgPad;
  const doseSvgBottom = Math.max(tipAbsY + 24, effInnerLidAbsY + 32, lidY + 40);
  const doseSvgHeight = doseSvgBottom - doseSvgTop;
  const doseSvgWidth = Math.max(40, doseInletLen + doseSvgPad * 2 + 24 + extraLeft + extraRight);
  const doseSvgLeft = tipX - doseSvgPad - 8 - extraLeft;
  const doseLocalCx = tipX - doseSvgLeft;
  const doseValveY = valveAbsY - doseSvgTop;
  let doseInletX = doseLocalCx + reach;
  let doseInletY = doseValveY;
  let side: PipePortSide = "right";
  let headTransform = "";
  if (direction === "left") {
    doseInletX = doseLocalCx - reach;
    side = "left";
    headTransform = `translate(${2 * doseLocalCx} 0) scale(-1 1)`;
  } else if (direction === "up") {
    doseInletX = doseLocalCx;
    doseInletY = doseValveY - reach;
    side = "top";
    headTransform = `translate(${2 * doseLocalCx} 0) scale(-1 1) rotate(-90 ${doseLocalCx} ${doseValveY})`;
  }
  // Drawn inside the turned head group, so always nipple-right.
  const nipplePath = `M${doseLocalCx + 8} ${doseValveY}H${doseLocalCx + reach}`;
  const tipLocalY = tipAbsY - doseSvgTop;
  const flowPath =
    direction === "up"
      ? `M${doseInletX} ${doseInletY}V${tipLocalY}`
      : `M${doseInletX} ${doseInletY}H${doseLocalCx}V${tipLocalY}`;
  const flowLength = Math.abs(doseInletX - doseLocalCx) + Math.abs(tipLocalY - doseInletY);
  return {
    dose: {
      tipX,
      centerX: doseLocalCx,
      tipY: tipAbsY - doseSvgTop,
      lidY: lidY - doseSvgTop,
      innerLidY: effInnerLidAbsY - doseSvgTop,
      flangeTopY: effFlangeTopAbsY - doseSvgTop,
      flangeBottomY: effFlangeBottomAbsY - doseSvgTop,
      sleeveMaxOuterY: effSleeveMaxOuterAbsY - doseSvgTop,
      valveY: doseValveY,
      inletX: doseInletX,
      inletY: doseInletY,
      direction,
      nipplePath,
      headTransform,
      flowPath,
      flowLength,
      svgLeft: doseSvgLeft,
      svgTop: doseSvgTop,
      svgWidth: doseSvgWidth,
      svgHeight: doseSvgHeight,
      viewBox: `0 0 ${doseSvgWidth} ${doseSvgHeight}`,
      dripTravel,
    },
    port: {
      x: doseSvgLeft + doseInletX,
      y: doseSvgTop + doseInletY,
      side,
      pipeOd: DOSE_PIPE_OD,
    },
  };
}

/**
 * Vessel layout for a silhouette preset. Volume is data-only and does not
 * affect drawing — pass `vessel_shape` and `piping` from device config.
 */
export function layoutFromGeometry(
  _geometry: Pick<
    BioreactorGeometry,
    "height_m" | "diameter_m"
  > = defaultBioreactorGeometry(),
  shape: VesselShapeId = "capsule",
  piping: BioreactorPiping = defaultPiping(),
  ports: ReactorPorts = defaultPorts(),
): BioreactorLayout {
  const preset = vesselShapePreset(shape);
  // Instrument sizes follow the preset (unscaled) tank width.
  const baseInnerW = preset.innerW;
  const border = preset.border;
  const innerW = Math.round(preset.innerW * TANK_SCALE);
  const innerH = Math.round(preset.innerH * TANK_SCALE);
  const outerW = innerW + border * 2;
  const outerH = innerH + border * 2;
  const radius = Math.round(preset.chamberRadius * TANK_SCALE);
  const innerRadius = Math.max(0, radius - border);

  const jacketPadX = 130;
  const jacketPadTop = 140;
  const jacketPadBottom = 40;
  const wrapperWidth = outerW + 40;
  // Keep wrapper tall enough for the chamber + headspace fittings.
  const wrapperHeight = Math.max(Math.round(521 * TANK_SCALE), outerH - 40);
  const chamberLeft = 20;
  const chamberTop = -120;

  const waterLeft = chamberLeft + border;
  const waterTop = chamberTop + border;
  const waterW = innerW;
  const waterH = innerH;

  const vessel = {
    left: chamberLeft,
    right: chamberLeft + outerW,
    top: chamberTop,
    bottom: chamberTop + outerH,
    radius,
  };

  const jacketPipeY = chamberTop + outerH * 0.44;
  const jacketSvgLeft = chamberLeft - jacketPadX;
  const jacketSvgTop = chamberTop - 20;
  const jacketSvgW = outerW + jacketPadX * 2 + 40;
  const jacketSvgH = outerH + jacketPadTop * 0.5 + jacketPadBottom + 80;
  const pathEndX = vessel.right + jacketPadX - 20;
  const gradX0 = jacketSvgLeft;
  const gradX1 = pathEndX + 20;

  const vesselCenterX = chamberLeft + outerW / 2;
  const agitatorWidth = clamp(
    baseInnerW * 0.54,
    MIN_AGITATOR_WIDTH,
    MAX_AGITATOR_WIDTH,
  );
  const agitatorLeft = vesselCenterX - agitatorWidth / 2;
  const agitatorTop = chamberTop - STIRRER_SHAFT_ABOVE_LID;
  // Impellers are drawn 1.35× the old size so they suit the bigger tank.
  const stageWidth = clamp(
    agitatorWidth * 0.97 * IMPELLER_SCALE,
    110,
    MAX_BLADE_SPAN,
  );
  const stageHeight = stageWidth * 0.34;

  // Dual Rushton stack (legacy fractions).
  const impellerStages = 2 as const;
  const lowerFrac = 0.202;
  const upperFrac = 0.345;
  const lowerFromBottom = waterH * lowerFrac;
  const upperFromBottom = waterH * upperFrac;
  // Stage top relative to agitator (disc center ≈ stage mid)
  const waterBottomAbs = waterTop + waterH;
  const lowerDiscAbsY = waterBottomAbs - lowerFromBottom;
  const upperDiscAbsY = waterBottomAbs - upperFromBottom;
  const lowerTop = lowerDiscAbsY - agitatorTop - stageHeight / 2;
  const upperTop = upperDiscAbsY - agitatorTop - stageHeight / 2;
  const shaftHeight = lowerDiscAbsY - agitatorTop + stageHeight * 0.35;
  const agitatorHeight = Math.max(
    shaftHeight + 40,
    waterBottomAbs - agitatorTop + 20,
  );

  const sensorW = clamp(baseInnerW * 0.045, MIN_SENSOR_WIDTH, MAX_SENSOR_WIDTH);
  const sensorTop = chamberTop - 40;
  // Tip ends just below the topmost impeller — short enough to clear the dish wall.
  const sensorTipY = waterBottomAbs - upperFromBottom + 28;
  const sensorHeight = Math.max(280, sensorTipY - sensorTop);
  const chamberRight = chamberLeft + outerW;
  const sensorRight1 = wrapperWidth - (chamberRight - innerW * 0.18);
  const sensorRight2 = wrapperWidth - (chamberRight - innerW * 0.11);
  /** Headspace TX on the flat apex of the lid, left of the agitator lantern. */
  const pressureLeft = vesselCenterX - 62;
  const pressureTop = chamberTop - 42;
  /** Tip height from dish floor as a fraction of the full water column. */
  const sensorTipFrac = Math.max(0, (waterBottomAbs - sensorTipY) / waterH);
  const sensorsMinFillPercent = Math.ceil(sensorTipFrac * 100);

  // Bottom drain: fixed drop, then the run leaves the elbow per `piping.outlet`.
  const drain = buildBottomOutflow({
    centerX: vesselCenterX,
    vesselBottom: vessel.bottom,
    direction: piping.outlet,
    pipeOd: pipeSizeDrawOd(piping.standard, piping.outletSize, OUTFLOW_PIPE_OD),
    columnHeight: waterH,
  });

  const spargerFromBottomFrac = 0.1;
  const spargerAbsY = waterBottomAbs - waterH * spargerFromBottomFrac;
  // Riser along the left wall (same inset for all silhouettes).
  const dropX = chamberLeft + border + innerW * 0.16;
  // Wide perforated bar: limited by the riser elbow on the left and the
  // curved dish wall on the right (both mirrored, the bar stays centred).
  const riseFromFloor = waterH * spargerFromBottomFrac;
  const dishInset =
    riseFromFloor < innerRadius
      ? innerRadius -
        Math.sqrt(innerRadius ** 2 - (innerRadius - riseFromFloor) ** 2)
      : 0;
  const spargerWidth = Math.max(
    80,
    Math.min(
      innerW * 0.6,
      2 * (vesselCenterX - dropX - 28),
      innerW - 2 * (dishInset + 24),
    ),
  );
  const spargerLeft = vesselCenterX - spargerWidth / 2;
  const spawnLeftRange: [number, number] = [
    Math.round(((spargerLeft + 8 - waterLeft) / waterW) * 100),
    Math.round(((spargerLeft + spargerWidth - 8 - waterLeft) / waterW) * 100),
  ];
  const pipeEndX = spargerLeft + 10;
  const spawnBottomPctAtFull = Math.round(spargerFromBottomFrac * 100);
  /** Minimum fill % so the sparger bar stays submerged. */
  const aeratorMinFillPercent = spawnBottomPctAtFull;

  // Aerator top run sits above the lid so the elbow clears the wall.
  const aeratorSvgTop = chamberTop - 48;
  const aeratorHorizY = aeratorSvgTop + 14;
  const aeratorSvgH = outerH + 88;

  // Lid fill penetration sits clear of the overhead stirrer motor housing.
  const outerBox: RoundedChamberBox = {
    left: chamberLeft,
    top: chamberTop,
    width: outerW,
    height: outerH,
    radius,
  };
  const innerBox: RoundedChamberBox = {
    left: waterLeft,
    top: waterTop,
    width: waterW,
    height: waterH,
    radius: innerRadius,
  };

  const fillPipeOd = pipeSizeDrawOd(
    piping.standard,
    piping.inletSize,
    FILL_PIPE_OD,
  );
  const shaftHalf = SHAFT_W / 2;
  const fillGapFromShaft = 29;
  const fillCenterX =
    vesselCenterX + shaftHalf + fillGapFromShaft + fillPipeOd / 2;
  const fillOuterLidY = roundedBoxTopY(outerBox, fillCenterX);
  const fillInnerLidY = roundedBoxTopY(innerBox, fillCenterX);
  const fill = buildLidFillInlet({
    centerX: fillCenterX,
    lidY: fillOuterLidY,
    // Stop the pipe inside the wall so no stub pokes below the inner ceiling;
    // the falling cyan stream starts at the inner ceiling when filling.
    tipY: fillInnerLidY,
    // Tall vertical riser above the lid so the elbow & flowmeter clear the
    // overhead stirrer motor and dose injection valve.
    elbowY: chamberTop - FILL_RISER_ABOVE_LID,
    direction: piping.inlet,
    pipeOd: fillPipeOd,
    columnHeight: waterH,
  });

  // --- Lid ports -----------------------------------------------------------
  const chamberRightX = chamberLeft + outerW;
  const lidSurfaceY = (x: number): number => roundedBoxTopY(outerBox, x);
  const innerLidSurfaceY = (x: number): number => roundedBoxTopY(innerBox, x);
  const floorSurfaceY = (x: number): number => roundedBoxBottomY(innerBox, x);

  // Two balanced stretches on the upper crown: between the aeration riser and
  // the stirrer, and between the fill riser and the right shoulder. Cap each
  // side at 4 ports (4→2+2, 5→2+3, 6→2+4, 7→3+4, 8→4+4) so 35 px transmitter
  // heads never collide even on the flat cylinder lid and never spill down the
  // steep outer wall.
  const leftZone: [number, number] = [dropX + 29, vesselCenterX - 37.5];
  const rightMinX = fillCenterX + fillPipeOd / 2 + 23;
  const rightZone: [number, number] = [
    rightMinX,
    Math.min(chamberRightX - 81, Math.max(506, rightMinX + 116)),
  ];
  const distributeInZone = (
    [a, b]: [number, number],
    countInZone: number,
  ): number[] => {
    if (countInZone <= 0) return [];
    if (countInZone === 1) return [(a + b) / 2];
    const maxStep = 52;
    const avail = Math.max(0, b - a);
    const span = Math.min(avail, (countInZone - 1) * maxStep);
    const start = (a + b - span) / 2;
    return Array.from(
      { length: countInZone },
      (_, j) => start + (j / (countInZone - 1)) * span,
    );
  };
  const rightCount = Math.min(4, Math.max(2, ports.count - 2));
  const leftCount = Math.max(0, ports.count - rightCount);
  const portXs: number[] = [
    ...distributeInZone(leftZone, leftCount),
    ...distributeInZone(rightZone, rightCount),
  ];

  const lidPorts: LidPort[] = portXs.map((rawX, index) => {
    const x = Math.round(rawX);
    const { flangeBottomY, flangeTopY, yLow } = lidPortFlangeY(outerBox, x);
    return {
      index,
      item: ports.slots[index] ?? null,
      x,
      lidY: lidSurfaceY(x),
      innerLidY: innerLidSurfaceY(x),
      flangeBottomY,
      flangeTopY,
      sleeveMaxOuterY: yLow,
      floorY: floorSurfaceY(x),
    };
  });
  const doseLidPort = lidPorts.find((p) => p.item === "dose");
  const doseTipX = doseLidPort
    ? doseLidPort.x
    : doseTipXBesideFill(fillCenterX, fillPipeOd);
  const doseFlange = doseLidPort
    ? {
        flangeTopY: doseLidPort.flangeTopY,
        flangeBottomY: doseLidPort.flangeBottomY,
        yLow: doseLidPort.sleeveMaxOuterY,
      }
    : lidPortFlangeY(outerBox, doseTipX);
  const doseInnerCeilingLow = Math.max(
    innerLidSurfaceY(doseTipX - 3),
    innerLidSurfaceY(doseTipX),
    innerLidSurfaceY(doseTipX + 3),
  );

  const doseValve = buildLidDoseValve({
    tipX: doseTipX,
    lidY: doseLidPort ? doseLidPort.lidY : lidSurfaceY(doseTipX),
    innerLidAbsY: doseLidPort
      ? doseLidPort.innerLidY
      : innerLidSurfaceY(doseTipX),
    flangeTopAbsY: doseFlange.flangeTopY,
    flangeBottomAbsY: doseFlange.flangeBottomY,
    sleeveMaxOuterAbsY: doseFlange.yLow,
    // Keep the drip tip in the headspace just below the local inner ceiling so
    // it works on every port (flat apex or curved shoulder) and stays above high fill.
    tipAbsY: doseInnerCeilingLow + 9,
    dripTravel: waterH * 0.95,
    direction: piping.dose ?? "right",
  });

  const wrapperMarginTop = 272;
  const wrapperMarginLeft = 175;

  // Same side margins as the original 800 px card around the wider wrapper.
  const cardWidth = wrapperWidth + 358;
  const cardHeight = Math.max(
    750,
    wrapperMarginTop +
      wrapperHeight +
      Math.max(0, chamberTop + outerH - wrapperHeight) +
      drain.outflow.drop +
      40,
  );

  const cssVars: Record<string, string> = {
    "--br-wrapper-w": `${wrapperWidth}px`,
    "--br-wrapper-h": `${wrapperHeight}px`,
    "--br-wrapper-mt": `${wrapperMarginTop}px`,
    "--br-wrapper-ml": `${wrapperMarginLeft}px`,
    "--br-chamber-left": `${chamberLeft}px`,
    "--br-chamber-top": `${chamberTop}px`,
    "--br-chamber-w": `${outerW}px`,
    "--br-chamber-h": `${outerH}px`,
    "--br-chamber-border": `${border}px`,
    "--br-chamber-radius": `${radius}px`,
    "--br-water-left": `${waterLeft}px`,
    "--br-water-top": `${waterTop}px`,
    "--br-water-w": `${waterW}px`,
    "--br-water-h": `${waterH}px`,
    "--br-water-radius": `${innerRadius}px`,
    "--br-agitator-left": `${agitatorLeft}px`,
    "--br-agitator-top": `${agitatorTop}px`,
    "--br-agitator-w": `${agitatorWidth}px`,
    "--br-agitator-h": `${agitatorHeight}px`,
    "--br-agitator-lid-y": `${STIRRER_SHAFT_ABOVE_LID}px`,
    "--br-shaft-h": `${shaftHeight}px`,
    "--br-shaft-w": `${SHAFT_W}px`,
    "--br-stage-w": `${stageWidth}px`,
    "--br-stage-h": `${stageHeight}px`,
    "--br-stage-upper-top": `${upperTop}px`,
    "--br-stage-lower-top": `${lowerTop}px`,
    "--br-cavitation-w": `${stageWidth + 20}px`,
    "--br-sensor-top": `${sensorTop}px`,
    "--br-sensor-w": `${sensorW}px`,
    "--br-sensor-h": `${sensorHeight}px`,
    "--br-sensor-right-1": `${sensorRight1}px`,
    "--br-sensor-right-2": `${sensorRight2}px`,
    "--br-pressure-left": `${pressureLeft}px`,
    "--br-pressure-top": `${pressureTop}px`,
    "--br-jacket-svg-left": `${jacketSvgLeft}px`,
    "--br-jacket-svg-top": `${jacketSvgTop}px`,
    "--br-jacket-svg-w": `${jacketSvgW}px`,
    "--br-jacket-svg-h": `${jacketSvgH}px`,
    "--br-aerator-left": `${jacketSvgLeft}px`,
    "--br-aerator-top": `${aeratorSvgTop}px`,
    "--br-aerator-w": `${jacketSvgW * 0.7}px`,
    "--br-aerator-h": `${aeratorSvgH}px`,
    "--br-dose-left": `${doseValve.dose.svgLeft}px`,
    "--br-dose-top": `${doseValve.dose.svgTop}px`,
    "--br-dose-w": `${doseValve.dose.svgWidth}px`,
    "--br-dose-h": `${doseValve.dose.svgHeight}px`,
    "--br-fill-left": `${fill.fillInlet.svgLeft}px`,
    "--br-fill-top": `${fill.fillInlet.svgTop}px`,
    "--br-fill-w": `${fill.fillInlet.svgWidth}px`,
    "--br-fill-h": `${fill.fillInlet.svgHeight}px`,
  };

  // Probes stop just above the upper impeller so they never touch the blades.
  const probeTipY = upperDiscAbsY - stageHeight / 2 - 14;

  return {
    lidPorts,
    probeTipY,
    waterTopY: waterTop,
    cardWidth,
    cardHeight,
    wrapperWidth,
    wrapperHeight,
    wrapperMarginTop,
    wrapperMarginLeft,
    chamber: {
      left: chamberLeft,
      top: chamberTop,
      width: outerW,
      height: outerH,
      border,
      radius,
    },
    waterClip: {
      left: waterLeft,
      top: waterTop,
      width: waterW,
      height: waterH,
      radius: innerRadius,
    },
    vessel,
    jacketThick: JACKET_THICK,
    jacketPipeY,
    jacketSvg: {
      left: jacketSvgLeft,
      top: jacketSvgTop,
      width: jacketSvgW,
      height: jacketSvgH,
      viewBox: `${jacketSvgLeft} ${jacketSvgTop} ${jacketSvgW} ${jacketSvgH}`,
      gradX0,
      gradX1,
      pathEndX,
    },
    agitator: {
      left: agitatorLeft,
      top: agitatorTop,
      width: agitatorWidth,
      height: agitatorHeight,
      shaftHeight,
      lidOffsetPx: STIRRER_SHAFT_ABOVE_LID,
      stageWidth,
      stageHeight,
      upperTop,
      lowerTop,
      cavitationWidth: stageWidth + 20,
    },
    impeller: {
      stages: impellerStages,
      lowerFromBottom,
      upperFromBottom,
      clipHeight: waterH,
      minFillPercent: Math.ceil(lowerFrac * 100),
    },
    sensors: {
      top: sensorTop,
      width: sensorW,
      height: sensorHeight,
      right1: sensorRight1,
      right2: sensorRight2,
      pressureLeft,
      pressureTop,
      minFillPercent: sensorsMinFillPercent,
    },
    outflow: drain.outflow,
    aerator: {
      spargerWidth,
      spargerY: spargerAbsY,
      spargerLeft,
      dropX,
      pipeEndX,
      /** Absolute Y of the top horizontal supply run (wrapper coords). */
      topRunY: aeratorHorizY,
      viewBox: `${jacketSvgLeft} ${aeratorSvgTop} ${jacketSvgW * 0.7} ${aeratorSvgH}`,
      svgLeft: jacketSvgLeft,
      svgTop: aeratorSvgTop,
      svgWidth: jacketSvgW * 0.7,
      svgHeight: aeratorSvgH,
      spawnBottomPctAtFull,
      minFillPercent: aeratorMinFillPercent,
      spawnLeftRange,
    },
    dose: doseValve.dose,
    fillInlet: fill.fillInlet,
    ports: {
      inlet: fill.port,
      outlet: drain.port,
      jacket_in: {
        x: gradX0 + 20,
        y: jacketPipeY,
        side: "left",
        pipeOd: THERMAL_PIPE_OD,
      },
      jacket_out: {
        x: pathEndX,
        y: jacketPipeY,
        side: "right",
        pipeOd: THERMAL_PIPE_OD,
      },
      air: {
        x: jacketSvgLeft + 10,
        y: aeratorHorizY,
        side: "left",
        pipeOd: AIR_PIPE_OD,
      },
      dose: doseValve.port,
    },
    cssVars,
  };
}

export function layoutCssVars(layout: BioreactorLayout): CSSProperties {
  return layout.cssVars as CSSProperties;
}
