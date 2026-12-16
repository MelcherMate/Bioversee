/**
 * Isometric 3D-to-2D projection, solid extrusion, 3D routed wires, IKEA motion
 * arrows, and 3D-to-2D circular magnifier callouts for vector PDF manuals.
 *
 * Projection math follows four-tone solid shading with painter's-order extrusions.
 */
import { measureText, type PdfPage } from "./pdfWriter";

export type Pt2 = [number, number];
export type Pt3 = [number, number, number];

export interface IsoCamera {
  origin: Pt2;
  scale: number;
  azimuth?: number;
  elevation?: number;
}

export interface PlanRect {
  x: number;
  y: number;
  w: number;
  d: number;
  r?: number;
}

export type IsoTone =
  | "base"
  | "part"
  | "pcb"
  | "dark"
  | "metal"
  | "active"
  | "blue"
  | "amber"
  | "ghost";

interface TonePalette {
  top: string;
  shades: [string, string, string, string];
  outline: string;
  crease: string;
  outlineW: number;
}

export const TONES: Record<IsoTone, TonePalette> = {
  base: {
    top: "#F4F6F8",
    shades: ["#CFD6DF", "#DAE0E7", "#E4E9EF", "#EDF1F5"],
    outline: "#475569",
    crease: "#94A3B8",
    outlineW: 0.7,
  },
  part: {
    top: "#FFFFFF",
    shades: ["#CBD5E1", "#DCE4EE", "#E8EEF5", "#F1F5F9"],
    outline: "#1D1D1F",
    crease: "#94A3B8",
    outlineW: 0.85,
  },
  pcb: {
    top: "#ECFDF5",
    shades: ["#6EE7B7", "#A7F3D0", "#C6F7E2", "#D1FAE5"],
    outline: "#1D1D1F",
    crease: "#059669",
    outlineW: 0.85,
  },
  dark: {
    top: "#475569",
    shades: ["#0F172A", "#1E293B", "#293548", "#334155"],
    outline: "#0F172A",
    crease: "#64748B",
    outlineW: 0.75,
  },
  metal: {
    top: "#F8FAFC",
    shades: ["#94A3B8", "#B4C0CE", "#CBD5E1", "#E2E8F0"],
    outline: "#334155",
    crease: "#64748B",
    outlineW: 0.75,
  },
  active: {
    top: "#CCFBF1",
    shades: ["#2DD4BF", "#5EEAD4", "#84F2E1", "#A7F8EB"],
    outline: "#0F766E",
    crease: "#0D9488",
    outlineW: 1.1,
  },
  blue: {
    top: "#DBEAFE",
    shades: ["#3B82F6", "#60A5FA", "#93C5FD", "#BFDBFE"],
    outline: "#1E3A8A",
    crease: "#2563EB",
    outlineW: 0.8,
  },
  amber: {
    top: "#FEF3C7",
    shades: ["#D97706", "#F59E0B", "#FBBF24", "#FDE68A"],
    outline: "#78350F",
    crease: "#B45309",
    outlineW: 0.75,
  },
  ghost: {
    top: "#F8FAFC",
    shades: ["#E2E8F0", "#E9EEF4", "#EFF3F8", "#F4F7FA"],
    outline: "#94A3B8",
    crease: "#CBD5E1",
    outlineW: 0.55,
  },
};

const RAD = Math.PI / 180;
const UNIT = Math.sqrt(1.6);

function camParams(cam: IsoCamera) {
  const a = (cam.azimuth ?? 42) * RAD;
  const e = (cam.elevation ?? 30) * RAD;
  return {
    sinA: Math.sin(a),
    cosA: Math.cos(a),
    sinE: Math.sin(e),
    cosE: Math.cos(e),
    k: cam.scale * UNIT,
  };
}

export function iso([x, y, z]: Pt3, cam: IsoCamera): Pt2 {
  const { sinA, cosA, sinE, cosE, k } = camParams(cam);
  return [
    cam.origin[0] + (x * sinA - y * cosA) * k,
    cam.origin[1] + ((x * cosA + y * sinA) * sinE - z * cosE) * k,
  ];
}

