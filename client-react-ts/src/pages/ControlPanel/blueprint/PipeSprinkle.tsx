import { useEffect, useMemo, useRef, useState } from "react";
import {
  useStore,
  type InternalNode,
  type ReactFlowState,
} from "@xyflow/react";
import { parseBioreactorConfig } from "../../../lib/bioreactorGeometry";
import {
  isProcessVesselDevice,
  parseProcessVesselConfig,
} from "../../../lib/processVesselConfig";
import type { AccessibleDevice } from "../../../lib/devices";
import {
  fittingHandleOutward,
  fittingHandlePoint,
  isInlineFittingDevice,
  parsePipeFittingConfig,
} from "../../../lib/pipeFittings";
import { fittingStepKey, type FlowSink } from "../../../lib/plantFlow";
import type { PlantTransferSnapshot } from "../../../lib/plantTransferJobs";
import { FITTING_SCALE } from "./PipeFittingNode";
import "./PipeSprinkle.css";

type Particle = {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color?: string;
};

type SprinklePoint = {
  key: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  rate: number;
  color?: string;
};

/** Fallback when we only know the handle id (no fitting/reactor geometry). */
function leaveDirectionFallback(handleId: string): { dx: number; dy: number } {
  switch (handleId) {
    case "outlet":
    case "s":
    case "stem":
      return { dx: 0, dy: 1 };
    case "inlet":
    case "n":
      return { dx: 0, dy: -1 };
    case "e":
    case "right":
    case "thin":
      return { dx: 1, dy: 0 };
    case "w":
    case "left":
    case "wide":
      return { dx: -1, dy: 0 };
    default:
      return { dx: 0, dy: 1 };
  }
}

function bioreactorOutletDir(device: AccessibleDevice): { dx: number; dy: number } {
  const { piping } = parseBioreactorConfig(device.config);
  if (piping.outlet === "left") return { dx: -1, dy: 0 };
  if (piping.outlet === "right") return { dx: 1, dy: 0 };
  return { dx: 0, dy: 1 };
}

function processVesselNozzleDir(
  device: AccessibleDevice,
  handleId: "outlet" | "sludge"
): { dx: number; dy: number } {
  const { piping } = parseProcessVesselConfig(device.config);
  const dir = piping[handleId];
  if (dir === "left") return { dx: -1, dy: 0 };
  if (dir === "right") return { dx: 1, dy: 0 };
  return { dx: 0, dy: 1 };
}

/** Painted tip of a React Flow handle in flow coordinates. */
function handleTip(
  node: InternalNode,
  handleId: string
): { x: number; y: number } | null {
  const bounds = [
    ...(node.internals.handleBounds?.source ?? []),
    ...(node.internals.handleBounds?.target ?? []),
  ];
  const handle = bounds.find((b) => b.id === handleId);
  if (!handle) return null;
  const { x: ax, y: ay } = node.internals.positionAbsolute;
  return {
    x: ax + handle.x + handle.width / 2,
    y: ay + handle.y + handle.height / 2,
  };
}

function sprinklePointForSink(
  node: InternalNode,
  handleId: string,
  rate: number,
  key: string,
  color?: string
): SprinklePoint {
  const abs = node.internals.positionAbsolute;
  const device = (node.data as { device?: AccessibleDevice } | undefined)?.device;

  let dx = 0;
  let dy = 1;
  if (
    device &&
    isProcessVesselDevice(device) &&
    (handleId === "outlet" || handleId === "sludge")
  ) {
    const dir = processVesselNozzleDir(device, handleId);
    dx = dir.dx;
    dy = dir.dy;
  } else if (device && isInlineFittingDevice(device)) {
    const config = parsePipeFittingConfig(device.config, device);
    const dir = fittingHandleOutward(config, handleId);
    dx = dir.dx;
    dy = dir.dy;
  } else if (device?.type === "bioreactor" && handleId === "outlet") {
    const dir = bioreactorOutletDir(device);
    dx = dir.dx;
    dy = dir.dy;
  } else {
    const dir = leaveDirectionFallback(handleId);
    dx = dir.dx;
    dy = dir.dy;
  }

  // Prefer the live handle tip — AABB edges sit on the vessel body and put
  // spray in empty space next to the tank instead of at the open pipe end.
  const tip = handleTip(node, handleId);
  if (tip) {
    return {
      key,
      x: tip.x + dx * 6,
      y: tip.y + dy * 6,
      dx,
      dy,
      rate,
      color,
    };
  }

  if (device && isInlineFittingDevice(device)) {
    const config = parsePipeFittingConfig(device.config, device);
    const point = fittingHandlePoint(config, handleId);
    if (point) {
      return {
        key,
        x: abs.x + point.x * FITTING_SCALE + dx * 6,
        y: abs.y + point.y * FITTING_SCALE + dy * 6,
        dx,
        dy,
        rate,
        color,
      };
    }
  }

  // Last resort: edge of the measured box facing the leave direction.
  const w = node.measured.width ?? 0;
  const h = node.measured.height ?? 0;
  let x = abs.x + w / 2;
  let y = abs.y + h / 2;
  if (dx < 0) x = abs.x;
  if (dx > 0) x = abs.x + w;
  if (dy < 0) y = abs.y;
  if (dy > 0) y = abs.y + h;

  return { key, x: x + dx * 6, y: y + dy * 6, dx, dy, rate, color };
}

