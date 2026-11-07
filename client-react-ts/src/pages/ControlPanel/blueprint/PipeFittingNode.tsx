import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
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
import { APPLE_DEPTH_COLORS } from "../../../components/pressure-vessel/apple-depth-style";
import { PIPE_FILL, PIPE_METAL } from "../../../components/pressure-vessel/pipe-style";
import type { AccessibleDevice } from "../../../lib/devices";
import { fittingStepKey } from "../../../lib/plantFlow";
import type { PlantTransferSnapshot } from "../../../lib/plantTransferJobs";
import {
  boreOd,
  fittingHandleOd,
  nextFittingRotation,
  parsePipeFittingConfig,
  type PipeFittingConfig,
  type PipeFittingRotation,
} from "../../../lib/pipeFittings";
import { useBlueprint } from "./BlueprintContext";
import { REACTOR_SCALE } from "./ReactorNode";
import { usePlantFlowVisual } from "./usePlantFlowVisual";
import "./PipeFittingNode.css";

export type PipeFittingNodeData = { device: AccessibleDevice };

export const FITTING_SCALE = REACTOR_SCALE;

/** Authoring size; rendered at FITTING_SCALE. */
const SIZE = 160;
const CX = SIZE / 2;
const CY = SIZE / 2;
/** Pipe ends sit on the node edge so routed pipes meet flush. */
const ARM = SIZE / 2;

type PortSide = "n" | "s" | "e" | "w";

type PortSpec = {
  id: string;
  /** Visual side before rotation (used for Position + rotation). */
  side: PortSide;
  /** End point in unscaled drawing coords (before rotation). */
  x: number;
  y: number;
  role: "source" | "target" | "either";
};

function rotatePoint(
  x: number,
  y: number,
  rotation: PipeFittingRotation
): { x: number; y: number } {
  const dx = x - CX;
  const dy = y - CY;
  switch (rotation) {
    case 90:
      return { x: CX - dy, y: CY + dx };
    case 180:
      return { x: CX - dx, y: CY - dy };
    case 270:
      return { x: CX + dy, y: CY - dx };
    default:
      return { x, y };
  }
}

/** Leave-direction from where the end sits on the node, after rotation. */
function positionForPoint(x: number, y: number): Position {
  const dx = x - CX;
  const dy = y - CY;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? Position.Right : Position.Left;
  }
  return dy >= 0 ? Position.Bottom : Position.Top;
}

function portsFor(config: PipeFittingConfig): PortSpec[] {
  switch (config.kind) {
    case "cross":
      return [
        { id: "n", side: "n", x: CX, y: CY - ARM, role: "either" },
        { id: "s", side: "s", x: CX, y: CY + ARM, role: "either" },
        { id: "e", side: "e", x: CX + ARM, y: CY, role: "either" },
        { id: "w", side: "w", x: CX - ARM, y: CY, role: "either" },
      ];
    case "wye_split": {
      // Square U-fork: stem in, then 90° out on two parallel legs (no 45° Y).
      const leg = ARM * 0.55;
      return [
        { id: "stem", side: "n", x: CX, y: CY - ARM, role: "target" },
        { id: "left", side: "s", x: CX - leg, y: CY + ARM, role: "source" },
        { id: "right", side: "s", x: CX + leg, y: CY + ARM, role: "source" },
      ];
    }
    case "wye_merge": {
      const leg = ARM * 0.55;
      return [
        { id: "left", side: "n", x: CX - leg, y: CY - ARM, role: "target" },
        { id: "right", side: "n", x: CX + leg, y: CY - ARM, role: "target" },
        { id: "stem", side: "s", x: CX, y: CY + ARM, role: "source" },
      ];
    }
    case "reducer":
      return [
        { id: "wide", side: "w", x: CX - ARM, y: CY, role: "either" },
        { id: "thin", side: "e", x: CX + ARM, y: CY, role: "either" },
      ];
  }
}

/** Shared U-fork geometry in authoring coords (pre-rotation). */
function wyeGeom(od: number) {
  const leg = ARM * 0.55;
  const barY = CY + ARM * 0.05;
  const bend = Math.min(
    leg * 0.5,
    (CY + ARM - barY) * 0.4,
    Math.max(14, od * 0.95)
  );
  return { leg, barY, bend };
}

type FittingWaterSeg = {
  key: string;
  d: string;
  head01: number;
  tail01: number;
  waterOd: number;
  /** Wye runs butt together at the tee; a single corridor keeps round ends. */
  linecap: "butt" | "round";
};

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

type WyeArm = "left" | "right";

function isWyeArm(handleId: string): handleId is WyeArm {
  return handleId === "left" || handleId === "right";
}

