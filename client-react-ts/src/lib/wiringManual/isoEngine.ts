/**
 * Monochrome IKEA-style isometric 3D-to-2D projection, solid extrusion,
 * 3D routed wires, assembly motion arrows, and 3D-to-2D circular magnifiers.
 *
 * Strictly monochrome ink & whisper-grey paper shading:
 *   - Context / already-assembled parts recede into soft grey linework ("ghost").
 *   - Active parts being assembled/wired in the current step stand out in crisp
 *     white/paper fills with bold black ink outlines ("focus" / "part" / "ink").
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
  | "focus" // Active part in this step: crisp white top, subtle paper sides, bold black outline
  | "part" // Standard neutral solid: white top, soft grey sides, medium black outline
  | "ink" // Dark molded component (ICs, plugs, shroud): charcoal fill, crisp black outline
  | "shade" // Metallic / medium-toned mechanical detail (DIN rail, shields, probe)
  | "ghost" // Previously assembled / background context: faint grey outline, near-white fill
  | "base"; // Subtle floor / mounting plate

interface TonePalette {
  top: string;
  shades: [string, string, string, string];
  outline: string;
  crease: string;
  outlineW: number;
}

export const TONES: Record<IsoTone, TonePalette> = {
  focus: {
    top: "#FFFFFF",
    shades: ["#DCDCE2", "#E6E6EB", "#EFEFF3", "#F6F6F8"],
    outline: "#1D1D1F",
    crease: "#6E6E73",
    outlineW: 1.2,
  },
  part: {
    top: "#FFFFFF",
    shades: ["#E2E2E7", "#EAEAEF", "#F1F1F4", "#F7F7F9"],
    outline: "#1D1D1F",
    crease: "#86868B",
    outlineW: 0.85,
  },
  ink: {
    top: "#52525B",
    shades: ["#1D1D1F", "#27272A", "#333338", "#3F3F46"],
    outline: "#1D1D1F",
    crease: "#A1A1AA",
    outlineW: 0.85,
  },
  shade: {
    top: "#F4F4F6",
    shades: ["#C8C8D0", "#D6D6DC", "#E2E2E7", "#ECECEF"],
    outline: "#1D1D1F",
    crease: "#71717A",
    outlineW: 0.8,
  },
  ghost: {
    top: "#FCFDFE",
    shades: ["#ECECF0", "#F1F1F4", "#F5F5F8", "#F9F9FB"],
    outline: "#A1A1AA",
    crease: "#D4D4D8",
    outlineW: 0.55,
  },
  base: {
    top: "#FAFAFC",
    shades: ["#E4E4E9", "#ECECF0", "#F2F2F5", "#F7F7F9"],
    outline: "#86868B",
    crease: "#D2D2D7",
    outlineW: 0.6,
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

  if (opts.shadow && tone !== "ghost") {
    const shadowPts = ring.map(([x, y]) => iso([x + 1.2, y + 1.2, z], cam));
    page.polygon(shadowPts, { fill: "#EFEFF3" });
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
      page.polygon(quad, {
        fill: pal.shades[bucket],
        stroke: pal.shades[bucket],
        lineWidth: 0.25,
      });
    }
  }

  page.polygon(top, { fill: pal.top });

  const dash = opts.dashed ? [2.8, 2.2] : undefined;
  for (const run of runsOf(facing, true)) {
    page.polyline(
      run.map((idx) => top[idx]!),
      { stroke: pal.crease, lineWidth: 0.4, dash }
    );
  }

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
  tone: IsoTone = "shade",
  steps = 22
): void {
  drawExtrudedRing(page, cam, circleRing(cx, cy, r, steps), z, h, tone);
}

/** Draws a 6-sided hexagonal nut / standoff prism along Z. */
export function drawHexPrism(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  r: number,
  z: number,
  h: number,
  tone: IsoTone = "shade"
): void {
  const ring: Pt2[] = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
  drawExtrudedRing(page, cam, ring, z, h, tone);
}

