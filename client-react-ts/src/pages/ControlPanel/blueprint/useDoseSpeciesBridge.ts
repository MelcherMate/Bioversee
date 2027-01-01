import { useEffect, useRef, useState } from "react";
import type { DoseMode } from "../../../components/Canvas/BioreactorCard";
import { DOSE_FULL_SHUTOFF_MS } from "../../../lib/pipeMedia";

function isDuty(
  mode: DoseMode
): mode is "acid" | "base" | "coagulant" | "polymer" {
  return (
    mode === "acid" ||
    mode === "base" ||
    mode === "coagulant" ||
    mode === "polymer"
  );
}

/**
 * Acid↔base swaps play a full shut-off (idle) then a fresh start for the new
 * reagent, so skid / plant / vessel reuse the staged off→on sequences.
 */
export function useDoseSpeciesBridge(mode: DoseMode): DoseMode {
  const [anim, setAnim] = useState<DoseMode>(mode);
  const animRef = useRef<DoseMode>(mode);
  const pendingRef = useRef<DoseMode | null>(null);

  useEffect(() => {
    const from = animRef.current;
    const speciesSwap = isDuty(from) && isDuty(mode) && from !== mode;

    if (speciesSwap) {
      pendingRef.current = mode;
      animRef.current = "idle";
      setAnim("idle");
      const timer = window.setTimeout(() => {
        const next = pendingRef.current ?? mode;
        pendingRef.current = null;
        animRef.current = next;
        setAnim(next);
      }, DOSE_FULL_SHUTOFF_MS);
      return () => window.clearTimeout(timer);
    }

    // Still draining for a prior swap — retarget the pending restart.
    if (from === "idle" && pendingRef.current && isDuty(mode)) {
      pendingRef.current = mode;
      return;
    }

    // Idle during swap, then operator turns dosing off entirely.
    if (from === "idle" && mode === "idle" && pendingRef.current) {
      pendingRef.current = null;
      return;
    }

    pendingRef.current = null;
    if (animRef.current !== mode) {
      animRef.current = mode;
      setAnim(mode);
    }
  }, [mode]);

  return anim;
}