/** One stretch of water inside a wye, drawn in flow direction. */
type WyeRun = { key: string; d: string; length: number; waterOd: number };

/**
 * Wye water as two runs that meet at the tee: the stem (wide bore, wide
 * water) reaches across the crossbar, and each arm (thin bore) runs in to the
 * centerline under it. Butt ends inside the stem's water leave no seam and
 * no T-blob.
 */
function wyeRuns(config: PipeFittingConfig, od: number) {
  const { leg, barY, bend } = wyeGeom(od);
  const split = config.kind === "wye_split";
  const stemOd = fittingHandleOd(config, "stem");
  const armOd = fittingHandleOd(config, "left");
  const armHalf = waterWidthForOd(armOd) / 2;
  // Splitter: stem enters on top, arms leave at the bottom. Merger: reversed.
  const armPortY = split ? CY + ARM : CY - ARM;
  const stemPortY = split ? CY - ARM : CY + ARM;
  const elbowY = split ? barY + bend : barY - bend;
  const stemJunctionY = split ? barY + armHalf : barY - armHalf;

  const arm = (side: WyeArm, towardJunction: boolean): WyeRun => {
    const sx = side === "left" ? -1 : 1;
    const portX = CX + sx * leg;
    const elbowX = CX + sx * (leg - bend);
    // Elbow sweep when running from the arm port toward the junction.
    const sweepIn = split === (side === "left") ? 1 : 0;
    const d = towardJunction
      ? `M ${portX} ${armPortY} V ${elbowY} A ${bend} ${bend} 0 0 ${sweepIn} ${elbowX} ${barY} H ${CX}`
      : `M ${CX} ${barY} H ${elbowX} A ${bend} ${bend} 0 0 ${1 - sweepIn} ${portX} ${elbowY} V ${armPortY}`;
    return {
      key: `${side}:${towardJunction ? "in" : "out"}`,
      d,
      length:
        Math.abs(armPortY - elbowY) + (Math.PI / 2) * bend + (leg - bend),
      waterOd: armOd,
    };
  };

  const stem = (towardJunction: boolean): WyeRun => ({
    key: `stem:${towardJunction ? "in" : "out"}`,
    d: towardJunction
      ? `M ${CX} ${stemPortY} V ${stemJunctionY}`
      : `M ${CX} ${stemJunctionY} V ${stemPortY}`,
    length: Math.abs(stemPortY - stemJunctionY),
    waterOd: stemOd,
  });

  return { arm, stem };
}

/** Stem ↔ arm passage through a wye as runs in flow order (null otherwise). */
function wyePassageRuns(
  config: PipeFittingConfig,
  from: string,
  to: string,
  od: number
): WyeRun[] | null {
  if (config.kind !== "wye_split" && config.kind !== "wye_merge") return null;
  const { arm, stem } = wyeRuns(config, od);
  if (from === "stem" && isWyeArm(to)) return [stem(true), arm(to, false)];
  if (isWyeArm(from) && to === "stem") return [arm(from, true), stem(false)];
  return null;
}

/**
 * Continuous centerline from one port to another through the junction.
 * Drawn as a single path so water can dash in/out without T-junction blobs.
 */
function corridorPath(
  config: PipeFittingConfig,
  from: string,
  to: string,
  od: number
): string | null {
  if (from === to) return null;

  if (config.kind === "wye_split" || config.kind === "wye_merge") {
    // Open-arm spill across the U cup (arm → other arm via the junction).
    if (!isWyeArm(from) || !isWyeArm(to)) return null;
    const { arm } = wyeRuns(config, od);
    return `${arm(from, true).d} ${arm(to, false).d.replace(/^M /, "L ")}`;
  }

  if (config.kind === "cross") {
    const ns = new Set(["n", "s"]);
    const ew = new Set(["e", "w"]);
    if (ns.has(from) && ns.has(to)) {
      return from === "n"
        ? `M ${CX} ${CY - ARM} V ${CY + ARM}`
        : `M ${CX} ${CY + ARM} V ${CY - ARM}`;
    }
    if (ew.has(from) && ew.has(to)) {
      return from === "w"
        ? `M ${CX - ARM} ${CY} H ${CX + ARM}`
        : `M ${CX + ARM} ${CY} H ${CX - ARM}`;
    }
    return null;
  }

  if (config.kind === "reducer") {
    if (
      (from === "wide" && to === "thin") ||
      (from === "thin" && to === "wide")
    ) {
      return from === "wide"
        ? `M ${CX - ARM} ${CY} H ${CX + ARM}`
        : `M ${CX + ARM} ${CY} H ${CX - ARM}`;
    }
  }
  return null;
}

