/**
 * High-craft monochrome isometric 3D mechanical primitives for realistic
 * industrial plant devices in the wiring guide.
 *
 * Strictly neutral greyscale (`#FFFFFF` -> `#1D1D1F`) so every shading step
 * survives `PdfDoc({ mono: true })` cleanly, with scale-aware stroke weights
 * so devices read sharply both large (135 pt cards) and small (38 pt maps).
 */
import {
  circleRing,
  depthOf,
  iso,
  roundedRing,
  type IsoCamera,
  type PlanRect,
  type Pt2,
  type Pt3,
} from "./isoEngine";
import type { PdfPage } from "./pdfWriter";

export type DevTone = "focus" | "part" | "shade" | "dark" | "ink" | "ghost";

interface DevPalette {
  /** 8 monochrome shades ordered dark -> light for smooth directional lighting. */
  ramp: readonly [string, string, string, string, string, string, string, string];
  top: string;
  outline: string;
  crease: string;
  outlineW: number;
}

const PALETTES: Record<DevTone, DevPalette> = {
  focus: {
    ramp: ["#C8C8D0", "#D3D3DA", "#DDDDE3", "#E6E6EC", "#EFEFF3", "#F6F6F8", "#FBFBFC", "#FFFFFF"],
    top: "#FFFFFF",
    outline: "#1D1D1F",
    crease: "#6E6E73",
    outlineW: 1.05,
  },
  part: {
    ramp: ["#C0C0C8", "#CBCBD3", "#D6D6DD", "#E0E0E6", "#EAEAEF", "#F2F2F5", "#F8F8FA", "#FFFFFF"],
    top: "#FFFFFF",
    outline: "#1D1D1F",
    crease: "#78787F",
    outlineW: 0.9,
  },
  shade: {
    ramp: ["#A2A2AC", "#B0B0B9", "#BEBEC7", "#CACAD2", "#D6D6DD", "#E2E2E8", "#ECECF0", "#F5F5F7"],
    top: "#F4F4F6",
    outline: "#1D1D1F",
    crease: "#63636A",
    outlineW: 0.85,
  },
  dark: {
    ramp: ["#28282E", "#34343B", "#41414A", "#50505A", "#60606B", "#72727E", "#868692", "#9A9AA6"],
    top: "#6A6A74",
    outline: "#1D1D1F",
    crease: "#A8A8B2",
    outlineW: 0.85,
  },
  ink: {
    ramp: ["#1D1D1F", "#232327", "#2B2B30", "#34343A", "#3E3E46", "#4A4A53", "#575761", "#686872"],
    top: "#4E4E56",
    outline: "#1D1D1F",
    crease: "#9A9AA2",
    outlineW: 0.85,
  },
  ghost: {
    ramp: ["#E8E8EE", "#ECECF0", "#F0F0F4", "#F3F3F6", "#F6F6F8", "#F9F9FB", "#FCFCFD", "#FFFFFF"],
    top: "#FCFDFE",
    outline: "#A1A1AA",
    crease: "#D4D4D8",
    outlineW: 0.55,
  },
};

const RAD = Math.PI / 180;

/** Smoothly scales line weights so 135 pt cards stay crisp and 38 pt icons stay clean. */
export function lw(cam: IsoCamera, base: number): number {
  const k = Math.max(0.46, Math.min(1.08, cam.scale / 3.1));
  return Math.round(base * k * 100) / 100;
}

function cameraVecs(cam: IsoCamera): { view: Pt3; light: Pt3 } {
  const a = (cam.azimuth ?? 42) * RAD;
  const e = (cam.elevation ?? 30) * RAD;
  const sinA = Math.sin(a);
  const cosA = Math.cos(a);
  const sinE = Math.sin(e);
  const cosE = Math.cos(e);
  const view: Pt3 = [cosA * cosE, sinA * cosE, sinE];
  // Upper-left-front light matching isoEngine's +Z brightest, +Y lighter than +X.
  const lx = -0.45 * sinA + 0.16 * cosA;
  const ly = 0.45 * cosA + 0.16 * sinA;
  const lz = 0.86;
  const len = Math.hypot(lx, ly, lz) || 1;
  return { view, light: [lx / len, ly / len, lz / len] };
}

function dot3(a: Pt3, b: Pt3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function shadeFromNormal(tone: DevTone, n: Pt3, light: Pt3): string {
  const ramp = PALETTES[tone].ramp;
  const d = dot3(n, light); // [-1, 1]
  // Map [-0.55, 0.92] across the 8 ramp stops for rich contrast on curved parts.
  const t = Math.max(0, Math.min(1, (d + 0.55) / 1.47));
  const idx = Math.min(7, Math.max(0, Math.floor(t * 7.999)));
  return ramp[idx]!;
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

// ---------------------------------------------------------------------------
// Ground contact shadow
// ---------------------------------------------------------------------------

export function drawGroundOval(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  z = 0
): void {
  const pts = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    return iso([cx + rx * Math.cos(a), cy + ry * Math.sin(a), z], cam);
  });
  page.polygon(pts, { fill: "#EFEFF3" });
}

export function drawGroundRect(
  page: PdfPage,
  cam: IsoCamera,
  plan: PlanRect,
  z = 0
): void {
  const pts = roundedRing(
    { x: plan.x + 0.5, y: plan.y + 0.5, w: plan.w + 0.6, d: plan.d + 0.6, r: plan.r ?? 1 },
    4
  ).map(([x, y]) => iso([x, y, z], cam));
  page.polygon(pts, { fill: "#EFEFF3" });
}

// ---------------------------------------------------------------------------
// Axisymmetric turned solids (Lathe along +Z and along +X)
// ---------------------------------------------------------------------------

export interface LatheStation {
  s: number;
  r: number;
  /** Draw a crisp machined shoulder crease on this ring if visible. */
  sharp?: boolean;
  /** Override the tone for the band starting at this station. */
  tone?: DevTone;
  /** Subtle axial knurl tick count on the band starting at this station. */
  knurl?: number;
}

