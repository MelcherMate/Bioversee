import { useEffect, useRef, useState } from "react";
import type { PipeMedia } from "../../../lib/pipeMedia";
import {
  DOSE_PIPE_SPEED,
  DOSE_VESSEL_PATH_LENGTH,
  mediaFamily,
} from "../../../lib/pipeMedia";

export type UtilityPipeContent = {
  head: number;
  tail: number;
  /** Color to paint while the slug is present (kept through drain-off). */
  paintMedia: PipeMedia | null;
  flowing: boolean;
};

export type UtilityPipeContentOptions = {
  /** Normalized units / second (0→1). Defaults: air 2.4, else 1.15. */
  speed?: number;
  /** Hold before starting advance when duty turns on. */
  startDelayMs?: number;
  /** Hold full before starting retreat when duty turns off. */
  drainDelayMs?: number;
  /**
   * Dose pulse delivery: keep a pending start after quick off, and flush the
   * dispensed slug forward along the pipe instead of erasing it in place.
   */
  flushOnStop?: boolean;
  /**
   * Jacket loop: when duty stops, leave the bore full (color may stay / flow
   * dashes stop). Do not retreat or flush the slug out.
   */
  retainOnStop?: boolean;
};

/** Duty utility media — excludes idle so empty pipes stay unpainted. */
export function isDutyUtilityMedia(media: PipeMedia): boolean {
  return (
    media === "air" ||
    media === "thermal_hot" ||
    media === "thermal_cold" ||
    media === "dose_acid" ||
    media === "dose_base" ||
    media === "dose_coagulant" ||
    media === "dose_polymer"
  );
}

function pulseVolume01(onMs: number): number {
  return Math.min(
    1,
    Math.max(0.02, ((onMs / 1000) * DOSE_PIPE_SPEED) / DOSE_VESSEL_PATH_LENGTH)
  );
}

/** Move a [lo, hi] slug toward 1; shortens only after the head reaches the end. */
function flushForward01(
  lo: number,
  hi: number,
  step: number
): { lo: number; hi: number; empty: boolean } {
  const slug = Math.max(0, hi - lo);
  let nextHi = Math.min(1, hi + step);
  let nextLo: number;
  if (nextHi >= 0.995) {
    nextHi = 1;
    nextLo = Math.min(1, lo + step);
  } else {
    nextLo = Math.max(0, nextHi - slug);
  }
  if (nextLo >= nextHi - 0.005) {
    return { lo: 0, hi: 0, empty: true };
  }
  return { lo: nextLo, hi: nextHi, empty: false };
}

/**
 * Vessel-style pipe slug for jacket / dose / air plant runs:
 * fill on duty, clear on off, and drain-before-refill when acid↔base or warm↔cold.
 */
