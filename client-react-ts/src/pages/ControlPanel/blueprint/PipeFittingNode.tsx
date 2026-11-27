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
  fittingPortSeats,
  forkBranchIds,
  forkGeometry,
  forkRunLength,
  isForkKind,
  nextFittingRotation,
  parsePipeFittingConfig,
  type PipeFittingConfig,
  type PipeFittingRotation,
} from "../../../lib/pipeFittings";
import type { ForkMode } from "../../../lib/pipeNetwork";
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

type FittingWaterSeg = {
  key: string;
  d: string;
  head01: number;
  tail01: number;
  waterOd: number;
  /** Fork runs butt together at the tee; a single corridor keeps round ends. */
  linecap: "butt" | "round";
};

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/** One stretch of water inside a fork, drawn in flow direction. */
type ForkRun = { key: string; d: string; length: number; waterOd: number };

/**
 * Fork water in unflipped, unrotated coords (stem on top). The stem run
 * (wide bore, wide water) reaches across the crossbar; each branch run (thin
 * bore) starts on the centerline under it, so butt ends meet inside the stem's
 * water with no seam and no T-blob.
 */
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
      // 1→3 center branch: straight drop below the tee.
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
    // Elbow sweep when running from the branch port toward the tee.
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

/** Stem ↔ branch passage through a fork as runs in flow order (null otherwise). */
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

/**
 * Continuous centerline from one port to another through the junction.
 * Drawn as a single path so water can dash in/out without T-junction blobs.
 */
function corridorPath(
  config: PipeFittingConfig,
  from: string,
  to: string
): string | null {
  if (from === to) return null;

  if (isForkKind(config.kind)) {
    // Branch → other branch through the tee (water with nowhere else to go).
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
  plantFlow: PlantTransferSnapshot | null
): FittingWaterSeg[] {
  if (!plantFlow) return [];
  const segments: FittingWaterSeg[] = [];
  const passages = new Set<string>();

  // Shared runs (the stem of a split feeds every branch) keep the widest span.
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

      const runs = forkPassageRuns(config, step.from, step.to);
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

/** Small chevron on the pipe bore — angle 0 = pointing +X in local space. */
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

/** Metal body of a fork in unflipped coords: thin branches first, wide stem over the tee. */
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
  const stroke = PIPE_METAL.stroke;
  // Thin branches stop at the wide stem wall (reducing tee); the stem covers the T.
  const stemFace = wide / 2;
  const stemOverlap = thin / 2 + 1;

  const paint = (d: string, od: number, key: string) => (
    <g key={key}>
      <path
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth={od + 2}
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
    </g>
  );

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

  // Chevrons only once a pipe has decided which way water runs through here.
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
      {branchPaths.map((p) => paint(p.d, thin, p.id))}
      {paint(stemPath, wide, "stem")}
      {marks}
    </>
  );
}

function FittingDrawing({
  config,
  mode,
  waterSegs,
}: {
  config: PipeFittingConfig;
  mode: ForkMode | null;
  waterSegs: FittingWaterSeg[];
}) {
  const fork = isForkKind(config.kind);
  const od = config.kind === "cross" ? boreOd(config.bore) : null;
  const wide = fittingHandleOd(config, "wide");
  const thin = fittingHandleOd(config, "thin");
  const stroke = PIPE_METAL.stroke;
  // Mirror top↔bottom first (legacy merger forks), then rotate.
  const flipTransform = fork && config.flip ? `matrix(1 0 0 -1 0 ${2 * CY})` : undefined;

  return (
    <svg
      className="bp-fitting__svg"
      width={SIZE * FITTING_SCALE}
      height={SIZE * FITTING_SCALE}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      aria-hidden="true"
    >
      <g transform={`rotate(${config.rotation} ${CX} ${CY})`}>
        <g transform={flipTransform}>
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

          {fork ? <ForkBody config={config} mode={mode} /> : null}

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
  // Always `source` — Loose mode + the connection check set polarity.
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
  id,
  x,
  y,
  rotation,
  editing,
}: {
  id: string;
  x: number;
  y: number;
  rotation: PipeFittingRotation;
  editing: boolean;
}) {
  const { t } = useTranslation();
  const busy = useHandleBusy(id);
  const point = rotatePoint(x, y, rotation);
  return (
    <FittingHandle
      id={id}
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
  const { editing, pipeNetwork } = useBlueprint();
  const updateNodeInternals = useUpdateNodeInternals();
  const plantFlow = usePlantFlowVisual();
  const config = useMemo(
    () => parsePipeFittingConfig(data.device.config),
    [data.device.config]
  );
  const seats = useMemo(() => fittingPortSeats(config), [config]);
  const mode = isForkKind(config.kind)
    ? (pipeNetwork?.forkModes.get(id) ?? null)
    : null;
  // Water through each passage of this fitting, from the live plant drain.
  const waterSegs = useMemo(
    () => fittingWaterSegments(id, config, plantFlow),
    [id, config, plantFlow]
  );
  const branchCount = forkBranchIds(config).length;

  // Handles move when the fitting rotates; tell React Flow to remeasure.
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, config.rotation, config.flip, branchCount, updateNodeInternals]);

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
      <FittingDrawing config={config} mode={mode} waterSegs={waterSegs} />
      {seats.map((seat) => (
        <FittingPort
          key={seat.id}
          id={seat.id}
          x={seat.x}
          y={seat.y}
          rotation={config.rotation}
          editing={editing}
        />
      ))}
      {editing && isForkKind(config.kind) ? (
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
