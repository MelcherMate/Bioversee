/** Geometry for the process-equipment drawings (drawing units: pipe OD = 20). */

export type Pt = { x: number; y: number };
export type ViewBox = { x: number; y: number; w: number; h: number };

export const VALVE_VIEWBOX: ViewBox = { x: -76, y: -120, w: 152, h: 146 };
export const VALVE_PORTS = { inlet: { x: -72, y: 0 }, outlet: { x: 72, y: 0 } };

export const PUMP_VIEWBOX: ViewBox = { x: -106, y: -98, w: 202, h: 154 };
export const PUMP_PORTS = {
  suction: { x: -104, y: 0 }, // faces left
  dischargeTop: { x: -60, y: -84 }, // faces up   (discharge="top")
  dischargeRight: { x: 94, y: -84 }, // faces right (discharge="right")
};

/** Port position in px relative to the top-left of the rendered <svg>. */
export const portPx = (p: Pt, vb: ViewBox, scale = 0.55) => ({
  x: (p.x - vb.x) * scale,
  y: (p.y - vb.y) * scale,
});