/**
 * Extrudes an arbitrary (even concave!) 2D `(y, z)` side profile along the X axis
 * from `x0` to `x1`. Ideal for true DIN EN 43880 stepped PLC housings (KUNBUS RevPi,
 * Mean Well HDR DIN PSU, Phoenix Contact slim relay slices, TH35 DIN rails).
 */
export function drawProfileExtrudeX(
  page: PdfPage,
  cam: IsoCamera,
  x0: number,
  x1: number,
  profileYZ: readonly Pt2[],
  tone: IsoTone = "focus",
  opts: { dashed?: boolean; shadow?: boolean } = {}
): void {
  const n = profileYZ.length;
  if (n < 3) return;
  const pal = TONES[tone];
  const { sinA, cosA, sinE, cosE } = camParams(cam);

  // Ensure profile is counter-clockwise in (y, z) so outward 2D normal is [dz, -dy]
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [yA, zA] = profileYZ[i]!;
    const [yB, zB] = profileYZ[(i + 1) % n]!;
    area += yA * zB - yB * zA;
  }
  const ring = area >= 0 ? [...profileYZ] : [...profileYZ].reverse();

  if (opts.shadow && tone !== "ghost") {
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    for (const [y, z] of ring) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
    }
    const sh: Pt2[] = [
      iso([x0 + 1.2, minY + 1.2, minZ], cam),
      iso([x1 + 1.2, minY + 1.2, minZ], cam),
      iso([x1 + 1.2, maxY + 1.2, minZ], cam),
      iso([x0 + 1.2, maxY + 1.2, minZ], cam),
    ];
    page.polygon(sh, { fill: "#EFEFF3" });
  }

  // Camera ray direction in 3D: [cosA * cosE, sinA * cosE, sinE]
  const vy = sinA * cosE;
  const vz = sinE;
  const normals: Pt2[] = ring.map(([yA, zA], i) => {
    const [yB, zB] = ring[(i + 1) % n]!;
    const dy = yB - yA;
    const dz = zB - zA;
    const len = Math.hypot(dy, dz) || 1;
    return [dz / len, -dy / len];
  });
  const facing = normals.map(([ny, nz]) => ny * vy + nz * vz > 1e-6);

  const farPts = ring.map(([y, z]) => iso([x0, y, z], cam));
  const nearPts = ring.map(([y, z]) => iso([x1, y, z], cam));
  const nearCapVisible = cosA * cosE > 1e-6;
  const dash = opts.dashed ? [2.8, 2.2] : undefined;

  // Sort visible strip quads by their midpoint camera depth (strict painter's order for concave steps!)
  const strips: { i: number; depth: number; shade: string }[] = [];
  for (let i = 0; i < n; i++) {
    if (!facing[i]) continue;
    const next = (i + 1) % n;
    const midY = (ring[i]![0] + ring[next]![0]) / 2;
    const midZ = (ring[i]![1] + ring[next]![1]) / 2;
    const [ny, nz] = normals[i]!;
    // Top-facing shelves (nz > 0.7) get `pal.top`; front/angled walls get directional shade
    const shade =
      nz > 0.75
        ? pal.top
        : pal.shades[Math.min(3, Math.max(0, Math.floor(((ny * 0.35 + nz * 0.65 + 1) / 2) * 4))) as 0 | 1 | 2 | 3];
    strips.push({
      i,
      depth: depthOf([(x0 + x1) / 2, midY, midZ], cam),
      shade,
    });
  }
  strips.sort((a, b) => a.depth - b.depth);

  // 1. Paint visible extruded strips back-to-front, with their own far/longitudinal edges
  //    so nearer strips and the +X near end-cap naturally occlude hidden concave edges!
  for (const st of strips) {
    const i = st.i;
    const next = (i + 1) % n;
    const prev = (i + n - 1) % n;
    const prev2 = (next + 1) % n;
    const quad: Pt2[] = [farPts[i]!, nearPts[i]!, nearPts[next]!, farPts[next]!];
    page.polygon(quad, {
      fill: st.shade,
      stroke: st.shade,
      lineWidth: 0.22,
    });
    // Far edge at x0 (outer boundary of this strip)
    page.line(farPts[i]![0], farPts[i]![1], farPts[next]![0], farPts[next]![1], {
      stroke: pal.outline,
      lineWidth: pal.outlineW,
      dash,
    });
    // Longitudinal edge at vertex `i`
    const isHorizonI = facing[prev] !== facing[i];
    page.line(farPts[i]![0], farPts[i]![1], nearPts[i]![0], nearPts[i]![1], {
      stroke: isHorizonI ? pal.outline : pal.crease,
      lineWidth: isHorizonI ? pal.outlineW : 0.4,
      dash,
    });
    // Longitudinal horizon edge at vertex `next` (when `next` transitions to back-facing)
    if (!facing[next] && facing[prev2] !== undefined) {
      page.line(farPts[next]![0], farPts[next]![1], nearPts[next]![0], nearPts[next]![1], {
        stroke: pal.outline,
        lineWidth: pal.outlineW,
        dash,
      });
    }
  }

  // 2. Paint +X near side-wall cap LAST so it occludes everything behind it,
  //    then stroke its inner step creases and outer silhouette boundary!
  if (nearCapVisible) {
    page.polygon(nearPts, {
      fill: pal.shades[1],
    });
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const isInner = facing[i];
      page.line(nearPts[i]![0], nearPts[i]![1], nearPts[next]![0], nearPts[next]![1], {
        stroke: isInner ? pal.crease : pal.outline,
        lineWidth: isInner ? 0.42 : pal.outlineW,
        dash,
      });
    }
  }
}

