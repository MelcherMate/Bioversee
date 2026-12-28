/**
 * Shared geometry of the Edge Controller figure (viewBox 680 × 664).
 *
 * The plant (reactor, water source, sink, their pipes) is drawn in the web
 * app's canvas units and scaled by `S`, so it keeps the canvas proportions.
 * The reactor itself is laid out by the app's own `layoutFromGeometry`, with
 * TEST PLANT 1's configuration. Everything else is in figure units.
 */
import type { BioreactorPiping } from "../../lib/bioreactorGeometry";
import type { ReactorPorts } from "../../lib/reactorPorts";
import { layoutFromGeometry } from "../Canvas/bioreactorLayout";

export const VIEW = { w: 680, h: 664 } as const;

/* Reactor ------------------------------------------------------------------ */

const PIPING: BioreactorPiping = {
  inlet: "straight",
  outlet: "right",
  standard: "DIN",
  inletSize: "DN50",
  outletSize: "DN50",
};
const PORTS: ReactorPorts = {
  count: 6,
  slots: ["pressure", "turbidity", "temperature", "ph", "temperature", "dose"],
};
/** TEST PLANT 1's reactor (101-BR-101A), laid out exactly as on the canvas. */
export const RL = layoutFromGeometry(undefined, "capsule", PIPING, PORTS);
/** Lid ports that carry a sensor (the dosing port is not used here). */
export const SENSOR_PORTS = RL.lidPorts.filter(
  (p) => p.item != null && p.item !== "dose",
);
/** Water level of the test plant reactor. */
export const LEVEL = 0.62;

/** Canvas px → figure units for the plant drawing. */
export const S = 0.3;
const CX = (RL.vessel.left + RL.vessel.right) / 2;
const VT = RL.vessel.top;
/** Figure position of the vessel's top centre. */
const OX = 158;
const OY = 352.3;
export const PLANT_TRANSFORM = `translate(${OX} ${OY}) scale(${S}) translate(${-CX} ${-VT})`;
export const toFig = (x: number, y: number): [number, number] => [
  OX + S * (x - CX),
  OY + S * (y - VT),
];
export const VESSEL_CX = CX;

/** Plant layout in canvas units: floor, water source, sink, legs. */
const OUT = RL.outflow.points.map((p) => ({
  x: RL.outflow.svgLeft + p.x,
  y: RL.outflow.svgTop + p.y,
}));
/** The sink glyph's inlet flange sits this high above its floor flange. */
const SINK_BASE = 74;
export const PLANT = {
  floor: OUT[OUT.length - 1].y + SINK_BASE,
  outflow: OUT,
  sink: { x: 700, y: OUT[OUT.length - 1].y },
  source: { x: -150, y: OUT[OUT.length - 1].y + SINK_BASE - 65 },
  feedRiserX: -40,
  feedY: -300,
} as const;
export const FLOOR_Y = toFig(0, PLANT.floor)[1];

/** Motor drive origin (shaft centre on the outer lid) and its terminal gland. */
export const MOTOR = { x: CX, y: VT } as const;
export const MOTOR_GLAND = toFig(CX - 25.5, VT - 71.5);

/* Website window --------------------------------------------------------------- */

export const WEB = { x: 10, y: 10, w: 386, h: 278, chrome: 22 } as const;

/* Cloud and control cabinet ------------------------------------------------ */

export const CLOUD = { cx: 530, cy: 140 } as const;

/**
 * The cabinet is drawn in its own coordinates (floor at 566) and moved down
 * by CAB_DY so it stands on the figure's floor.
 */
export const CAB_FLOOR = 566;
export const CAB_DY = Math.round(FLOOR_Y - CAB_FLOOR);
export const CAB = { x: 408, y: 205, w: 184, h: 335, rim: 7 } as const;
export const CAVITY = {
  x: CAB.x + CAB.rim,
  y: CAB.y + CAB.rim,
  w: CAB.w - 2 * CAB.rim,
  h: CAB.h - 2 * CAB.rim,
} as const;
export const PLATE = {
  x: CAVITY.x + 4,
  y: CAVITY.y + 4,
  w: CAVITY.w - 8,
  h: CAVITY.h - 12,
} as const;
export const DOOR = { width: 60, flare: 9 } as const;
export const PLINTH = { y: CAB.y + CAB.h, h: CAB_FLOOR - (CAB.y + CAB.h) } as const;

/** DIN rail 1: the edge controller. Modules span `top`…`top + h`. */
export const RAIL1 = { y: 263, top: 237, h: 52 } as const;
export const AIO1 = { x: 430, w: 22 } as const;
export const DIO = { x: 453, w: 22 } as const;
export const AIO2 = { x: 476, w: 22 } as const;
export const CONNECT = { x: 499, w: 44 } as const;
export const PSU = { x: 528, w: 30 } as const;
/** Antenna on the roof, straight above the controller's antenna socket. */
export const ANTENNA_X = CONNECT.x + 38;

