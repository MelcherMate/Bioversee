import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  Handle,
  Position,
  useNodeConnections,
  useNodeId,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { waterWidthForOd } from "../../../components/Canvas/bioreactorLayout";
import "../../../components/Canvas/LidPorts.css";
import Chart from "../../../components/Chart";
import { PipeSensorInlineMount } from "../../../components/PipeSensorGlyph";
import { APPLE_DEPTH_COLORS } from "../../../components/pressure-vessel/apple-depth-style";
import { PIPE_FILL, PIPE_METAL } from "../../../components/pressure-vessel/pipe-style";
import {
  AirCompressorGlyph,
  CentrifugalPumpGlyph,
  ClarifierCover,
  ClarifierGlyph,
  CoagulantDosingGlyph,
  ControlValveBodyCover,
  ControlValveGlyph,
  DoseUtilityGlyph,
  type DoseUtilityMode,
  JacketUtilityGlyph,
  type JacketUtilityMode,
  MembraneCellCover,
  MembraneCellGlyph,
  StorageTankCover,
  StorageTankGlyph,
  UvReactorCover,
  UvReactorGlyph,
  WaterSinkForegroundCover,
  WaterSinkGlyph,
  WaterSourceFlangeCover,
  WaterSourceGlyph,
} from "../../../components/process-equipment/ProcessEquipment";
import {
  isCoagulantUtilityKind,
  isDoseUtilityKind,
  isJacketUtilityKind,
} from "../../../lib/pipeFittings";
import {
  PUMP_DISCHARGE_DX,
  WATER_SINK_BEND_R,
  WATER_SINK_BEND_START_X,
  WATER_SINK_ELBOW_LEN,
  WATER_SINK_FLANGE_X,
  WATER_SINK_JET_LEN,
  WATER_SINK_POOL_REACH_Y,
  WATER_SINK_SPOUT_TIP_Y,
  WATER_SINK_SPOUT_X,
  WATER_SOURCE_OUTLET_DX,
  WATER_SOURCE_STUB_X,
} from "../../../components/process-equipment/geometry";
import {
  canAdminDevice,
  canOperateDevice,
  type AccessibleDevice,
} from "../../../lib/devices";
import {
  getLatestSensorReading,
  SENSORS_CHANGED_EVENT,
} from "../../../lib/actuators";
import { subscribePlcLive } from "../../../lib/plcLive";
import {
  formatPortSensorValue,
  PORT_ITEM_BY_KIND,
  PORT_SENSOR_UNITS,
  type PortSensorKind,
} from "../../../lib/reactorPorts";
import { supabase } from "../../../lib/supabase";
import {
  ALARM_RULES,
  checkSignal,
  type AlarmRule,
} from "../../../../../supabase/functions/_shared/alarmRules.ts";
import { fittingStepKey } from "../../../lib/plantFlow";
import type { PlantTransferSnapshot } from "../../../lib/plantTransferJobs";
import {
  boreOd,
  fittingCanFlip,
  fittingDrawSize,
  fittingHandleOd,
  fittingPortSeats,
  forkBranchIds,
  forkGeometry,
  forkRunLength,
  isEquipmentKind,
  isForkKind,
  isUtilitySourceKind,
  nextFittingRotation,
  parsePipeFittingConfig,
  valveOpening01,
  rotateBoxPoint,
  type PipeFittingConfig,
  type PipeFittingRotation,
} from "../../../lib/pipeFittings";
import {
  DOSE_PIPE_OD,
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
  THERMAL_PIPE_OD,
  thermalFlowDashDelayMs,
} from "../../../lib/pipeMedia";
import type { ForkMode } from "../../../lib/pipeNetwork";
import { formatReducerCallout } from "../../../lib/pipeStandards";
import { parsePlantTag } from "../../../lib/plantTags";
import {
  thermalFieldColorAt,
  type ThermalLoopField,
} from "../../../lib/thermalLoopColor";
import { useBlueprint } from "./BlueprintContext";
import { REACTOR_SCALE } from "./ReactorNode";
import { useDoseSkidSequence } from "./useDoseSkidSequence";
import { usePlantFlowVisual } from "./usePlantFlowVisual";
import "./PipeFittingNode.css";

export type PipeFittingNodeData = { device: AccessibleDevice };

export const FITTING_SCALE = REACTOR_SCALE;

/** Drag / select inline pipe sensors by their painted sensor body only. */
export const PIPE_SENSOR_DRAG_HANDLE = ".bp-pipe-sensor, .bp-pipe-sensor *";

/** Leave-direction from where the port sits on the square node boundary. */
function positionForPoint(x: number, y: number, size: number): Position {
  const eps = 1.5;
  if (x <= eps) return Position.Left;
  if (x >= size - eps) return Position.Right;
  if (y <= eps) return Position.Top;
  if (y >= size - eps) return Position.Bottom;
  const dx = x - size / 2;
  const dy = y - size / 2;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? Position.Right : Position.Left;
  }
  return dy >= 0 ? Position.Bottom : Position.Top;
}

type FittingWaterSeg = {
  key: string;
  d: string;
  head01: number;
  tail01: number;
  waterOd: number;
  linecap: "butt" | "round";
  color?: string;
  sludgeStream?: boolean;
};

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

type ForkRun = { key: string; d: string; length: number; waterOd: number };

function forkRuns(config: PipeFittingConfig) {
  const g = forkGeometry(config);
  const stemOd = fittingHandleOd(config, "stem");
  const branchOd = fittingHandleOd(config, "left");
  const branchHalf = waterWidthForOd(branchOd) / 2;
  const stemJunctionY = g.barY + branchHalf;

  const branch = (id: string, towardTee: boolean): ForkRun | null => {
    const seat = g.branches.find((b) => b.id === id);
    if (!seat) return null;
    const length = forkRunLength(config, id);
    const key = `${id}:${towardTee ? "in" : "out"}`;
    if (seat.x === g.cx) {
      return {
        key,
        d: towardTee
          ? `M ${g.cx} ${g.portY} V ${g.barY}`
          : `M ${g.cx} ${g.barY} V ${g.portY}`,
        length,
        waterOd: branchOd,
      };
    }
    const sx = seat.x < g.cx ? -1 : 1;
    const elbowX = g.cx + sx * (g.leg - g.bend);
    const elbowY = g.barY + g.bend;
    const sweepIn = sx < 0 ? 1 : 0;
    return {
      key,
      d: towardTee
        ? `M ${seat.x} ${g.portY} V ${elbowY} A ${g.bend} ${g.bend} 0 0 ${sweepIn} ${elbowX} ${g.barY} H ${g.cx}`
        : `M ${g.cx} ${g.barY} H ${elbowX} A ${g.bend} ${g.bend} 0 0 ${1 - sweepIn} ${seat.x} ${elbowY} V ${g.portY}`,
      length,
      waterOd: branchOd,
    };
  };

  const stem = (towardTee: boolean): ForkRun => ({
    key: `stem:${towardTee ? "in" : "out"}`,
    d: towardTee
      ? `M ${g.cx} ${g.stemTopY} V ${stemJunctionY}`
      : `M ${g.cx} ${stemJunctionY} V ${g.stemTopY}`,
    length: stemJunctionY - g.stemTopY,
    waterOd: stemOd,
  });

  return { branch, stem };
}