export function depthOf([x, y, z]: Pt3, cam: IsoCamera): number {
  const { sinA, cosA, sinE, cosE } = camParams(cam);
  return (x * cosA + y * sinA) * cosE + z * sinE;
}

/**
 * Auto-fits a full 3D axis-aligned bounding box `[x0..x1] × [y0..y1] × [z0..z1]`
 * (sampling all 8 corners!) inside a 2D target rectangle `box`.
 */
export function fitIsoBounds(
  bounds: { x: [number, number]; y: [number, number]; z: [number, number] },
  box: { x: number; y: number; w: number; h: number },
  opts: { azimuth?: number; elevation?: number; pad?: number } = {}
): IsoCamera {
  const [x0, x1] = bounds.x;
  const [y0, y1] = bounds.y;
  const [z0, z1] = bounds.z;
  return fitIsoCamera(
    [
      [x0, y0, z0],
      [x1, y0, z0],
      [x0, y1, z0],
      [x1, y1, z0],
      [x0, y0, z1],
      [x1, y0, z1],
      [x0, y1, z1],
      [x1, y1, z1],
    ],
    box,
    opts
  );
}

/** Auto-fits a set of 3D bounding points inside a 2D box `[bx, by, bw, bh]`. */
export function fitIsoCamera(
  points: readonly Pt3[],
  box: { x: number; y: number; w: number; h: number },
  opts: { azimuth?: number; elevation?: number; pad?: number } = {}
): IsoCamera {
  const azimuth = opts.azimuth ?? 42;
  const elevation = opts.elevation ?? 30;
  const pad = opts.pad ?? 10;
  const probe: IsoCamera = { origin: [0, 0], scale: 1, azimuth, elevation };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    const [px, py] = iso(pt, probe);
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const availW = Math.max(10, box.w - pad * 2);
  const availH = Math.max(10, box.h - pad * 2);
  const scale = Math.min(availW / spanX, availH / spanY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return {
    origin: [box.x + box.w / 2 - cx * scale, box.y + box.h / 2 - cy * scale],
    scale,
    azimuth,
    elevation,
  };
}

function signedArea(pts: readonly Pt2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[(i + 1) % pts.length]!;
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

export function roundedRing(plan: PlanRect, steps = 5): Pt2[] {
  const r = Math.max(0, Math.min(plan.r ?? 0, plan.w / 2, plan.d / 2));
  if (r <= 0.01) {
    return [
      [plan.x, plan.y],
      [plan.x + plan.w, plan.y],
      [plan.x + plan.w, plan.y + plan.d],
      [plan.x, plan.y + plan.d],
    ];
  }
  const corners: [number, number, number][] = [
    [plan.x + plan.w - r, plan.y + r, -90],
    [plan.x + plan.w - r, plan.y + plan.d - r, 0],
    [plan.x + r, plan.y + plan.d - r, 90],
    [plan.x + r, plan.y + r, 180],
  ];
  const out: Pt2[] = [];
  for (const [cx, cy, start] of corners) {
    for (let s = 0; s <= steps; s++) {
      const ang = (start + (90 * s) / steps) * RAD;
      out.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
    }
  }
  return out;
}

export function circleRing(cx: number, cy: number, r: number, steps = 24): Pt2[] {
  return Array.from({ length: steps }, (_, i) => {
    const ang = (i / steps) * Math.PI * 2;
    return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)] as Pt2;
  });
}

function runsOf(flags: readonly boolean[], want: boolean): number[][] {
  const n = flags.length;
  const start = flags.findIndex((f, i) => f !== flags[(i + n - 1) % n]);
  if (start < 0) {
    return flags[0] === want ? [Array.from({ length: n + 1 }, (_, i) => i % n)] : [];
  }
  const runs: number[][] = [];
  let cur: number[] | null = null;
  for (let s = 0; s < n; s++) {
    const idx = (start + s) % n;
    if (flags[idx] === want) {
      if (!cur) cur = [idx];
      cur.push((idx + 1) % n);
    } else if (cur) {
      runs.push(cur);
      cur = null;
    }
  }
  if (cur) runs.push(cur);
  return runs;
}