export interface LatheOpts {
  steps?: number;
  /** Render the final flat end as an open pipe bore with inner radius. */
  openEnd?: { innerR: number; wallTone?: DevTone };
  /** Skip drawing the final cap (useful when another solid sits directly on top). */
  noEndCap?: boolean;
}

/**
 * Draws an axisymmetric turned/machined solid revolved around the Z axis
 * from bottom (`stations[0].s`) to top (`stations[last].s`).
 *
 * Strictly painted bottom-to-top with exact 3D silhouette detection: smooth
 * curves get clean horizon outlines only; sharp machined steps get subtle
 * crease rings; overhangs get bold silhouette arcs.
 */
export function drawLatheZ(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  stations: readonly LatheStation[],
  tone: DevTone = "focus",
  opts: LatheOpts = {}
): void {
  const nS = stations.length;
  if (nS < 2) return;
  const steps = opts.steps ?? 28;
  const { view, light } = cameraVecs(cam);
  const pal = PALETTES[tone];
  const outW = lw(cam, pal.outlineW);
  const crW = lw(cam, 0.42);

  const cos = Array.from({ length: steps }, (_, i) => Math.cos((i / steps) * Math.PI * 2));
  const sin = Array.from({ length: steps }, (_, i) => Math.sin((i / steps) * Math.PI * 2));
  const mcos = Array.from({ length: steps }, (_, i) => Math.cos(((i + 0.5) / steps) * Math.PI * 2));
  const msin = Array.from({ length: steps }, (_, i) => Math.sin(((i + 0.5) / steps) * Math.PI * 2));

  const rings: Pt2[][] = stations.map((st) =>
    Array.from({ length: steps }, (_, i) => iso([cx + st.r * cos[i]!, cy + st.r * sin[i]!, st.s], cam))
  );

  // Precompute per-band facet visibility & normals.
  const nB = nS - 1;
  const bandIsFlat: boolean[] = [];
  const bandFacing: boolean[][] = [];
  const bandNormals: Pt3[][] = [];

  for (let k = 0; k < nB; k++) {
    const a = stations[k]!;
    const b = stations[k + 1]!;
    const ds = b.s - a.s;
    const dr = b.r - a.r;
    if (Math.abs(ds) < 1e-4) {
      bandIsFlat.push(true);
      const up = dr < 0; // narrowing upward => upward-facing shelf (+Z normal, visible)
      bandFacing.push(Array.from({ length: steps }, () => up));
      bandNormals.push(Array.from({ length: steps }, () => [0, 0, up ? 1 : -1] as Pt3));
    } else {
      bandIsFlat.push(false);
      const len = Math.hypot(ds, dr) || 1;
      const nr = ds / len;
      const nz = -dr / len;
      const facing: boolean[] = [];
      const normals: Pt3[] = [];
      for (let i = 0; i < steps; i++) {
        const n: Pt3 = [nr * mcos[i]!, nr * msin[i]!, nz];
        normals.push(n);
        facing.push(dot3(n, view) > -0.015);
      }
      bandFacing.push(facing);
      bandNormals.push(normals);
    }
  }

  for (let k = 0; k < nB; k++) {
    const a = stations[k]!;
    const b = stations[k + 1]!;
    const bTone = a.tone ?? tone;
    const bPal = PALETTES[bTone];
    const bOutW = lw(cam, bPal.outlineW);
    const pA = rings[k]!;
    const pB = rings[k + 1]!;
    const facing = bandFacing[k]!;

    if (bandIsFlat[k]) {
      // Flat horizontal shelf: if narrowing (b.r < a.r), paint upward top disc at a.r.
      if (b.r < a.r && a.r > 0.03) {
        page.polygon(pA, { fill: bPal.top });
        const prevFacing = k > 0 ? bandFacing[k - 1]! : Array.from({ length: steps }, () => false);
        for (let i = 0; i < steps; i++) {
          const j = (i + 1) % steps;
          const isSil = !prevFacing[i];
          page.line(pA[i]![0], pA[i]![1], pA[j]![0], pA[j]![1], {
            stroke: isSil ? bPal.outline : bPal.crease,
            lineWidth: isSil ? bOutW : crW,
          });
        }
      }
      continue;
    }

    const normals = bandNormals[k]!;
    // Fill visible facets seamlessly.
    for (let i = 0; i < steps; i++) {
      if (!facing[i]) continue;
      const j = (i + 1) % steps;
      const fill = shadeFromNormal(bTone, normals[i]!, light);
      page.polygon([pA[i]!, pA[j]!, pB[j]!, pB[i]!], { fill, stroke: fill, lineWidth: 0.25 });
    }

    // Optional axial knurling ticks (end cleanly on band edges).
    if (a.knurl && a.knurl > 0 && cam.scale > 1.35) {
      const kCount = a.knurl;
      for (let m = 0; m < kCount; m++) {
        const ang = (m / kCount) * Math.PI * 2;
        const n: Pt3 = [Math.cos(ang), Math.sin(ang), 0];
        if (dot3(n, view) <= 0.14) continue;
        const q0 = iso([cx + a.r * Math.cos(ang), cy + a.r * Math.sin(ang), a.s], cam);
        const q1 = iso([cx + b.r * Math.cos(ang), cy + b.r * Math.sin(ang), b.s], cam);
        page.line(q0[0], q0[1], q1[0], q1[1], { stroke: bPal.crease, lineWidth: lw(cam, 0.34) });
      }
    }

    // Meridian silhouette rails where visibility flips.
    for (let i = 0; i < steps; i++) {
      if (facing[i] !== facing[(i - 1 + steps) % steps]) {
        page.line(pA[i]![0], pA[i]![1], pB[i]![0], pB[i]![1], {
          stroke: bPal.outline,
          lineWidth: bOutW,
        });
      }
    }

    // Bottom ring edge of this band (silhouette or sharp crease).
    const prevWasOverhang = k > 0 && bandIsFlat[k - 1] && stations[k - 1]!.r < a.r;
    const prevWasShelf = k > 0 && bandIsFlat[k - 1] && stations[k - 1]!.r > a.r;
    for (let i = 0; i < steps; i++) {
      if (!facing[i]) continue;
      const j = (i + 1) % steps;
      const prevF = k > 0 ? bandFacing[k - 1]![i]! : false;
      if (k === 0 || prevWasOverhang || !prevF) {
        page.line(pA[i]![0], pA[i]![1], pA[j]![0], pA[j]![1], {
          stroke: bPal.outline,
          lineWidth: bOutW,
        });
      } else if (a.sharp || prevWasShelf) {
        page.line(pA[i]![0], pA[i]![1], pA[j]![0], pA[j]![1], {
          stroke: bPal.crease,
          lineWidth: crW,
        });
      }
    }
  }

  // Final top cap at stations[nS - 1].
  const topSt = stations[nS - 1]!;
  if (!opts.noEndCap && topSt.r > 0.03) {
    const lastTone = stations[nS - 2]!.tone ?? tone;
    const lastPal = PALETTES[lastTone];
    const lastOutW = lw(cam, lastPal.outlineW);
    const pTop = rings[nS - 1]!;
    page.polygon(pTop, { fill: lastPal.top });

    const lastFacing = bandFacing[nB - 1]!;
    for (let i = 0; i < steps; i++) {
      const j = (i + 1) % steps;
      const isSil = !lastFacing[i];
      page.line(pTop[i]![0], pTop[i]![1], pTop[j]![0], pTop[j]![1], {
        stroke: isSil ? lastPal.outline : lastPal.crease,
        lineWidth: isSil ? lastOutW : crW,
      });
    }

    if (opts.openEnd && opts.openEnd.innerR > 0.05 && opts.openEnd.innerR < topSt.r) {
      const ir = opts.openEnd.innerR;
      const innerPts = Array.from({ length: steps }, (_, i) =>
        iso([cx + ir * cos[i]!, cy + ir * sin[i]!, topSt.s], cam)
      );
      page.polygon(innerPts, {
        fill: "#3A3A40",
        stroke: lastPal.outline,
        lineWidth: lw(cam, 0.55),
      });
      // Subtle deeper shadow crescent inside the bore.
      const deepPts = Array.from({ length: steps }, (_, i) =>
        iso([cx + ir * 0.82 * cos[i]! + ir * 0.14, cy + ir * 0.82 * sin[i]! + ir * 0.14, topSt.s], cam)
      );
      page.polygon(deepPts, { fill: "#232327" });
    }
  }
  void outW;
}