function forkPassageRuns(
  config: PipeFittingConfig,
  from: string,
  to: string
): ForkRun[] | null {
  if (!isForkKind(config.kind)) return null;
  const { branch, stem } = forkRuns(config);
  if (from === "stem") {
    const out = branch(to, false);
    return out ? [stem(true), out] : null;
  }
  if (to === "stem") {
    const into = branch(from, true);
    return into ? [into, stem(false)] : null;
  }
  return null;
}

function sinkPassageRuns(
  config: PipeFittingConfig,
  from: string,
  to: string
): ForkRun[] | null {
  if (config.kind !== "water_sink" || to !== "sump") return null;
  const size = fittingDrawSize(config);
  const cx = size / 2;
  const cy = size / 2;
  const inletOd = fittingHandleOd(config, from || "inlet");
  return [
    {
      key: "sink:elbow",
      d: `M ${cx + WATER_SINK_FLANGE_X + 10} ${cy} H ${cx + WATER_SINK_BEND_START_X} A ${WATER_SINK_BEND_R} ${WATER_SINK_BEND_R} 0 0 1 ${cx + WATER_SINK_SPOUT_X} ${cy + WATER_SINK_BEND_R}`,
      length: WATER_SINK_ELBOW_LEN,
      waterOd: inletOd,
    },
    {
      key: "sink:jet",
      d: `M ${cx + WATER_SINK_SPOUT_X} ${cy + WATER_SINK_SPOUT_TIP_Y - 1} V ${cy + WATER_SINK_POOL_REACH_Y}`,
      length: WATER_SINK_JET_LEN,
      waterOd: Math.max(11, inletOd * 0.66),
    },
  ];
}

function corridorPath(
  config: PipeFittingConfig,
  from: string,
  to: string
): string | null {
  if (from === to) return null;
  const size = fittingDrawSize(config);
  const cx = size / 2;
  const cy = size / 2;

  if (isForkKind(config.kind)) {
    const { branch } = forkRuns(config);
    const into = branch(from, true);
    const out = branch(to, false);
    if (!into || !out) return null;
    return `${into.d} ${out.d.replace(/^M /, "L ")}`;
  }

  if (config.kind === "cross") {
    const ns = new Set(["n", "s"]);
    const ew = new Set(["e", "w"]);
    if (ns.has(from) && ns.has(to)) {
      return from === "n" ? `M ${cx} 0 V ${size}` : `M ${cx} ${size} V 0`;
    }
    if (ew.has(from) && ew.has(to)) {
      return from === "w" ? `M 0 ${cy} H ${size}` : `M ${size} ${cy} H 0`;
    }
    return null;
  }

  if (config.kind === "reducer") {
    if (
      (from === "wide" && to === "thin") ||
      (from === "thin" && to === "wide")
    ) {
      return from === "wide" ? `M 0 ${cy} H ${size}` : `M ${size} ${cy} H 0`;
    }
  }

  if (config.kind === "valve" || config.kind === "sensor") {
    if (
      (from === "inlet" && to === "outlet") ||
      (from === "outlet" && to === "inlet")
    ) {
      return from === "inlet" ? `M 0 ${cy} H ${size}` : `M ${size} ${cy} H 0`;
    }
  }

  if (config.kind === "pump") {
    const disX = cx + PUMP_DISCHARGE_DX;
    if (from === "inlet" && to === "outlet") {
      return `M 0 ${cy} H ${disX} V 0`;
    }
    if (from === "outlet" && to === "inlet") {
      return `M ${disX} 0 V ${cy} H 0`;
    }
  }

  if (config.kind === "water_source") {
    if (from === "column" && to === "outlet") {
      return `M ${cx + WATER_SOURCE_STUB_X} ${cy} H ${cx + WATER_SOURCE_OUTLET_DX}`;
    }
  }

  if (isUtilitySourceKind(config.kind)) {
    if (from === "column" && to === "outlet") {
      return `M ${cx + 20} ${cy} H ${size}`;
    }
  }

  if (config.kind === "water_sink") {
    if (to === "sump") {
      return `M 0 ${cy} H ${cx + WATER_SINK_BEND_START_X}`;
    }
  }

  if (config.kind === "membrane_cell") {
    if (from === "inlet" && to === "outlet") {
      return `M 0 ${cy} H ${size}`;
    }
    if (from === "inlet" && to === "retentate") {
      return `M 0 ${cy} H ${cx} V 0`;
    }
  }

  if (config.kind === "storage_tank" || config.kind === "uv_reactor") {
    if ((from === "inlet" && to === "outlet") || (from === "outlet" && to === "inlet")) {
      return `M 0 ${cy} H ${size}`;
    }
  }

  if (config.kind === "clarifier") {
    if (from === "inlet" && to === "outlet") {
      return `M 0 ${cy} H ${size}`;
    }
    if (from === "inlet" && to === "sludge") {
      return `M 0 ${cy} H ${cx} V ${size}`;
    }
  }

  return null;
}

function fittingWaterSegments(
  nodeId: string,
  config: PipeFittingConfig,
  plantFlow: PlantTransferSnapshot | null
): FittingWaterSeg[] {
  if (!plantFlow) return [];
  const segments: FittingWaterSeg[] = [];
  const passages = new Set<string>();

  const upsert = (seg: FittingWaterSeg) => {
    if (seg.head01 - seg.tail01 < 0.01) return;
    const existing = segments.find((s) => s.key === seg.key);
    if (!existing) {
      segments.push(seg);
      return;
    }
    existing.head01 = Math.max(existing.head01, seg.head01);
    existing.tail01 = Math.min(existing.tail01, seg.tail01);
    existing.waterOd = Math.max(existing.waterOd, seg.waterOd);
    if (seg.color) existing.color = seg.color;
    if (seg.sludgeStream) existing.sludgeStream = true;
  };

  for (const sink of plantFlow.flow.sinks) {
    for (const step of sink.steps) {
      if (step.kind !== "fitting" || step.deviceId !== nodeId) continue;
      const passage = fittingStepKey(nodeId, step.from, step.to);
      if (passages.has(passage)) continue;
      passages.add(passage);
      const head = plantFlow.fittingProgress[passage] ?? 0;
      const tail = plantFlow.fittingTail[passage] ?? 0;
      if (head - tail < 0.01) continue;
      const segColor =
        plantFlow.fittingColor?.[passage] ?? plantFlow.fittingColor?.[nodeId];
      const segSludge = Boolean(
        plantFlow.sludgeFittings?.[passage] ||
          plantFlow.sludgeFittings?.[nodeId]
      );

      const runs =
        forkPassageRuns(config, step.from, step.to) ??
        sinkPassageRuns(config, step.from, step.to);
      if (runs) {
        const total = runs.reduce((sum, run) => sum + run.length, 0) || 1;
        let start = 0;
        for (const run of runs) {
          const lo = start / total;
          const span = run.length / total;
          start += run.length;
          upsert({
            key: run.key,
            d: run.d,
            head01: clamp01((head - lo) / span),
            tail01: clamp01((tail - lo) / span),
            waterOd: run.waterOd,
            linecap: "butt",
            color: segColor,
            sludgeStream: segSludge,
          });
        }
        continue;
      }

      const d = corridorPath(config, step.from, step.to);
      if (!d) continue;
      upsert({
        key: `${step.from}>${step.to}`,
        d,
        head01: head,
        tail01: tail,
        waterOd: Math.min(
          fittingHandleOd(config, step.from),
          fittingHandleOd(config, step.to)
        ),
        linecap: "butt",
        color: segColor,
        sludgeStream: segSludge,
      });
    }
  }

  return segments;
}