/**
 * Extrudes any 2D floor ring `[x, y][]` from `z` to `z + h` and paints it
 * onto `page` with 4-tone directional shading, inner creases, and silhouette outline.
 */
export function drawExtrudedRing(
  page: PdfPage,
  cam: IsoCamera,
  ring: readonly Pt2[],
  z: number,
  h: number,
  tone: IsoTone = "part",
  opts: { shadow?: boolean; dashed?: boolean } = {}
): void {
  const n = ring.length;
  if (n < 3) return;
  const pal = TONES[tone];
  const { sinA, cosA } = camParams(cam);
  const vx = cosA;
  const vy = sinA;
  const counter = signedArea(ring) > 0;

  if (opts.shadow) {
    const shadowPts = ring.map(([x, y]) => iso([x + 1.4, y + 1.4, z], cam));
    page.polygon(shadowPts, { fill: "#E2E8F0" });
  }

  const normals: Pt2[] = ring.map(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % n]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    return counter ? [dy / len, -dx / len] : [-dy / len, dx / len];
  });

  const facing = normals.map(([nx, ny]) => nx * vx + ny * vy > 1e-6);
  const top = ring.map(([x, y]) => iso([x, y, z + h], cam));
  const bot = ring.map(([x, y]) => iso([x, y, z], cam));

  // 1. Side walls shaded by light direction [-sinA, cosA]
  if (h > 0) {
    const lx = -sinA;
    const ly = cosA;
    for (let i = 0; i < n; i++) {
      if (!facing[i]) continue;
      const next = (i + 1) % n;
      const [nx, ny] = normals[i]!;
      const lit = (nx * lx + ny * ly + 1) / 2;
      const bucket = Math.min(3, Math.max(0, Math.floor(lit * 4))) as 0 | 1 | 2 | 3;
      const quad: Pt2[] = [top[i]!, top[next]!, bot[next]!, bot[i]!];
      // Slight stroke in same shade prevents sub-pixel PDF viewer seams between facets
      page.polygon(quad, {
        fill: pal.shades[bucket],
        stroke: pal.shades[bucket],
        lineWidth: 0.25,
      });
    }
  }

  // 2. Top face
  page.polygon(top, { fill: pal.top });

  // 3. Front top-edge crease
  const dash = opts.dashed ? [2.5, 2] : undefined;
  for (const run of runsOf(facing, true)) {
    page.polyline(
      run.map((idx) => top[idx]!),
      { stroke: pal.crease, lineWidth: 0.42, dash }
    );
  }

  // 4. Outer silhouette outline (back top edges + front bottom edges + horizon verticals)
  for (const run of runsOf(facing, false)) {
    page.polyline(
      run.map((idx) => top[idx]!),
      { stroke: pal.outline, lineWidth: pal.outlineW, dash }
    );
  }
  if (h > 0) {
    for (const run of runsOf(facing, true)) {
      page.polyline(
        run.map((idx) => bot[idx]!),
        { stroke: pal.outline, lineWidth: pal.outlineW, dash }
      );
    }
    for (let i = 0; i < n; i++) {
      if (facing[(i + n - 1) % n] !== facing[i]) {
        page.line(top[i]![0], top[i]![1], bot[i]![0], bot[i]![1], {
          stroke: pal.outline,
          lineWidth: pal.outlineW,
          dash,
        });
      }
    }
  }
}

export function drawSlab(
  page: PdfPage,
  cam: IsoCamera,
  plan: PlanRect,
  z: number,
  h: number,
  tone: IsoTone = "part",
  opts: { shadow?: boolean; dashed?: boolean; steps?: number } = {}
): void {
  drawExtrudedRing(page, cam, roundedRing(plan, opts.steps ?? 5), z, h, tone, opts);
}

export function drawCylinder(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  r: number,
  z: number,
  h: number,
  tone: IsoTone = "metal",
  steps = 22
): void {
  drawExtrudedRing(page, cam, circleRing(cx, cy, r, steps), z, h, tone);
}