/**
 * Draws an axisymmetric turned/machined solid revolved around the X axis
 * from far (`stations[0].s`) to near (`stations[last].s`).
 *
 * Ideal for horizontal pumps, compressors, valves, UV chambers, and motor barrels.
 */
export function drawLatheX(
  page: PdfPage,
  cam: IsoCamera,
  cy: number,
  cz: number,
  stations: readonly LatheStation[],
  tone: DevTone = "focus",
  opts: LatheOpts = {}
): void {
  const nS = stations.length;
  if (nS < 2) return;
  const steps = opts.steps ?? 28;
  const { view, light } = cameraVecs(cam);
  const crW = lw(cam, 0.42);

  const cos = Array.from({ length: steps }, (_, i) => Math.cos((i / steps) * Math.PI * 2));
  const sin = Array.from({ length: steps }, (_, i) => Math.sin((i / steps) * Math.PI * 2));
  const mcos = Array.from({ length: steps }, (_, i) => Math.cos(((i + 0.5) / steps) * Math.PI * 2));
  const msin = Array.from({ length: steps }, (_, i) => Math.sin(((i + 0.5) / steps) * Math.PI * 2));

  const rings: Pt2[][] = stations.map((st) =>
    Array.from({ length: steps }, (_, i) => iso([st.s, cy + st.r * cos[i]!, cz + st.r * sin[i]!], cam))
  );

  const nB = nS - 1;
  const bandIsFlat: boolean[] = [];
  const bandFacing: boolean[][] = [];
  const bandNormals: Pt3[][] = [];

  for (let k = 0; k < nB; k++) {
    const a = stations[k]!;
    const b = stations[k + 1]!;
    const ds = b.s - a.s;
    const dr = b.r - a.r;
    if (Math.abs(ds) < 1e-4) {
      bandIsFlat.push(true);
      const nearFace = dr < 0; // narrowing toward +X => +X normal (faces reader!)
      bandFacing.push(Array.from({ length: steps }, () => nearFace));
      bandNormals.push(Array.from({ length: steps }, () => [nearFace ? 1 : -1, 0, 0] as Pt3));
    } else {
      bandIsFlat.push(false);
      const len = Math.hypot(ds, dr) || 1;
      const nx = -dr / len;
      const nr = ds / len;
      const facing: boolean[] = [];
      const normals: Pt3[] = [];
      for (let i = 0; i < steps; i++) {
        const n: Pt3 = [nx, nr * mcos[i]!, nr * msin[i]!];
        normals.push(n);
        facing.push(dot3(n, view) > -0.015);
      }
      bandFacing.push(facing);
      bandNormals.push(normals);
    }
  }

  for (let k = 0; k < nB; k++) {
    const a = stations[k]!;
    const b = stations[k + 1]!;
    const bTone = a.tone ?? tone;
    const bPal = PALETTES[bTone];
    const bOutW = lw(cam, bPal.outlineW);
    const pA = rings[k]!;
    const pB = rings[k + 1]!;
    const facing = bandFacing[k]!;

    if (bandIsFlat[k]) {
      // Near-facing flat step (e.g. flange shoulder narrowing to smaller pipe).
      if (b.r < a.r && a.r > 0.03) {
        const faceFill = shadeFromNormal(bTone, [1, 0, 0], light);
        page.polygon(pA, { fill: faceFill });
        const prevFacing = k > 0 ? bandFacing[k - 1]! : Array.from({ length: steps }, () => false);
        for (let i = 0; i < steps; i++) {
          const j = (i + 1) % steps;
          const isSil = !prevFacing[i];
          page.line(pA[i]![0], pA[i]![1], pA[j]![0], pA[j]![1], {
            stroke: isSil ? bPal.outline : bPal.crease,
            lineWidth: isSil ? bOutW : crW,
          });
        }
      }
      continue;
    }

    const normals = bandNormals[k]!;
    for (let i = 0; i < steps; i++) {
      if (!facing[i]) continue;
      const j = (i + 1) % steps;
      const fill = shadeFromNormal(bTone, normals[i]!, light);
      page.polygon([pA[i]!, pA[j]!, pB[j]!, pB[i]!], { fill, stroke: fill, lineWidth: 0.25 });
    }

    if (a.knurl && a.knurl > 0 && cam.scale > 1.35) {
      const kCount = a.knurl;
      for (let m = 0; m < kCount; m++) {
        const ang = (m / kCount) * Math.PI * 2;
        const n: Pt3 = [0, Math.cos(ang), Math.sin(ang)];
        if (dot3(n, view) <= 0.14) continue;
        const q0 = iso([a.s, cy + a.r * Math.cos(ang), cz + a.r * Math.sin(ang)], cam);
        const q1 = iso([b.s, cy + b.r * Math.cos(ang), cz + b.r * Math.sin(ang)], cam);
        page.line(q0[0], q0[1], q1[0], q1[1], { stroke: bPal.crease, lineWidth: lw(cam, 0.34) });
      }
    }

    // Horizon silhouette lines.
    for (let i = 0; i < steps; i++) {
      if (facing[i] !== facing[(i - 1 + steps) % steps]) {
        page.line(pA[i]![0], pA[i]![1], pB[i]![0], pB[i]![1], {
          stroke: bPal.outline,
          lineWidth: bOutW,
        });
      }
    }

    // Far ring edge of this band.
    const prevWasOverhang = k > 0 && bandIsFlat[k - 1] && stations[k - 1]!.r < a.r;
    const prevWasShelf = k > 0 && bandIsFlat[k - 1] && stations[k - 1]!.r > a.r;
    for (let i = 0; i < steps; i++) {
      if (!facing[i]) continue;
      const j = (i + 1) % steps;
      const prevF = k > 0 ? bandFacing[k - 1]![i]! : false;
      if (k === 0 || prevWasOverhang || !prevF) {
        page.line(pA[i]![0], pA[i]![1], pA[j]![0], pA[j]![1], {
          stroke: bPal.outline,
          lineWidth: bOutW,
        });
      } else if (a.sharp || prevWasShelf) {
        page.line(pA[i]![0], pA[i]![1], pA[j]![0], pA[j]![1], {
          stroke: bPal.crease,
          lineWidth: crW,
        });
      }
    }
  }

  // Final near cap at stations[nS - 1].
  const nearSt = stations[nS - 1]!;
  if (!opts.noEndCap && nearSt.r > 0.03) {
    const lastTone = stations[nS - 2]!.tone ?? tone;
    const lastPal = PALETTES[lastTone];
    const lastOutW = lw(cam, lastPal.outlineW);
    const pNear = rings[nS - 1]!;
    const nearFill = shadeFromNormal(lastTone, [1, 0, 0], light);
    page.polygon(pNear, { fill: nearFill });

    const lastFacing = bandFacing[nB - 1]!;
    for (let i = 0; i < steps; i++) {
      const j = (i + 1) % steps;
      const isSil = !lastFacing[i];
      page.line(pNear[i]![0], pNear[i]![1], pNear[j]![0], pNear[j]![1], {
        stroke: isSil ? lastPal.outline : lastPal.crease,
        lineWidth: isSil ? lastOutW : crW,
      });
    }

    if (opts.openEnd && opts.openEnd.innerR > 0.05 && opts.openEnd.innerR < nearSt.r) {
      const ir = opts.openEnd.innerR;
      const innerPts = Array.from({ length: steps }, (_, i) =>
        iso([nearSt.s, cy + ir * cos[i]!, cz + ir * sin[i]!], cam)
      );
      page.polygon(innerPts, {
        fill: "#3D3D44",
        stroke: lastPal.outline,
        lineWidth: lw(cam, 0.55),
      });
      // Offset inner bore depth circle so you see the pipe wall thickness inside.
      const deepPts = Array.from({ length: steps }, (_, i) =>
        iso([nearSt.s, cy + ir * 0.8 * cos[i]! - ir * 0.14, cz + ir * 0.8 * sin[i]! - ir * 0.14], cam)
      );
      page.polygon(deepPts, { fill: "#202024" });
    }
  }
}