/**
 * Water inside this fitting from the live plant drain. Each passage
 * (arrival port → exit port) is its own step on the flow timeline, between
 * the pipe that feeds it and the pipe it feeds, so the slug enters only when
 * the incoming pipe is full and the next pipe starts only once it is through.
 */
function fittingWaterSegments(
  nodeId: string,
  config: PipeFittingConfig,
  plantFlow: PlantTransferSnapshot | null,
  od: number
): FittingWaterSeg[] {
  if (!plantFlow) return [];
  const segments: FittingWaterSeg[] = [];
  const passages = new Set<string>();

  // Shared runs (the stem of a split feeds both arms) keep the widest span.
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

      const runs = wyePassageRuns(config, step.from, step.to, od);
      if (runs) {
        // Split the passage by run length so the slug keeps one speed.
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
          });
        }
        continue;
      }

      const d = corridorPath(config, step.from, step.to, od);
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
        linecap: "round",
      });
    }
  }

  return segments;
}

/** Dash the water slug along a fitting corridor (same model as PipeShape). */
function FittingWaterStroke({
  d,
  head01,
  tail01,
  waterW,
  linecap,
}: {
  d: string;
  head01: number;
  tail01: number;
  waterW: number;
  linecap: "butt" | "round";
}) {
  const ref = useRef<SVGPathElement>(null);
  const [length, setLength] = useState(0);
  useLayoutEffect(() => {
    const path = ref.current;
    if (!path) return;
    setLength(path.getTotalLength());
  }, [d]);
  const span = Math.max(0, head01 - tail01);
  if (span < 0.01) return null;
  return (
    <path
      ref={ref}
      className="bp-fitting__water"
      d={d}
      fill="none"
      stroke={APPLE_DEPTH_COLORS.blue}
      strokeWidth={waterW}
      strokeLinecap={linecap}
      strokeLinejoin="round"
      strokeDasharray={length > 0 ? `${span * length} ${length}` : undefined}
      strokeDashoffset={length > 0 ? -tail01 * length : undefined}
      opacity={length > 0 ? 1 : 0}
    />
  );
}