/** Draws a rectangle or detail directly on a vertical front face `y = const` (`x, z` plane). */
export function drawOnFaceY(
  page: PdfPage,
  cam: IsoCamera,
  y: number,
  x: number,
  z: number,
  w: number,
  h: number,
  style: { fill?: string; stroke?: string; lineWidth?: number }
): void {
  page.polygon(
    [
      iso([x, y, z], cam),
      iso([x + w, y, z], cam),
      iso([x + w, y, z + h], cam),
      iso([x, y, z + h], cam),
    ],
    {
      fill: style.fill,
      stroke: style.stroke,
      lineWidth: style.lineWidth ?? 0.5,
    }
  );
}

/** Draws a rectangle or detail directly on a vertical right face `x = const` (`y, z` plane). */
export function drawOnFaceX(
  page: PdfPage,
  cam: IsoCamera,
  x: number,
  y: number,
  z: number,
  d: number,
  h: number,
  style: { fill?: string; stroke?: string; lineWidth?: number }
): void {
  page.polygon(
    [
      iso([x, y, z], cam),
      iso([x, y + d, z], cam),
      iso([x, y + d, z + h], cam),
      iso([x, y, z + h], cam),
    ],
    {
      fill: style.fill,
      stroke: style.stroke,
      lineWidth: style.lineWidth ?? 0.5,
    }
  );
}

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

