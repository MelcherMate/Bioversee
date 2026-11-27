import { useEffect, useRef, useState } from "react";
import {
  INLET_PIPE_WATER_SPEED,
  VESSEL_COMPOSITE_HEIGHT,
  VESSEL_FILL_RATE,
  VESSEL_MAX_FILL_UNITS,
} from "./constants";
import { INLET_PATH_LENGTH } from "./pipe-geometry";

type Phase = "idle" | "advance" | "steady" | "retreat";

export type InletFillVisualState = {
  /** Trailing edge of water along the inlet→vessel path (clears from left on release). */
  tail: number;
  /** Leading edge of water along the inlet→vessel path (grows toward vessel on fill). */
  head: number;
  /** Fall column has reached the vessel — stream extends through the visible surface. */
  connectedToSurface: boolean;
  isAnimating: boolean;
  /** Latest tank fill from the animation loop (for live meters). */
  liveFillUnits: number;
  /** Read fill from the rAF loop without waiting for React state. */
  getLiveFillUnits: () => number;
};

/** Pipe + falling-column geometry for a vessel inlet. */
export type InletFillGeometry = {
  /** Metal pipe centerline length (open end → nozzle). */
  pipePathLength: number;
  /** Interior height used for the falling column to the free surface. */
  columnHeight: number;
};

/**
 * A plant pipe supplies the inlet: "hold" while water pours out of it,
 * "release" once it has run dry and only the water already in the inlet is
 * left to land.
 */
export type InletFeedMode = "hold" | "release";

export type InletFillOptions = {
  /** Stop transferring once the tank reaches this fill (click-to-dose). */
  targetFillUnits?: number | null;
  /** Fired once when the target is reached (or tank is full). */
  onTargetReached?: () => void;
  /** Set while a plant pipe owns the stream instead of a local dose. */
  feed?: InletFeedMode | null;
  /** Fired when a released feed has landed its last water. */
  onFeedReleased?: () => void;
  /** Tank fill rate in fill-units / s. Defaults to VESSEL_FILL_RATE. */
  fillRate?: number;
  /** Water speed along the inlet path, drawing px / s. Defaults to the vessel's own. */
  pipeSpeed?: number;
};

export const DEFAULT_INLET_FILL_GEOMETRY: InletFillGeometry = {
  pipePathLength: INLET_PATH_LENGTH,
  columnHeight: VESSEL_COMPOSITE_HEIGHT,
};

function clampFillUnits(value: number) {
  return Math.min(VESSEL_MAX_FILL_UNITS, Math.max(0, value));
}

function fallHeight(fillUnits: number, columnHeight: number) {
  const fillRatio = Math.min(1, Math.max(0, fillUnits / VESSEL_MAX_FILL_UNITS));
  return (1 - fillRatio) * columnHeight;
}

/** Full path length: pipe centerline + falling column to the current surface. */
function totalHead(fillUnits: number, geom: InletFillGeometry) {
  return geom.pipePathLength + fallHeight(fillUnits, geom.columnHeight);
}

/** Speed of water along a vessel's inlet path, drawing px / s. */
export function inletPipeSpeed(geometry: InletFillGeometry): number {
  return geometry.columnHeight > 0
    ? (INLET_PIPE_WATER_SPEED * geometry.columnHeight) / VESSEL_COMPOSITE_HEIGHT
    : INLET_PIPE_WATER_SPEED;
}