function FittingDrawing({
  config,
  waterSegs,
}: {
  config: PipeFittingConfig;
  waterSegs: FittingWaterSeg[];
}) {
  const isWye = config.kind === "wye_split" || config.kind === "wye_merge";
  const od = config.kind === "reducer" || isWye ? null : boreOd(config.bore);
  const wide = isWye
    ? fittingHandleOd(config, "stem")
    : fittingHandleOd(config, "wide");
  const thin = isWye
    ? fittingHandleOd(config, "left")
    : fittingHandleOd(config, "thin");
  const stroke = PIPE_METAL.stroke;
  /** Half-spacing between the two parallel fork legs. */
  const leg = ARM * 0.55;
  /** Crossbar Y — stem meets the U here (split) / legs meet the stem (merge). */
  const barY = CY + ARM * 0.05;
  /** Elbow radius for square U corners (fits between leg spacing and drop). */
  const bend = Math.min(
    leg * 0.5,
    (CY + ARM - barY) * 0.4,
    Math.max(14, wide * 0.95)
  );
  // Thin arms stop at the wide stem wall (reducing tee), then stem covers the T.
  const stemFace = wide / 2;
  const stemOverlap = thin / 2 + 1;
  const splitLeft = [
    `M ${CX - leg} ${CY + ARM}`,
    `V ${barY + bend}`,
    `A ${bend} ${bend} 0 0 1 ${CX - leg + bend} ${barY}`,
    `H ${CX - stemFace}`,
  ].join(" ");
  const splitRight = [
    `M ${CX + leg} ${CY + ARM}`,
    `V ${barY + bend}`,
    `A ${bend} ${bend} 0 0 0 ${CX + leg - bend} ${barY}`,
    `H ${CX + stemFace}`,
  ].join(" ");
  const splitStem = `M ${CX} ${barY + stemOverlap} V ${CY - ARM}`;
  const mergeLeft = [
    `M ${CX - leg} ${CY - ARM}`,
    `V ${barY - bend}`,
    `A ${bend} ${bend} 0 0 0 ${CX - leg + bend} ${barY}`,
    `H ${CX - stemFace}`,
  ].join(" ");
  const mergeRight = [
    `M ${CX + leg} ${CY - ARM}`,
    `V ${barY - bend}`,
    `A ${bend} ${bend} 0 0 1 ${CX + leg - bend} ${barY}`,
    `H ${CX + stemFace}`,
  ].join(" ");
  const mergeStem = `M ${CX} ${barY - stemOverlap} V ${CY + ARM}`;

  const paintArm = (d: string, armOd: number) => (
    <>
      <path
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth={armOd + 2}
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      <path
        d={d}
        fill="none"
        stroke={PIPE_FILL}
        strokeWidth={armOd}
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
    </>
  );
  const paintStem = (d: string, stemStroke: number) => (
    <>
      <path
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth={stemStroke + 2}
        strokeLinecap="butt"
      />
      <path
        d={d}
        fill="none"
        stroke={PIPE_FILL}
        strokeWidth={stemStroke}
        strokeLinecap="butt"
      />
    </>
  );

  /** Small chevron on the pipe bore — angle 0 = pointing +X in local space. */
  const flowChevron = (x: number, y: number, angleDeg: number, key: string) => (
    <g
      key={key}
      className="bp-fitting__flow-arrow"
      transform={`translate(${x} ${y}) rotate(${angleDeg})`}
    >
      <path d="M -4.5 0 H 2.5 M -0.5 -2.8 L 5 0 L -0.5 2.8 Z" />
    </g>
  );

  // Merger: arms → stem. Splitter: stem → arms. Drawn in local (unrotated) space.
  const armArrowX = stemFace + Math.max(10, thin * 0.85);
  const stemArrowY =
    config.kind === "wye_merge"
      ? (barY + (CY + ARM)) / 2
      : (barY + (CY - ARM)) / 2;
  const wyeFlowMarks =
    config.kind === "wye_merge" ? (
      <>
        {flowChevron(CX - armArrowX, barY, 0, "m-l")}
        {flowChevron(CX + armArrowX, barY, 180, "m-r")}
        {flowChevron(CX, stemArrowY, 90, "m-s")}
      </>
    ) : config.kind === "wye_split" ? (
      <>
        {flowChevron(CX, stemArrowY, 90, "s-s")}
        {flowChevron(CX - armArrowX, barY, 180, "s-l")}
        {flowChevron(CX + armArrowX, barY, 0, "s-r")}
      </>
    ) : null;

  return (
    <svg
      className="bp-fitting__svg"
      width={SIZE * FITTING_SCALE}
      height={SIZE * FITTING_SCALE}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      aria-hidden="true"
    >
      <g transform={`rotate(${config.rotation} ${CX} ${CY})`}>
        {config.kind === "cross" && od != null ? (
          <>
            <line
              x1={CX - ARM}
              y1={CY}
              x2={CX + ARM}
              y2={CY}
              stroke={stroke}
              strokeWidth={od + 2}
              strokeLinecap="butt"
            />
            <line
              x1={CX - ARM}
              y1={CY}
              x2={CX + ARM}
              y2={CY}
              stroke={PIPE_FILL}
              strokeWidth={od}
              strokeLinecap="butt"
            />
            <line
              x1={CX}
              y1={CY - ARM}
              x2={CX}
              y2={CY + ARM}
              stroke={stroke}
              strokeWidth={od + 2}
              strokeLinecap="butt"
            />
            <line
              x1={CX}
              y1={CY - ARM}
              x2={CX}
              y2={CY + ARM}
              stroke={PIPE_FILL}
              strokeWidth={od}
              strokeLinecap="butt"
            />
          </>
        ) : null}

        {config.kind === "wye_split" ? (
          <>
            {paintArm(splitLeft, thin)}
            {paintArm(splitRight, thin)}
            {paintStem(splitStem, wide)}
            {wyeFlowMarks}
          </>
        ) : null}

        {config.kind === "wye_merge" ? (
          <>
            {paintArm(mergeLeft, thin)}
            {paintArm(mergeRight, thin)}
            {paintStem(mergeStem, wide)}
            {wyeFlowMarks}
          </>
        ) : null}

        {config.kind === "reducer" ? (
          <>
            <line
              x1={CX - ARM}
              y1={CY}
              x2={CX - 18}
              y2={CY}
              stroke={stroke}
              strokeWidth={wide + 2}
              strokeLinecap="butt"
            />
            <line
              x1={CX - ARM}
              y1={CY}
              x2={CX - 18}
              y2={CY}
              stroke={PIPE_FILL}
              strokeWidth={wide}
              strokeLinecap="butt"
            />
            <polygon
              points={`${CX - 18},${CY - wide / 2 - 1} ${CX + 18},${CY - thin / 2 - 1} ${CX + 18},${CY + thin / 2 + 1} ${CX - 18},${CY + wide / 2 + 1}`}
              fill={PIPE_METAL.stroke}
            />
            <polygon
              points={`${CX - 18},${CY - wide / 2} ${CX + 18},${CY - thin / 2} ${CX + 18},${CY + thin / 2} ${CX - 18},${CY + wide / 2}`}
              fill={PIPE_FILL}
            />
            <line
              x1={CX + 18}
              y1={CY}
              x2={CX + ARM}
              y2={CY}
              stroke={stroke}
              strokeWidth={thin + 2}
              strokeLinecap="butt"
            />
            <line
              x1={CX + 18}
              y1={CY}
              x2={CX + ARM}
              y2={CY}
              stroke={PIPE_FILL}
              strokeWidth={thin}
              strokeLinecap="butt"
            />
          </>
        ) : null}

        {waterSegs.map((seg) => (
          <FittingWaterStroke
            key={seg.key}
            d={seg.d}
            head01={seg.head01}
            tail01={seg.tail01}
            waterW={waterWidthForOd(seg.waterOd)}
            linecap={seg.linecap}
          />
        ))}
      </g>
    </svg>
  );
}

