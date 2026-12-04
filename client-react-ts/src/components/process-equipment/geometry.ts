/**
 * Geometry for inline process-equipment drawings in node authoring coordinates.
 * Equipment boxes are 240 × 240 (center at 120, 120; half-span 120) so at
 * `REACTOR_SCALE = 0.6` each unit renders at 144 × 144 px on the canvas.
 */

export type Pt = { x: number; y: number };
export type ViewBox = { x: number; y: number; w: number; h: number };

export const EQUIPMENT_DRAW_SIZE = 240;
export const EQUIPMENT_HALF = EQUIPMENT_DRAW_SIZE / 2;
/** X offset of the pump's top discharge nozzle relative to center (before flip/rotation). */
export const PUMP_DISCHARGE_DX = -42;
/** X offset of the dose skid ferrule tip relative to center (before flip/rotation). */
export const DOSE_OUTLET_DX = 65;

export const VALVE_VIEWBOX: ViewBox = { x: -120, y: -120, w: 240, h: 240 };
export const VALVE_PORTS = {
  inlet: { x: -EQUIPMENT_HALF, y: 0 },
  outlet: { x: EQUIPMENT_HALF, y: 0 },
};

export const PUMP_VIEWBOX: ViewBox = { x: -120, y: -120, w: 240, h: 240 };
export const PUMP_PORTS = {
  suction: { x: -EQUIPMENT_HALF, y: 0 },
  dischargeTop: { x: PUMP_DISCHARGE_DX, y: -EQUIPMENT_HALF },
  dischargeRight: { x: EQUIPMENT_HALF, y: -EQUIPMENT_HALF + 36 },
};

/** Port position in px relative to the top-left of the rendered <svg>. */
export const portPx = (p: Pt, vb: ViewBox, scale = 0.6) => ({
  x: (p.x - vb.x) * scale,
  y: (p.y - vb.y) * scale,
});
