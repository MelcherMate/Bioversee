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
 * Heat exchanger supply outlet / return inlet: the outer faces of its bolted
 * flanges, relative to center (before flip/rotation). Default orientation is
 * left out (-62) -> vessel left jacket_in, and right in (+68) <- vessel right
 * jacket_out so under-vessel thermal loops connect without crossing pipes.
 */
export const HEAT_EXCHANGER_OUTLET_DX = -62;
export const HEAT_EXCHANGER_INLET_DX = 68;
/** X offset of the dose skid ferrule tip relative to center (before flip/rotation). */
export const DOSE_OUTLET_DX = 65;
/**
 * X offset of the air compressor's discharge collar face relative to center
 * (before rotation). The plant air pipe joins the collar directly; the
 * compressor has no pipe stub of its own.
 */
export const AIR_COMPRESSOR_OUTLET_DX = 60;

/**
 * X offset (centered coords) of the water source's outer bolted flange face —
 * plant pipe joins directly into the bolted flange (no mid-air stick-out stub).
 */
export const WATER_SOURCE_OUTLET_DX = 56;
/** Internal reservoir-to-flange water throat (centered coords: 26 → 56). */
export const WATER_SOURCE_STUB_X = 26;
export const WATER_SOURCE_STUB_LEN =
  WATER_SOURCE_OUTLET_DX - WATER_SOURCE_STUB_X;

/**
 * Geometry of the water sink's bolted inlet flange, 90° gooseneck drain spout,
 * open air-break drop, and conical tundish funnel mouth (centered coords).
 */
export const WATER_SINK_FLANGE_X = -56;
export const WATER_SINK_INLET_DX = WATER_SINK_FLANGE_X;
export const WATER_SINK_BEND_START_X = -18;
export const WATER_SINK_BEND_R = 22;
export const WATER_SINK_SPOUT_X = WATER_SINK_BEND_START_X + WATER_SINK_BEND_R;
export const WATER_SINK_SPOUT_TIP_Y = 22;
export const WATER_SINK_FUNNEL_Y = 38;
export const WATER_SINK_POOL_REACH_Y = 44;

/** Path length (authoring px) from inlet flange throat around the 90° elbow to the spout tip. */
export const WATER_SINK_ELBOW_LEN =
  WATER_SINK_BEND_START_X -
  (WATER_SINK_FLANGE_X + 10) +
  (Math.PI / 2) * WATER_SINK_BEND_R;

/** Path length (authoring px) of the open air-break jet from spout tip into the conical funnel mouth. */
export const WATER_SINK_JET_LEN =
  WATER_SINK_POOL_REACH_Y - (WATER_SINK_SPOUT_TIP_Y - 1);

/** Total water-sink passage length (authoring px) from inlet flange into the funnel mouth. */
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