/* Field cables ------------------------------------------------------------------ */

export type CableKind = "motor" | "sensor";
export type FieldCable = {
  id: string;
  kind: CableKind;
  /** Device end → module end. */
  d: string;
};

/** Lane spacing in the bundle, its height at the reactor and at the cabinet. */
const LANE = 2.2;
const LANE_Y0 = 308;
const LANE_Y1 = CAB_DY + 291;
const BUNDLE_X0 = 220;
const WALL_OUT = CAB.x - 12;
/** Module plug bottoms (cabinet coordinates). */
const PLUG_Y = CAB_DY + RAIL1.top + 46;

function laneTail(lane: number, plugX: number) {
  const y0 = LANE_Y0 + lane * LANE;
  const y1 = LANE_Y1 + lane * LANE;
  return [
    `H ${BUNDLE_X0}`,
    `C 290 ${y0}, 330 ${y1}, ${WALL_OUT} ${y1}`,
    `H ${plugX - 1.6}`,
    `Q ${plugX} ${y1} ${plugX} ${y1 - 1.6}`,
    `V ${PLUG_Y}`,
  ].join(" ");
}

/** Sensor head's cable socket (top of the side boss), in figure units. */
function socketOf(port: (typeof SENSOR_PORTS)[number]) {
  const headTop = port.flangeTopY - 40;
  return toFig(port.x + 17, headTop + 7);
}

/** Module plug x for each cable, in bundle order (top lane first). */
const PLUG_X = { pt: 437, ntu: 445, motor: 464, tt1: 483, ph: 487, tt2: 491 };

function sensorCable(id: string, port: (typeof SENSOR_PORTS)[number], lane: number, plugX: number): FieldCable {
  const [sx, sy] = socketOf(port);
  const y = LANE_Y0 + lane * LANE;
  return {
    id,
    kind: "sensor",
    d: `M ${sx} ${sy} V ${y + 1.4} Q ${sx} ${y} ${sx + 1.4} ${y} ${laneTail(lane, plugX)}`,
  };
}

function motorCable(lane: number, plugX: number): FieldCable {
  const [gx, gy] = MOTOR_GLAND;
  const rx = gx - 2.85;
  const y = LANE_Y0 + lane * LANE;
  return {
    id: "motor",
    kind: "motor",
    d: [
      `M ${gx} ${gy} V ${gy + 0.6}`,
      `Q ${gx} ${gy + 2.4} ${gx - 1.4} ${gy + 2.4}`,
      `Q ${rx} ${gy + 2.4} ${rx} ${gy + 0.6}`,
      `V ${y + 1.4} Q ${rx} ${y} ${rx + 1.4} ${y}`,
      laneTail(lane, plugX),
    ].join(" "),
  };
}

const [PT, NTU, TT1, PH, TT2] = SENSOR_PORTS;
/** The six field cables, top lane first: no two of them cross. */
export const CABLES: FieldCable[] = [
  sensorCable("pt", PT, 0, PLUG_X.pt),
  sensorCable("ntu", NTU, 1, PLUG_X.ntu),
  motorCable(2, PLUG_X.motor),
  sensorCable("tt1", TT1, 3, PLUG_X.tt1),
  sensorCable("ph", PH, 4, PLUG_X.ph),
  sensorCable("tt2", TT2, 5, PLUG_X.tt2),
];
/** Where the cables pass the cabinet wall (cable entry frame), figure units. */
export const ENTRY = { x: CAB.x, y: LANE_Y1 - 2.4, h: 5 * LANE + 4.8 } as const;
/** Cable ties along the bundle, as curve parameters. */
export const TIES = [0.18, 0.5, 0.82];
export function bundlePoint(lane: number, t: number): [number, number] {
  const y0 = LANE_Y0 + lane * LANE;
  const y1 = LANE_Y1 + lane * LANE;
  const p = [
    [BUNDLE_X0, y0],
    [290, y0],
    [330, y1],
    [WALL_OUT, y1],
  ];
  const u = 1 - t;
  const b = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [
    b[0] * p[0][0] + b[1] * p[1][0] + b[2] * p[2][0] + b[3] * p[3][0],
    b[0] * p[0][1] + b[1] * p[1][1] + b[2] * p[2][1] + b[3] * p[3][1],
  ];
}

/* Network routes the packets travel ---------------------------------------- */