export function drawPinHeader3d(
  page: PdfPage,
  cam: IsoCamera,
  opts: {
    x: number;
    y: number;
    z: number;
    cols: number;
    rows: number;
    pitch?: number;
    pinH?: number;
    ghost?: boolean;
    activePins?: ReadonlySet<string>;
    pin1Square?: boolean;
  }
): void {
  const pitch = opts.pitch ?? 2.4;
  const pinH = opts.pinH ?? 4.2;
  const shroudH = 1.8;
  const w = opts.cols * pitch + 0.8;
  const d = opts.rows * pitch + 0.8;

  drawSlab(
    page,
    cam,
    { x: opts.x, y: opts.y, w, d, r: 0.4 },
    opts.z,
    shroudH,
    opts.ghost ? "ghost" : "ink"
  );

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
          [p.cx - pitch * 0.45, p.cy - pitch * 0.45],
          [p.cx + pitch * 0.45, p.cy - pitch * 0.45],
          [p.cx + pitch * 0.45, p.cy + pitch * 0.45],
          [p.cx - pitch * 0.45, p.cy + pitch * 0.45],
        ],
        opts.z + shroudH + 0.05,
        { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.55, closed: true }
      );
    }
    const pr = isAct ? 0.58 : 0.4;
    const tone: IsoTone = isAct ? "ink" : opts.ghost ? "ghost" : "shade";
    drawSlab(
      page,
      cam,
      { x: p.cx - pr, y: p.cy - pr, w: pr * 2, d: pr * 2, r: 0.08 },
      opts.z + shroudH,
      isAct ? pinH + 1.1 : pinH,
      tone,
      { steps: 1 }
    );
  }
}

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
  const tone = opts.tone ?? "part";
  drawSlab(page, cam, { x: opts.x, y: opts.y, w, d, r: 0.5 }, opts.z, h, tone);

  const lineCol = tone === "ghost" ? "#A1A1AA" : "#1D1D1F";
  for (let i = 0; i < opts.poles; i++) {
    const cx =
      opts.along === "x" ? opts.x + 0.5 + (i + 0.5) * pitch : opts.x + depth / 2;
    const cy =
      opts.along === "y" ? opts.y + 0.5 + (i + 0.5) * pitch : opts.y + depth / 2;
    const active = opts.activePoles?.has(i);
    const sr = pitch * 0.31;
    drawOnZ(page, cam, circleRing(cx, cy, sr, 12), opts.z + h + 0.05, {
      fill: active ? "#1D1D1F" : "#FFFFFF",
      stroke: lineCol,
      lineWidth: active ? 0.7 : 0.45,
      closed: true,
    });
    drawOnZ(
      page,
      cam,
      [
        [cx - sr * 0.62, cy - sr * 0.24],
        [cx + sr * 0.62, cy + sr * 0.24],
      ],
      opts.z + h + 0.08,
      { stroke: active ? "#FFFFFF" : lineCol, lineWidth: 0.45 }
    );
  }
}

/**
 * Monochrome 3D wire route with white casing halo and crisp black/grey strokes
 * (plus optional dash pattern to distinguish parallel conductors without color!).
 */
