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
/**
 * Heat exchanger return inlet / supply outlet: the outer faces of its bolted
 * flanges, relative to center (before flip/rotation). Plant jacket pipes join
 * here directly — the unit has no pipe stubs of its own.
 */
export const HEAT_EXCHANGER_INLET_DX = -68;
export const HEAT_EXCHANGER_OUTLET_DX = 62;
/** X offset of the dose skid ferrule tip relative to center (before flip/rotation). */
export const DOSE_OUTLET_DX = 65;

/** X offset where the water source's exposed coaxial outlet stub starts (centered coords). */
export const WATER_SOURCE_STUB_X = 58;
/** Exposed water-source outlet stub length in authoring px (58 → +120). */
export const WATER_SOURCE_STUB_LEN = EQUIPMENT_HALF - WATER_SOURCE_STUB_X;

/** Geometry of the water sink's 90° gooseneck drain spout & open air-break drop (centered coords). */
export const WATER_SINK_FLANGE_X = -76;
export const WATER_SINK_BEND_START_X = -6;
export const WATER_SINK_BEND_R = 22;
export const WATER_SINK_SPOUT_X = WATER_SINK_BEND_START_X + WATER_SINK_BEND_R;
export const WATER_SINK_SPOUT_TIP_Y = 25;
export const WATER_SINK_GRATE_Y = 46;
export const WATER_SINK_POOL_REACH_Y = 74;

/** Path length (authoring px) from (-120, 0) around the 90° drain elbow to the spout tip. */
export const WATER_SINK_ELBOW_LEN =
  EQUIPMENT_HALF +
  WATER_SINK_BEND_START_X +
  (Math.PI / 2) * WATER_SINK_BEND_R +
  (WATER_SINK_SPOUT_TIP_Y - WATER_SINK_BEND_R);

/** Path length (authoring px) of the open air-break jet from spout tip into the sump pool. */
export const WATER_SINK_JET_LEN =
  WATER_SINK_POOL_REACH_Y - WATER_SINK_SPOUT_TIP_Y;

/** Total water-sink passage length (authoring px) from inlet port into sump pool. */
export const WATER_SINK_PASSAGE_LEN =
  WATER_SINK_ELBOW_LEN + WATER_SINK_JET_LEN;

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