/** Website → padlock in the cloud. */
export const ROUTE_WEB = `M${WEB.x + WEB.w} 112 C 440 112, 470 146, ${CLOUD.cx} ${CLOUD.cy + 4}`;
/** Padlock → antenna tip. */
export const ROUTE_AIR = `M${CLOUD.cx} ${CLOUD.cy + 4} C ${CLOUD.cx} ${CLOUD.cy + 44}, ${ANTENNA_X} ${CLOUD.cy + 50}, ${ANTENNA_X} ${CAB_DY + 152}`;
/** Antenna tip → down the whip and the coax → controller's antenna socket. */
export const ROUTE_COAX = `M${ANTENNA_X} ${CAB_DY + 152} V ${CAB_DY + RAIL1.top + 4}`;

/* Plant pipes (canvas units) ------------------------------------------------ */

type Pt = { x: number; y: number };
const ELBOW_R = 26;
const COLLAR = { thick: 4, overhang: 2.4 };

/**
 * Orthogonal polyline → swept elbows, with weld collars at each bend
 * (the canvas's `buildVesselSweptPath`).
 */
export function sweptPath(pts: Pt[]) {
  const parts = [`M ${pts[0].x} ${pts[0].y}`];
  const collars: { x: number; y: number; w: number; h: number }[] = [];
  const collarAt = (at: Pt, dir: Pt, od: number) => {
    const half = od / 2 + COLLAR.overhang;
    return Math.abs(dir.x) > Math.abs(dir.y)
      ? { x: at.x - COLLAR.thick / 2, y: at.y - half, w: COLLAR.thick, h: half * 2 }
      : { x: at.x - half, y: at.y - COLLAR.thick / 2, w: half * 2, h: COLLAR.thick };
  };
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const c = pts[i];
    const b = pts[i + 1];
    const lenIn = Math.hypot(c.x - a.x, c.y - a.y);
    const lenOut = Math.hypot(b.x - c.x, b.y - c.y);
    const dIn = { x: (c.x - a.x) / lenIn, y: (c.y - a.y) / lenIn };
    const dOut = { x: (b.x - c.x) / lenOut, y: (b.y - c.y) / lenOut };
    const cross = dIn.x * dOut.y - dIn.y * dOut.x;
    const r = Math.min(ELBOW_R, lenIn * 0.44, lenOut * 0.44);
    const t1 = { x: c.x - dIn.x * r, y: c.y - dIn.y * r };
    const t2 = { x: c.x + dOut.x * r, y: c.y + dOut.y * r };
    parts.push(`L ${t1.x} ${t1.y}`, `A ${r} ${r} 0 0 ${cross > 0 ? 1 : 0} ${t2.x} ${t2.y}`);
    collars.push(collarAt(t1, dIn, 30), collarAt(t2, dOut, 30));
  }
  const end = pts[pts.length - 1];
  parts.push(`L ${end.x} ${end.y}`);
  return { d: parts.join(" "), collars };
}

/** Feed line: water source flange → riser → over the lid → into the fill nozzle. */
export const FEED = sweptPath([
  { x: PLANT.source.x + 56, y: PLANT.source.y },
  { x: PLANT.feedRiserX, y: PLANT.source.y },
  { x: PLANT.feedRiserX, y: PLANT.feedY },
  { x: RL.fillInlet.centerX, y: PLANT.feedY },
  { x: RL.fillInlet.centerX, y: RL.fillInlet.tipY },
]);
/** Outflow: bottom nozzle → down → to the sink's inlet flange. */
export const OUTFLOW = sweptPath([
  OUT[0],
  OUT[1],
  { x: PLANT.sink.x - 56, y: PLANT.sink.y },
]);

/* Reactor animation geometry (canvas units) -------------------------------- */

/** Impeller disc centres (the canvas rotor SVG fitted into each stage box). */
export const IMPELLER_Y = [
  RL.agitator.top + RL.agitator.upperTop + RL.agitator.stageHeight / 2,
  RL.agitator.top + RL.agitator.lowerTop + RL.agitator.stageHeight / 2,
];
/** Turn offset of each impeller, so the two never line up. */
export const IMPELLER_PHASE = [0, Math.PI / 6];
const ROTOR_K = RL.agitator.stageWidth / 200;
export const ROTOR = {
  k: ROTOR_K,
  blades: 6,
  inner: 24 * ROTOR_K,
  outer: 82 * ROTOR_K,
  minW: 8 * ROTOR_K,
  h: 50 * ROTOR_K,
} as const;

/**
 * Side view of the Rushton turbine turned to `angle` (the canvas's
 * `layoutImpellerBlades`): x span and depth of each blade, back to front.
 */
export function rushtonBlades(angle: number) {
  const out: { x: number; width: number; depth: number }[] = [];
  for (let i = 0; i < ROTOR.blades; i++) {
    const a = angle + (i * Math.PI * 2) / ROTOR.blades;
    const cos = Math.cos(a);
    const width = Math.max(ROTOR.minW, Math.abs(cos) * (ROTOR.outer - ROTOR.inner));
    const mid = CX + cos * ((ROTOR.inner + ROTOR.outer) / 2);
    out.push({ x: mid - width / 2, width, depth: Math.sin(a) });
  }
  return out.sort((a, b) => a.depth - b.depth);
}