// ---------------------------------------------------------------------------
// Scale-aware extruded prism / beveled housing box
// ---------------------------------------------------------------------------

export function drawPrismZ(
  page: PdfPage,
  cam: IsoCamera,
  ring: readonly Pt2[],
  z: number,
  h: number,
  tone: DevTone = "focus",
  opts: { seamZ?: number; topBevel?: number } = {}
): void {
  const n = ring.length;
  if (n < 3) return;
  const pal = PALETTES[tone];
  const { view, light } = cameraVecs(cam);
  const outW = lw(cam, pal.outlineW);
  const crW = lw(cam, 0.42);
  const counter = signedArea(ring) > 0;

  const normals: Pt2[] = ring.map(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % n]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    return counter ? [dy / len, -dx / len] : [-dy / len, dx / len];
  });
  const facing = normals.map(([nx, ny]) => nx * view[0] + ny * view[1] > 1e-6);

  const top = ring.map(([x, y]) => iso([x, y, z + h], cam));
  const bot = ring.map(([x, y]) => iso([x, y, z], cam));

  if (h > 0) {
    for (let i = 0; i < n; i++) {
      if (!facing[i]) continue;
      const j = (i + 1) % n;
      const [nx, ny] = normals[i]!;
      const fill = shadeFromNormal(tone, [nx, ny, 0], light);
      page.polygon([top[i]!, top[j]!, bot[j]!, bot[i]!], { fill, stroke: fill, lineWidth: 0.25 });
    }
  }

  page.polygon(top, { fill: pal.top });

  // Optional horizontal split / lid seam wrapped cleanly around visible sides.
  if (opts.seamZ !== undefined && opts.seamZ > z + 0.05 && opts.seamZ < z + h - 0.05) {
    const seamPts = ring.map(([x, y]) => iso([x, y, opts.seamZ!], cam));
    for (const run of runsOf(facing, true)) {
      page.polyline(
        run.map((idx) => seamPts[idx]!),
        { stroke: pal.crease, lineWidth: lw(cam, 0.5) }
      );
    }
  }

  // Front top creases.
  for (const run of runsOf(facing, true)) {
    page.polyline(
      run.map((idx) => top[idx]!),
      { stroke: pal.crease, lineWidth: crW }
    );
  }
  // Back top silhouette.
  for (const run of runsOf(facing, false)) {
    page.polyline(
      run.map((idx) => top[idx]!),
      { stroke: pal.outline, lineWidth: outW }
    );
  }
  // Vertical corner creases between two facing flat walls (for sharp boxes/hexes).
  if (h > 0) {
    for (let i = 0; i < n; i++) {
      const prev = (i - 1 + n) % n;
      if (facing[prev] && facing[i]) {
        const dotN = normals[prev]![0] * normals[i]![0] + normals[prev]![1] * normals[i]![1];
        if (dotN < 0.85) {
          page.line(top[i]![0], top[i]![1], bot[i]![0], bot[i]![1], {
            stroke: pal.crease,
            lineWidth: crW,
          });
        }
      }
    }
    // Bottom front silhouette.
    for (const run of runsOf(facing, true)) {
      page.polyline(
        run.map((idx) => bot[idx]!),
        { stroke: pal.outline, lineWidth: outW }
      );
    }
    // Outer vertical silhouettes.
    for (let i = 0; i < n; i++) {
      if (facing[(i - 1 + n) % n] !== facing[i]) {
        page.line(top[i]![0], top[i]![1], bot[i]![0], bot[i]![1], {
          stroke: pal.outline,
          lineWidth: outW,
        });
      }
    }
  }
}

