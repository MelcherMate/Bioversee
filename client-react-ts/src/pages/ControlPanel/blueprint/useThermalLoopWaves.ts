import { useEffect, useRef, useState } from "react";
import type { JacketMode } from "../../../components/Canvas/BioreactorCard";
import {
  jacketModeToThermalColor,
  lerpHex,
  THERMAL_LOOP_WAVE_SECONDS,
  type ThermalColorWave,
} from "../../../lib/thermalLoopColor";

/**
 * One traveling color front per reactor jacket loop. When duty flips warm↔cold
 * (or first turns on), the new temperature color starts at the HX outlet and
 * advances around the loop with the flow.
 */
export function useThermalLoopWaves(
  reactorJacketModes: Map<string, JacketMode>
): Map<string, ThermalColorWave> {
  const [waves, setWaves] = useState(() => new Map<string, ThermalColorWave>());
  const wavesRef = useRef(waves);
  wavesRef.current = waves;
  const prevModeRef = useRef(new Map<string, JacketMode>());

  useEffect(() => {
    const prev = prevModeRef.current;
    let changed = false;
    const next = new Map(wavesRef.current);

    for (const [reactorId, mode] of reactorJacketModes) {
      const color = jacketModeToThermalColor(mode);
      const was = prev.get(reactorId) ?? "idle";
      prev.set(reactorId, mode);

      if (!color) {
        // Idle: keep the last fluid color frozen in place.
        continue;
      }

      const existing = next.get(reactorId);
      if (!existing) {
        next.set(reactorId, {
          fromColor: color,
          toColor: color,
          front01: 1,
        });
        changed = true;
        continue;
      }

      if (was !== mode) {
        const mid =
          existing.front01 < 1
            ? lerpHex(existing.fromColor, existing.toColor, existing.front01)
            : existing.toColor;
        if (mid.toLowerCase() !== color.toLowerCase()) {
          // New temperature leaves the HX outlet and travels with the flow.
          next.set(reactorId, {
            fromColor: mid,
            toColor: color,
            front01: 0,
          });
          changed = true;
        }
      }
    }

    // Drop waves for reactors that left the map.
    for (const id of [...next.keys()]) {
      if (!reactorJacketModes.has(id)) {
        next.delete(id);
        prev.delete(id);
        changed = true;
      }
    }

    if (changed) {
      wavesRef.current = next;
      setWaves(next);
    }
  }, [reactorJacketModes]);

  useEffect(() => {
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      if (!last) last = now;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      const cur = wavesRef.current;
      let moving = false;
      let next: Map<string, ThermalColorWave> | null = null;
      for (const [id, wave] of cur) {
        if (wave.front01 >= 1) continue;
        moving = true;
        const front01 = Math.min(
          1,
          wave.front01 + dt / THERMAL_LOOP_WAVE_SECONDS
        );
        if (!next) next = new Map(cur);
        next.set(id, { ...wave, front01 });
      }
      if (moving && next) {
        wavesRef.current = next;
        setWaves(next);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return waves;
}
