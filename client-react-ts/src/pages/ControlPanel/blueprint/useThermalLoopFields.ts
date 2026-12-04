import { useEffect, useRef, useState } from "react";
import {
  createThermalLoopField,
  stepThermalLoopField,
  type ThermalLoopDrive,
  type ThermalLoopField,
} from "../../../lib/thermalLoopColor";

function fieldDelta(a: ThermalLoopField, b: ThermalLoopField): number {
  let max = Math.abs(a.hxOutletC - b.hxOutletC);
  const n = Math.min(a.cells.length, b.cells.length);
  for (let i = 0; i < n; i++) {
    max = Math.max(max, Math.abs(a.cells[i]! - b.cells[i]!));
  }
  return max;
}

/**
 * CFD-style 1-D jacket loop: HX conditions the outlet stream, then convection
 * carries that temperature around the plant while mild diffusion mixes it.
 */
export function useThermalLoopFields(
  drives: Map<string, ThermalLoopDrive>
): Map<string, ThermalLoopField> {
  const [fields, setFields] = useState(() => new Map<string, ThermalLoopField>());
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  const drivesRef = useRef(drives);
  drivesRef.current = drives;

  useEffect(() => {
    const cur = fieldsRef.current;
    let next: Map<string, ThermalLoopField> | null = null;
    for (const [id, drive] of drives) {
      if (cur.has(id)) continue;
      if (!next) next = new Map(cur);
      next.set(
        id,
        createThermalLoopField(drive.vesselTempC ?? drive.setpointC)
      );
    }
    for (const id of [...(next ?? cur).keys()]) {
      if (!drives.has(id)) {
        if (!next) next = new Map(cur);
        next.delete(id);
      }
    }
    if (next) {
      fieldsRef.current = next;
      setFields(next);
    }
  }, [drives]);

  useEffect(() => {
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      if (!last) last = now;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      const driveMap = drivesRef.current;
      const cur = fieldsRef.current;
      if (driveMap.size === 0) {
        frame = requestAnimationFrame(tick);
        return;
      }

      const next = new Map<string, ThermalLoopField>();
      let publish = driveMap.size !== cur.size;
      for (const [id, drive] of driveMap) {
        const prev =
          cur.get(id) ??
          createThermalLoopField(drive.vesselTempC ?? drive.setpointC);
        const stepped = stepThermalLoopField(prev, drive, dt);
        next.set(id, stepped);
        if (stepped.circulating || fieldDelta(prev, stepped) > 0.015) {
          publish = true;
        }
      }
      fieldsRef.current = next;
      if (publish) setFields(next);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return fields;
}