export function drawBox(
  page: PdfPage,
  cam: IsoCamera,
  plan: PlanRect,
  z: number,
  h: number,
  tone: DevTone = "focus",
  opts: { seamZ?: number; bevel?: number; steps?: number } = {}
): void {
  const b = opts.bevel ?? 0;
  if (b > 0.05 && h > b * 1.4 && plan.w > b * 3 && plan.d > b * 3) {
    drawPrismZ(page, cam, roundedRing(plan, opts.steps ?? 4), z, h - b, tone, { seamZ: opts.seamZ });
    drawPrismZ(
      page,
      cam,
      roundedRing(
        {
          x: plan.x + b,
          y: plan.y + b,
          w: plan.w - b * 2,
          d: plan.d - b * 2,
          r: Math.max(0.2, (plan.r ?? 0) - b * 0.7),
        },
        opts.steps ?? 4
      ),
      z + h - b,
      b,
      tone
    );
  } else {
    drawPrismZ(page, cam, roundedRing(plan, opts.steps ?? 4), z, h, tone, { seamZ: opts.seamZ });
  }
}

/** Machined 6-sided hex nut along Z with optional chamfered top washer ring. */
export function drawHexNutZ(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  r: number,
  z: number,
  h: number,
  tone: DevTone = "shade",
  opts: { chamfer?: boolean; angle?: number } = {}
): void {
  const a0 = opts.angle ?? Math.PI / 6;
  const ring: Pt2[] = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2 + a0;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
  drawPrismZ(page, cam, ring, z, h, tone);
  if (opts.chamfer && cam.scale > 1.2) {
    const pal = PALETTES[tone];
    const pts = circleRing(cx, cy, r * 0.84, 20).map(([x, y]) => iso([x, y, z + h], cam));
    page.polygon(pts, { stroke: pal.crease, lineWidth: lw(cam, 0.36) });
  }
}

/** Machined 6-sided hex nut / head along X (facing the reader). */
export function drawHexNutX(
  page: PdfPage,
  cam: IsoCamera,
  x0: number,
  x1: number,
  cy: number,
  cz: number,
  r: number,
  tone: DevTone = "shade"
): void {
  const pal = PALETTES[tone];
  const { view, light } = cameraVecs(cam);
  const outW = lw(cam, pal.outlineW);
  const crW = lw(cam, 0.4);
  const ring: Pt2[] = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    return [cy + r * Math.cos(a), cz + r * Math.sin(a)];
  });
  const far = ring.map(([y, z]) => iso([x0, y, z], cam));
  const near = ring.map(([y, z]) => iso([x1, y, z], cam));
  const normals: Pt3[] = ring.map(([ay, az], i) => {
    const [by, bz] = ring[(i + 1) % 6]!;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dy, dz) || 1;
    return [0, dz / len, -dy / len];
  });
  const facing = normals.map((n) => dot3(n, view) > 1e-6);

  for (let i = 0; i < 6; i++) {
    if (!facing[i]) continue;
    const j = (i + 1) % 6;
    const fill = shadeFromNormal(tone, normals[i]!, light);
    page.polygon([far[i]!, near[i]!, near[j]!, far[j]!], { fill, stroke: fill, lineWidth: 0.25 });
  }
  const nearFill = shadeFromNormal(tone, [1, 0, 0], light);
  page.polygon(near, { fill: nearFill });

  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    if (facing[i]) {
      page.line(far[i]![0], far[i]![1], far[j]![0], far[j]![1], { stroke: pal.outline, lineWidth: outW });
      page.line(near[i]![0], near[i]![1], near[j]![0], near[j]![1], { stroke: pal.crease, lineWidth: crW });
    } else {
      page.line(near[i]![0], near[i]![1], near[j]![0], near[j]![1], { stroke: pal.outline, lineWidth: outW });
    }
    if (facing[i] !== facing[(i + 5) % 6]) {
      page.line(far[i]![0], far[i]![1], near[i]![0], near[i]![1], { stroke: pal.outline, lineWidth: outW });
    } else if (facing[i] && facing[(i + 5) % 6]) {
      page.line(far[i]![0], far[i]![1], near[i]![0], near[i]![1], { stroke: pal.crease, lineWidth: crW });
    }
  }
}