/** Draws a line or polygon lying flat on a constant-Z plane. */
export function drawOnZ(
  page: PdfPage,
  cam: IsoCamera,
  pts: readonly Pt2[],
  z: number,
  style: { stroke?: string; fill?: string; lineWidth?: number; closed?: boolean; dash?: number[] }
): void {
  const mapped = pts.map(([x, y]) => iso([x, y, z], cam));
  page.polyline(
    mapped,
    {
      stroke: style.stroke,
      fill: style.fill,
      lineWidth: style.lineWidth ?? 0.5,
      dash: style.dash,
    },
    Boolean(style.closed)
  );
}

/**
 * Draws an upright multi-row pin header (e.g. Raspberry Pi 2x20 GPIO or 1x6 breakout).
 */
export function drawPinHeader3d(
  page: PdfPage,
  cam: IsoCamera,
  opts: {
    x: number;
    y: number;
    z: number;
    cols: number; // along X
    rows: number; // along Y
    pitch?: number;
    pinH?: number;
    activePins?: ReadonlySet<string>; // "col,row" 0-based
    pin1Square?: boolean;
  }
): void {
  const pitch = opts.pitch ?? 2.4;
  const pinH = opts.pinH ?? 4.2;
  const shroudH = 1.8;
  const w = opts.cols * pitch + 0.8;
  const d = opts.rows * pitch + 0.8;

  // Black plastic header shroud
  drawSlab(page, cam, { x: opts.x, y: opts.y, w, d, r: 0.4 }, opts.z, shroudH, "dark");

  // Collect pins sorted back-to-front by camera depth
  const pins: { cx: number; cy: number; key: string; depth: number; first: boolean }[] = [];
  for (let r = 0; r < opts.rows; r++) {
    for (let c = 0; c < opts.cols; c++) {
      const cx = opts.x + 0.4 + (c + 0.5) * pitch;
      const cy = opts.y + 0.4 + (r + 0.5) * pitch;
      pins.push({
        cx,
        cy,
        key: `${c},${r}`,
        depth: depthOf([cx, cy, opts.z + shroudH], cam),
        first: c === 0 && r === opts.rows - 1,
      });
    }
  }
  pins.sort((a, b) => a.depth - b.depth);

  for (const p of pins) {
    const isAct = opts.activePins?.has(p.key);
    if (opts.pin1Square && p.first) {
      drawOnZ(
        page,
        cam,
        [
          [p.cx - pitch * 0.44, p.cy - pitch * 0.44],
          [p.cx + pitch * 0.44, p.cy - pitch * 0.44],
          [p.cx + pitch * 0.44, p.cy + pitch * 0.44],
          [p.cx - pitch * 0.44, p.cy + pitch * 0.44],
        ],
        opts.z + shroudH + 0.05,
        { fill: "#F59E0B", stroke: "#78350F", lineWidth: 0.35, closed: true }
      );
    }
    const pr = isAct ? 0.56 : 0.42;
    drawSlab(
      page,
      cam,
      { x: p.cx - pr, y: p.cy - pr, w: pr * 2, d: pr * 2, r: 0.1 },
      opts.z + shroudH,
      isAct ? pinH + 0.9 : pinH,
      isAct ? "active" : "amber",
      { steps: 1 }
    );
  }
}

/**
 * Draws an industrial screw terminal block with top slotted screws and front wire mouths.
 */