export function useInletFillAnimation(
  fillUnits: number,
  onFillUnitsChange: (value: number) => void,
  isFillHeld: boolean,
  geometry: InletFillGeometry = DEFAULT_INLET_FILL_GEOMETRY,
  options: InletFillOptions = {},
): InletFillVisualState {
  const [visual, setVisual] = useState<Omit<InletFillVisualState, "getLiveFillUnits">>({
    tail: 0,
    head: 0,
    connectedToSurface: false,
    isAnimating: false,
    liveFillUnits: fillUnits,
  });

  const phaseRef = useRef<Phase>("idle");
  const tailRef = useRef(0);
  const headRef = useRef(0);
  const hasReachedSurfaceRef = useRef(false);
  const isHeldRef = useRef(isFillHeld);
  const fillUnitsRef = useRef(fillUnits);
  const onChangeRef = useRef(onFillUnitsChange);
  const geomRef = useRef(geometry);
  const targetRef = useRef(options.targetFillUnits ?? null);
  const onTargetReachedRef = useRef(options.onTargetReached);
  const targetNotifiedRef = useRef(false);
  const feedRef = useRef<InletFeedMode | null>(options.feed ?? null);
  const onFeedReleasedRef = useRef(options.onFeedReleased);
  const feedReleaseNotifiedRef = useRef(false);
  const fillRateRef = useRef(options.fillRate ?? VESSEL_FILL_RATE);
  const pipeSpeedRef = useRef(options.pipeSpeed ?? null);

  isHeldRef.current = isFillHeld;
  onChangeRef.current = onFillUnitsChange;
  geomRef.current = geometry;
  targetRef.current =
    options.targetFillUnits === undefined ? null : options.targetFillUnits;
  onTargetReachedRef.current = options.onTargetReached;
  feedRef.current = options.feed ?? null;
  onFeedReleasedRef.current = options.onFeedReleased;
  fillRateRef.current =
    options.fillRate != null && options.fillRate > 0
      ? options.fillRate
      : VESSEL_FILL_RATE;
  pipeSpeedRef.current =
    options.pipeSpeed != null && options.pipeSpeed > 0 ? options.pipeSpeed : null;
  // Remote streams raise the target mid-dose — allow another onTargetReached later.
  if (
    targetRef.current != null &&
    targetRef.current > fillUnitsRef.current + 0.05 &&
    targetNotifiedRef.current
  ) {
    targetNotifiedRef.current = false;
  }
  // While animating, the rAF loop owns fillUnitsRef — don't clobber it with
  // a possibly-stale React state value mid-transfer.
  if (phaseRef.current === "idle") {
    fillUnitsRef.current = fillUnits;
  }

  useEffect(() => {
    if (isFillHeld) targetNotifiedRef.current = false;
  }, [isFillHeld]);

  useEffect(() => {
    let frame = 0;
    let lastTime = 0;

    const publish = () => {
      const tail = tailRef.current;
      const head = headRef.current;
      const connectedToSurface = hasReachedSurfaceRef.current;
      const isAnimating = phaseRef.current !== "idle";
      const liveFillUnits = fillUnitsRef.current;
      setVisual((current) => {
        if (
          current.tail === tail &&
          current.head === head &&
          current.connectedToSurface === connectedToSurface &&
          current.isAnimating === isAnimating &&
          Math.abs(current.liveFillUnits - liveFillUnits) < 0.01
        ) {
          return current;
        }
        return { tail, head, connectedToSurface, isAnimating, liveFillUnits };
      });
    };

    const notifyTarget = () => {
      if (targetNotifiedRef.current) return;
      targetNotifiedRef.current = true;
      onTargetReachedRef.current?.();
    };

    const atOrPastTarget = () => {
      const target = targetRef.current;
      if (target == null) return false;
      return fillUnitsRef.current >= target - 0.05;
    };

    const setLevel = (next: number) => {
      if (next === fillUnitsRef.current) return;
      fillUnitsRef.current = next;
      onChangeRef.current(next);
    };

    const transferToTank = (deltaSeconds: number, rate = fillRateRef.current) => {
      if (!hasReachedSurfaceRef.current) return;
      const target = targetRef.current;
      if (target != null && fillUnitsRef.current >= target - 0.05) {
        notifyTarget();
        return;
      }
      let next = fillUnitsRef.current + rate * deltaSeconds;
      if (target != null) next = Math.min(next, target);
      next = clampFillUnits(next);
      setLevel(next);
      if (target != null && next >= target - 0.05) {
        notifyTarget();
      }
    };

    const tick = (now: number) => {
      if (!lastTime) lastTime = now;
      const deltaSeconds = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const held = isHeldRef.current;
      const target = targetRef.current;
      const feed = held ? feedRef.current : null;
      const reached = atOrPastTarget();
      const active = held && !reached;
      // A feeding plant pipe keeps pouring whether or not the level target has
      // moved yet; once it is released nothing new enters the inlet.
      const pouring = feed === "hold" || (feed == null && active);
      const geom = geomRef.current;
      const atFull = fillUnitsRef.current >= VESSEL_MAX_FILL_UNITS;
      const pathEnd = totalHead(fillUnitsRef.current, geom);
      const pipeSpeed = pipeSpeedRef.current ?? inletPipeSpeed(geom);
      let phase = phaseRef.current;

      if (phase === "idle" && pouring && !atFull) {
        phase = "advance";
        tailRef.current = 0;
        headRef.current = 0;
        hasReachedSurfaceRef.current = false;
      }

      // The stream picked up again after we started retreating (a remote
      // stream extended the target, a second plant drain arrived) — resume.
      if (pouring && !atFull && phase === "retreat") {
        tailRef.current = 0;
        if (hasReachedSurfaceRef.current) {
          phase = "steady";
          headRef.current = pathEnd;
        } else {
          phase = "advance";
        }
      }

      // A plant feed ends through onFeedReleased, not by catching its target.
      if ((reached || atFull) && held && feed == null) {
        notifyTarget();
      }

      switch (phase) {
        case "advance": {
          tailRef.current = 0;
          if (pouring) {
            headRef.current = Math.min(
              pathEnd,
              headRef.current + pipeSpeed * deltaSeconds,
            );
            if (headRef.current >= pathEnd - 0.5) {
              hasReachedSurfaceRef.current = true;
              phase = "steady";
            }
          } else if (feed == null && held && target != null) {
            // Waiting for a remote stream to extend the target.
          } else {
            phase = "retreat";
          }
          break;
        }
        case "steady": {
          tailRef.current = 0;
          headRef.current = pathEnd;
          if (feed === "release") {
            // The plant pipe ran dry: what is in the inlet lands on its way out.
            phase = "retreat";
          } else if (active && !atFull) {
            transferToTank(deltaSeconds);
          } else if (pouring || (held && target != null)) {
            // Hold the inlet column open while more water may still stream in.
          } else {
            phase = "retreat";
          }
          break;
        }
        case "retreat": {
          // The slug keeps falling: its front still has to reach the surface
          // when the supply stopped before the inlet had filled.
          if (hasReachedSurfaceRef.current) {
            headRef.current = pathEnd;
          } else {
            headRef.current = Math.min(
              pathEnd,
              headRef.current + pipeSpeed * deltaSeconds,
            );
            if (headRef.current >= pathEnd - 0.5) {
              hasReachedSurfaceRef.current = true;
            }
          }
          tailRef.current = Math.min(
            headRef.current,
            tailRef.current + pipeSpeed * deltaSeconds,
          );

          if (feed === "release") {
            // The water still in the inlet lands while its tail runs down, so
            // the level settles on the target as the stream ends.
            if (target != null && !atFull) {
              const remaining = target - fillUnitsRef.current;
              const secondsLeft = Math.max(
                deltaSeconds,
                (headRef.current - tailRef.current) / Math.max(pipeSpeed, 1),
              );
              transferToTank(
                deltaSeconds,
                Math.max(fillRateRef.current, remaining / secondsLeft),
              );
            }
          } else if (target == null && held) {
            // Press-and-hold only: keep a short trickle while the button is still
            // down with no dose target. Click-to-dose clears held+target on finish —
            // must not keep adding or the level overshoots then "corrects".
            transferToTank(deltaSeconds);
          }

          if (
            hasReachedSurfaceRef.current &&
            tailRef.current >= headRef.current - 0.5
          ) {
            tailRef.current = 0;
            headRef.current = 0;
            hasReachedSurfaceRef.current = false;
            phase = "idle";
          }
          break;
        }
        default:
          break;
      }

      // A released feed is over once the inlet is empty: settle on the target
      // (a full tank simply stops) and hand the vessel back.
      if (feed !== "release") {
        feedReleaseNotifiedRef.current = false;
      } else if (phase === "idle" && !feedReleaseNotifiedRef.current) {
        feedReleaseNotifiedRef.current = true;
        if (target != null && fillUnitsRef.current < target) {
          setLevel(clampFillUnits(target));
        }
        onFeedReleasedRef.current?.();
      }

      phaseRef.current = phase;
      publish();
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return {
    ...visual,
    getLiveFillUnits: () => fillUnitsRef.current,
  };
}