// ---------------------------------------------------------------------------
// Real 3D mechanical details: glands, flanges, bolts, fins, gauges, panels
// ---------------------------------------------------------------------------

/** Stepped M16/M20 industrial cable gland with locknut, hex nut, and flex boot. */
export function drawCableGland(
  page: PdfPage,
  cam: IsoCamera,
  x: number,
  y: number,
  z: number,
  scale = 1
): Pt3 {
  const s = scale;
  // Base mounting flange washer
  drawLatheZ(
    page,
    cam,
    x,
    y,
    [
      { s: z, r: 2.35 * s, sharp: true },
      { s: z + 0.55 * s, r: 2.35 * s, sharp: true },
    ],
    "shade",
    { steps: 18 }
  );
  // Dark hex body nut
  drawHexNutZ(page, cam, x, y, 2.15 * s, z + 0.55 * s, 1.35 * s, "ink", { chamfer: true });
  // Domed compression nut + ribbed flexible strain-relief boot
  drawLatheZ(
    page,
    cam,
    x,
    y,
    [
      { s: z + 1.9 * s, r: 1.65 * s, sharp: true, tone: "shade" },
      { s: z + 2.45 * s, r: 1.55 * s, sharp: true, tone: "ink" },
      { s: z + 2.75 * s, r: 1.35 * s, sharp: true, tone: "ink" },
      { s: z + 3.05 * s, r: 1.2 * s, sharp: true, tone: "ink" },
      { s: z + 3.35 * s, r: 1.05 * s, tone: "ink" },
    ],
    "ink",
    { steps: 16 }
  );
  return [x, y, z + 3.35 * s];
}

/** Circular bolt pattern on a horizontal Z face (flanges, covers, motor heads). */
export function drawBoltCircleZ(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  z: number,
  ringR: number,
  count: number,
  boltR = 0.58,
  angle0 = 0.2
): void {
  const pts: { x: number; y: number; d: number }[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + angle0;
    const bx = cx + ringR * Math.cos(a);
    const by = cy + ringR * Math.sin(a);
    pts.push({ x: bx, y: by, d: depthOf([bx, by, z], cam) });
  }
  pts.sort((a, b) => a.d - b.d);
  for (const b of pts) {
    drawHexNutZ(page, cam, b.x, b.y, boltR, z, boltR * 0.72, "shade");
  }
}

/** Circular bolt pattern on a near-facing +X flange or dosing head face. */
export function drawBoltCircleX(
  page: PdfPage,
  cam: IsoCamera,
  x: number,
  cy: number,
  cz: number,
  ringR: number,
  count: number,
  boltR = 0.56,
  angle0 = 0.25
): void {
  const pts: { y: number; z: number; d: number }[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + angle0;
    const by = cy + ringR * Math.cos(a);
    const bz = cz + ringR * Math.sin(a);
    pts.push({ y: by, z: bz, d: depthOf([x, by, bz], cam) });
  }
  pts.sort((a, b) => a.d - b.d);
  for (const b of pts) {
    drawHexNutX(page, cam, x, x + boltR * 0.7, b.y, b.z, boltR, "shade");
  }
}

/** Tiny flat screw head on a Z face (lid corners, mounting ears). */
export function drawScrewHeadZ(
  page: PdfPage,
  cam: IsoCamera,
  x: number,
  y: number,
  z: number,
  r = 0.55
): void {
  const pts = circleRing(x, y, r, 12).map(([px, py]) => iso([px, py, z], cam));
  page.polygon(pts, { fill: "#D4D4DC", stroke: "#1D1D1F", lineWidth: lw(cam, 0.45) });
  const a = iso([x - r * 0.55, y - r * 0.3, z], cam);
  const b = iso([x + r * 0.55, y + r * 0.3, z], cam);
  page.line(a[0], a[1], b[0], b[1], { stroke: "#1D1D1F", lineWidth: lw(cam, 0.38) });
}

/** Tiny flat screw head on a +Y face (enclosure doors, connectors). */
export function drawScrewHeadY(
  page: PdfPage,
  cam: IsoCamera,
  x: number,
  y: number,
  z: number,
  r = 0.52
): void {
  const pts = circleRing(x, z, r, 12).map(([px, pz]) => iso([px, y, pz], cam));
  page.polygon(pts, { fill: "#D4D4DC", stroke: "#1D1D1F", lineWidth: lw(cam, 0.45) });
  const a = iso([x - r * 0.5, y, z - r * 0.35], cam);
  const b = iso([x + r * 0.5, y, z + r * 0.35], cam);
  page.line(a[0], a[1], b[0], b[1], { stroke: "#1D1D1F", lineWidth: lw(cam, 0.38) });
}

/** Recessed window / LCD / nameplate on a +Y face with real inset depth walls. */
export function drawRecessedPanelY(
  page: PdfPage,
  cam: IsoCamera,
  y: number,
  x: number,
  z: number,
  w: number,
  h: number,
  opts: { fill?: string; depth?: number; bezel?: string } = {}
): void {
  const d = opts.depth ?? 0.55;
  const fill = opts.fill ?? "#F4F4F7";
  const tl = iso([x, y, z + h], cam);
  const tr = iso([x + w, y, z + h], cam);
  const br = iso([x + w, y, z], cam);
  const bl = iso([x, y, z], cam);
  // Inner recessed back corners (pushed into -y).
  const itl = iso([x, y - d, z + h], cam);
  const itr = iso([x + w, y - d, z + h], cam);
  const ibr = iso([x + w, y - d, z], cam);
  const ibl = iso([x, y - d, z], cam);

  // Outer panel background
  page.polygon([tl, tr, br, bl], { fill });
  // Top shaded inner ceiling of recess
  page.polygon([tl, tr, itr, itl], { fill: "#B8B8C2" });
  // Left shaded inner wall of recess (visible from +X/+Y camera)
  page.polygon([tl, itl, ibl, bl], { fill: "#CFD0D8" });
  // Crisp recess boundary + outer rim
  page.polyline([ibl, itl, itr], { stroke: "#6E6E73", lineWidth: lw(cam, 0.36) });
  page.polygon([tl, tr, br, bl], {
    stroke: opts.bezel ?? "#1D1D1F",
    lineWidth: lw(cam, 0.65),
  });
  void ibr;
}