function FittingHandle({
  id,
  x,
  y,
  connectable,
  title,
}: {
  id: string;
  x: number;
  y: number;
  connectable: boolean;
  title?: string;
}) {
  // Tip position; CSS sizes the open ring and centers it via translate.
  // Always `source` — Loose mode + normalizePipeConnection fix polarity.
  // Target-typed handles often refuse to start a drag, so open fork rings
  // looked connectable but could not begin a pipe.
  const style: CSSProperties = {
    left: x * FITTING_SCALE,
    top: y * FITTING_SCALE,
    transform: "translate(-50%, -50%)",
  };
  return (
    <Handle
      id={id}
      type="source"
      position={positionForPoint(x, y)}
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

/**
 * True when THIS node's handle already has a plant pipe.
 * sourceHandle/targetHandle alone are not enough — they also name the
 * other end's seat on the remote node.
 */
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
  port,
  rotation,
  editing,
}: {
  port: PortSpec;
  rotation: PipeFittingRotation;
  editing: boolean;
}) {
  const { t } = useTranslation();
  const busy = useHandleBusy(port.id);
  const point = rotatePoint(port.x, port.y, rotation);
  return (
    <FittingHandle
      id={port.id}
      x={point.x}
      y={point.y}
      connectable={editing && !busy}
      title={t("controlPanel.fittingPortHint")}
    />
  );
}

export default function PipeFittingNode({
  id,
  data,
}: NodeProps<Node<PipeFittingNodeData>>) {
  const { t } = useTranslation();
  const { editing } = useBlueprint();
  const updateNodeInternals = useUpdateNodeInternals();
  const plantFlow = usePlantFlowVisual();
  const config = useMemo(
    () => parsePipeFittingConfig(data.device.config),
    [data.device.config]
  );
  const ports = useMemo(() => portsFor(config), [config]);
  const waterOd = useMemo(() => {
    if (config.kind === "reducer") {
      return Math.min(
        fittingHandleOd(config, "wide"),
        fittingHandleOd(config, "thin")
      );
    }
    if (config.kind === "wye_split" || config.kind === "wye_merge") {
      // Corridor geometry sized to the wide stem.
      return fittingHandleOd(config, "stem");
    }
    return boreOd(config.bore);
  }, [config]);
  // Water through each passage of this fitting, from the live plant drain.
  const waterSegs = useMemo(
    () => fittingWaterSegments(id, config, plantFlow, waterOd),
    [id, config, plantFlow, waterOd]
  );

  // Handles move when the fitting rotates; tell React Flow to remeasure.
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, config.rotation, updateNodeInternals]);

  const onRotate = (event: MouseEvent) => {
    event.stopPropagation();
    window.dispatchEvent(
      new CustomEvent("bp-rotate-fitting", {
        detail: {
          deviceId: id,
          rotation: nextFittingRotation(config.rotation),
        },
      })
    );
  };

  return (
    <div className={`bp-fitting ${editing ? "is-editing" : ""}`}>
      <FittingDrawing config={config} waterSegs={waterSegs} />
      {ports.map((port) => (
        <FittingPort
          key={port.id}
          port={port}
          rotation={config.rotation}
          editing={editing}
        />
      ))}
      {editing && (config.kind === "wye_split" || config.kind === "wye_merge") ? (
        <button
          type="button"
          className="bp-fitting__rotate nodrag nopan"
          onClick={onRotate}
          title={t("piping.rotate")}
          aria-label={t("piping.rotate")}
        >
          ↻
        </button>
      ) : null}
      <p className="bp-fitting__name">{data.device.name}</p>
    </div>
  );
}
