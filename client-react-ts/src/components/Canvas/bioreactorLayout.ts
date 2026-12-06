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

/** Jacket centerline offset from the vessel wall (pipe sits against the shell). */
const JACKET_THICK = 18;

/** Fitting size caps (px). */
const MAX_AGITATOR_WIDTH = 210;
const MIN_AGITATOR_WIDTH = 90;
const MAX_SENSOR_WIDTH = 18;
const MIN_SENSOR_WIDTH = 12;
const MAX_BLADE_SPAN = 190;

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

export type BioreactorLayout = {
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
    /** Lid penetration Y in dose SVG local coords. */
    lidY: number;
    /** Valve body center Y in dose SVG local coords. */
    valveY: number;
    /** Inlet nipple open-end X in dose SVG local coords. */
    inletX: number;
    /** Inlet nipple center Y in dose SVG local coords. */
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

/**
 * Vessel layout for a silhouette preset. Volume is data-only and does not
 * affect drawing — pass `vessel_shape` and `piping` from device config.
 */
export function layoutFromGeometry(
  _geometry: Pick<BioreactorGeometry, "height_m" | "diameter_m"> = defaultBioreactorGeometry(),
  shape: VesselShapeId = "capsule",
  piping: BioreactorPiping = defaultPiping(),
): BioreactorLayout {
  const preset = vesselShapePreset(shape);
  const innerW = preset.innerW;
  const innerH = preset.innerH;
  const border = preset.border;
  const outerW = preset.outerW;
  const outerH = preset.outerH;
  const radius = preset.chamberRadius;
  const innerRadius = preset.waterRadius;

  const jacketPadX = 130;
  const jacketPadTop = 140;
  const jacketPadBottom = 40;
  const wrapperWidth = 442;
  // Keep wrapper tall enough for the chamber + headspace fittings.
  const wrapperHeight = Math.max(521, outerH - 40);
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
  const agitatorWidth = clamp(innerW * 0.54, MIN_AGITATOR_WIDTH, MAX_AGITATOR_WIDTH);
  const agitatorLeft = vesselCenterX - agitatorWidth / 2;
  const agitatorTop = chamberTop - 40;
  const stageHeight = clamp(agitatorWidth * 0.34, 48, 72);
  const stageWidth = clamp(agitatorWidth * 0.97, 80, MAX_BLADE_SPAN);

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
  const agitatorHeight = Math.max(shaftHeight + 40, waterBottomAbs - agitatorTop + 20);

  const sensorW = clamp(innerW * 0.045, MIN_SENSOR_WIDTH, MAX_SENSOR_WIDTH);
  const sensorTop = chamberTop - 40;
  // Tip ends just below the topmost impeller — short enough to clear the dish wall.
  const sensorTipY = waterBottomAbs - upperFromBottom + 28;
  const sensorHeight = Math.max(
    280,
    sensorTipY - sensorTop,
  );
  const chamberRight = chamberLeft + outerW;
  const sensorRight1 = wrapperWidth - (chamberRight - innerW * 0.22);
  const sensorRight2 = wrapperWidth - (chamberRight - innerW * 0.14);
  /** Headspace TX on the flat apex of the lid, left of the agitator. */
  const pressureLeft = vesselCenterX - 58;
  const pressureTop = chamberTop - 42;
  /** Tip height from dish floor as a fraction of the full water column. */
  const sensorTipFrac = Math.max(0, (waterBottomAbs - sensorTipY) / waterH);
  const sensorsMinFillPercent = Math.ceil(sensorTipFrac * 100);

  // Bottom drain: fixed drop, then the run leaves the elbow per `piping.outlet`.
  const outflowDrop = 100;
  const outflowSign = runSign(piping.outlet);
  const outflowRun = 110 * Math.abs(outflowSign);
  const outflowPipeOd = pipeSizeDrawOd(
    piping.standard,
    piping.outletSize,
    OUTFLOW_PIPE_OD
  );
  const outflowPad = Math.max(28, Math.ceil(outflowPipeOd / 2 + 12));
  const outflowEndX = vesselCenterX + outflowSign * outflowRun;
  const outflowSvgLeft = Math.min(vesselCenterX, outflowEndX) - outflowPad;
  const outflowSvgTop = vessel.bottom - 4;
  const outflowX0 = vesselCenterX - outflowSvgLeft;
  const outflowX1 = outflowEndX - outflowSvgLeft;
  const outflowY0 = 4;
  const outflowY1 = outflowY0 + outflowDrop;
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
          distance: outflowDrop + outflowRun * 0.62,
        }
      : {
          x: outflowX0,
          y: outflowY0 + outflowDrop * 0.62,
          rotate: 90,
          distance: outflowDrop * 0.62,
        };

  const spargerWidth = clamp(innerW * 0.55, 80, 220);
  const spargerFromBottomFrac = 0.1;
  const spargerAbsY = waterBottomAbs - waterH * spargerFromBottomFrac;
  const spargerLeft = vesselCenterX - spargerWidth / 2;
  // Riser along the left wall (same inset for all silhouettes).
  const dropX = chamberLeft + border + innerW * 0.16;
  const pipeEndX = spargerLeft + 10;
  const spawnBottomPctAtFull = Math.round(spargerFromBottomFrac * 100);
  /** Minimum fill % so the sparger bar stays submerged. */
  const aeratorMinFillPercent = spawnBottomPctAtFull;

  // Aerator top run sits above the lid so the elbow clears the wall.
  const aeratorSvgTop = chamberTop - 48;
  const aeratorHorizY = aeratorSvgTop + 14;
  const aeratorSvgH = outerH + 88;

  // Flat lid apex (outer + inner): x ∈ [chamberLeft+radius, chamberRight−radius]
  // = [189, 253]. Shaft is 6px wide at vesselCenterX — place fill OD clear of it.
  const fillPipeOd = pipeSizeDrawOd(
    piping.standard,
    piping.inletSize,
    FILL_PIPE_OD
  );
  const shaftHalf = 3;
  const fillGapFromShaft = 8;
  const fillCenterX =
    vesselCenterX + shaftHalf + fillGapFromShaft + fillPipeOd / 2;
  const fillLidY = chamberTop;
  // Stop the nozzle at the inner lid face — do not poke a metal tip into the water body.
  const fillTipY = waterTop + 2;
  // Tall vertical riser above the lid so the flowmeter sits clear of the
  // dose injection valve beside the nozzle (elbow / straight share this).
  const fillElbowY = chamberTop - 96;

  // Lid injection valve to the RIGHT of the fill nozzle so a left-side fill
  // run never crosses it; inlet faces outward (right) for plant pipe join.
  const doseValveAboveLid = 36;
  const doseSvgPad = 18;
  const doseInletLen = 28;
  const doseClearFromFill = 24;
  const doseTipX =
    fillCenterX + fillPipeOd / 2 + doseClearFromFill + 10;
  const doseSvgTop = chamberTop - doseValveAboveLid - doseSvgPad;
  // Keep the drip tip in the headspace so it stays above a high fill and
  // the fall-to-surface animation can actually run.
  const doseTipAbsY = waterTop + 8;
  const doseSvgBottom = Math.max(doseTipAbsY + 24, chamberTop + 40);
  const doseSvgHeight = doseSvgBottom - doseSvgTop;
  const doseSvgWidth = doseInletLen + doseSvgPad * 2 + 24;
  const doseSvgLeft = doseTipX - doseSvgPad - 8;
  const doseLocalCx = doseTipX - doseSvgLeft;
  const doseValveY = doseSvgPad + 18;
  const doseInletY = doseValveY;
  const doseInletX = doseLocalCx + 10 + doseInletLen;
  const doseTipY = doseTipAbsY - doseSvgTop;
  const dripTravel = waterH * 0.95;
  // Straight inlets keep only the vertical leg, ending at the elbow height.
  const fillSign = runSign(piping.inlet);
  const fillHoriz = 72 * Math.abs(fillSign);
  const fillRunEndX = fillCenterX + fillSign * fillHoriz;
  const fillPad = Math.max(20, Math.ceil(fillPipeOd / 2 + 10));
  const fillSvgLeft = Math.min(fillCenterX, fillRunEndX) - fillPad;
  const fillSvgTop = fillElbowY - fillPad;
  const fillSvgW = fillHoriz + fillPad * 2 + fillPipeOd;
  const fillSvgH = fillTipY - fillElbowY + fillPad * 2;
  const fillLocalX = fillCenterX - fillSvgLeft;
  const fillLocalElbowY = fillPad;
  const fillLocalLidY = fillLidY - fillSvgTop;
  const fillLocalTipY = fillTipY - fillSvgTop;
  const fillLocalRunEndX = fillRunEndX - fillSvgLeft;
  const fillVert = fillTipY - fillElbowY;
  const fillPipePathLength = fillHoriz + fillVert;
  // Open end → elbow → tip (matches inlet fill advance direction).
  const fillCenterline = [
    `M ${fillLocalRunEndX} ${fillLocalElbowY}`,
    ...(fillHoriz > 0 ? [`L ${fillLocalX} ${fillLocalElbowY}`] : []),
    `L ${fillLocalX} ${fillLocalTipY}`,
  ].join(" ");
  // Flowmeter high on the vertical riser (just under the elbow / top of a
  // straight drop) so it does not collide with the dose valve on the lid.
  const fillMeterAlongVert = Math.max(
    14,
    (fillLidY - fillElbowY) * 0.18
  );
  const fillMeter: PipeMeterPlacement = {
    x: fillLocalX,
    y: fillLocalElbowY + fillMeterAlongVert,
    rotate: 90,
    distance: fillHoriz + fillMeterAlongVert,
  };

  const wrapperMarginTop = 200;
  const wrapperMarginLeft = 175;

  const cardWidth = 800;
  const cardHeight = Math.max(
    750,
    wrapperMarginTop +
      wrapperHeight +
      Math.max(0, chamberTop + outerH - wrapperHeight) +
      outflowDrop +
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
    "--br-shaft-h": `${shaftHeight}px`,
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
    "--br-dose-left": `${doseSvgLeft}px`,
    "--br-dose-top": `${doseSvgTop}px`,
    "--br-dose-w": `${doseSvgWidth}px`,
    "--br-dose-h": `${doseSvgHeight}px`,
    "--br-fill-left": `${fillSvgLeft}px`,
    "--br-fill-top": `${fillSvgTop}px`,
    "--br-fill-w": `${fillSvgW}px`,
    "--br-fill-h": `${fillSvgH}px`,
  };

  return {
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
    outflow: {
      direction: piping.outlet,
      centerX: vesselCenterX,
      vesselBottom: vessel.bottom,
      drop: outflowDrop,
      run: outflowRun,
      pipeOd: outflowPipeOd,
      pipePathLength: outflowDrop + outflowRun,
      columnHeight: waterH,
      svgLeft: outflowSvgLeft,
      svgTop: outflowSvgTop,
      svgWidth: outflowRun + outflowPad * 2 + 8,
      svgHeight: outflowDrop + 48,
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
    },
    dose: {
      tipX: doseTipX,
      centerX: doseLocalCx,
      tipY: doseTipY,
      lidY: chamberTop - doseSvgTop,
      valveY: doseValveY,
      inletX: doseInletX,
      inletY: doseInletY,
      svgLeft: doseSvgLeft,
      svgTop: doseSvgTop,
      svgWidth: doseSvgWidth,
      svgHeight: doseSvgHeight,
      viewBox: `0 0 ${doseSvgWidth} ${doseSvgHeight}`,
      dripTravel,
    },
    fillInlet: {
      direction: piping.inlet,
      centerX: fillCenterX,
      lidY: fillLidY,
      tipY: fillTipY,
      elbowY: fillElbowY,
      runEndX: fillRunEndX,
      pipeOd: fillPipeOd,
      pipePathLength: fillPipePathLength,
      columnHeight: waterH,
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
      meter: fillMeter,
    },
    ports: {
      inlet: {
        x: fillRunEndX,
        y: fillElbowY,
        side: portSide(fillSign, "top"),
        pipeOd: fillPipeOd,
      },
      outlet: {
        x: outflowEndX,
        y: outflowSvgTop + outflowY1,
        side: portSide(outflowSign, "bottom"),
        pipeOd: outflowPipeOd,
      },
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
      dose: {
        x: doseSvgLeft + doseInletX,
        y: doseSvgTop + doseInletY,
        side: "right",
        pipeOd: DOSE_PIPE_OD,
      },
    },
    cssVars,
  };
}

export function layoutCssVars(layout: BioreactorLayout): CSSProperties {
  return layout.cssVars as CSSProperties;
}

