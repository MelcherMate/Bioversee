import { useEffect, useRef, useState } from "react";
import type { DoseUtilityMode } from "../../../components/process-equipment/ProcessEquipment";
import {
  DOSE_PIPE_SPEED,
  DOSE_SKID_ROTOR_LEN,
  DOSE_SKID_TUBE_LEN,
} from "../../../lib/pipeMedia";

export type DoseSkidSlug = { head: number; tail: number };

export type DosePaintSpecies = "acid" | "base" | "coagulant" | "polymer";

export type DoseSkidSequence = {
  paint: DosePaintSpecies | null;
  tube: DoseSkidSlug;
  rotor: DoseSkidSlug;
  spinning: boolean;
};

const TUBE0 = 0;
const ROTOR0 = DOSE_SKID_TUBE_LEN;
/** Tubes → rotor only; plant pipe joins the ferrule next. */
const SKID_TOTAL = DOSE_SKID_TUBE_LEN + DOSE_SKID_ROTOR_LEN;

function emptySlug(): DoseSkidSlug {
  return { head: 0, tail: 0 };
}

/** Map a continuous [lo, hi] slug onto one skid stage. */
function stageSlug(
  lo: number,
  hi: number,
  start: number,
  len: number
): DoseSkidSlug {
  const a = Math.max(lo, start);
  const b = Math.min(hi, start + len);
  if (b - a < 0.01) return emptySlug();
  return {
    tail: (a - start) / len,
    head: (b - start) / len,
  };
}

function publish(
  lo: number,
  hi: number
): { tube: DoseSkidSlug; rotor: DoseSkidSlug } {
  return {
    tube: stageSlug(lo, hi, TUBE0, DOSE_SKID_TUBE_LEN),
    rotor: stageSlug(lo, hi, ROTOR0, DOSE_SKID_ROTOR_LEN),
  };
}

function flushForward(
  lo: number,
  hi: number,
  step: number
): { lo: number; hi: number; empty: boolean } {
  const slug = Math.max(0, hi - lo);
  let nextHi = Math.min(SKID_TOTAL, hi + step);
  let nextLo: number;
  if (nextHi >= SKID_TOTAL - 0.5) {
    nextHi = SKID_TOTAL;
    nextLo = Math.min(nextHi, lo + step);
  } else {
    nextLo = Math.max(0, nextHi - slug);
  }
  if (nextLo >= SKID_TOTAL - 0.5) {
    return { lo: 0, hi: 0, empty: true };
  }
  return { lo: nextLo, hi: nextHi, empty: false };
}

/**
 * Dose skid liquid along bottles → tubes → rotor.
 * On: slug head grows from the bottles. Off: the dispensed volume flushes
 * forward into the plant pipe at the ferrule instead of vanishing in place.
 */
export function useDoseSkidSequence(mode: DoseUtilityMode): DoseSkidSequence {
  const target: DosePaintSpecies | null =
    mode === "acid" ||
    mode === "base" ||
    mode === "coagulant" ||
    mode === "polymer"
      ? mode
      : null;
  const initialFull = Boolean(target);
  const [tube, setTube] = useState<DoseSkidSlug>(() =>
    initialFull ? { head: 1, tail: 0 } : emptySlug()
  );
  const [rotor, setRotor] = useState<DoseSkidSlug>(() =>
    initialFull ? { head: 1, tail: 0 } : emptySlug()
  );
  const [paint, setPaint] = useState<DosePaintSpecies | null>(target);
  const [spinning, setSpinning] = useState(initialFull);

  const loRef = useRef(0);
  const hiRef = useRef(initialFull ? SKID_TOTAL : 0);
  const paintRef = useRef<DosePaintSpecies | null>(target);
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    let frame = 0;
    let lastTime = 0;

    const write = (lo: number, hi: number) => {
      loRef.current = lo;
      hiRef.current = hi;
      const next = publish(lo, hi);
      setTube(next.tube);
      setRotor(next.rotor);
    };

    const tick = (now: number) => {
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const want = targetRef.current;
      let lo = loRef.current;
      let hi = hiRef.current;
      const step = DOSE_PIPE_SPEED * dt;
      const liquid = hi - lo > 0.5;
      const paintNow = paintRef.current;

      if (want && paintNow && want !== paintNow && liquid) {
        // Finish flushing the old reagent before the new one starts.
        const next = flushForward(lo, hi, step);
        lo = next.lo;
        hi = next.hi;
        if (next.empty) {
          paintRef.current = null;
          setPaint(null);
        }
      } else if (want) {
        if (paintRef.current !== want) {
          paintRef.current = want;
          setPaint(want);
          lo = 0;
          hi = 0;
        } else if (!paintRef.current) {
          paintRef.current = want;
          setPaint(want);
        }
        // New duty while a prior pulse is still ejecting — drop the remnant and
        // refill cleanly so plant lead stays aligned with this skid fill.
        if (lo > 0.5) {
          lo = 0;
          hi = 0;
        }
        lo = 0;
        hi = Math.min(SKID_TOTAL, hi + step);
      } else if (liquid) {
        const next = flushForward(lo, hi, step);
        lo = next.lo;
        hi = next.hi;
        if (next.empty) {
          paintRef.current = null;
          setPaint(null);
        }
      } else if (paintNow) {
        paintRef.current = null;
        setPaint(null);
        lo = 0;
        hi = 0;
      }

      write(lo, hi);
      setSpinning(Boolean(want) || hi - lo > 0.5);
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return { paint, tube, rotor, spinning };
}
