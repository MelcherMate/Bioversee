import { useId, useMemo, type CSSProperties } from "react";
import type { XYPosition } from "@xyflow/react";
import { waterWidthForOd } from "../../../components/Canvas/bioreactorLayout";
import { APPLE_DEPTH_COLORS } from "../../../components/pressure-vessel/apple-depth-style";
import { PIPE_FILL, PIPE_METAL } from "../../../components/pressure-vessel/pipe-style";
import {
  AIR_FLOW_WIDTH,
  DOSE_FLOW_WIDTH,
  SLUDGE_CREST_COLOR,
  SLUDGE_FLOC_DARK_COLOR,
  SLUDGE_FLOW_CYCLE,
  SLUDGE_FLOW_CYCLE_SECONDS,
  SLUDGE_FLOW_DASH,
  SLUDGE_FLOW_GAP,
  THERMAL_FLOW_CYCLE,
  THERMAL_FLOW_CYCLE_SECONDS,
  THERMAL_FLOW_DASH,
  THERMAL_FLOW_DASH_COLOR,
  THERMAL_FLOW_DASH_WIDTH,
  THERMAL_FLOW_GAP,
  THERMAL_FLOW_WIDTH,
  THERMAL_TIP_OVERLAP,
  thermalFlowDashDelayMs,
  mediaBarrelFill,
  mediaFamily,
  mediaUsesCoreHighlight,
  mediaUsesDashedWall,
  mediaUsesDottedWall,
  mediaUsesWeldCollars,
  mediaWallStroke,
  PIPE_MEDIA_PAINT,
  type PipeMedia,
} from "../../../lib/pipeMedia";
import type { PipeRoute } from "./pipeRoute";

/** Fitting sizes in drawing px, the units of the reactor pipes before `scale`. */
const FLANGE_THICK = 7.5;
const FLANGE_OVERHANG = 5.5;
const COLLAR_THICK = 4;
const COLLAR_OVERHANG = 2.4;
const REDUCER_LENGTH = 18;
/** Nominal elbow sweep radius in drawing px (pre-scale). */
const ELBOW_RADIUS = 26;

export type PipeFlowVisual = {
  /** Leading edge 0..1 along the flow direction. */
  progress01: number;
  /** Trailing edge 0..1 — water occupies [tail01, progress01]. */
  tail01?: number;
  /** Stroke width in drawing px (pre-scale); defaults to sourceOd. */
  od?: number;
  /**
   * How full the bore runs relative to a single-stream capacity (1 = nominal,
   * 2 = two drains merged). Grows the water stroke toward the pipe walls.
   */
  rateFill01?: number;
  /** True while liquid is actively moving (thermal jacket shows flow dashes). */
  flowing?: boolean;
  /** When false, water enters at the target end (path is drawn reversed). */
  alongSource?: boolean;
  /** Last edge into a reactor inlet — blend outlet blue → inlet cyan. */
  blendToInlet?: boolean;
  /** Optional fluid color override (e.g. brown clarifier sludge across multi-edge paths). */
  fluidColor?: string;
  /** Render moving thickened-sludge floc streaks along the flowing liquid core. */
  sludgeStream?: boolean;
  /**
   * Jacket temperature front traveling with flow: `toColor` covers from the
   * upstream end through `front01`, then `fromColor` for the remainder.
   */
  colorSweep?: {
    fromColor: string;
    toColor: string;
    front01: number;
  };
  /**
   * Continuous convective temperature profile along the flow (0→1 = upstream
   * → downstream). When set, overrides flat media / colorSweep paint.
   */
  colorStops?: Array<{ at01: number; color: string }>;
};

type PipeShapeProps = {
  route: PipeRoute;
  /** Bore at each end, drawing px. */
  sourceOd: number;
  targetOd: number;
  /** Drawing px → canvas units. */
  scale: number;
  /** Joined ends get a flange; a drag preview's loose end has none. */
  sourceJoint?: boolean;
  targetJoint?: boolean;
  /** Flush butt-join under an inline pipe sensor (no protruding tip overlap). */
  sourceFlush?: boolean;
  targetFlush?: boolean;
  selected?: boolean;
  className?: string;
  /** Live water moving through this plant pipe. */
  flow?: PipeFlowVisual | null;
  /** Process / utility media — drives liquid paint and air wall style. */
  media?: PipeMedia;
};

const PIPE_WATER_OUTLET = APPLE_DEPTH_COLORS.blue;
const PIPE_WATER_INLET = APPLE_DEPTH_COLORS.cyan;
/** Drawing px over which outlet blue turns inlet cyan before a fill nozzle. */
const INLET_BLEND_LENGTH = 70;