/**
 * How much water is at the open tip (0 = dry, 1 = pouring).
 * - Open fitting port: the last step is the passage through the fitting body
 *   to that port; pour once the slug is through, stop as its tail clears.
 * - Plant pipe ending on the open handle: same, on the last pipe.
 * - Direct vessel outlet (no plant pipe): metal outlet primed → cleared.
 */
function tipWet01(snap: PlantTransferSnapshot, sink: FlowSink): number {
  const last = sink.steps[sink.steps.length - 1];

  if (!last) {
    if (sink.handleId !== "outlet" && sink.handleId !== "sludge") return 0;
    const outlet = snap.sourceOutlet[sink.deviceId];
    if (!outlet?.primed || outlet.cleared) return 0;
    return 1;
  }

  const key =
    last.kind === "fitting"
      ? fittingStepKey(last.deviceId, last.from, last.to)
      : last.edgeId;
  const heads = last.kind === "fitting" ? snap.fittingProgress : snap.edgeProgress;
  const tails = last.kind === "fitting" ? snap.fittingTail : snap.edgeTail;
  const head = heads[key] ?? 0;
  const tail = tails[key] ?? 0;
  if (head < 0.995) return 0;
  return Math.max(0, head - tail);
}

type PipeSprinkleProps = {
  snap: PlantTransferSnapshot | null;
};

/**
 * Atmosphere spray at open pipe ends while a plant drain has sprinkle sinks.
 * Coordinates are in React Flow viewport space (use inside ViewportPortal).
 */
export default function PipeSprinkle({ snap }: PipeSprinkleProps) {
  const nodeLookup = useStore((s: ReactFlowState) => s.nodeLookup);
  const [particles, setParticles] = useState<Particle[]>([]);
  const nextId = useRef(0);
  const pointsRef = useRef<SprinklePoint[]>([]);

  const points = useMemo((): SprinklePoint[] => {
    if (!snap || snap.done) return [];
    const result: SprinklePoint[] = [];
    for (const sink of snap.flow.sinks) {
      if (sink.kind !== "sprinkle" || sink.rate < 0.01) continue;
      // Never spray out of a fill port.
      if (sink.handleId === "inlet") continue;

      const tipWet = tipWet01(snap, sink);
      // Start only once water is at the tip; stop once the tip is dry.
      if (tipWet < 0.02) continue;

      const node = nodeLookup.get(sink.deviceId);
      if (!node) continue;
      const lastEdgeId = sink.edgeIds[sink.edgeIds.length - 1];
      const dropColor =
        (lastEdgeId ? snap.edgeColor?.[lastEdgeId] : undefined) ??
        snap.fittingColor?.[sink.deviceId] ??
        snap.flow.fluidColor;
      result.push(
        sprinklePointForSink(
          node,
          sink.handleId,
          sink.rate * Math.min(1, tipWet / 0.25),
          `${sink.deviceId}:${sink.handleId}`,
          dropColor
        )
      );
    }
    return result;
  }, [snap, nodeLookup]);

  pointsRef.current = points;
  const active = points.length > 0;

  useEffect(() => {
    if (!active) {
      setParticles([]);
      return;
    }

    let frame = 0;
    let last = 0;

    const tick = (now: number) => {
      if (!last) last = now;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      setParticles((prev) => {
        const alive = prev
          .map((p) => ({
            ...p,
            x: p.x + p.vx * dt,
            y: p.y + p.vy * dt,
            vy: p.vy + 220 * dt,
            life: p.life - dt,
          }))
          .filter((p) => p.life > 0);

        const spawned: Particle[] = [];
        for (const point of pointsRef.current) {
          const n = Math.min(4, Math.ceil(point.rate / 25));
          for (let i = 0; i < n; i++) {
            if (Math.random() > 0.55) continue;
            const spray = 40 + Math.random() * 70;
            const jitter = (Math.random() - 0.5) * 50;
            const ox = -point.dy;
            const oy = point.dx;
            spawned.push({
              id: nextId.current++,
              x: point.x + (Math.random() - 0.5) * 4,
              y: point.y + (Math.random() - 0.5) * 4,
              vx: point.dx * spray + ox * jitter,
              vy: point.dy * spray + oy * jitter,
              life: 0.35 + Math.random() * 0.35,
              maxLife: 0.7,
              size: 2 + Math.random() * 2.5,
              color: point.color,
            });
          }
        }
        return [...alive, ...spawned].slice(-120);
      });

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active]);

  if (particles.length === 0) return null;

  return (
    <div className="bp-sprinkle" aria-hidden="true">
      {particles.map((p) => (
        <span
          key={p.id}
          className="bp-sprinkle__drop"
          style={{
            left: p.x,
            top: p.y,
            width: p.size * 2,
            height: p.size * 2,
            opacity: Math.max(0, p.life / p.maxLife),
            ...(p.color ? { background: p.color } : {}),
          }}
        />
      ))}
    </div>
  );
}
