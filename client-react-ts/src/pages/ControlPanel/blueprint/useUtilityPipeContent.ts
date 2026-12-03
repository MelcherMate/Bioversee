import { useEffect, useRef, useState } from "react";
import type { PipeMedia } from "../../../lib/pipeMedia";

export type UtilityPipeContent = {
  head: number;
  tail: number;
  /** Color to paint while the slug is present (kept through drain-off). */
  paintMedia: PipeMedia | null;
  flowing: boolean;
};

/** Duty utility media — excludes idle so empty pipes stay unpainted. */
export function isDutyUtilityMedia(media: PipeMedia): boolean {
  return (
    media === "air" ||
    media === "thermal_hot" ||
    media === "thermal_cold" ||
    media === "dose_acid" ||
    media === "dose_base"
  );
}

/**
 * Vessel-style pipe slug for jacket / dose / air plant runs:
 * fill on duty, clear on off, and drain-before-refill when acid↔base or warm↔cold.
 */
export function useUtilityPipeContent(
  dutyMedia: PipeMedia | null,
  enabled: boolean
): UtilityPipeContent {
  const [tail, setTail] = useState(0);
  const [head, setHead] = useState(() => (enabled && dutyMedia ? 1 : 0));
  const [paintMedia, setPaintMedia] = useState<PipeMedia | null>(() =>
    enabled && dutyMedia ? dutyMedia : null
  );
  const phaseRef = useRef<"idle" | "advance" | "steady" | "retreat">(
    enabled && dutyMedia ? "steady" : "idle"
  );
  const tailRef = useRef(0);
  const headRef = useRef(enabled && dutyMedia ? 1 : 0);
  const paintRef = useRef<PipeMedia | null>(
    enabled && dutyMedia ? dutyMedia : null
  );
  const targetRef = useRef<PipeMedia | null>(dutyMedia);
  targetRef.current = dutyMedia;

  useEffect(() => {
    if (!enabled) {
      tailRef.current = 0;
      headRef.current = 0;
      paintRef.current = null;
      phaseRef.current = "idle";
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
      const speed =
        target === "air" || paintRef.current === "air" ? 2.4 : 1.15;
      let phase = phaseRef.current;
      const hasSlug = headRef.current - tailRef.current > 0.01;
      const paint = paintRef.current;

      // Species / duty change while full → drain current fluid first (vessel dose).
      if (
        target &&
        paint &&
        target !== paint &&
        hasSlug &&
        phase !== "retreat"
      ) {
        phase = "retreat";
      }

      if (phase === "idle" && target) {
        paintRef.current = target;
        setPaintMedia(target);
        phase = "advance";
        tailRef.current = 0;
        headRef.current = 0;
      }

      switch (phase) {
        case "advance": {
          tailRef.current = 0;
          if (!paintRef.current && target) {
            paintRef.current = target;
            setPaintMedia(target);
          }
          if (target && paintRef.current === target) {
            headRef.current = Math.min(1, headRef.current + speed * dt);
            if (headRef.current >= 0.995) {
              headRef.current = 1;
              phase = "steady";
            }
          } else {
            phase = "retreat";
          }
          break;
        }
        case "steady": {
          tailRef.current = 0;
          headRef.current = 1;
          if (!target || (paintRef.current && target !== paintRef.current)) {
            phase = "retreat";
          }
          break;
        }
        case "retreat": {
          headRef.current = 1;
          tailRef.current = Math.min(1, tailRef.current + speed * dt);
          if (tailRef.current >= 0.995) {
            tailRef.current = 0;
            headRef.current = 0;
            paintRef.current = null;
            setPaintMedia(null);
            phase = "idle";
            if (target) {
              paintRef.current = target;
              setPaintMedia(target);
              phase = "advance";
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