function towards(from: XYPosition, to: XYPosition): XYPosition {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

function along(point: XYPosition, dir: XYPosition, distance: number): XYPosition {
  return { x: point.x + dir.x * distance, y: point.y + dir.y * distance };
}

type SeamRing = { at: XYPosition; dir: XYPosition };

type SweptPath = {
  d: string;
  length: number;
  seams: SeamRing[];
};

/**
 * Turn an orthogonal polyline into a smooth swept-elbow SVG path (`M … L … A …`)
 * with exact arc-length accounting and weld/collar seam positions at each bend.
 */
function buildSweptPath(
  pts: XYPosition[],
  maxRadius: number,
  collectSeams = true
): SweptPath {
  if (pts.length === 0) return { d: "", length: 0, seams: [] };
  if (pts.length === 1) {
    return { d: `M ${pts[0]!.x} ${pts[0]!.y}`, length: 0, seams: [] };
  }

  const parts: string[] = [`M ${pts[0]!.x} ${pts[0]!.y}`];
  const seams: SeamRing[] = [];
  let cursor = pts[0]!;
  let total = 0;

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const corner = pts[i]!;
    const next = pts[i + 1]!;
    const lenIn = Math.hypot(corner.x - prev.x, corner.y - prev.y);
    const lenOut = Math.hypot(next.x - corner.x, next.y - corner.y);
    const dirIn = towards(prev, corner);
    const dirOut = towards(corner, next);
    const cross = dirIn.x * dirOut.y - dirIn.y * dirOut.x;
    const dot = dirIn.x * dirOut.x + dirIn.y * dirOut.y;

    // Collinear or tiny jog: keep straight vertex.
    if (Math.abs(cross) < 0.05 || lenIn < 2 || lenOut < 2) {
      parts.push(`L ${corner.x} ${corner.y}`);
      total += Math.hypot(corner.x - cursor.x, corner.y - cursor.y);
      cursor = corner;
      continue;
    }

    const halfAngle = Math.acos(Math.min(1, Math.max(-1, dot))) / 2;
    const tanHalf = Math.tan(halfAngle) || 1;
    const maxTrim = Math.min(lenIn * 0.44, lenOut * 0.44);
    const r = Math.min(maxRadius, maxTrim / tanHalf);
    const trim = r * tanHalf;

    if (r < 2) {
      parts.push(`L ${corner.x} ${corner.y}`);
      total += Math.hypot(corner.x - cursor.x, corner.y - cursor.y);
      cursor = corner;
      continue;
    }

    const t1 = along(corner, dirIn, -trim);
    const t2 = along(corner, dirOut, trim);
    const sweep = cross > 0 ? 1 : 0;
    const arcAngle = Math.PI - 2 * halfAngle;

    parts.push(`L ${t1.x} ${t1.y}`);
    total += Math.hypot(t1.x - cursor.x, t1.y - cursor.y);

    parts.push(`A ${r} ${r} 0 0 ${sweep} ${t2.x} ${t2.y}`);
    total += r * Math.max(0.1, arcAngle);
    cursor = t2;

    if (collectSeams && r >= 5) {
      seams.push({ at: t1, dir: dirIn }, { at: t2, dir: dirOut });
    }
  }

  const end = pts[pts.length - 1]!;
  parts.push(`L ${end.x} ${end.y}`);
  total += Math.hypot(end.x - cursor.x, end.y - cursor.y);

  // Add intermediate union couplings on very long straight headers.
  if (collectSeams) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (segLen >= 300) {
        const dir = towards(a, b);
        seams.push({ at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dir });
      }
    }
  }

  return { d: parts.join(" "), length: Math.max(1, total), seams };
}

/** Concentric reducer outline from the `wide` end centre to the `narrow` one. */
function cone(
  wide: XYPosition,
  narrow: XYPosition,
  wideHalf: number,
  narrowHalf: number
): string {
  const dir = towards(wide, narrow);
  const normal = { x: -dir.y, y: dir.x };
  return [
    along(wide, normal, wideHalf),
    along(narrow, normal, narrowHalf),
    along(narrow, normal, -narrowHalf),
    along(wide, normal, -wideHalf),
  ]
    .map((p) => `${p.x},${p.y}`)
    .join(" ");
}