/** Slatted louvered ventilation grille on a +X face. */
export function drawLouversX(
  page: PdfPage,
  cam: IsoCamera,
  x: number,
  y: number,
  z0: number,
  widthY: number,
  heightZ: number,
  count: number
): void {
  // Subtle outer pressed frame
  const frame = [
    iso([x, y, z0], cam),
    iso([x, y + widthY, z0], cam),
    iso([x, y + widthY, z0 + heightZ], cam),
    iso([x, y, z0 + heightZ], cam),
  ];
  page.polygon(frame, { fill: "#E4E4EA", stroke: "#78787F", lineWidth: lw(cam, 0.45) });

  const step = heightZ / (count + 0.6);
  const slotH = step * 0.42;
  const padY = widthY * 0.08;
  for (let i = 0; i < count; i++) {
    const zs = z0 + step * (0.4 + i);
    const darkSlot = [
      iso([x + 0.02, y + padY, zs], cam),
      iso([x + 0.02, y + widthY - padY, zs], cam),
      iso([x + 0.02, y + widthY - padY, zs + slotH], cam),
      iso([x + 0.02, y + padY, zs + slotH], cam),
    ];
    page.polygon(darkSlot, { fill: "#383840" });
    // Thin bright louver lip catching top light right under the dark slot
    const p0 = iso([x + 0.04, y + padY, zs], cam);
    const p1 = iso([x + 0.04, y + widthY - padY, zs], cam);
    page.line(p0[0], p0[1], p1[0], p1[1], { stroke: "#FFFFFF", lineWidth: lw(cam, 0.45) });
  }
}

/** Circular dial pressure / position gauge protruding from a +Y face. */
export function drawDialGaugeY(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  y: number,
  cz: number,
  r: number,
  needleDeg = 42
): void {
  const steps = 20;
  // Short protruding dark bezel cylinder along +Y
  const back = Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return iso([cx + r * Math.cos(a), y, cz + r * Math.sin(a)], cam);
  });
  const front = Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return iso([cx + r * Math.cos(a), y + 0.9, cz + r * Math.sin(a)], cam);
  });
  page.polygon(back, { fill: "#3A3A42", stroke: "#1D1D1F", lineWidth: lw(cam, 0.65) });
  page.polygon(front, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: lw(cam, 0.72) });
  // Inner recessed dial ring
  const inner = Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return iso([cx + r * 0.8 * Math.cos(a), y + 0.92, cz + r * 0.8 * Math.sin(a)], cam);
  });
  page.polygon(inner, { fill: "#F6F6F8", stroke: "#86868B", lineWidth: lw(cam, 0.35) });
  // Radial dial tick marks
  for (let t = 0; t <= 6; t++) {
    const ang = ((-210 + (240 * t) / 6) * Math.PI) / 180;
    const p0 = iso([cx + r * 0.56 * Math.cos(ang), y + 0.94, cz + r * 0.56 * Math.sin(ang)], cam);
    const p1 = iso([cx + r * 0.76 * Math.cos(ang), y + 0.94, cz + r * 0.76 * Math.sin(ang)], cam);
    page.line(p0[0], p0[1], p1[0], p1[1], { stroke: "#1D1D1F", lineWidth: lw(cam, 0.36) });
  }
  // Pointer needle + center pivot
  const na = (needleDeg * Math.PI) / 180;
  const ctr = iso([cx, y + 0.96, cz], cam);
  const tip = iso([cx + r * 0.62 * Math.cos(na), y + 0.96, cz + r * 0.62 * Math.sin(na)], cam);
  page.line(ctr[0], ctr[1], tip[0], tip[1], { stroke: "#1D1D1F", lineWidth: lw(cam, 0.65), lineCap: "round" });
  page.circle(ctr[0], ctr[1], lw(cam, 0.55), { fill: "#1D1D1F" });
}

/**
 * True 3D longitudinal cooling fins around a horizontal TEFC motor barrel (+X).
 * Sorted back-to-front by camera depth so fins wrap realistically around the body.
 */
export function drawAxialFinsX(
  page: PdfPage,
  cam: IsoCamera,
  x0: number,
  x1: number,
  cy: number,
  cz: number,
  rCore: number,
  finH: number,
  count: number,
  tone: DevTone = "focus"
): void {
  const { view, light } = cameraVecs(cam);
  const pal = PALETTES[tone];
  const halfT = 0.16;
  const fins: { a: number; d: number }[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + Math.PI / count;
    const ny = Math.cos(a);
    const nz = Math.sin(a);
    // Only draw fins on the viewer-facing side of the barrel.
    if (ny * view[1] + nz * view[2] < -0.15) continue;
    const xm = (x0 + x1) / 2;
    fins.push({ a, d: depthOf([xm, cy + (rCore + finH * 0.5) * ny, cz + (rCore + finH * 0.5) * nz], cam) });
  }
  fins.sort((u, v) => u.d - v.d);

  for (const { a } of fins) {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // Tangent around circle
    const ty = -sa;
    const tz = ca;
    const rOut = rCore + finH;

    // Determine which side face of the thin fin is facing the viewer
    const sideSign = ty * view[1] + tz * view[2] >= 0 ? 1 : -1;
    const sN: Pt3 = [0, ty * sideSign, tz * sideSign];
    const sideFill = shadeFromNormal(tone, sN, light);
    const topFill = shadeFromNormal(tone, [0, ca, sa], light);

    // Side wall of fin
    const sQuad: Pt2[] = [
      iso([x0, cy + rCore * ca + ty * halfT * sideSign, cz + rCore * sa + tz * halfT * sideSign], cam),
      iso([x1, cy + rCore * ca + ty * halfT * sideSign, cz + rCore * sa + tz * halfT * sideSign], cam),
      iso([x1, cy + rOut * ca + ty * halfT * sideSign, cz + rOut * sa + tz * halfT * sideSign], cam),
      iso([x0, cy + rOut * ca + ty * halfT * sideSign, cz + rOut * sa + tz * halfT * sideSign], cam),
    ];
    page.polygon(sQuad, { fill: sideFill, stroke: pal.crease, lineWidth: lw(cam, 0.32) });

    // Outer crest of fin
    const cQuad: Pt2[] = [
      iso([x0, cy + rOut * ca - ty * halfT, cz + rOut * sa - tz * halfT], cam),
      iso([x1, cy + rOut * ca - ty * halfT, cz + rOut * sa - tz * halfT], cam),
      iso([x1, cy + rOut * ca + ty * halfT, cz + rOut * sa + tz * halfT], cam),
      iso([x0, cy + rOut * ca + ty * halfT, cz + rOut * sa + tz * halfT], cam),
    ];
    page.polygon(cQuad, { fill: topFill, stroke: pal.outline, lineWidth: lw(cam, 0.4) });

    // Near end cap of fin
    const eQuad: Pt2[] = [
      iso([x1, cy + rCore * ca - ty * halfT, cz + rCore * sa - tz * halfT], cam),
      iso([x1, cy + rOut * ca - ty * halfT, cz + rOut * sa - tz * halfT], cam),
      iso([x1, cy + rOut * ca + ty * halfT, cz + rOut * sa + tz * halfT], cam),
      iso([x1, cy + rCore * ca + ty * halfT, cz + rCore * sa + tz * halfT], cam),
    ];
    page.polygon(eQuad, { fill: shadeFromNormal(tone, [1, 0, 0], light), stroke: pal.outline, lineWidth: lw(cam, 0.38) });
  }
}