export function drawWire3d(
  page: PdfPage,
  cam: IsoCamera,
  pts3d: readonly Pt3[],
  opts: {
    variant?: "solid" | "dashed" | "double" | "muted";
    width?: number;
    startDot?: boolean;
    endDot?: boolean;
  } = {}
): void {
  if (pts3d.length < 2) return;
  const pts2d = pts3d.map((p) => iso(p, cam));
  const variant = opts.variant ?? "solid";
  const w = opts.width ?? (variant === "muted" ? 1.0 : 1.5);
  const stroke = variant === "muted" ? "#86868B" : "#1D1D1F";
  const smooth = roundPolyline2d(pts2d, 5.5);

  // White casing halo keeps wire crossings clean
  page.polyline(smooth, {
    stroke: "#FFFFFF",
    lineWidth: w + 1.8,
    lineCap: "round",
    lineJoin: "round",
  });

  if (variant === "double") {
    // Jacketed / paired cable look: thick black outer, thin white inner core
    page.polyline(smooth, {
      stroke: "#1D1D1F",
      lineWidth: w + 1.0,
      lineCap: "round",
      lineJoin: "round",
    });
    page.polyline(smooth, {
      stroke: "#FFFFFF",
      lineWidth: 0.65,
      lineCap: "round",
      lineJoin: "round",
    });
  } else {
    page.polyline(smooth, {
      stroke,
      lineWidth: w,
      lineCap: "round",
      lineJoin: "round",
      dash: variant === "dashed" ? [3.2, 2.2] : undefined,
    });
  }

  if (opts.startDot !== false) {
    const [sx, sy] = pts2d[0]!;
    page.circle(sx, sy, w * 0.9, { fill: stroke, stroke: "#FFFFFF", lineWidth: 0.55 });
  }
  if (opts.endDot !== false) {
    const [ex, ey] = pts2d[pts2d.length - 1]!;
    page.circle(ex, ey, w * 0.9, { fill: stroke, stroke: "#FFFFFF", lineWidth: 0.55 });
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

/** Bold monochrome IKEA assembly motion arrow in 3D space. */
export function drawMotionArrow3d(
  page: PdfPage,
  cam: IsoCamera,
  from: Pt3,
  to: Pt3,
  opts: { dashedTrail?: Pt3; crossOut?: boolean } = {}
): void {
  const p0 = iso(from, cam);
  const p1 = iso(to, cam);

  if (opts.dashedTrail) {
    const pt = iso(opts.dashedTrail, cam);
    page.line(p1[0], p1[1], pt[0], pt[1], {
      stroke: "#71717A",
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

  page.line(p0[0], p0[1], shaftEnd[0], shaftEnd[1], {
    stroke: "#FFFFFF",
    lineWidth: 3.8,
    lineCap: "round",
  });
  page.line(p0[0], p0[1], shaftEnd[0], shaftEnd[1], {
    stroke: "#1D1D1F",
    lineWidth: 1.9,
    lineCap: "round",
  });
  const head: Pt2[] = [
    p1,
    [p1[0] - ux * headLen + nx * headW, p1[1] - uy * headLen + ny * headW],
    [p1[0] - ux * headLen - nx * headW, p1[1] - uy * headLen - ny * headW],
  ];
  page.polygon(head, { fill: "#1D1D1F", stroke: "#FFFFFF", lineWidth: 0.5 });

  if (opts.crossOut) {
    // Wordless IKEA "✕" circle above arrow origin (e.g., unplug power!)
    const bx = p0[0];
    const by = p0[1] - 10;
    page.circle(bx, by, 6.2, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 1.0 });
    page.line(bx - 3, by - 3, bx + 3, by + 3, { stroke: "#1D1D1F", lineWidth: 1.15 });
    page.line(bx + 3, by - 3, bx - 3, by + 3, { stroke: "#1D1D1F", lineWidth: 1.15 });
  }
}

/** Draws a hovering screwdriver tip descending onto a 3D screw point (wordless IKEA cue!). */
export function drawScrewdriverCue3d(page: PdfPage, cam: IsoCamera, at: Pt3): void {
  const [sx, sy] = iso(at, cam);
  // Small vertical arrow + flathead shaft + handle above `at`
  page.line(sx, sy - 25, sx, sy - 16, { stroke: "#FFFFFF", lineWidth: 4.5 });
  page.roundRect(sx - 2.6, sy - 27, 5.2, 10, 2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.85,
  });
  page.line(sx, sy - 17, sx, sy - 9, { stroke: "#1D1D1F", lineWidth: 1.1 });
  // Curved rotation arc around shaft
  page.cubic(sx - 4.5, sy - 13, sx - 2, sy - 10.5, sx + 2, sy - 10.5, sx + 4.5, sy - 13, {
    stroke: "#1D1D1F",
    lineWidth: 0.75,
  });
  page.polygon(
    [
      [sx + 5.2, sy - 13.6],
      [sx + 3.2, sy - 13.8],
      [sx + 4.1, sy - 11.7],
    ],
    { fill: "#1D1D1F" }
  );
  // Arrow tip pointing at screw
  page.polygon(
    [
      [sx, sy - 2.5],
      [sx - 2.1, sy - 6.5],
      [sx + 2.1, sy - 6.5],
    ],
    { fill: "#1D1D1F" }
  );
}

/** Minimal monochrome pin/number callout badge. */
export function drawCalloutBadge(
  page: PdfPage,
  target: Pt2,
  badge: Pt2,
  label: string
): void {
  page.line(target[0], target[1], badge[0], badge[1], {
    stroke: "#FFFFFF",
    lineWidth: 2.0,
  });
  page.line(target[0], target[1], badge[0], badge[1], {
    stroke: "#1D1D1F",
    lineWidth: 0.7,
  });
  page.circle(target[0], target[1], 1.7, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.85,
  });

  if (label.length <= 2) {
    page.circle(badge[0], badge[1], 6.4, {
      fill: "#1D1D1F",
      stroke: "#FFFFFF",
      lineWidth: 0.8,
    });
    page.text(label, badge[0], badge[1] + 2.4, {
      size: 7.2,
      font: "bold",
      color: "#FFFFFF",
      align: "center",
    });
  } else {
    const w = measureText(label, 6.6, "bold") + 9;
    const h = 11.5;
    page.roundRect(badge[0] - w / 2, badge[1] - h / 2, w, h, 5.7, {
      fill: "#FFFFFF",
      stroke: "#1D1D1F",
      lineWidth: 0.85,
    });
    page.text(label, badge[0], badge[1] + 2.3, {
      size: 6.6,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
  }
}

/**
 * Monochrome IKEA 3D-to-2D circular magnifier callout (zero prose captions!).
 */
export function drawMagnifier2d(
  page: PdfPage,
  opts: {
    target: Pt2;
    targetR?: number;
    cx: number;
    cy: number;
    r: number;
    drawInside: (page: PdfPage, cx: number, cy: number, r: number) => void;
  }
): void {
  const tr = opts.targetR ?? 7.5;
  const { target, cx, cy, r } = opts;

  const dx = cx - target[0];
  const dy = cy - target[1];
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;

  const tA: Pt2 = [target[0] + nx * tr * 0.85, target[1] + ny * tr * 0.85];
  const tB: Pt2 = [target[0] - nx * tr * 0.85, target[1] - ny * tr * 0.85];
  const cA: Pt2 = [cx + nx * r * 0.82, cy + ny * r * 0.82];
  const cB: Pt2 = [cx - nx * r * 0.82, cy - ny * r * 0.82];

  // Focus circle on the 3D object
  page.circle(target[0], target[1], tr, { stroke: "#FFFFFF", lineWidth: 2.2 });
  page.circle(target[0], target[1], tr, { stroke: "#1D1D1F", lineWidth: 1.05 });

  // Clean monochrome dashed zoom cone
  page.line(tA[0], tA[1], cA[0], cA[1], { stroke: "#FFFFFF", lineWidth: 2.0 });
  page.line(tB[0], tB[1], cB[0], cB[1], { stroke: "#FFFFFF", lineWidth: 2.0 });
  page.line(tA[0], tA[1], cA[0], cA[1], {
    stroke: "#52525B",
    lineWidth: 0.75,
    dash: [2.8, 2.2],
  });
  page.line(tB[0], tB[1], cB[0], cB[1], {
    stroke: "#52525B",
    lineWidth: 0.75,
    dash: [2.8, 2.2],
  });

  // Soft grey paper shadow + crisp white circle
  page.circle(cx + 1.5, cy + 1.8, r + 0.4, { fill: "#EAEAEF" });
  page.circle(cx, cy, r, { fill: "#FFFFFF" });

  page.clipCircle(cx, cy, r - 1.2, () => {
    opts.drawInside(page, cx, cy, r - 2);
  });

  page.circle(cx, cy, r - 2.4, { stroke: "#E4E4E9", lineWidth: 0.55 });
  page.circle(cx, cy, r, { stroke: "#1D1D1F", lineWidth: 1.35 });
}