export function useUtilityPipeContent(
  dutyMedia: PipeMedia | null,
  enabled: boolean,
  options?: UtilityPipeContentOptions
): UtilityPipeContent {
  const speedOpt = options?.speed;
  const startDelayMs = options?.startDelayMs ?? 0;
  const drainDelayMs = options?.drainDelayMs ?? 0;
  const flushOnStop = Boolean(options?.flushOnStop);
  const retainOnStop = Boolean(options?.retainOnStop);

  const [tail, setTail] = useState(0);
  const [head, setHead] = useState(() => (enabled && dutyMedia ? 1 : 0));
  const [paintMedia, setPaintMedia] = useState<PipeMedia | null>(() =>
    enabled && dutyMedia ? dutyMedia : null
  );
  const phaseRef = useRef<"idle" | "advance" | "steady" | "flush" | "retreat">(
    enabled && dutyMedia ? "steady" : "idle"
  );
  const tailRef = useRef(0);
  const headRef = useRef(enabled && dutyMedia ? 1 : 0);
  const paintRef = useRef<PipeMedia | null>(
    enabled && dutyMedia ? dutyMedia : null
  );
  const targetRef = useRef<PipeMedia | null>(dutyMedia);
  targetRef.current = dutyMedia;
  const speedRef = useRef(speedOpt);
  speedRef.current = speedOpt;
  const startDelayRef = useRef(startDelayMs);
  startDelayRef.current = startDelayMs;
  const drainDelayRef = useRef(drainDelayMs);
  drainDelayRef.current = drainDelayMs;
  const flushRef = useRef(flushOnStop);
  flushRef.current = flushOnStop;
  const retainRef = useRef(retainOnStop);
  retainRef.current = retainOnStop;
  const startAtRef = useRef(0);
  const drainAtRef = useRef(0);
  const dutyOnAtRef = useRef(0);
  const pulseCapRef = useRef(1);
  const lastDutyRef = useRef<PipeMedia | null>(dutyMedia);
  const prevTargetRef = useRef<PipeMedia | null>(dutyMedia);

  useEffect(() => {
    if (!enabled) {
      tailRef.current = 0;
      headRef.current = 0;
      paintRef.current = null;
      phaseRef.current = "idle";
      startAtRef.current = 0;
      drainAtRef.current = 0;
      dutyOnAtRef.current = 0;
      pulseCapRef.current = 1;
      setTail(0);
      setHead(0);
      setPaintMedia(null);
      return;
    }

    let frame = 0;
    let lastTime = 0;

    const tick = (now: number) => {
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const target = targetRef.current;
      const prevTarget = prevTargetRef.current;
      prevTargetRef.current = target;
      if (target) lastDutyRef.current = target;

      const defaultSpeed =
        target === "air" || paintRef.current === "air" ? 2.4 : 1.15;
      const speed = speedRef.current ?? defaultSpeed;
      let phase = phaseRef.current;
      const hasSlug = headRef.current - tailRef.current > 0.01;
      const paint = paintRef.current;
      const flush = flushRef.current;

      if (target && !prevTarget) {
        dutyOnAtRef.current = now;
        // Don't clobber a queued pulse volume while still idle/waiting to start.
        if (
          !(
            flush &&
            phase === "idle" &&
            startAtRef.current > 0 &&
            pulseCapRef.current > 0.01 &&
            pulseCapRef.current < 0.995
          )
        ) {
          // Sustained duty (or empty) — fill the whole edge once advance begins.
          if (phase === "idle" || phase === "flush" || phase === "retreat") {
            // flush/retreat finish first; cap applies when the next advance starts.
            if (phase === "idle" && !startAtRef.current) pulseCapRef.current = 1;
          } else {
            pulseCapRef.current = 1;
          }
        }
      }

      if (!target && prevTarget) {
        const onMs = dutyOnAtRef.current ? now - dutyOnAtRef.current : 0;
        if (retainRef.current && hasSlug) {
          // Jacket fluid stays in the bore; only circulation stops.
          phase = "steady";
          tailRef.current = 0;
          headRef.current = Math.max(headRef.current, 0.995);
          drainAtRef.current = 0;
          startAtRef.current = 0;
        } else if (flush) {
          if (phase === "steady" || headRef.current >= 0.995) {
            pulseCapRef.current = 1;
          } else if (phase === "advance") {
            // Keep the volume already in this edge; then translate it forward.
            pulseCapRef.current = Math.max(headRef.current, 0.02);
            phase = "flush";
            drainAtRef.current = 0;
          } else if (phase === "idle" && startAtRef.current > 0) {
            // Successive quick pulses while waiting for skid lead — accumulate.
            pulseCapRef.current = Math.min(
              1,
              Math.max(pulseCapRef.current, 0.02) + pulseVolume01(onMs)
            );
          } else {
            pulseCapRef.current = pulseVolume01(onMs);
          }
        } else {
          startAtRef.current = 0;
        }
        dutyOnAtRef.current = 0;
      }

      // Species change while filled → drain hold, then flush.
      if (
        target &&
        paint &&
        target !== paint &&
        hasSlug &&
        phase !== "flush" &&
        phase !== "retreat" &&
        phase !== "steady"
      ) {
        phase = "steady";
      }

      if (phase === "idle") {
        const wantStart =
          Boolean(target) ||
          (flush && startAtRef.current > 0 && pulseCapRef.current > 0.01);
        if (target && !startAtRef.current) {
          startAtRef.current = now + Math.max(0, startDelayRef.current);
        }
        // Pulse queued while idle: keep startAt; don't clear when target drops.
        if (
          !target &&
          flush &&
          startAtRef.current > 0 &&
          pulseCapRef.current > 0.01
        ) {
          // keep waiting to deliver the dispensed slug
        } else if (!wantStart) {
          startAtRef.current = 0;
        }
        if (wantStart && startAtRef.current && now >= startAtRef.current) {
          const media = target ?? lastDutyRef.current;
          if (media) {
            paintRef.current = media;
            setPaintMedia(media);
            phase = "advance";
            tailRef.current = 0;
            headRef.current = 0;
            if (target) pulseCapRef.current = 1;
            startAtRef.current = 0;
          } else {
            startAtRef.current = 0;
            pulseCapRef.current = 1;
          }
        }
      }

      switch (phase) {
        case "advance": {
          tailRef.current = 0;
          if (!paintRef.current && target) {
            paintRef.current = target;
            setPaintMedia(target);
          }
          const cap = Math.min(1, Math.max(0.02, pulseCapRef.current));
          if (paintRef.current) {
            headRef.current = Math.min(cap, headRef.current + speed * dt);
            if (headRef.current >= cap - 0.005) {
              headRef.current = cap;
              if (target && cap >= 0.995) {
                phase = "steady";
                pulseCapRef.current = 1;
              } else {
                // Pulse fully entered this edge — send it toward the reactor.
                phase = flush ? "flush" : "retreat";
                drainAtRef.current = 0;
              }
            }
          } else {
            phase = "idle";
          }
          break;
        }
        case "steady": {
          tailRef.current = 0;
          headRef.current = 1;
          pulseCapRef.current = 1;
          // Jacket hot↔cold keeps the bore full — color travels with the HX wave.
          if (
            target &&
            paintRef.current &&
            target !== paintRef.current &&
            mediaFamily(target) === "thermal" &&
            mediaFamily(paintRef.current) === "thermal"
          ) {
            paintRef.current = target;
            setPaintMedia(target);
            drainAtRef.current = 0;
            break;
          }
          // Retain jacket charge while the pump is off.
          if (!target && retainRef.current && paintRef.current) {
            drainAtRef.current = 0;
            break;
          }
          const speciesChange = Boolean(
            paintRef.current && target && target !== paintRef.current
          );
          if (!target || speciesChange) {
            if (!drainAtRef.current) {
              drainAtRef.current = now + drainDelayRef.current;
            }
            if (now >= drainAtRef.current) {
              phase = flush ? "flush" : "retreat";
              drainAtRef.current = 0;
            }
          } else {
            drainAtRef.current = 0;
          }
          break;
        }
        case "flush": {
          // Always finish ejecting into the reactor before a new fill starts so
          // the lid nozzle can catch this bolus; then re-arm skid lead if on.
          const next = flushForward01(
            tailRef.current,
            headRef.current,
            speed * dt
          );
          tailRef.current = next.lo;
          headRef.current = next.hi;
          if (next.empty) {
            paintRef.current = null;
            setPaintMedia(null);
            phase = "idle";
            startAtRef.current = 0;
            drainAtRef.current = 0;
            pulseCapRef.current = 1;
            if (target) {
              startAtRef.current = now + startDelayRef.current;
            }
          }
          break;
        }
        case "retreat": {
          // Non-dose utilities: clear from the inlet while head stays full.
          const frozenHead = Math.min(1, Math.max(headRef.current, 0.01));
          headRef.current = frozenHead;
          tailRef.current = Math.min(frozenHead, tailRef.current + speed * dt);
          if (tailRef.current >= frozenHead - 0.005) {
            tailRef.current = 0;
            headRef.current = 0;
            paintRef.current = null;
            setPaintMedia(null);
            phase = "idle";
            startAtRef.current = 0;
            drainAtRef.current = 0;
            pulseCapRef.current = 1;
            if (target) {
              startAtRef.current = now + startDelayRef.current;
            }
          }
          break;
        }
        default:
          break;
      }

      phaseRef.current = phase;
      setTail(tailRef.current);
      setHead(headRef.current);
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [enabled]);

  return {
    head,
    tail,
    paintMedia,
    flowing: Boolean(dutyMedia && paintMedia && dutyMedia === paintMedia),
  };
}