/**
 * True 3D vertical cooling fins around a vertical TEFC motor stator (+Z).
 */
export function drawAxialFinsZ(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  z0: number,
  z1: number,
  rCore: number,
  finH: number,
  count: number,
  tone: DevTone = "focus"
): void {
  const { view, light } = cameraVecs(cam);
  const pal = PALETTES[tone];
  const halfT = 0.16;
  const fins: { a: number; d: number }[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + Math.PI / count;
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    if (nx * view[0] + ny * view[1] < -0.15) continue;
    fins.push({
      a,
      d: depthOf([cx + (rCore + finH * 0.5) * nx, cy + (rCore + finH * 0.5) * ny, (z0 + z1) / 2], cam),
    });
  }
  fins.sort((u, v) => u.d - v.d);

  for (const { a } of fins) {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const tx = -sa;
    const ty = ca;
    const rOut = rCore + finH;
    const sideSign = tx * view[0] + ty * view[1] >= 0 ? 1 : -1;
    const sideFill = shadeFromNormal(tone, [tx * sideSign, ty * sideSign, 0], light);
    const crestFill = shadeFromNormal(tone, [ca, sa, 0], light);

    const sQuad: Pt2[] = [
      iso([cx + rCore * ca + tx * halfT * sideSign, cy + rCore * sa + ty * halfT * sideSign, z0], cam),
      iso([cx + rOut * ca + tx * halfT * sideSign, cy + rOut * sa + ty * halfT * sideSign, z0], cam),
      iso([cx + rOut * ca + tx * halfT * sideSign, cy + rOut * sa + ty * halfT * sideSign, z1], cam),
      iso([cx + rCore * ca + tx * halfT * sideSign, cy + rCore * sa + ty * halfT * sideSign, z1], cam),
    ];
    page.polygon(sQuad, { fill: sideFill, stroke: pal.crease, lineWidth: lw(cam, 0.32) });

    const cQuad: Pt2[] = [
      iso([cx + rOut * ca - tx * halfT, cy + rOut * sa - ty * halfT, z0], cam),
      iso([cx + rOut * ca + tx * halfT, cy + rOut * sa + ty * halfT, z0], cam),
      iso([cx + rOut * ca + tx * halfT, cy + rOut * sa + ty * halfT, z1], cam),
      iso([cx + rOut * ca - tx * halfT, cy + rOut * sa - ty * halfT, z1], cam),
    ];
    page.polygon(cQuad, { fill: crestFill, stroke: pal.outline, lineWidth: lw(cam, 0.4) });

    const tQuad: Pt2[] = [
      iso([cx + rCore * ca - tx * halfT, cy + rCore * sa - ty * halfT, z1], cam),
      iso([cx + rOut * ca - tx * halfT, cy + rOut * sa - ty * halfT, z1], cam),
      iso([cx + rOut * ca + tx * halfT, cy + rOut * sa + ty * halfT, z1], cam),
      iso([cx + rCore * ca + tx * halfT, cy + rCore * sa + ty * halfT, z1], cam),
    ];
    page.polygon(tQuad, { fill: pal.top, stroke: pal.outline, lineWidth: lw(cam, 0.36) });
  }
}

/**
 * 3D shaded cylindrical tube/pipe along any 3D polyline (for immersion heater
 * U-bend elements, compressor discharge lines, and chemical dosing tubes).
 */
export function drawTube3d(
  page: PdfPage,
  cam: IsoCamera,
  pts3: readonly Pt3[],
  radius3d: number,
  tone: DevTone = "shade"
): void {
  if (pts3.length < 2) return;
  const pts = pts3.map((p) => iso(p, cam));
  const diamPx = Math.max(1.6, radius3d * 2 * cam.scale * Math.sqrt(1.6));
  const pal = PALETTES[tone];
  const core = tone === "ink" ? "#4A4A53" : tone === "focus" ? "#E8E8EE" : "#D6D6DE";
  const hi = tone === "ink" ? "#7C7C88" : "#FFFFFF";
  // Outer dark silhouette
  page.polyline(pts, { stroke: pal.outline, lineWidth: diamPx + lw(cam, 1.3), lineCap: "round" });
  // Cylindrical core body
  page.polyline(pts, { stroke: core, lineWidth: diamPx, lineCap: "round" });
  // Specular highlight shifted slightly up-left
  const hiPts: Pt2[] = pts.map(([x, y]) => [x - diamPx * 0.14, y - diamPx * 0.16]);
  page.polyline(hiPts, { stroke: hi, lineWidth: Math.max(0.45, diamPx * 0.3), lineCap: "round" });
}