/** Machined weld/socket collar perpendicular to the pipe axis at `at`. */
function WeldCollar({
  at,
  dir,
  od,
  scale,
}: {
  at: XYPosition;
  dir: XYPosition;
  od: number;
  scale: number;
}) {
  const half = (od / 2 + COLLAR_OVERHANG) * scale;
  const thick = COLLAR_THICK * scale;
  const a = along(at, dir, -thick / 2);
  const b = along(at, dir, thick / 2);
  const rect =
    Math.abs(dir.x) > Math.abs(dir.y)
      ? { x: Math.min(a.x, b.x), y: at.y - half, width: thick, height: half * 2 }
      : { x: at.x - half, y: Math.min(a.y, b.y), width: half * 2, height: thick };
  return (
    <rect
      {...rect}
      rx={0.9 * scale}
      fill={PIPE_METAL.flange}
      stroke={PIPE_METAL.stroke}
      strokeWidth={1.1 * scale}
    />
  );
}

/** Bolted flange + hub collar on a joint. */
function JointFlange({
  at,
  dir,
  od,
  scale,
}: {
  at: XYPosition;
  dir: XYPosition;
  od: number;
  scale: number;
}) {
  const half = (od / 2 + FLANGE_OVERHANG) * scale;
  const thick = FLANGE_THICK * scale;
  const horiz = Math.abs(dir.x) > Math.abs(dir.y);
  const a = along(at, dir, 0);
  const b = along(at, dir, thick);
  const plate = horiz
    ? { x: Math.min(a.x, b.x), y: at.y - half, width: thick, height: half * 2 }
    : { x: at.x - half, y: Math.min(a.y, b.y), width: half * 2, height: thick };
  const mid = along(at, dir, thick / 2);
  const boltOffset = Math.max(half - 2.6 * scale, (od / 2) * scale);
  const bolts: XYPosition[] = horiz
    ? [
        { x: mid.x, y: mid.y - boltOffset },
        { x: mid.x, y: mid.y + boltOffset },
      ]
    : [
        { x: mid.x - boltOffset, y: mid.y },
        { x: mid.x + boltOffset, y: mid.y },
      ];
  return (
    <>
      <rect
        {...plate}
        rx={1.5 * scale}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.5 * scale}
      />
      {bolts.map((p, idx) => (
        <circle
          key={idx}
          cx={p.x}
          cy={p.y}
          r={1.3 * scale}
          fill={PIPE_METAL.bolt}
        />
      ))}
    </>
  );
}

/**
 * Industrial brushed-stainless plant pipe with swept 90° elbows, coaxial
 * cylindrical highlight, elbow weld collars, concentric bore reducers, and
 * animated process-water flow.
 */