const WATER_TOP = RL.waterClip.top + RL.waterClip.height * (1 - LEVEL);
/** Water surface from wall to wall; `dip` canvas px deeper at the shaft while stirring. */
export function waterSurfacePath(dip: number, wave: number, phase: number) {
  const x0 = RL.waterClip.left - 4;
  const x1 = RL.waterClip.left + RL.waterClip.width + 4;
  const n = 20;
  const out: string[] = [];
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const u = (x - CX) / (RL.waterClip.width / 2);
    const y = WATER_TOP + dip * (1 - u * u) - dip / 3 + wave * Math.sin(phase + i * 0.9);
    out.push(`${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(2)}`);
  }
  return out.join(" ");
}
export const WATER_BOTTOM = RL.waterClip.top + RL.waterClip.height + 4;
export const WATER_LEFT = RL.waterClip.left - 4;

/* Website content ------------------------------------------------------------ */

/** The bioreactor page: controls box (drawn in its own px), live reactor, charts. */
const PANEL_K = 116 / 302;
export const PANEL = {
  k: PANEL_K,
  x: 15,
  y: 54,
  transform: `translate(15 54) scale(${PANEL_K})`,
  center: { x: 132, w: 137 },
  charts: { x: 270, y: 54, w: 121, h: 228 },
} as const;
/** The mixer knob in the controls box (panel px) and in figure units. */
export const MIXER = {
  cx: 92,
  cy: 389,
  maxRpm: 300,
  fig: [PANEL.x + 92 * PANEL_K, PANEL.y + 389 * PANEL_K] as const,
  needle: 13.7 * PANEL_K,
} as const;
/** The reactor in the middle of the page: same drawing, smaller. */
export const TWIN_TRANSFORM = `translate(201 104) scale(0.17) translate(${-CX} ${-VT})`;

export type ChartSpec = {
  id: "temp" | "ph" | "pres";
  box: { x0: number; x1: number; y: number; mid: number };
  grid: number[];
  /** Setpoint line (figure y), when the chart has one. */
  sp: number | null;
  base: number;
  /** Value at the top and bottom grid line. */
  range: [number, number];
  format: (v: number) => string;
  /** k-th reading of this sensor. */
  valueAt: (k: number) => number;
};

function chart(
  index: number,
  spec: Omit<ChartSpec, "box" | "grid" | "sp"> & { sp: number | null },
): ChartSpec {
  const y = 62 + index * 74;
  const grid = [y + 14, y + 30, y + 46];
  const [hi, lo] = spec.range;
  const toY = (v: number) => grid[2] - ((v - lo) / (hi - lo)) * (grid[2] - grid[0]);
  return {
    ...spec,
    box: { x0: 282, x1: 386, y, mid: grid[1] },
    grid,
    sp: spec.sp == null ? null : toY(spec.sp),
  };
}
export const CHARTS: ChartSpec[] = [
  chart(0, {
    id: "temp",
    base: 31.2,
    range: [34, 12],
    sp: 15,
    format: (v) => v.toFixed(2),
    valueAt: (k) => 31.2 + 0.32 * Math.sin(k * 0.8) + 0.12 * Math.sin(k * 2.3),
  }),
  chart(1, {
    id: "ph",
    base: 6.9,
    range: [7.4, 3.4],
    sp: 4,
    format: (v) => v.toFixed(2),
    valueAt: (k) => 6.9 + 0.05 * Math.sin(k * 0.7) + 0.02 * Math.sin(k * 1.9),
  }),
  chart(2, {
    id: "pres",
    base: 1.02,
    range: [1.1, 0.9],
    sp: null,
    format: (v) => v.toFixed(3),
    valueAt: (k) => 1.02 + 0.012 * Math.sin(k * 0.9) + 0.005 * Math.sin(k * 2.1),
  }),
];
export const CHART_POINTS = 12;
/** Trace path of a chart after `k` readings. */
export function chartTrace(spec: ChartSpec, k: number) {
  const [hi, lo] = spec.range;
  const { grid } = spec;
  const toY = (v: number) => grid[2] - ((v - lo) / (hi - lo)) * (grid[2] - grid[0]);
  const x0 = spec.box.x0 + 8;
  const x1 = spec.box.x1;
  const pts: [number, number][] = [];
  for (let i = 0; i < CHART_POINTS; i++) {
    const v = spec.valueAt(k - (CHART_POINTS - 1) + i);
    pts.push([x0 + (i / (CHART_POINTS - 1)) * (x1 - x0), toY(v)]);
  }
  return {
    d: pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" "),
    end: pts[CHART_POINTS - 1],
    value: spec.valueAt(k),
  };
}