function FittingWaterStroke({
  d,
  head01,
  tail01,
  waterW,
  linecap,
  color = APPLE_DEPTH_COLORS.blue,
  colorStops,
  flowDashes = false,
  sludgeDashes = false,
}: {
  d: string;
  head01: number;
  tail01: number;
  waterW: number;
  linecap: "butt" | "round";
  color?: string;
  /** Continuous convective temperature profile along this stub (0→1). */
  colorStops?: Array<{ at01: number; color: string }>;
  /** White velocity dashes (thermal jacket stubs). */
  flowDashes?: boolean;
  /** Suspended brown sludge floc dashes inside valves, pumps, forks, and sink jets. */
  sludgeDashes?: boolean;
}) {
  const clipId = useId().replace(/:/g, "");
  const ref = useRef<SVGPathElement>(null);
  const [length, setLength] = useState(0);
  useLayoutEffect(() => {
    const path = ref.current;
    if (!path) return;
    setLength(path.getTotalLength());
  }, [d]);
  // Lock phase once on mount so re-renders don't restart the CSS animation.
  const dashPhaseDelayMs = useMemo(() => thermalFlowDashDelayMs(), []);
  const span = Math.max(0, head01 - tail01);
  if (span < 0.01) return null;
  const profile = colorStops && colorStops.length >= 2;
  const dashLen = THERMAL_FLOW_DASH;
  const gapLen = THERMAL_FLOW_GAP;
  return (
    <>
      {profile ? (
        colorStops!.slice(0, -1).map((stop, idx) => {
          const next = colorStops![idx + 1]!;
          const a = Math.max(tail01, Math.min(head01, stop.at01));
          const b = Math.max(tail01, Math.min(head01, next.at01));
          const seg = b - a;
          if (seg < 0.004) return null;
          return (
            <path
              key={`fitting-thermal-${idx}`}
              className="bp-fitting__water bp-fitting__water--thermal-profile"
              d={d}
              fill="none"
              stroke={stop.color}
              strokeWidth={waterW}
              strokeLinecap={linecap}
              strokeLinejoin="round"
              strokeDasharray={
                length > 0 ? `${seg * length} ${length}` : undefined
              }
              strokeDashoffset={length > 0 ? -a * length : undefined}
              opacity={length > 0 ? 1 : 0}
            />
          );
        })
      ) : (
        <path
          ref={ref}
          className="bp-fitting__water"
          d={d}
          fill="none"
          stroke={color}
          strokeWidth={waterW}
          strokeLinecap={linecap}
          strokeLinejoin="round"
          strokeDasharray={
            length > 0 ? `${span * length} ${length}` : undefined
          }
          strokeDashoffset={length > 0 ? -tail01 * length : undefined}
          opacity={length > 0 ? 1 : 0}
        />
      )}
      {/* Measure length even when profile painting skips the base path. */}
      {profile ? (
        <path
          ref={ref}
          d={d}
          fill="none"
          stroke="none"
          strokeWidth={0}
          opacity={0}
          aria-hidden
        />
      ) : null}
      {(flowDashes || sludgeDashes) && length > 0 ? (
        <>
          <defs>
            <clipPath id={clipId}>
              <path
                d={d}
                pathLength={1}
                fill="none"
                stroke="#fff"
                strokeWidth={waterW}
                strokeLinecap={linecap}
                strokeDasharray={`${span} 2`}
                strokeDashoffset={-tail01}
              />
            </clipPath>
          </defs>
          {flowDashes ? (
            <path
              className="bp-thermal-flow-dash"
              style={
                {
                  "--bp-pulse-cycle": `-${THERMAL_FLOW_CYCLE}px`,
                  "--bp-thermal-dash-seconds": `${THERMAL_FLOW_CYCLE_SECONDS}s`,
                  animationDelay: `${dashPhaseDelayMs}ms`,
                } as CSSProperties
              }
              d={d}
              clipPath={`url(#${clipId})`}
              fill="none"
              stroke={THERMAL_FLOW_DASH_COLOR}
              strokeWidth={THERMAL_FLOW_DASH_WIDTH}
              strokeLinecap="round"
              strokeDasharray={`${dashLen} ${gapLen}`}
            />
          ) : null}
          {sludgeDashes ? (
            <path
              className="bp-thermal-flow-dash"
              style={
                {
                  "--bp-pulse-cycle": `-${SLUDGE_FLOW_CYCLE}px`,
                  "--bp-thermal-dash-seconds": `${SLUDGE_FLOW_CYCLE_SECONDS}s`,
                  animationDelay: `${dashPhaseDelayMs}ms`,
                } as CSSProperties
              }
              d={d}
              clipPath={`url(#${clipId})`}
              fill="none"
              stroke={SLUDGE_FLOC_DARK_COLOR}
              strokeWidth={Math.max(2, waterW * 0.42)}
              strokeLinecap="round"
              strokeDasharray={`${SLUDGE_FLOW_DASH} ${SLUDGE_FLOW_GAP}`}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}

function flowChevron(x: number, y: number, angleDeg: number, key: string) {
  return (
    <g
      key={key}
      className="bp-fitting__flow-arrow"
      transform={`translate(${x} ${y}) rotate(${angleDeg})`}
    >
      <path d="M -4.5 0 H 2.5 M -0.5 -2.8 L 5 0 L -0.5 2.8 Z" />
    </g>
  );
}

/** Coaxial 3-layer brushed steel pipe run inside a junction fitting. */
function CoaxialRun({ d, od }: { d: string; od: number }) {
  return (
    <>
      <path
        d={d}
        fill="none"
        stroke={PIPE_METAL.stroke}
        strokeWidth={od + 3.4}
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      <path
        d={d}
        fill="none"
        stroke={PIPE_FILL}
        strokeWidth={od}
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      <path
        d={d}
        fill="none"
        stroke={PIPE_METAL.core}
        strokeWidth={Math.max(2.6, od * 0.36)}
        strokeLinecap="butt"
        strokeLinejoin="round"
        opacity={0.78}
      />
    </>
  );
}

function PortCollar({
  x,
  y,
  od,
  orient,
}: {
  x: number;
  y: number;
  od: number;
  orient: "h" | "v";
}) {
  const span = od + 6;
  const thick = 4.2;
  const rect =
    orient === "h"
      ? { x: x - thick / 2, y: y - span / 2, width: thick, height: span }
      : { x: x - span / 2, y: y - thick / 2, width: span, height: thick };
  return (
    <rect
      {...rect}
      rx={1.2}
      fill={PIPE_METAL.flange}
      stroke={PIPE_METAL.stroke}
      strokeWidth={1.4}
    />
  );
}

function ForkBody({
  config,
  mode,
}: {
  config: PipeFittingConfig;
  mode: ForkMode | null;
}) {
  const g = forkGeometry(config);
  const wide = fittingHandleOd(config, "stem");
  const thin = fittingHandleOd(config, "left");
  const stemFace = wide / 2;
  const stemOverlap = thin / 2 + 1;

  const branchPaths = g.branches.map((b) => {
    if (b.x === g.cx) return { id: b.id, d: `M ${g.cx} ${g.portY} V ${g.barY}` };
    const sx = b.x < g.cx ? -1 : 1;
    return {
      id: b.id,
      d: [
        `M ${b.x} ${g.portY}`,
        `V ${g.barY + g.bend}`,
        `A ${g.bend} ${g.bend} 0 0 ${sx < 0 ? 1 : 0} ${g.cx + sx * (g.leg - g.bend)} ${g.barY}`,
        `H ${g.cx + sx * stemFace}`,
      ].join(" "),
    };
  });
  const stemPath = `M ${g.cx} ${g.barY + stemOverlap} V ${g.stemTopY}`;

  const marks: JSX.Element[] = [];
  if (mode) {
    const toTee = mode === "split";
    const armX = stemFace + Math.max(10, thin * 0.85);
    const stemArrowY = (g.barY + g.stemTopY) / 2;
    marks.push(flowChevron(g.cx, stemArrowY, toTee ? 90 : 270, "stem"));
    for (const b of g.branches) {
      if (b.x === g.cx) {
        const y = (g.barY + stemOverlap + g.portY) / 2;
        marks.push(flowChevron(g.cx, y, toTee ? 90 : 270, b.id));
        continue;
      }
      const sx = b.x < g.cx ? -1 : 1;
      const outward = sx < 0 ? 180 : 0;
      marks.push(
        flowChevron(g.cx + sx * armX, g.barY, toTee ? outward : outward + 180, b.id)
      );
    }
  }

  return (
    <>
      {branchPaths.map((p) => (
        <CoaxialRun key={p.id} d={p.d} od={thin} />
      ))}
      <CoaxialRun d={stemPath} od={wide} />
      <PortCollar x={g.cx} y={g.stemTopY + 3} od={wide} orient="v" />
      {g.branches.map((b) => (
        <PortCollar key={b.id} x={b.x} y={g.portY - 3} od={thin} orient="v" />
      ))}
      {marks}
    </>
  );
}

function FittingDrawing({
  config,
  mode,
  waterSegs,
  jacketMode = "idle",
  jacketField = null,
  jacketUtilSpan = null,
  doseMode = "idle",
  airActive = false,
  sensorMounted = false,
  sensorAlarm = false,
  showTooltips = false,
  onSensorEnter,
  onSensorLeave,
}: {
  config: PipeFittingConfig;
  mode: ForkMode | null;
  waterSegs: FittingWaterSeg[];
  jacketMode?: JacketUtilityMode;
  jacketField?: ThermalLoopField | null;
  jacketUtilSpan?: {
    outlet: { start01: number; end01: number };
    inlet: { start01: number; end01: number };
  } | null;
  doseMode?: DoseUtilityMode;
  airActive?: boolean;
  sensorMounted?: boolean;
  sensorAlarm?: boolean;
  showTooltips?: boolean;
  onSensorEnter?: (e: MouseEvent<SVGGElement>) => void;
  onSensorLeave?: () => void;
}) {
  const size = fittingDrawSize(config);
  const cx = size / 2;
  const cy = size / 2;
  const fork = isForkKind(config.kind);
  const equipment = isEquipmentKind(config.kind);
  const od = config.kind === "cross" ? boreOd(config.bore) : null;
  const equipOd = equipment
    ? fittingHandleOd(config, "outlet") ||
      fittingHandleOd(config, "inlet") ||
      boreOd(config.bore ?? "wide")
    : boreOd("wide");
  const wide = fittingHandleOd(config, "wide");
  const thin = fittingHandleOd(config, "thin");

  // Legacy merger forks mirror top↔bottom; pumps / sources / sinks / air / dose / jacket skids / inline sensors mirror left↔right.
  const flipTransform =
    fork && config.flip
      ? `matrix(1 0 0 -1 0 ${2 * cy})`
      : !fork && fittingCanFlip(config.kind) && config.flip
        ? `matrix(-1 0 0 1 ${2 * cx} 0)`
        : undefined;

  const sourceFlowing =
    config.kind === "water_source" &&
    waterSegs.some((seg) => seg.head01 - seg.tail01 > 0.01);
  const sinkJetSeg =
    config.kind === "water_sink"
      ? waterSegs.find((seg) => seg.key === "sink:jet")
      : undefined;
  const sinkFlowing = Boolean(
    sinkJetSeg && sinkJetSeg.head01 >= 0.72 && sinkJetSeg.tail01 < 0.84
  );
  const sinkRippleColor = sinkJetSeg?.sludgeStream
    ? SLUDGE_CREST_COLOR
    : undefined;

  const waterElements = waterSegs.map((seg) => (
    <FittingWaterStroke
      key={seg.key}
      d={seg.d}
      head01={seg.head01}
      tail01={seg.tail01}
      waterW={waterWidthForOd(seg.waterOd)}
      linecap={seg.linecap}
      color={seg.color}
      sludgeDashes={seg.sludgeStream}
    />
  ));

  const doseSeq = useDoseSkidSequence(
    isDoseUtilityKind(config.kind) ? doseMode : "idle"
  );
  // Drop shadow on the metal only. A CSS shadow on the whole drawing also
  // shadowed the water stubs and laid a dark band over the plant pipe's
  // water where it meets the fitting.
  const shadowId = `bp-fit-shadow-${useId().replace(/:/g, "")}`;
  const metalShadow = `url(#${shadowId})`;

  return (
    <svg
      className="bp-fitting__svg"
      width={size * FITTING_SCALE}
      height={size * FITTING_SCALE}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
    >
      <defs>
        <filter id={shadowId} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow
            dx="0"
            dy={2 / FITTING_SCALE}
            stdDeviation={2 / FITTING_SCALE}
            floodColor="#0f172a"
            floodOpacity="0.14"
          />
        </filter>
      </defs>
      <g transform={`rotate(${config.rotation} ${cx} ${cy})`}>
        <g transform={flipTransform}>
          {config.kind === "cross" && od != null ? (
            <g filter={metalShadow}>
              <CoaxialRun d={`M 0 ${cy} H ${size}`} od={od} />
              <CoaxialRun d={`M ${cx} 0 V ${size}`} od={od} />
              <rect
                x={cx - od / 2 - 4}
                y={cy - od / 2 - 4}
                width={od + 8}
                height={od + 8}
                rx={4}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.5}
                opacity={0.42}
              />
              <PortCollar x={3} y={cy} od={od} orient="h" />
              <PortCollar x={size - 3} y={cy} od={od} orient="h" />
              <PortCollar x={cx} y={3} od={od} orient="v" />
              <PortCollar x={cx} y={size - 3} od={od} orient="v" />
            </g>
          ) : null}

          {fork ? (
            <g filter={metalShadow}>
              <ForkBody config={config} mode={mode} />
            </g>
          ) : null}

          {config.kind === "reducer" ? (
            <g filter={metalShadow}>
              {(() => {
                const eccentric = config.reducerType === "eccentric";
                const topY1 = cy - wide / 2;
                const botY1 = cy + wide / 2;
                const topY2 = eccentric ? botY1 - thin : cy - thin / 2;
                const botY2 = eccentric ? botY1 : cy + thin / 2;
                const thinCy = (topY2 + botY2) / 2;
                return (
                  <>
                    <CoaxialRun d={`M 0 ${cy} H ${cx - 20}`} od={wide} />
                    <polygon
                      points={`${cx - 20},${topY1 - 1.7} ${cx + 20},${topY2 - 1.7} ${cx + 20},${botY2 + 1.7} ${cx - 20},${botY1 + 1.7}`}
                      fill={PIPE_METAL.stroke}
                    />
                    <polygon
                      points={`${cx - 20},${topY1} ${cx + 20},${topY2} ${cx + 20},${botY2} ${cx - 20},${botY1}`}
                      fill={PIPE_FILL}
                    />
                    <polygon
                      points={`${cx - 20},${cy - wide * 0.18} ${cx + 20},${thinCy - thin * 0.18} ${cx + 20},${thinCy + thin * 0.18} ${cx - 20},${cy + wide * 0.18}`}
                      fill={PIPE_METAL.core}
                      opacity={0.78}
                    />
                    <CoaxialRun d={`M ${cx + 20} ${thinCy} H ${size}`} od={thin} />
                    <PortCollar x={cx - 20} y={cy} od={wide} orient="h" />
                    <PortCollar x={cx + 20} y={thinCy} od={thin} orient="h" />
                  </>
                );
              })()}
            </g>
          ) : null}

          {/* Equipment renders its forged body over the stub water corridor. */}
          {equipment ? (
            <>
              <g transform={`translate(${cx} ${cy})`} filter={metalShadow}>
                {config.kind === "valve" ? (
                  <ControlValveGlyph
                    open={config.open !== false}
                    position={config.position}
                    pipeOd={equipOd}
                  />
                ) : null}
                {config.kind === "pump" ? (
                  <CentrifugalPumpGlyph
                    running={config.running !== false}
                    discharge="top"
                    pipeOd={equipOd}
                  />
                ) : null}
                {config.kind === "water_source" ? (
                  <WaterSourceGlyph
                    open={config.open !== false}
                    flowing={sourceFlowing}
                    pipeOd={equipOd}
                  />
                ) : null}
                {config.kind === "water_sink" ? (
                  <WaterSinkGlyph
                    pipeOd={equipOd}
                    flowing={sinkFlowing}
                    rippleColor={sinkRippleColor}
                  />
                ) : null}
                {config.kind === "membrane_cell" ? (
                  <MembraneCellGlyph
                    open={config.open !== false}
                    pipeOd={equipOd}
                  />
                ) : null}
                {config.kind === "storage_tank" ? (
                  <StorageTankGlyph
                    open={config.open !== false}
                    pipeOd={equipOd}
                  />
                ) : null}
                {config.kind === "uv_reactor" ? (
                  <UvReactorGlyph
                    running={config.running !== false}
                    pipeOd={equipOd}
                  />
                ) : null}
                {config.kind === "clarifier" ? (
                  <ClarifierGlyph
                    open={config.open !== false}
                    pipeOd={equipOd}
                  />
                ) : null}
                {config.kind === "air_compressor" ? (
                  <AirCompressorGlyph running={airActive} />
                ) : null}
                {isJacketUtilityKind(config.kind) ? (
                  <JacketUtilityGlyph
                    mode={jacketMode}
                    pipeOd={THERMAL_PIPE_OD}
                    fluidColor={
                      jacketField
                        ? thermalFieldColorAt(
                            jacketField,
                            // Sight glass sits at the HX / pump — follow outlet color.
                            jacketUtilSpan?.outlet.end01 ?? 0.05
                          )
                        : undefined
                    }
                  />
                ) : null}
                {isCoagulantUtilityKind(config.kind) ? (
                  <CoagulantDosingGlyph
                    mode={doseMode}
                    pipeOd={DOSE_PIPE_OD}
                    flow={{
                      paint: doseSeq.paint,
                      tubeHead: doseSeq.tube.head,
                      tubeTail: doseSeq.tube.tail,
                      rotorHead: doseSeq.rotor.head,
                      rotorTail: doseSeq.rotor.tail,
                      spinning: doseSeq.spinning,
                    }}
                  />
                ) : isDoseUtilityKind(config.kind) ? (
                  <DoseUtilityGlyph
                    mode={doseMode}
                    pipeOd={DOSE_PIPE_OD}
                    flow={{
                      paint: doseSeq.paint,
                      tubeHead: doseSeq.tube.head,
                      tubeTail: doseSeq.tube.tail,
                      rotorHead: doseSeq.rotor.head,
                      rotorTail: doseSeq.rotor.tail,
                      spinning: doseSeq.spinning,
                    }}
                  />
                ) : null}
              </g>
              {waterElements}
              {/* Repaint closed valve / pump casing above the water line so only stubs show fluid */}
              {config.kind === "valve" ? (
                <g transform={`translate(${cx} ${cy})`} filter={metalShadow}>
                  <ControlValveBodyCover pipeOd={equipOd} />
                </g>
              ) : null}
              {config.kind === "pump" ? (
                <g
                  transform={`translate(${cx} ${cy})`}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={2}
                  filter={metalShadow}
                >
                  <path
                    d="M-71 -18C-66 -18 -65 -44 -50 -47L-36 -47C-25 -47 -19 -38 -19 -24L-19 28C-19 41 -27 46 -41 46C-58 46 -68 34 -71 18Z"
                    fill={PIPE_METAL.base}
                  />
                  <circle cx={-45} cy={2} r={8} fill={PIPE_METAL.flange} />
                  <circle cx={-45} cy={2} r={3.2} fill={PIPE_METAL.light} stroke="none" />
                </g>
              ) : null}
              {config.kind === "water_source" ? (
                <g transform={`translate(${cx} ${cy})`}>
                  <WaterSourceFlangeCover pipeOd={equipOd} />
                </g>
              ) : null}
              {config.kind === "water_sink" ? (
                <g transform={`translate(${cx} ${cy})`}>
                  <WaterSinkForegroundCover
                    pipeOd={equipOd}
                    flowing={sinkFlowing}
                    rippleColor={sinkRippleColor}
                  />
                </g>
              ) : null}
              {config.kind === "membrane_cell" ? (
                <g transform={`translate(${cx} ${cy})`} filter={metalShadow}>
                  <MembraneCellCover
                    open={config.open !== false}
                    pipeOd={equipOd}
                  />
                </g>
              ) : null}
              {config.kind === "storage_tank" ? (
                <g transform={`translate(${cx} ${cy})`} filter={metalShadow}>
                  <StorageTankCover
                    open={config.open !== false}
                    pipeOd={equipOd}
                  />
                </g>
              ) : null}
              {config.kind === "uv_reactor" ? (
                <g transform={`translate(${cx} ${cy})`} filter={metalShadow}>
                  <UvReactorCover
                    running={config.running !== false}
                    pipeOd={equipOd}
                  />
                </g>
              ) : null}
              {config.kind === "clarifier" ? (
                <g transform={`translate(${cx} ${cy})`} filter={metalShadow}>
                  <ClarifierCover
                    open={config.open !== false}
                    pipeOd={equipOd}
                  />
                </g>
              ) : null}
            </>
          ) : config.kind === "sensor" ? (
            <g filter={metalShadow}>
              <PipeSensorInlineMount
                sensorKind={config.sensorKind ?? "temperature"}
                cx={cx}
                cy={cy}
                pipeOd={fittingHandleOd(config, "inlet")}
                mounted={sensorMounted}
                alarm={sensorAlarm}
                rotation={config.rotation}
                flipped={Boolean(config.flip)}
                hoverable={showTooltips}
                onMouseEnter={onSensorEnter}
                onMouseLeave={onSensorLeave}
              />
            </g>
          ) : (
            waterElements
          )}
        </g>
      </g>
    </svg>
  );
}

function FittingHandle({
  id,
  x,
  y,
  size,
  connectable,
  title,
}: {
  id: string;
  x: number;
  y: number;
  size: number;
  connectable: boolean;
  title?: string;
}) {
  const style: CSSProperties = {
    left: x * FITTING_SCALE,
    top: y * FITTING_SCALE,
    transform: "translate(-50%, -50%)",
  };
  return (
    <Handle
      id={id}
      type="source"
      position={positionForPoint(x, y, size)}
      isConnectable={connectable}
      isConnectableStart={connectable}
      isConnectableEnd={connectable}
      className={`bp-port nodrag nopan${connectable ? " bp-port--open" : ""}`}
      style={style}
      aria-label={connectable ? title : undefined}
      title={connectable ? title : undefined}
    />
  );
}

function useHandleBusy(handleId: string): boolean {
  const nodeId = useNodeId();
  const connections = useNodeConnections();
  return connections.some(
    (c) =>
      (c.source === nodeId && c.sourceHandle === handleId) ||
      (c.target === nodeId && c.targetHandle === handleId)
  );
}

function FittingPort({
  id,
  x,
  y,
  size,
  rotation,
  editing,
}: {
  id: string;
  x: number;
  y: number;
  size: number;
  rotation: PipeFittingRotation;
  editing: boolean;
}) {
  const { t } = useTranslation();
  const busy = useHandleBusy(id);
  const point = rotateBoxPoint(x, y, size, rotation);
  return (
    <FittingHandle
      id={id}
      x={point.x}
      y={point.y}
      size={size}
      connectable={editing && !busy}
      title={t("controlPanel.fittingPortHint")}
    />
  );
}

const stopDockEvent = (event: SyntheticEvent) => event.stopPropagation();

/**
 * Live latest reading + alarm state for an inline pipe sensor (`kind === "sensor"`).
 * No-ops on passive fittings / equipment so valves, pumps, and tees do zero DB calls.
 */
function useInlineSensorReading(
  deviceId: string,
  sensorKind: PortSensorKind,
  enabled: boolean,
  alarmRules: readonly AlarmRule[] = ALARM_RULES
): { value: number | null; alarm: boolean } {
  const [value, setValue] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled || !deviceId) {
      setValue(null);
      return;
    }
    let cancelled = false;

    const loadLatest = () => {
      getLatestSensorReading(deviceId, sensorKind)
        .then((val) => {
          if (!cancelled && val != null && Number.isFinite(val)) {
            setValue(val);
          }
        })
        .catch(() => {});
    };

    loadLatest();

    const unsubLive = subscribePlcLive(deviceId, (snap) => {
      if (cancelled) return;
      if (sensorKind in snap.sensors) {
        const v = snap.sensors[sensorKind];
        if (typeof v === "number" && Number.isFinite(v)) {
          setValue(v);
        }
      }
    });

    const channel = supabase
      .channel(`pipe-sensor:${deviceId}:${sensorKind}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "sensors",
          filter: `device_id=eq.${deviceId}`,
        },
        (payload) => {
          const row = payload.new as { name?: string; value?: number | string };
          if (row?.name === sensorKind && row.value != null) {
            const num = Number(row.value);
            if (!cancelled && Number.isFinite(num)) setValue(num);
          }
        }
      )
      .subscribe();

    const onSensorsChanged = (event: Event) => {
      const ids = (event as CustomEvent<{ deviceIds?: string[] }>).detail
        ?.deviceIds;
      if (!ids || ids.includes(deviceId)) {
        loadLatest();
      }
    };
    window.addEventListener(SENSORS_CHANGED_EVENT, onSensorsChanged);

    return () => {
      cancelled = true;
      unsubLive();
      window.removeEventListener(SENSORS_CHANGED_EVENT, onSensorsChanged);
      void supabase.removeChannel(channel);
    };
  }, [deviceId, sensorKind, enabled]);

  const alarm = useMemo(() => {
    if (value == null || !Number.isFinite(value)) return false;
    return checkSignal(sensorKind, value, alarmRules).some((c) => c.raise);
  }, [sensorKind, value, alarmRules]);

  return { value, alarm };
}

export default function PipeFittingNode({
  id,
  data,
}: NodeProps<Node<PipeFittingNodeData>>) {
  const { t } = useTranslation();
  const {
    editing,
    selectedId,
    selectedIds,
    dockedId,
    chartsDock,
    displayOptions,
    pipeNetwork,
    jacketUtilityModes,
    thermalLoopLayout,
    thermalLoopFields,
    jacketUtilToReactor,
    doseUtilityModes,
    airCompressorModes,
    alarmRules,
    alignNode,
    openAssignTag,
  } = useBlueprint();
  const jacketMode: JacketUtilityMode =
    jacketUtilityModes.get(id) ?? "idle";
  const jacketReactorId = jacketUtilToReactor.get(id);
  const jacketField =
    jacketReactorId != null
      ? thermalLoopFields.get(jacketReactorId)
      : undefined;
  const jacketUtilSpan =
    jacketReactorId != null
      ? thermalLoopLayout.utilSpans.get(id)
      : undefined;
  const doseMode: DoseUtilityMode = doseUtilityModes.get(id) ?? "idle";
  const airDemand = airCompressorModes.get(id) ?? false;
  const updateNodeInternals = useUpdateNodeInternals();
  const nodeConnections = useNodeConnections();
  const plantFlow = usePlantFlowVisual();
  const config = useMemo(
    () => parsePipeFittingConfig(data.device.config, data.device),
    [data.device]
  );
  const tag = useMemo(
    () => parsePlantTag(data.device.config),
    [data.device.config]
  );
  const size = fittingDrawSize(config);
  const seats = useMemo(() => fittingPortSeats(config), [config]);
  const seatsKey = useMemo(
    () => seats.map((s) => `${s.id}:${s.x},${s.y}`).join("|"),
    [seats]
  );
  const mode = isForkKind(config.kind)
    ? (pipeNetwork?.forkModes.get(id) ?? null)
    : null;
  const waterSegs = useMemo(
    () => fittingWaterSegments(id, config, plantFlow),
    [id, config, plantFlow]
  );
  const branchCount = forkBranchIds(config).length;
  const selected = selectedIds.includes(id);
  const isPrimary = selectedId === id;
  const canOperate = canOperateDevice(data.device.role);
  const canAdmin = canAdminDevice(data.device.role);
  const hasLinks = nodeConnections.length > 0;

  useEffect(() => {
    updateNodeInternals(id);
  }, [
    id,
    size,
    seatsKey,
    config.rotation,
    config.flip,
    branchCount,
    updateNodeInternals,
  ]);

  const dispatchPatch = (patch: Partial<PipeFittingConfig>) => {
    window.dispatchEvent(
      new CustomEvent("bp-patch-fitting", {
        detail: {
          deviceId: id,
          patch,
        },
      })
    );
  };

  const onRotate = (event: MouseEvent) => {
    event.stopPropagation();
    dispatchPatch({ rotation: nextFittingRotation(config.rotation) });
  };

  const onFlip = (event: MouseEvent) => {
    event.stopPropagation();
    // When an inline pipe sensor is already connected, flipping by 180° + !flip
    // moves the transmitter head to the opposite side of the pipe while keeping
    // inlet and outlet on the exact same ends (so pipes never cross).
    if (config.kind === "sensor" && hasLinks) {
      dispatchPatch({
        rotation: ((config.rotation + 180) % 360) as PipeFittingRotation,
        flip: !config.flip,
      });
      return;
    }
    dispatchPatch({ flip: !config.flip });
  };

  const onAlign = (event: MouseEvent) => {
    event.stopPropagation();
    alignNode(id);
  };

  const onAssignTagClick = (event: MouseEvent) => {
    event.stopPropagation();
    openAssignTag(id);
  };

  const onEditReducerSpec = (event: MouseEvent) => {
    event.stopPropagation();
    window.dispatchEvent(
      new CustomEvent("bp-edit-reducer", {
        detail: { deviceId: id },
      })
    );
  };

  const reducerCallout =
    config.kind === "reducer" ? formatReducerCallout(config) : null;

  const onToggleEquipment = (event: MouseEvent) => {
    event.stopPropagation();
    if (
      config.kind === "valve" ||
      config.kind === "water_source" ||
      config.kind === "membrane_cell" ||
      config.kind === "storage_tank" ||
      config.kind === "clarifier"
    ) {
      dispatchPatch({ open: config.open === false });
    } else if (config.kind === "pump" || config.kind === "uv_reactor") {
      dispatchPatch({ running: config.running === false });
    }
  };

  const isValve = config.kind === "valve";
  const valvePosition = Math.round(valveOpening01(config) * 100);
  const [valveDraft, setValveDraft] = useState<number | null>(null);
  const commitValveDraft = () => {
    if (valveDraft == null) return;
    if (valveDraft !== valvePosition) dispatchPatch({ position: valveDraft });
    setValveDraft(null);
  };
  const isWaterSource = config.kind === "water_source";
  const isMembraneCell =
    config.kind === "membrane_cell" ||
    config.kind === "storage_tank" ||
    config.kind === "clarifier";
  const isWaterPump = config.kind === "pump" || config.kind === "uv_reactor";
  const isCompressor = config.kind === "air_compressor";
  const isJacket = isJacketUtilityKind(config.kind);
  const isDose = isDoseUtilityKind(config.kind);
  const isSensor = config.kind === "sensor";
  const sensorKind: PortSensorKind = config.sensorKind ?? "temperature";
  const sensorMeta = PORT_ITEM_BY_KIND[sensorKind] ?? PORT_ITEM_BY_KIND.temperature;
  const sensorSpec = PORT_SENSOR_UNITS[sensorKind];
  const { value: liveSensorValue, alarm: sensorAlarm } = useInlineSensorReading(
    id,
    sensorKind,
    isSensor,
    alarmRules
  );
  const liveValueLabel =
    isSensor && liveSensorValue != null
      ? formatPortSensorValue(sensorKind, liveSensorValue)
      : null;

  const [sensorHover, setSensorHover] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const sensorTipsOn =
    isSensor && displayOptions.showTooltips && sensorHover != null;

  useEffect(() => {
    if (!sensorTipsOn) return;
    const clear = () => setSensorHover(null);
    window.addEventListener("wheel", clear, { passive: true });
    window.addEventListener("pointerdown", clear);
    window.addEventListener("scroll", clear, true);
    return () => {
      window.removeEventListener("wheel", clear);
      window.removeEventListener("pointerdown", clear);
      window.removeEventListener("scroll", clear, true);
    };
  }, [sensorTipsOn]);

  const onSensorEnter = (e: MouseEvent<SVGGElement>) => {
    if (!displayOptions.showTooltips) return;
    const r = e.currentTarget.getBoundingClientRect();
    setSensorHover({ x: r.left + r.width / 2, y: r.top });
  };
  const onSensorLeave = () => setSensorHover(null);

  const airActive = isCompressor
    ? config.running !== false && airDemand
    : isSensor && airDemand;

  const activeState =
    isValve || isWaterSource || isMembraneCell
      ? config.open !== false
      : isWaterPump
        ? config.running !== false
        : isCompressor
          ? airActive
          : isJacket
            ? jacketMode !== "idle"
            : isDose
              ? doseMode !== "idle"
              : null;

  const actionLabel =
    isValve || isWaterSource || isMembraneCell
      ? activeState
        ? t("piping.actionClose")
        : t("piping.actionOpen")
      : isWaterPump
        ? activeState
          ? t("piping.actionStop")
          : t("piping.actionStart")
        : null;

  const canRotate = config.kind !== "cross";
  const canFlip = fittingCanFlip(config.kind);
  const docked = dockedId === id;
  const showTools =
    editing &&
    isPrimary &&
    (canRotate || canFlip || hasLinks || canAdmin);

  return (
    <div
      className={[
        "bp-fitting",
        isEquipmentKind(config.kind) ? "is-equipment" : "",
        `is-kind-${config.kind}`,
        `is-rot-${config.rotation}`,
        editing ? "is-editing" : "",
        selected ? "is-selected" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        width: size * FITTING_SCALE,
        height: size * FITTING_SCALE,
      }}
    >
      <FittingDrawing
        config={config}
        mode={mode}
        waterSegs={waterSegs}
        jacketMode={jacketMode}
        jacketField={jacketField ?? null}
        jacketUtilSpan={jacketUtilSpan ?? null}
        doseMode={doseMode}
        airActive={airActive}
        sensorMounted={isSensor && hasLinks}
        sensorAlarm={sensorAlarm}
        showTooltips={isSensor && displayOptions.showTooltips}
        onSensorEnter={onSensorEnter}
        onSensorLeave={onSensorLeave}
      />

      {seats.map((seat) => (
        <FittingPort
          key={seat.id}
          id={seat.id}
          x={seat.x}
          y={seat.y}
          size={size}
          rotation={config.rotation}
          editing={editing}
        />
      ))}

      <div className="bp-fitting__footer">
        {!editing && isPrimary && isValve && canOperate ? (
          <div className="bp-fitting__valve nodrag nopan">
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              className="bp-fitting__valve-range"
              aria-label={t("piping.valvePosition")}
              value={valveDraft ?? valvePosition}
              onChange={(e) => setValveDraft(Number(e.target.value))}
              onPointerUp={commitValveDraft}
              onKeyUp={commitValveDraft}
              onBlur={commitValveDraft}
            />
            <span className="bp-fitting__valve-pct">
              {valveDraft ?? valvePosition}%
            </span>
          </div>
        ) : null}
        {!editing && isPrimary && actionLabel && !isValve && canOperate ? (
          <button
            type="button"
            className="bp-fitting__action nodrag nopan"
            onClick={onToggleEquipment}
          >
            {actionLabel}
          </button>
        ) : null}

        {!editing && isSensor && liveValueLabel ? (
          <span
            className={`bp-fitting__reading${sensorAlarm ? " is-alarm" : ""}`}
          >
            {liveValueLabel}
          </span>
        ) : null}

        {displayOptions.showTags && tag ? (
          editing && canAdmin ? (
            <button
              type="button"
              className="bp-tag-plate nodrag nopan"
              title={t("tagging.assignTag")}
              onClick={onAssignTagClick}
            >
              {tag.full}
            </button>
          ) : (
            <span className="bp-tag-plate">{tag.full}</span>
          )
        ) : null}

        {/* Reducer size spec stays; unit names are not shown on the canvas. */}
        {reducerCallout ? (
          <p className="bp-fitting__name">{reducerCallout}</p>
        ) : null}
        {displayOptions.showTags && tag?.service ? (
          <p className="bp-fitting__service">{tag.service}</p>
        ) : null}

        {showTools ? (
          <div className="bp-fitting__tools nodrag nopan">
            {canRotate ? (
              <button
                type="button"
                className="bp-fitting__rotate"
                onClick={onRotate}
                title={t("piping.rotate")}
                aria-label={t("piping.rotate")}
              >
                ↻
              </button>
            ) : null}
            {canFlip ? (
              <button
                type="button"
                className="bp-fitting__rotate"
                onClick={onFlip}
                title={
                  isSensor && hasLinks
                    ? t("piping.pipeSensorFlipSide")
                    : t("piping.flip")
                }
                aria-label={
                  isSensor && hasLinks
                    ? t("piping.pipeSensorFlipSide")
                    : t("piping.flip")
                }
              >
                ⇄
              </button>
            ) : null}
            {hasLinks ? (
              <button
                type="button"
                className="bp-fitting__rotate"
                onClick={onAlign}
                title={`${t("controlPanel.alignUpstream")} (Ctrl+B)`}
                aria-label={t("controlPanel.alignUpstream")}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect
                    x="1.5"
                    y="4.5"
                    width="4"
                    height="7"
                    rx="1"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <rect
                    x="10.5"
                    y="4.5"
                    width="4"
                    height="7"
                    rx="1"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M5.5 8H10.5M8.4 6.1L10.3 8L8.4 9.9"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            ) : null}
            {config.kind === "reducer" && canAdmin ? (
              <button
                type="button"
                className="bp-fitting__rotate"
                onClick={onEditReducerSpec}
                title={t("reducerSpec.editTitle")}
                aria-label={t("reducerSpec.editTitle")}
              >
                Ø
              </button>
            ) : null}
            {canAdmin ? (
              <button
                type="button"
                className="bp-fitting__rotate"
                onClick={onAssignTagClick}
                title={t("tagging.assignTag")}
                aria-label={t("tagging.assignTag")}
              >
                #
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {sensorTipsOn && sensorHover
        ? createPortal(
            <div
              className="br-port-tip"
              role="tooltip"
              style={{ left: sensorHover.x, top: sensorHover.y }}
            >
              <span className="br-port-tip__name">
                {t(sensorMeta.labelKey)}
                {liveValueLabel ? ` · ${liveValueLabel}` : ""}
              </span>
              <span className="br-port-tip__port">
                {tag ? tag.full : t("piping.pipeSensorKindLabel")}
              </span>
            </div>,
            document.body
          )
        : null}

      {docked && isSensor && chartsDock
        ? createPortal(
            <div
              className="bp-dock__portal"
              onKeyDown={stopDockEvent}
              onKeyUp={stopDockEvent}
              onClick={stopDockEvent}
              onDoubleClick={stopDockEvent}
              onMouseDown={stopDockEvent}
              onPointerDown={stopDockEvent}
              onContextMenu={stopDockEvent}
            >
              <div className="chartBox">
                <Chart
                  deviceId={id}
                  name={sensorKind}
                  label={t(sensorMeta.labelKey)}
                  unit={sensorSpec.unit || undefined}
                />
              </div>
            </div>,
            chartsDock
          )
        : null}
    </div>
  );
}