export default function PipeShape({
  route,
  sourceOd,
  targetOd,
  scale,
  sourceJoint = true,
  targetJoint = true,
  sourceFlush = false,
  targetFlush = false,
  selected = false,
  className,
  flow = null,
  media = "water",
}: PipeShapeProps) {
  const family = mediaFamily(media);
  const filterId = `bp-pipe-${useId().replace(/:/g, "")}`;
  const { points } = route;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const beforeLast = points[points.length - 2] ?? first;
  const outDir = towards(first, points[1] ?? last);
  const inDir = towards(beforeLast, last);
  const backDir = { x: -inDir.x, y: -inDir.y };
  const bendRadius =
    family === "dose"
      ? 9 * scale
      : family === "air"
        ? 14 * scale
        : family === "thermal"
          ? 16 * scale
          : ELBOW_RADIUS * scale;

  const lastRun = Math.hypot(last.x - beforeLast.x, last.y - beforeLast.y);
  // Zero overlap on translucent dose rim avoids double-darkening at the port seam;
  // metal utility pipes tuck into the vessel stub / utility ferrule like water runs.
  // Thermal: metal stops at the handle so no butt seam cuts the jacket join;
  // liquid (and dashes) still tuck past with THERMAL_TIP_OVERLAP.
  const tipOverlap =
    family === "dose"
      ? 0
      : family === "thermal"
        ? THERMAL_TIP_OVERLAP * scale
        : Math.max(
            // Air needs a deeper tuck into vessel stubs so the liquid bore
            // does not flash a grey ferrule gap at the join.
            (family === "air" ? 10 : 3) * scale,
            0.55 * Math.min(sourceOd, targetOd) * scale,
            sourceOd !== targetOd
              ? 0.35 * Math.max(sourceOd, targetOd) * scale
              : 0
          );
  // Thermal metal tucks past the jacket port under the vessel U so the butt
  // is hidden; liquid still uses the full THERMAL_TIP_OVERLAP.
  const metalTipOverlap = family === "thermal" ? 8 * scale : tipOverlap;
  // When meeting an inline sensor (ports at cx ± 0.5), butt-join right at the
  // sensor centerline with a sub-pixel stitch so the pipe runs unbroken.
  const flushStitch = 0.6 * scale;
  const startMetalOverlap = sourceFlush ? flushStitch : metalTipOverlap;
  const endMetalOverlap = targetFlush ? flushStitch : metalTipOverlap;
  const startLiquidOverlap = sourceFlush ? flushStitch : tipOverlap;
  const endLiquidOverlap = targetFlush ? flushStitch : tipOverlap;
  const flangeLength = targetJoint ? FLANGE_THICK * scale : 0;
  const reducerLength =
    sourceOd === targetOd
      ? 0
      : Math.max(
          0,
          Math.min(
            REDUCER_LENGTH * scale,
            lastRun - flangeLength - endLiquidOverlap - 2 * scale
          )
        );
  const reducer =
    reducerLength > 0
      ? {
          wide: along(last, backDir, flangeLength + reducerLength),
          narrow: along(last, backDir, flangeLength),
        }
      : null;
  const tipStubEnd = along(last, inDir, endLiquidOverlap);
  const metalTipEnd = along(last, inDir, endMetalOverlap);
  const tipStub =
    reducer && flangeLength === 0
      ? `M ${reducer.narrow.x} ${reducer.narrow.y} L ${metalTipEnd.x} ${metalTipEnd.y}`
      : null;

  const metalBodyPts = [
    along(first, outDir, -startMetalOverlap),
    ...points.slice(1, -1),
    reducer ? along(reducer.wide, inDir, 0.5 * scale) : metalTipEnd,
  ];
  const liquidBodyPts = [
    along(first, outDir, -startLiquidOverlap),
    ...points.slice(1, -1),
    reducer ? along(reducer.wide, inDir, 0.5 * scale) : tipStubEnd,
  ];
  const bodySwept = buildSweptPath(metalBodyPts, bendRadius, true);
  const liquidSwept = buildSweptPath(liquidBodyPts, bendRadius, true);
  const fullSwept = buildSweptPath(points, bendRadius, false);

  const pad = (Math.max(sourceOd, targetOd) / 2 + FLANGE_OVERHANG + 10) * scale;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const maxY = Math.max(...ys) + pad;

  const flowAlongSource = flow?.alongSource !== false;
  const flowHead = Math.min(1, Math.max(0, flow?.progress01 ?? 0));
  const flowTail = Math.min(flowHead, Math.max(0, flow?.tail01 ?? 0));
  const flowSpan = flowHead - flowTail;
  const showFlow = Boolean(flow && flowSpan > 0.01 && fullSwept.length > 0);

  const sourceWater = Math.max(1.4, waterWidthForOd(sourceOd) * scale);
  const targetWater = Math.max(1.4, waterWidthForOd(targetOd) * scale);
  const bore = flow?.od ?? Math.min(sourceOd, targetOd);
  const nominalWater = Math.max(1.4, waterWidthForOd(bore) * scale);
  const rateFill = Math.min(2, Math.max(0, flow?.rateFill01 ?? 1));
  const maxWater = Math.max(nominalWater, bore * scale * 0.88);
  const uniformWater =
    family === "dose"
      ? DOSE_FLOW_WIDTH * scale
      : family === "air"
        ? AIR_FLOW_WIDTH * scale
        : family === "thermal"
          ? THERMAL_FLOW_WIDTH * scale
          : media === "water" || media === "sludge" || Boolean(flow?.fluidColor)
            ? // Same water/OD ratio as the vessel's own nozzles, whatever the rate.
              nominalWater
            : nominalWater + (maxWater - nominalWater) * Math.max(0, rateFill - 1);

  const bodyLen = liquidSwept.length;
  const stubLen = reducer
    ? Math.max(
        1,
        Math.hypot(tipStubEnd.x - reducer.narrow.x, tipStubEnd.y - reducer.narrow.y)
      )
    : 0;
  const coneLen = reducerLength;
  const totalFlowLen = bodyLen + coneLen + stubLen;

  const headDist = flowHead * totalFlowLen;
  const tailDist = flowTail * totalFlowLen;
  const bodyStart = flowAlongSource ? 0 : stubLen + coneLen;
  const coneStart = flowAlongSource ? bodyLen : stubLen;
  const stubStart = flowAlongSource ? bodyLen + coneLen : 0;
  const wetShare = (dist: number, start: number, sectionLen: number) =>
    sectionLen > 0 ? Math.min(1, Math.max(0, (dist - start) / sectionLen)) : 0;
  const bodyHead = wetShare(headDist, bodyStart, bodyLen);
  const bodyTail = Math.min(bodyHead, wetShare(tailDist, bodyStart, bodyLen));
  const bodySpan = bodyHead - bodyTail;
  const coneVisible = Boolean(
    reducer && headDist > coneStart && tailDist < coneStart + coneLen
  );
  const stubHead = wetShare(headDist, stubStart, stubLen);
  const stubTail = Math.min(stubHead, wetShare(tailDist, stubStart, stubLen));
  const stubSpan = stubHead - stubTail;

  // Liquid tucks past the handle (thermal into the jacket U); metal stays at the port.
  const waterSwept = flowAlongSource
    ? liquidSwept
    : buildSweptPath([...liquidBodyPts].reverse(), bendRadius, false);
  const bodyWaterSwept = waterSwept;
  const stubPath = reducer
    ? flowAlongSource
      ? `M ${reducer.narrow.x} ${reducer.narrow.y} L ${tipStubEnd.x} ${tipStubEnd.y}`
      : `M ${tipStubEnd.x} ${tipStubEnd.y} L ${reducer.narrow.x} ${reducer.narrow.y}`
    : "";

  const isSludgeFlow = Boolean(flow?.sludgeStream) || media === "sludge";
  const blendToInlet =
    Boolean(flow?.blendToInlet) && media === "water" && !isSludgeFlow;
  const gradId = `${filterId}-inlet`;
  const dosePlasticId = `${filterId}-plastic`;
  const flowClipId = `${filterId}-wclip`;
  const mediaPaint = flow?.fluidColor ?? PIPE_MEDIA_PAINT[media].liquid;
  const colorStops = flow?.colorStops;
  const colorSweep = flow?.colorSweep;
  const sweepFront = Math.min(1, Math.max(0, colorSweep?.front01 ?? 1));
  const sweepActive = Boolean(
    !colorStops?.length &&
      colorSweep &&
      colorSweep.fromColor.toLowerCase() !== colorSweep.toColor.toLowerCase() &&
      sweepFront < 0.999
  );
  const profileActive = Boolean(colorStops && colorStops.length >= 2);
  // Outlet blue turns inlet cyan only on the last straight stretch before
  // the reactor's fill nozzle (a gradient over the whole route smeared
  // across bends and read as a different liquid).
  const inletPt = flowAlongSource ? last : first;
  const inletPrev = flowAlongSource ? beforeLast : (points[1] ?? last);
  const inletRun = Math.hypot(inletPt.x - inletPrev.x, inletPt.y - inletPrev.y);
  const blendLen = Math.min(INLET_BLEND_LENGTH * scale, inletRun * 0.9);
  const blendFrom =
    reducer && flowAlongSource
      ? reducer.wide
      : along(inletPt, towards(inletPt, inletPrev), blendLen);
  const blendTo = reducer && flowAlongSource ? tipStubEnd : inletPt;
  const inletLiquidOverlap = flowAlongSource
    ? endLiquidOverlap
    : startLiquidOverlap;
  const blendStart01 =
    waterSwept.length > 0
      ? Math.max(0, 1 - (blendLen + inletLiquidOverlap) / waterSwept.length)
      : 1;
  const blendA = Math.max(flowTail, blendStart01);
  const blendSpan = blendToInlet ? Math.max(0, flowHead - blendA) : 0;
  const waterPaint = blendToInlet
    ? PIPE_WATER_OUTLET
    : profileActive
      ? colorStops![0]!.color
      : sweepActive
        ? colorSweep!.fromColor
        : (colorSweep?.toColor ?? mediaPaint);
  const sweepToPaint = colorSweep?.toColor ?? mediaPaint;
  // New temperature covers [0, sweepFront] along the flow-oriented path.
  const sweepSpan = sweepActive
    ? Math.max(0, Math.min(flowSpan, sweepFront) - flowTail)
    : 0;
  const coreStroke = Math.max(2.2, sourceOd * 0.36 * scale);
  const targetCoreStroke = Math.max(2, targetOd * 0.36 * scale);
  const dashedWall = mediaUsesDashedWall(media);
  const dottedWall = mediaUsesDottedWall(media);
  const showCoreHighlight = mediaUsesCoreHighlight(media);
  const showWeldCollars = mediaUsesWeldCollars(media);
  const rawBarrelFill = mediaBarrelFill(media, PIPE_FILL);
  const barrelFill =
    family === "dose" ? `url(#${dosePlasticId})` : rawBarrelFill;
  const wallColor = mediaWallStroke(media, PIPE_METAL.stroke);
  /**
   * Exact vessel wall rim thickness (`BioreactorCard.tsx`):
   *  - aerator air (`12` px): `+2` → `14`
   *  - thermal jacket (`16` px): `+3` → `19`
   *  - acid/base dose (`4` px): `+1.5` → `5.5`
   *  - plant process water: `+3.4`
   */
  const wallPad =
    family === "air"
      ? 2
      : family === "dose"
        ? 1.5
        : family === "thermal"
          ? 3
          : 3.4;
  const wallStroke = (sourceOd + wallPad) * scale;
  const targetWallStroke = (targetOd + wallPad) * scale;
  const wallDash = dashedWall
    ? `${6 * scale} ${5 * scale}`
    : dottedWall
      ? `${1.6 * scale} ${3.4 * scale}`
      : undefined;
  const doseTracer = dottedWall;
  const wallLinecap = "butt" as const;
  // Round thermal liquid tips so plant ↔ vessel jacket seams blend.
  const flowLinecap =
    family === "dose" || family === "thermal" ? "round" : "butt";

  // White velocity dashes only on the thermal jacket loop (same constants as vessel U).
  const showThermalPulse = family === "thermal" && Boolean(flow?.flowing);
  const showSludgePulse = isSludgeFlow && Boolean(flow?.flowing);
  const pulseDash = THERMAL_FLOW_DASH * scale;
  const pulseGap = THERMAL_FLOW_GAP * scale;
  const pulseWidth = THERMAL_FLOW_DASH_WIDTH * scale;
  const sludgeDash = SLUDGE_FLOW_DASH * scale;
  const sludgeGap = SLUDGE_FLOW_GAP * scale;
  const sludgeWidth = Math.max(2 * scale, uniformWater * 0.44);
  // Lock phase once on mount so re-renders don't restart the CSS animation.
  const dashPhaseDelayMs = useMemo(() => thermalFlowDashDelayMs(), []);
  const pulseStyle = {
    "--bp-pulse-cycle": `${-(THERMAL_FLOW_CYCLE * scale)}px`,
    "--bp-thermal-dash-seconds": `${THERMAL_FLOW_CYCLE_SECONDS}s`,
    animationDelay: `${dashPhaseDelayMs}ms`,
  } as CSSProperties;
  const sludgePulseStyle = {
    "--bp-pulse-cycle": `${-(SLUDGE_FLOW_CYCLE * scale)}px`,
    "--bp-thermal-dash-seconds": `${SLUDGE_FLOW_CYCLE_SECONDS}s`,
    animationDelay: `${dashPhaseDelayMs}ms`,
  } as CSSProperties;

  return (
    <g
      className={[
        "bp-pipe",
        selected ? "is-selected" : "",
        `is-media-${media}`,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <defs>
        <filter
          id={filterId}
          filterUnits="userSpaceOnUse"
          x={minX}
          y={minY}
          width={Math.max(...xs) + pad - minX}
          height={maxY - minY}
        >
          <feDropShadow
            dx={1 * scale}
            dy={2 * scale}
            stdDeviation={1.2 * scale}
            floodColor="#000000"
            floodOpacity="0.18"
          />
        </filter>
        {family === "dose" ? (
          <linearGradient
            id={dosePlasticId}
            gradientUnits="userSpaceOnUse"
            x1={minX}
            y1={minY}
            x2={minX}
            y2={maxY}
          >
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="45%" stopColor="#e2e8f0" />
            <stop offset="100%" stopColor="#cbd5e1" />
          </linearGradient>
        ) : null}
        {blendToInlet ? (
          <linearGradient
            id={gradId}
            gradientUnits="userSpaceOnUse"
            x1={blendFrom.x}
            y1={blendFrom.y}
            x2={blendTo.x}
            y2={blendTo.y}
          >
            <stop offset="0%" stopColor={PIPE_WATER_OUTLET} />
            <stop offset="100%" stopColor={PIPE_WATER_INLET} />
          </linearGradient>
        ) : null}
        {showThermalPulse || showSludgePulse ? (
          <clipPath id={flowClipId}>
            <path
              d={waterSwept.d}
              pathLength={1}
              fill="none"
              stroke="#fff"
              strokeWidth={uniformWater}
              strokeLinecap={flowLinecap}
              strokeLinejoin="round"
              strokeDasharray={`${flowSpan} 2`}
              strokeDashoffset={-flowTail}
            />
          </clipPath>
        ) : null}
      </defs>

      {selected ? (
        <path
          className="bp-pipe__halo"
          d={fullSwept.d}
          strokeWidth={(Math.max(sourceOd, targetOd) + 22) * scale}
        />
      ) : null}

      {/* Vessel water, jacket, and aerator pipes all carry the subtle metal shadow; plastic dose hose does not. */}
      <g filter={family === "dose" ? undefined : `url(#${filterId})`}>
        {/* 1. Outer wall */}
        <path
          d={bodySwept.d}
          fill="none"
          stroke={wallColor}
          strokeWidth={wallStroke}
          strokeLinecap={wallLinecap}
          strokeLinejoin="round"
          strokeDasharray={wallDash}
          opacity={family === "dose" ? 0.55 : 1}
        />
        {reducer ? (
          <polygon
            points={cone(
              reducer.wide,
              reducer.narrow,
              (sourceOd / 2 + 1.7) * scale,
              (targetOd / 2 + 1.7) * scale
            )}
            fill={wallColor}
          />
        ) : null}
        {tipStub ? (
          <path
            d={tipStub}
            fill="none"
            stroke={wallColor}
            strokeWidth={targetWallStroke}
            strokeLinecap={wallLinecap}
            strokeDasharray={wallDash}
            opacity={family === "dose" ? 0.55 : 1}
          />
        ) : null}

        {/* 2. Barrel — stainless air & jacket / plastic dose / brushed water */}
        <path
          d={bodySwept.d}
          fill="none"
          stroke={barrelFill}
          strokeWidth={sourceOd * scale}
          strokeLinecap={wallLinecap}
          strokeLinejoin="round"
        />
        {reducer ? (
          <polygon
            points={cone(
              reducer.wide,
              reducer.narrow,
              (sourceOd / 2) * scale,
              (targetOd / 2) * scale
            )}
            fill={barrelFill}
          />
        ) : null}
        {tipStub ? (
          <path
            d={tipStub}
            fill="none"
            stroke={barrelFill}
            strokeWidth={targetOd * scale}
            strokeLinecap={wallLinecap}
          />
        ) : null}

        {doseTracer ? (
          <path
            d={bodySwept.d}
            fill="none"
            stroke={mediaPaint}
            strokeWidth={Math.max(1.4, sourceOd * 0.22) * scale}
            strokeLinecap="butt"
            strokeLinejoin="round"
            strokeDasharray={`${5 * scale} ${4 * scale}`}
            opacity={0.9}
          />
        ) : null}

        {/* 3. Coaxial specular highlight — process water only */}
        {showCoreHighlight ? (
          <>
            <path
              d={bodySwept.d}
              fill="none"
              stroke={PIPE_METAL.core}
              strokeWidth={coreStroke}
              strokeLinecap="butt"
              strokeLinejoin="round"
              opacity={0.78}
            />
            {reducer ? (
              <polygon
                points={cone(
                  reducer.wide,
                  reducer.narrow,
                  coreStroke / 2,
                  targetCoreStroke / 2
                )}
                fill={PIPE_METAL.core}
                opacity={0.78}
              />
            ) : null}
            {tipStub ? (
              <path
                d={tipStub}
                fill="none"
                stroke={PIPE_METAL.core}
                strokeWidth={targetCoreStroke}
                strokeLinecap="butt"
                opacity={0.78}
              />
            ) : null}
          </>
        ) : null}

        {/* 4. Elbow weld collars — process water only */}
        {showWeldCollars
          ? bodySwept.seams.map((seam, idx) => (
              <WeldCollar
                key={idx}
                at={seam.at}
                dir={seam.dir}
                od={sourceOd}
                scale={scale}
              />
            ))
          : null}
        {showWeldCollars && reducer ? (
          <>
            <WeldCollar at={reducer.wide} dir={inDir} od={sourceOd} scale={scale} />
            <WeldCollar at={reducer.narrow} dir={inDir} od={targetOd} scale={scale} />
          </>
        ) : null}
        {sourceJoint ? (
          <JointFlange at={first} dir={outDir} od={sourceOd} scale={scale} />
        ) : null}
        {targetJoint ? (
          <JointFlange at={last} dir={backDir} od={targetOd} scale={scale} />
        ) : null}
      </g>

      {/* Live water / thermal / compressed-air / chemical stream */}
      {showFlow && !reducer ? (
        <g style={{ pointerEvents: "none" }}>
          {profileActive ? (
            colorStops!.slice(0, -1).map((stop, idx) => {
              const next = colorStops![idx + 1]!;
              const a = Math.max(flowTail, Math.min(flowHead, stop.at01));
              const b = Math.max(flowTail, Math.min(flowHead, next.at01));
              const span = b - a;
              if (span < 0.004) return null;
              return (
                <path
                  key={`thermal-stop-${idx}`}
                  className="bp-pipe__water bp-pipe__water--thermal-profile"
                  d={waterSwept.d}
                  pathLength={1}
                  fill="none"
                  stroke={stop.color}
                  strokeWidth={uniformWater}
                  strokeLinecap={flowLinecap}
                  strokeLinejoin="round"
                  strokeDasharray={`${span} 2`}
                  strokeDashoffset={-a}
                />
              );
            })
          ) : (
            <>
              <path
                className="bp-pipe__water"
                d={waterSwept.d}
                pathLength={1}
                fill="none"
                stroke={waterPaint}
                strokeWidth={uniformWater}
                strokeLinecap={flowLinecap}
                strokeLinejoin="round"
                strokeDasharray={`${flowSpan} 2`}
                strokeDashoffset={-flowTail}
              />
              {blendSpan > 0.002 ? (
                <path
                  className="bp-pipe__water bp-pipe__water--inlet-blend"
                  d={waterSwept.d}
                  pathLength={1}
                  fill="none"
                  stroke={`url(#${gradId})`}
                  strokeWidth={uniformWater}
                  strokeLinecap={flowLinecap}
                  strokeLinejoin="round"
                  strokeDasharray={`${blendSpan} 2`}
                  strokeDashoffset={-blendA}
                />
              ) : null}
              {sweepSpan > 0.01 ? (
                <path
                  className="bp-pipe__water bp-pipe__water--thermal-front"
                  d={waterSwept.d}
                  pathLength={1}
                  fill="none"
                  stroke={sweepToPaint}
                  strokeWidth={uniformWater}
                  strokeLinecap={flowLinecap}
                  strokeLinejoin="round"
                  strokeDasharray={`${sweepSpan} 2`}
                  strokeDashoffset={-flowTail}
                />
              ) : null}
            </>
          )}
          {showThermalPulse ? (
            <path
              className="bp-thermal-flow-dash"
              style={pulseStyle}
              d={waterSwept.d}
              clipPath={`url(#${flowClipId})`}
              fill="none"
              stroke={THERMAL_FLOW_DASH_COLOR}
              strokeWidth={pulseWidth}
              strokeLinecap="round"
              strokeDasharray={`${pulseDash} ${pulseGap}`}
            />
          ) : null}
          {showSludgePulse ? (
            <>
              <path
                className="bp-thermal-flow-dash"
                style={sludgePulseStyle}
                d={waterSwept.d}
                clipPath={`url(#${flowClipId})`}
                fill="none"
                stroke={SLUDGE_FLOC_DARK_COLOR}
                strokeWidth={sludgeWidth}
                strokeLinecap="round"
                strokeDasharray={`${sludgeDash} ${sludgeGap}`}
              />
              <path
                className="bp-thermal-flow-dash"
                style={sludgePulseStyle}
                d={waterSwept.d}
                clipPath={`url(#${flowClipId})`}
                fill="none"
                stroke={SLUDGE_CREST_COLOR}
                strokeWidth={Math.max(1.2 * scale, sludgeWidth * 0.5)}
                strokeLinecap="round"
                strokeDasharray={`${sludgeDash * 0.45} ${sludgeDash * 0.55 + sludgeGap}`}
                strokeDashoffset={-sludgeDash * 1.3}
                opacity={0.72}
              />
            </>
          ) : null}
        </g>
      ) : null}

      {showFlow && reducer ? (
        <g className="bp-pipe__water" style={{ pointerEvents: "none" }}>
          {bodySpan > 0.01 ? (
            <path
              d={bodyWaterSwept.d}
              pathLength={1}
              fill="none"
              stroke={waterPaint}
              strokeWidth={sourceWater}
              strokeLinecap={flowLinecap}
              strokeLinejoin="round"
              strokeDasharray={`${bodySpan} 2`}
              strokeDashoffset={-bodyTail}
            />
          ) : null}
          {coneVisible ? (
            <polygon
              points={cone(
                reducer.wide,
                reducer.narrow,
                sourceWater / 2,
                targetWater / 2
              )}
              fill={blendToInlet ? `url(#${gradId})` : waterPaint}
            />
          ) : null}
          {stubSpan > 0.01 ? (
            <path
              d={stubPath}
              pathLength={1}
              fill="none"
              stroke={blendToInlet ? `url(#${gradId})` : waterPaint}
              strokeWidth={targetWater}
              strokeLinecap={flowLinecap}
              strokeLinejoin="round"
              strokeDasharray={`${stubSpan} 2`}
              strokeDashoffset={-stubTail}
            />
          ) : null}
        </g>
      ) : null}
    </g>
  );
}