export function drawScrewTerminalBlock3d(
  page: PdfPage,
  cam: IsoCamera,
  opts: {
    x: number;
    y: number;
    z: number;
    poles: number;
    along: "x" | "y";
    pitch?: number;
    depth?: number;
    height?: number;
    tone?: IsoTone;
    activePoles?: ReadonlySet<number>;
  }
): void {
  const pitch = opts.pitch ?? 3.6;
  const depth = opts.depth ?? 5.2;
  const h = opts.height ?? 5.6;
  const span = opts.poles * pitch + 1.0;
  const w = opts.along === "x" ? span : depth;
  const d = opts.along === "x" ? depth : span;
  drawSlab(page, cam, { x: opts.x, y: opts.y, w, d, r: 0.5 }, opts.z, h, opts.tone ?? "blue");

  for (let i = 0; i < opts.poles; i++) {
    const cx =
      opts.along === "x" ? opts.x + 0.5 + (i + 0.5) * pitch : opts.x + depth / 2;
    const cy =
      opts.along === "y" ? opts.y + 0.5 + (i + 0.5) * pitch : opts.y + depth / 2;
    const active = opts.activePoles?.has(i);
    // Screw recess circle + slot on top face
    const sr = pitch * 0.31;
    drawOnZ(page, cam, circleRing(cx, cy, sr, 12), opts.z + h + 0.05, {
      fill: active ? "#CCFBF1" : "#E2E8F0",
      stroke: active ? "#0F766E" : "#334155",
      lineWidth: active ? 0.65 : 0.45,
      closed: true,
    });
    drawOnZ(
      page,
      cam,
      [
        [cx - sr * 0.65, cy - sr * 0.25],
        [cx + sr * 0.65, cy + sr * 0.25],
      ],
      opts.z + h + 0.08,
      { stroke: "#334155", lineWidth: 0.45 }
    );
  }
}

/**
 * Draws a smooth 3D wire route with white casing halo (for clean B&W + crossing legibility)
 * and terminal ferrule dots at endpoints.
 */
export function drawWire3d(
  page: PdfPage,
  cam: IsoCamera,
  pts3d: readonly Pt3[],
  color = "#0D9488",
  opts: { width?: number; dashed?: boolean; startDot?: boolean; endDot?: boolean } = {}
): void {
  if (pts3d.length < 2) return;
  const pts2d = pts3d.map((p) => iso(p, cam));
  const w = opts.width ?? 1.55;

  // Build rounded-corner 2D polyline via short quadratic fillets
  const smooth = roundPolyline2d(pts2d, 5.5);

  // White halo casing so crossings never muddy the underlying drawing
  page.polyline(smooth, {
    stroke: "#FFFFFF",
    lineWidth: w + 1.5,
    lineCap: "round",
    lineJoin: "round",
  });
  page.polyline(smooth, {
    stroke: color,
    lineWidth: w,
    lineCap: "round",
    lineJoin: "round",
    dash: opts.dashed ? [3, 2.2] : undefined,
  });

  if (opts.startDot !== false) {
    const [sx, sy] = pts2d[0]!;
    page.circle(sx, sy, w * 0.95, { fill: color, stroke: "#FFFFFF", lineWidth: 0.6 });
  }
  if (opts.endDot !== false) {
    const [ex, ey] = pts2d[pts2d.length - 1]!;
    page.circle(ex, ey, w * 0.95, { fill: color, stroke: "#FFFFFF", lineWidth: 0.6 });
  }
}

function roundPolyline2d(pts: readonly Pt2[], radius: number): Pt2[] {
  if (pts.length <= 2) return [...pts];
  const out: Pt2[] = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const cur = pts[i]!;
    const next = pts[i + 1]!;
    const dx1 = prev[0] - cur[0];
    const dy1 = prev[1] - cur[1];
    const l1 = Math.hypot(dx1, dy1) || 1;
    const dx2 = next[0] - cur[0];
    const dy2 = next[1] - cur[1];
    const l2 = Math.hypot(dx2, dy2) || 1;
    const r = Math.min(radius, l1 * 0.42, l2 * 0.42);
    const pA: Pt2 = [cur[0] + (dx1 / l1) * r, cur[1] + (dy1 / l1) * r];
    const pB: Pt2 = [cur[0] + (dx2 / l2) * r, cur[1] + (dy2 / l2) * r];
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      const u = 1 - t;
      out.push([
        u * u * pA[0] + 2 * u * t * cur[0] + t * t * pB[0],
        u * u * pA[1] + 2 * u * t * cur[1] + t * t * pB[1],
      ]);
    }
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/**
 * Draws an IKEA-style assembly motion arrow in 3D space (e.g. pressing a PiBridge
 * connector straight down onto a RevPi DIN-rail stack, with optional "CLICK!" tag).
 */
export function drawMotionArrow3d(
  page: PdfPage,
  cam: IsoCamera,
  from: Pt3,
  to: Pt3,
  opts: { color?: string; badge?: string; dashedTrail?: Pt3 } = {}
): void {
  const color = opts.color ?? "#1D1D1F";
  const p0 = iso(from, cam);
  const p1 = iso(to, cam);

  if (opts.dashedTrail) {
    const pt = iso(opts.dashedTrail, cam);
    page.line(p1[0], p1[1], pt[0], pt[1], {
      stroke: "#64748B",
      lineWidth: 0.75,
      dash: [2.5, 2],
    });
  }

  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const headLen = Math.min(7.5, len * 0.45);
  const headW = 3.8;
  const shaftEnd: Pt2 = [p1[0] - ux * (headLen * 0.7), p1[1] - uy * (headLen * 0.7)];

  // White halo + bold shaft + filled triangular head
  page.line(p0[0], p0[1], shaftEnd[0], shaftEnd[1], {
    stroke: "#FFFFFF",
    lineWidth: 3.6,
    lineCap: "round",
  });
  page.line(p0[0], p0[1], shaftEnd[0], shaftEnd[1], {
    stroke: color,
    lineWidth: 1.9,
    lineCap: "round",
  });
  const head: Pt2[] = [
    p1,
    [p1[0] - ux * headLen + nx * headW, p1[1] - uy * headLen + ny * headW],
    [p1[0] - ux * headLen - nx * headW, p1[1] - uy * headLen - ny * headW],
  ];
  page.polygon(head, { fill: color, stroke: "#FFFFFF", lineWidth: 0.5 });

  if (opts.badge) {
    const bw = measureText(opts.badge, 6.8, "bold") + 8;
    const bx = p0[0] - bw / 2;
    const by = p0[1] - 13;
    page.roundRect(bx, by, bw, 11, 3, {
      fill: "#FFFFFF",
      stroke: color,
      lineWidth: 0.8,
    });
    page.text(opts.badge, p0[0], by + 8, {
      size: 6.8,
      font: "bold",
      color,
      align: "center",
    });
  }
}

/**
 * Draws a numbered or short-labelled IKEA callout pin pointing cleanly to `target`.
 */
export function drawCalloutBadge(
  page: PdfPage,
  target: Pt2,
  badge: Pt2,
  label: string,
  opts: { accent?: boolean; pill?: boolean } = {}
): void {
  const stroke = opts.accent ? "#0F766E" : "#1D1D1F";
  const fill = opts.accent ? "#0D9488" : "#1D1D1F";

  page.line(target[0], target[1], badge[0], badge[1], {
    stroke: "#FFFFFF",
    lineWidth: 2.0,
  });
  page.line(target[0], target[1], badge[0], badge[1], {
    stroke,
    lineWidth: 0.75,
  });
  page.circle(target[0], target[1], 1.8, {
    fill: "#FFFFFF",
    stroke,
    lineWidth: 0.9,
  });

  if (opts.pill || label.length > 2) {
    const w = measureText(label, 6.8, "bold") + 9;
    const h = 12;
    page.roundRect(badge[0] - w / 2, badge[1] - h / 2, w, h, 6, {
      fill: opts.accent ? "#F0FDFA" : "#FFFFFF",
      stroke,
      lineWidth: 0.85,
    });
    page.text(label, badge[0], badge[1] + 2.4, {
      size: 6.8,
      font: "bold",
      color: stroke,
      align: "center",
    });
  } else {
    page.circle(badge[0], badge[1], 6.5, {
      fill,
      stroke: "#FFFFFF",
      lineWidth: 0.8,
    });
    page.text(label, badge[0], badge[1] + 2.5, {
      size: 7.2,
      font: "bold",
      color: "#FFFFFF",
      align: "center",
    });
  }
}

/**
 * Signature IKEA 3D-to-2D circular magnifier callout:
 * - Small focus ring around `target` on the 3D scene
 * - Two tangent cone lines opening to the 2D zoom circle at `(cx, cy, r)`
 * - Crisp white clipped 2D technical close-up drawn by `drawInside(page, cx, cy, r)`
 * - Double ring border and optional bottom/top caption pill
 */
export function drawMagnifier2d(
  page: PdfPage,
  opts: {
    target: Pt2;
    targetR?: number;
    cx: number;
    cy: number;
    r: number;
    caption?: string;
    drawInside: (page: PdfPage, cx: number, cy: number, r: number) => void;
  }
): void {
  const tr = opts.targetR ?? 7;
  const { target, cx, cy, r } = opts;

  // Direction perpendicular to target->center for clean cone tangents
  const dx = cx - target[0];
  const dy = cy - target[1];
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;

  // Subtle translucent-look paper cone behind circle
  const tA: Pt2 = [target[0] + nx * tr * 0.85, target[1] + ny * tr * 0.85];
  const tB: Pt2 = [target[0] - nx * tr * 0.85, target[1] - ny * tr * 0.85];
  const cA: Pt2 = [cx + nx * r * 0.82, cy + ny * r * 0.82];
  const cB: Pt2 = [cx - nx * r * 0.82, cy - ny * r * 0.82];

  // Focus ring on the 3D model
  page.circle(target[0], target[1], tr, {
    stroke: "#FFFFFF",
    lineWidth: 2.2,
  });
  page.circle(target[0], target[1], tr, {
    stroke: "#0D9488",
    lineWidth: 1.1,
  });

  // Tapered leader lines with white halo
  page.line(tA[0], tA[1], cA[0], cA[1], { stroke: "#FFFFFF", lineWidth: 2.2 });
  page.line(tB[0], tB[1], cB[0], cB[1], { stroke: "#FFFFFF", lineWidth: 2.2 });
  page.line(tA[0], tA[1], cA[0], cA[1], {
    stroke: "#0D9488",
    lineWidth: 0.85,
    dash: [2.5, 2],
  });
  page.line(tB[0], tB[1], cB[0], cB[1], {
    stroke: "#0D9488",
    lineWidth: 0.85,
    dash: [2.5, 2],
  });

  // Soft drop halo + crisp white disc
  page.circle(cx + 1.6, cy + 2.0, r + 0.5, { fill: "#E2E8F0" });
  page.circle(cx, cy, r, { fill: "#FFFFFF" });

  // Clipped 2D technical close-up content
  page.clipCircle(cx, cy, r - 1.2, () => {
    // Subtle blueprint grid inside the 2D zoom lens
    const step = 12;
    for (let gx = cx - r; gx <= cx + r; gx += step) {
      page.line(gx, cy - r, gx, cy + r, { stroke: "#F1F5F9", lineWidth: 0.35 });
    }
    for (let gy = cy - r; gy <= cy + r; gy += step) {
      page.line(cx - r, gy, cx + r, gy, { stroke: "#F1F5F9", lineWidth: 0.35 });
    }
    opts.drawInside(page, cx, cy, r - 2);
  });

  // Double ring border (inner subtle ring + bold outer IKEA magnifier ring)
  page.circle(cx, cy, r - 2.2, { stroke: "#E2E8F0", lineWidth: 0.6 });
  page.circle(cx, cy, r, { stroke: "#1D1D1F", lineWidth: 1.35 });

  if (opts.caption) {
    const cw = Math.min(r * 2.1, measureText(opts.caption, 6.8, "bold") + 12);
    const ch = 12.5;
    const bx = cx - cw / 2;
    const by = cy + r - ch / 2 - 1;
    page.roundRect(bx, by, cw, ch, 6.2, {
      fill: "#1D1D1F",
      stroke: "#FFFFFF",
      lineWidth: 0.9,
    });
    page.text(opts.caption, cx, by + 8.6, {
      size: 6.8,
      font: "bold",
      color: "#FFFFFF",
      align: "center",
      maxWidth: cw - 8,
    });
  }
}
