/**
 * Drawing kit of the beginner wiring cards: thick wires you can follow with a
 * finger, terminal strips, lever clips, relays and the front of the PLC
 * modules hole by hole. Black and white only: wires differ by their filling
 * (black = +24 V, white = 0 V, grey = signal, striped = earth). A hole is only
 * an outline until a wire ends in it, so the eye finds the ones in use.
 */
import { boardSpec, type BoardPin } from "../boardLayout";
import type { PlanModuleType, PlanPlatform } from "../plcWiringPlan";
import {
  drawMarker,
  FILL,
  FILL_DARK,
  fillTextSafe,
  GREY,
  GREY_DARK,
  GREY_LIGHT,
  INK,
  INK_SOFT,
  PAPER,
} from "./manualStyle";
import { measureText, type PdfPage } from "./pdfWriter";

export type P2 = [number, number];
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------------------
// Wires and cables
// ---------------------------------------------------------------------------

/** `low`: +3.3 V and +5 V. `twin`: the two wires of a probe that have the same colour. */
export type WireLook = "plus" | "low" | "minus" | "signal" | "earth" | "twin";

const WIRE_CORE: Record<WireLook, string | null> = {
  plus: null,
  low: null,
  minus: PAPER,
  signal: "#B9B9BE",
  earth: PAPER,
  twin: PAPER,
};

export const WIRE_W = 4.8;

const towards = ([x, y]: P2, [tx, ty]: P2, by: number): P2 => {
  const l = Math.hypot(tx - x, ty - y) || 1;
  const k = Math.min(by, l / 2) / l;
  return [x + (tx - x) * k, y + (ty - y) * k];
};

/** Corners of a path rounded with radius `r`; a step of a few points becomes a gentle slope. */
export function bend(path: readonly P2[], r: number): P2[] {
  if (path.length < 3) return [...path];
  const pts = [...path];
  for (let i = 1; i + 2 < pts.length; i++) {
    const [a, b, c, d] = [pts[i - 1]!, pts[i]!, pts[i + 1]!, pts[i + 2]!];
    if (Math.hypot(c[0] - b[0], c[1] - b[1]) > 7) continue;
    pts[i] = towards(b, a, 11);
    pts[i + 1] = towards(c, d, 11);
  }
  const out: P2[] = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1]!;
    const [cx, cy] = pts[i]!;
    const [nx, ny] = pts[i + 1]!;
    const l1 = Math.hypot(px - cx, py - cy) || 1;
    const l2 = Math.hypot(nx - cx, ny - cy) || 1;
    const c = Math.min(r, l1 / 2, l2 / 2);
    const a: P2 = [cx + ((px - cx) / l1) * c, cy + ((py - cy) / l1) * c];
    const b: P2 = [cx + ((nx - cx) / l2) * c, cy + ((ny - cy) / l2) * c];
    for (let s = 0; s <= 6; s++) {
      const t = s / 6;
      const u = 1 - t;
      out.push([
        u * u * a[0] + 2 * u * t * cx + t * t * b[0],
        u * u * a[1] + 2 * u * t * cy + t * t * b[1],
      ]);
    }
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/**
 * Lanes for wires that keep their order (from[i] to to[i], both ascending) so
 * that none crosses another. Slot 0 is the lane closest to the targets.
 */
export function laneSlots(from: readonly number[], to: readonly number[]): number[] {
  const slot = from.map(() => 0);
  for (let i = 0; i < from.length; ) {
    const up = to[i]! > from[i]!;
    let end = i;
    while (end < from.length && to[end]! > from[end]! === up) end++;
    for (let k = i; k < end; k++) slot[k] = up ? k - i : end - 1 - k;
    i = end;
  }
  return slot;
}

/** One thick wire. A white edge keeps it apart from anything it passes. */
export function drawWire(page: PdfPage, pts: readonly P2[], look: WireLook, w = WIRE_W): void {
  const path = bend(pts, w * 2);
  const base = { lineCap: "butt", lineJoin: "round" } as const;
  page.polyline(path, { stroke: PAPER, lineWidth: w + 3.4, ...base });
  page.polyline(path, { stroke: INK, lineWidth: w, ...base });
  if (look === "low") page.polyline(path, { stroke: PAPER, lineWidth: w * 0.24, ...base });
  const core = WIRE_CORE[look];
  if (!core) return;
  page.polyline(path, { stroke: core, lineWidth: w * 0.6, ...base });
  if (look === "earth") {
    page.polyline(path, { stroke: INK, lineWidth: w * 0.6, dash: [w * 0.9, w * 0.9], ...base });
  }
  if (look === "twin") page.polyline(path, { stroke: INK, lineWidth: w * 0.2, ...base });
}

/**
 * Jacketed cable between a device and the point where its wires come out.
 * `end: "sleeve"` finishes it with a slim shrink sleeve instead of the wide cut end.
 */
export function drawCable(page: PdfPage, pts: readonly P2[], w = 10, end: "cut" | "sleeve" = "cut"): void {
  const path = bend(pts, w * 1.7);
  const base = { lineCap: "butt", lineJoin: "round" } as const;
  page.polyline(path, { stroke: PAPER, lineWidth: w + 3.4, ...base });
  page.polyline(path, { stroke: INK, lineWidth: w, ...base });
  page.polyline(path, { stroke: "#D8D8DD", lineWidth: w - 2.4, ...base });
  page.polyline(path, { stroke: "#F3F3F5", lineWidth: w * 0.24, ...base });
  // Cut end of the jacket.
  const [ex, ey] = pts[pts.length - 1]!;
  const [bx, by] = pts[pts.length - 2]!;
  const l = Math.hypot(ex - bx, ey - by) || 1;
  const [ux, uy] = [(ex - bx) / l, (ey - by) / l];
  if (end === "sleeve") {
    page.line(ex - ux * 3.2, ey - uy * 3.2, ex, ey, { stroke: INK, lineWidth: w + 0.5, lineCap: "butt" });
    page.line(ex - ux * 2.6, ey - uy * 2.6, ex - ux * 0.6, ey - uy * 0.6, { stroke: "#5A5A60", lineWidth: w * 0.2, lineCap: "butt" });
    return;
  }
  page.line(ex - ux * 3.6, ey - uy * 3.6, ex, ey, { stroke: INK, lineWidth: w + 2.4, lineCap: "butt" });
}

/** Ferrule at a wire end: `tip` is inside the hole, `from` where the wire comes from. */
function drawFerrule(page: PdfPage, tip: P2, from: P2, w: number): void {
  const l = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
  const [ux, uy] = [(tip[0] - from[0]) / l, (tip[1] - from[1]) / l];
  const at = (d: number): P2 => [tip[0] - ux * d, tip[1] - uy * d];
  const seg = (a: P2, b: P2, stroke: string, lineWidth: number) =>
    page.line(a[0], a[1], b[0], b[1], { stroke, lineWidth, lineCap: "butt" });
  seg(at(5.2), at(-1.4), INK, w * 0.78);
  seg(at(4.6), at(-0.7), PAPER, w * 0.44);
  seg(at(10.4), at(4.6), INK, w + 2.4);
  seg(at(9.6), at(5.4), GREY_LIGHT, w + 0.8);
}

/** Plug of a jumper wire, pushed onto a pin at `tip`. */
function drawJumperPlug(page: PdfPage, tip: P2, from: P2, w: number): void {
  const l = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
  const [ux, uy] = [(tip[0] - from[0]) / l, (tip[1] - from[1]) / l];
  const at = (d: number): P2 => [tip[0] - ux * d, tip[1] - uy * d];
  const [a, b] = [at(12), at(-3.4)];
  page.line(a[0], a[1], b[0], b[1], { stroke: PAPER, lineWidth: w + 5, lineCap: "butt" });
  page.line(a[0], a[1], b[0], b[1], { stroke: INK, lineWidth: w + 3.2, lineCap: "butt" });
  const [c, d] = [at(9.4), at(2.4)];
  page.line(c[0], c[1], d[0], d[1], { stroke: GREY, lineWidth: 1.2, lineCap: "butt" });
}

/** Hole nobody uses in this picture. */
function drawFreeHole(page: PdfPage, cx: number, cy: number, r: number): void {
  page.circle(cx, cy, r, { fill: PAPER, stroke: GREY, lineWidth: 0.7 });
}

/** Hole a wire ends in. */
export function drawUsedHole(page: PdfPage, at: P2, r = 3.7): void {
  page.circle(at[0], at[1], r, { fill: INK });
}

/** What a wire end wears: a ferrule in a hole, or a jumper plug on a pin. */
export type LeadEnd = boolean | "pin";

/**
 * A wire whose ends may sit in terminal holes: a hole end gets a ferrule and
 * `pts` then starts or ends at the centre of the hole.
 */
export function drawLead(
  page: PdfPage,
  pts: readonly P2[],
  look: WireLook,
  ends: { start?: LeadEnd; end?: LeadEnd } = {},
  w = WIRE_W
): void {
  const path = pts.map((p) => [...p] as P2);
  const n = path.length;
  const pull = (hole: P2, next: P2): P2 => {
    const l = Math.hypot(next[0] - hole[0], next[1] - hole[1]) || 1;
    return [hole[0] + ((next[0] - hole[0]) / l) * 7, hole[1] + ((next[1] - hole[1]) / l) * 7];
  };
  if (ends.start) path[0] = pull(pts[0]!, pts[1]!);
  if (ends.end) path[n - 1] = pull(pts[n - 1]!, pts[n - 2]!);
  if (ends.start === true) drawUsedHole(page, pts[0]!);
  if (ends.end === true) drawUsedHole(page, pts[n - 1]!);
  drawWire(page, path, look, w);
  const finish = (kind: LeadEnd | undefined, tip: P2, from: P2) => {
    if (kind === "pin") drawJumperPlug(page, tip, from, w);
    else if (kind) drawFerrule(page, tip, from, w);
  };
  finish(ends.start, pts[0]!, pts[1]!);
  finish(ends.end, pts[n - 1]!, pts[n - 2]!);
}

/** Number disc of a wire; the same number sits at both of its ends. */
export function drawDisc(page: PdfPage, at: P2, n: number, r = 6): void {
  drawMarker(page, at[0], at[1], n, r);
}

/** Black label with white letters: the hole a wire goes into. */
export function drawTag(page: PdfPage, cx: number, cy: number, text: string, size = 7.6): number {
  const w = Math.max(size * 1.5, measureText(text, size, "bold") + 4.4);
  const h = size + 2.6;
  page.roundRect(cx - w / 2 - 0.9, cy - h / 2 - 0.9, w + 1.8, h + 1.8, 2.4, { fill: PAPER });
  page.roundRect(cx - w / 2, cy - h / 2, w, h, 1.8, { fill: INK });
  page.text(text, cx, cy + size * 0.36, { size, font: "bold", color: PAPER, align: "center" });
  return w;
}

/** Small lettering beside a wire ("+", "−", "0–10 V"). */
export function drawLeadLabel(
  page: PdfPage,
  x: number,
  y: number,
  text: string,
  align: "left" | "center" | "right" = "center",
  size = 9
): void {
  const w = measureText(text, size, "bold") + 5;
  const x0 = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  page.roundRect(x0, y - size / 2 - 1.4, w, size + 2.8, 2, { fill: PAPER });
  page.text(text, x0 + w / 2, y + size * 0.36, { size, font: "bold", color: INK, align: "center" });
}

// ---------------------------------------------------------------------------
// Terminal strips: +24 V (black) and 0 V (white)
// ---------------------------------------------------------------------------

export const STRIP_H = 30;
const STRIP_PITCH = 13;
const STRIP_LABEL = 46;

export function stripWidth(holes: number): number {
  return STRIP_LABEL + holes * STRIP_PITCH;
}

export interface Strip {
  box: Box;
  /** Centre of hole `i`, counted from the end without the label. */
  hole: (i: number) => P2;
  /** The same in the lower row of a strip with `entry: "both"`. */
  low: (i: number) => P2;
}

/** A row of joined terminals. `entry` is the edge the wires come in from. */
export function drawStrip(
  page: PdfPage,
  x: number,
  y: number,
  opts: {
    look: Exclude<WireLook, "earth" | "twin">;
    label: string;
    holes: number;
    entry: "top" | "bottom" | "both";
    labelAt: "left" | "right";
  }
): Strip {
  const w = stripWidth(opts.holes);
  const dark = opts.look === "plus" || opts.look === "low";
  const labelFill = { plus: INK, low: "#636368", minus: PAPER, signal: "#C9C9CE" }[opts.look];
  const atLeft = opts.labelAt === "left";
  const lx = atLeft ? x : x + w - STRIP_LABEL;
  const hx0 = atLeft ? x + STRIP_LABEL : x;
  page.roundRect(x + 2, y + 2, w, STRIP_H, 3, { fill: GREY_LIGHT });
  page.roundRect(x, y, w, STRIP_H, 3, { fill: FILL });
  page.clipRoundRect(x, y, w, STRIP_H, 3, () => {
    page.rect(lx, y, STRIP_LABEL, STRIP_H, { fill: labelFill });
  });
  const divider = atLeft ? lx + STRIP_LABEL : lx;
  page.line(divider, y, divider, y + STRIP_H, { stroke: INK, lineWidth: 1 });
  page.roundRect(x, y, w, STRIP_H, 3, { stroke: INK, lineWidth: 1.2 });
  fillTextSafe(page, opts.label, lx + STRIP_LABEL / 2, y + STRIP_H / 2 + 4.2, {
    size: 12,
    minSize: 7,
    font: "bold",
    color: dark ? PAPER : INK,
    align: "center",
    maxWidth: STRIP_LABEL - 6,
  });
  const both = opts.entry === "both";
  const rows = both ? [y + 7, y + STRIP_H - 7] : [opts.entry === "bottom" ? y + STRIP_H - 7.5 : y + 7.5];
  const by = both ? y + STRIP_H / 2 : opts.entry === "bottom" ? y + 9 : y + STRIP_H - 9;
  const hx = (i: number) => hx0 + (i + 0.5) * STRIP_PITCH;
  for (let i = 0; i < opts.holes; i++) {
    if (i) page.line(hx0 + i * STRIP_PITCH, y + 1, hx0 + i * STRIP_PITCH, y + STRIP_H - 1, { stroke: GREY_LIGHT, lineWidth: 0.7 });
    for (const hy of rows) drawFreeHole(page, hx(i), hy, 3.5);
  }
  // The bar that joins all holes.
  const bar = both ? 3 : 4;
  const from = hx(0) - 3;
  const to = hx(opts.holes - 1) + 3;
  page.line(from, by, to, by, { stroke: INK, lineWidth: bar, lineCap: "round" });
  const core = WIRE_CORE[opts.look];
  if (core) page.line(from, by, to, by, { stroke: core, lineWidth: bar - 2, lineCap: "round" });
  const pick = (i: number) => hx(atLeft ? opts.holes - 1 - i : i);
  return {
    box: { x, y, w, h: STRIP_H },
    hole: (i) => [pick(i), rows[0]!],
    low: (i) => [pick(i), rows[rows.length - 1]!],
  };
}

/** Earth symbol: a stem with three bars. */
export function drawEarthSign(page: PdfPage, cx: number, y: number, s = 1): void {
  page.line(cx, y, cx, y + 6 * s, { stroke: INK, lineWidth: 1.5 * s });
  [6.5, 4.2, 1.9].forEach((half, i) => {
    const ly = y + (6 + i * 2.9) * s;
    page.line(cx - half * s, ly, cx + half * s, ly, { stroke: INK, lineWidth: 1.5 * s });
  });
}

/** Earth terminal of the rail, wire hole at the bottom. */
export function drawEarthTerminal(page: PdfPage, x: number, y: number, label: string): P2 {
  const w = STRIP_LABEL + STRIP_PITCH * 2;
  page.roundRect(x + 2, y + 2, w, STRIP_H, 3, { fill: GREY_LIGHT });
  page.roundRect(x, y, w, STRIP_H, 3, { fill: PAPER, stroke: INK, lineWidth: 1.2 });
  drawEarthSign(page, x + w - 13, y + 5, 0.72);
  fillTextSafe(page, label, x + (w - 26) / 2 + 2, y + STRIP_H / 2 + 3.6, {
    size: 10,
    minSize: 6.5,
    font: "bold",
    color: INK,
    align: "center",
    maxWidth: w - 32,
  });
  const at: P2 = [x + w - 13, y + STRIP_H - 6];
  page.circle(at[0], at[1], 3.7, { fill: INK });
  return at;
}

// ---------------------------------------------------------------------------
// Lever clip that joins wires
// ---------------------------------------------------------------------------

export const CLIP_H = 30;
const CLIP_PITCH = 14;

/** Lever clip with its wire holes at the top; returns the hole centres. */
export function drawClip(page: PdfPage, cx: number, y: number, ports = 3): P2[] {
  const w = ports * CLIP_PITCH + 5;
  const x = cx - w / 2;
  page.roundRect(x + 1.8, y + 1.8, w, CLIP_H, 4, { fill: GREY_LIGHT });
  page.roundRect(x, y, w, CLIP_H, 4, { fill: PAPER, stroke: INK, lineWidth: 1.2 });
  const at: P2[] = [];
  for (let i = 0; i < ports; i++) {
    const px = x + 2.5 + (i + 0.5) * CLIP_PITCH;
    drawFreeHole(page, px, y + 6.2, 3.5);
    page.roundRect(px - 4.8, y + 12.5, 9.6, 14.5, 2, { fill: FILL_DARK, stroke: INK, lineWidth: 0.9 });
    page.line(px - 2.4, y + 23.4, px + 2.4, y + 23.4, { stroke: INK, lineWidth: 0.8 });
    at.push([px, y + 6.2]);
  }
  return at;
}

// ---------------------------------------------------------------------------
// Relay with the PLC side at the bottom and the device side at the top
// ---------------------------------------------------------------------------

export const RELAY_W = 58;
export const RELAY_H = 130;

export interface RelayPorts {
  c14: P2;
  c11: P2;
  a1: P2;
  a2: P2;
}

/** Terminal names of a rail relay; a relay board has COM, NO and IN instead. */
export interface RelayNames {
  c11: string;
  c14: string;
  a1: string;
  a2?: string;
}

const RAIL_RELAY: RelayNames = { c11: "11", c14: "14", a1: "A1", a2: "A2" };

/** `toPlc` is the side the PLC is on: A1 / A2 open to it, 11 / 14 to the other. */
export function drawRelay(page: PdfPage, x: number, y: number, toPlc: "left" | "right", names = RAIL_RELAY): RelayPorts {
  const w = RELAY_W;
  const h = RELAY_H;
  page.roundRect(x + 2.4, y + 2.4, w, h, 4, { fill: GREY_LIGHT });
  page.roundRect(x, y, w, h, 4, { fill: PAPER, stroke: INK, lineWidth: 1.3 });
  const zone = 42;
  page.clipRoundRect(x, y, w, h, 4, () => {
    page.rect(x, y + zone, w, h - zone * 2, { fill: FILL_DARK });
  });
  page.roundRect(x, y, w, h, 4, { stroke: INK, lineWidth: 1.3 });
  page.line(x, y + zone, x + w, y + zone, { stroke: INK, lineWidth: 0.9 });
  page.line(x, y + h - zone, x + w, y + h - zone, { stroke: INK, lineWidth: 0.9 });

  const plcX = toPlc === "right" ? x + w - 9 : x + 9;
  const devX = toPlc === "right" ? x + 9 : x + w - 9;
  const inner = toPlc === "right" ? 1 : -1;
  const port = (px: number, py: number, label: string, dir: number): P2 => {
    if (!label) return [px, py];
    page.circle(px, py, 4.6, { fill: INK });
    fillTextSafe(page, label, px + dir * 24, py + 4, { size: 11, minSize: 7, font: "bold", color: INK, align: "center", maxWidth: 34 });
    return [px, py];
  };
  const c11 = port(devX, y + 12, names.c11, inner);
  const c14 = port(devX, y + 31, names.c14, inner);
  const a1 = port(plcX, y + h - (names.a2 ? 31 : 21), names.a1, -inner);
  const a2 = port(plcX, y + h - 12, names.a2 ?? "", -inner);

  // Coil that moves the switch.
  const mx = x + w / 2;
  const my = y + h / 2;
  page.line(mx - 15, my - 12, mx - 6, my - 12, { stroke: INK, lineWidth: 1.4 });
  page.line(mx - 6, my - 12, mx + 8, my - 19, { stroke: INK, lineWidth: 1.8 });
  page.line(mx + 8, my - 12, mx + 15, my - 12, { stroke: INK, lineWidth: 1.4 });
  page.line(mx, my - 14, mx, my + 4, { stroke: INK, lineWidth: 1, dash: [2, 1.8] });
  page.rect(mx - 13, my + 5, 26, 13, { fill: PAPER, stroke: INK, lineWidth: 1.3 });
  page.line(mx - 6, my + 18, mx + 6, my + 5, { stroke: INK, lineWidth: 1.1 });
  return { c14, c11, a1, a2 };
}

// ---------------------------------------------------------------------------
// Front of a RevPi I/O module, as you look at it on the rail
// ---------------------------------------------------------------------------

export const MODULE_W = 84;
/** Plug or pin header of a board. */
export const PLUG_FILL = "#E6E6EA";
const TAB_FILL = "#CFCFD4";
const PLUG_X = 17;
const PLUG_W = 50;
const HOLE_PITCH = 10.8;
/** Hole centres of the left and right column from the module's left edge. */
const HOLE_X = { L: PLUG_X + 8, R: PLUG_X + PLUG_W / 2 + 8 } as const;
const PLUG_TOP = 40;

export function moduleHeight(pitch = HOLE_PITCH): number {
  return PLUG_TOP + 14 * pitch + 3 + 28;
}

export interface ModuleFront {
  box: Box;
  hole: (n: number) => P2;
  /** Where the black tag of a hole goes. */
  tagAt: (n: number) => P2;
  /** Pole `i` (0–3, from the left) of the plug above or below. */
  pole: (plug: "x2" | "x4", i: number) => P2;
  pitch: number;
  type: PlanModuleType;
}

/** Pin or hole of a board by its number. */
export function pinLookup(type: PlanModuleType): (n: number) => BoardPin {
  const byN = new Map((boardSpec(type)?.pins ?? []).map((p) => [p.n, p]));
  return (n) => {
    const pin = byN.get(n);
    if (!pin) throw new Error(`${type} has no hole ${n}`);
    return pin;
  };
}

/** What a hole is called on the sheet: its output / input, or its number. */
export function holeName(type: PlanModuleType, pin: BoardPin): string {
  if (type === "ads1115" || type === "mcp4728") return pin.name;
  if (type === "revpi_aio" || type === "revpi_mio" || type === "gpio" || type === "mcp23017") return String(pin.n ?? "");
  return pin.role === "channel" ? pin.name.replace(/\s+/g, "") : "";
}

/** Text printed next to the four corners of the plug on the real housing. */
function cornerPrints(type: PlanModuleType): { top: [string, string]; bottom: [string, string] } {
  if (type === "revpi_dio") return { top: ["O2", "O1"], bottom: ["I2", "I1"] };
  if (type === "revpi_do") return { top: ["O2", "O1"], bottom: ["", ""] };
  if (type === "revpi_di") return { top: ["", ""], bottom: ["I2", "I1"] };
  return { top: ["28", "27"], bottom: ["2", "1"] };
}

/** Four-pole screw plug with the text printed on the housing next to it; dark when the wires go there. */
function drawScrewPlug(page: PdfPage, x: number, y: number, prints: readonly string[], printY: number, active: boolean): void {
  const h = 14;
  page.roundRect(x + 5, y, MODULE_W - 10, h, 2, { fill: active ? INK_SOFT : FILL_DARK, stroke: active ? INK : GREY, lineWidth: active ? 0.9 : 0.7 });
  for (let i = 0; i < 4; i++) {
    const cx = x + 14 + i * 18.6;
    page.circle(cx, y + h / 2, 4.2, { fill: active ? GREY : PAPER, stroke: active ? INK : GREY, lineWidth: 0.7 });
    page.line(cx - 2.6, y + h / 2 + 1.8, cx + 2.6, y + h / 2 - 1.8, { stroke: active ? INK : GREY, lineWidth: active ? 1 : 0.7 });
    page.text(prints[i] ?? "", cx, printY, { size: 5.2, font: active ? "bold" : "regular", color: active ? INK : GREY_DARK, align: "center" });
  }
}

/** `plug`: the screw plug the wires of this picture go to, when it is not the big one. */
export function drawModuleFront(
  page: PdfPage,
  x: number,
  y: number,
  type: PlanModuleType,
  number: number | null,
  pitch = HOLE_PITCH,
  plug?: "x2" | "x4"
): ModuleFront {
  const h = moduleHeight(pitch);
  const spec = boardSpec(type);
  const pins = spec?.pins ?? [];
  page.roundRect(x + 3, y + 3, MODULE_W, h, 4, { fill: GREY_LIGHT });
  page.roundRect(x, y, MODULE_W, h, 4, { fill: FILL, stroke: INK, lineWidth: 1.4 });

  // Plug or cover at the top, supply plug at the bottom.
  const top = spec?.top;
  if (top) drawScrewPlug(page, x, y + 1.5, top.pins.length ? top.pins : ["4", "3", "2", "1"], y + 20.4, plug === "x2");
  else page.roundRect(x + 5, y + 1.5, MODULE_W - 10, 14, 2, { fill: FILL_DARK, stroke: GREY, lineWidth: 0.7 });
  drawScrewPlug(page, x, y + h - 15.5, spec?.bottom?.pins ?? [], y + h - 17.2, plug === "x4");

  // Lights and name.
  page.rect(x + 7, y + 24, 3.4, 10, { fill: GREY });
  page.text("RevPi", x + 33, y + 26.6, { size: 5.6, font: "bold", color: INK });
  page.text(spec?.model?.replace("RevPi ", "") ?? "", x + 33, y + 34, { size: 8.4, font: "bold", color: INK });
  if (number !== null) {
    page.circle(x + 70, y + 28.6, 6.2, { fill: PAPER, stroke: INK, lineWidth: 1.1 });
    page.text(String(number), x + 70, y + 31.8, { size: 9, font: "bold", color: INK, align: "center" });
  }

  // Plug with 2 × 14 holes: a round hole for the wire, its release tab at the right.
  const plugY = y + PLUG_TOP;
  const plugH = 14 * pitch + 3;
  page.rect(x + PLUG_X, plugY, PLUG_W, plugH, { fill: PLUG_FILL, stroke: GREY_DARK, lineWidth: 0.9 });
  page.line(x + PLUG_X + PLUG_W / 2, plugY, x + PLUG_X + PLUG_W / 2, plugY + plugH, { stroke: GREY, lineWidth: 0.7 });
  const rowY = (row: number) => plugY + 1.5 + (row + 0.5) * pitch;
  const tabH = Math.min(7, pitch - 4);
  for (const pin of pins) {
    const cy = rowY(pin.row);
    const cx = x + HOLE_X[pin.side];
    drawFreeHole(page, cx, cy, Math.min(3.7, pitch * 0.35));
    page.rect(cx + 6.4, cy - tabH / 2, 7, tabH, { fill: TAB_FILL });
    const label = holeName(type, pin);
    if (label) {
      page.text(label, pin.side === "L" ? x + PLUG_X / 2 : x + MODULE_W - PLUG_X / 2, cy + 2.2, {
        size: 6,
        color: GREY_DARK,
        align: "center",
      });
    }
  }
  const prints = cornerPrints(type);
  const print = (text: string, side: "L" | "R", ty: number) =>
    page.text(text, x + HOLE_X[side] + 2, ty, { size: 5.4, font: "bold", color: INK, align: "center" });
  print(prints.top[0], "L", plugY - 1.6);
  print(prints.top[1], "R", plugY - 1.6);
  print(prints.bottom[0], "L", plugY + plugH + 5.4);
  print(prints.bottom[1], "R", plugY + plugH + 5.4);

  const pinOf = pinLookup(type);
  return {
    box: { x, y, w: MODULE_W, h },
    pitch,
    type,
    hole: (n) => [x + HOLE_X[pinOf(n).side], rowY(pinOf(n).row)],
    tagAt: (n) => [pinOf(n).side === "L" ? x + PLUG_X / 2 - 3 : x + MODULE_W - PLUG_X / 2 + 3, rowY(pinOf(n).row)],
    pole: (plug, i) => [x + 14 + i * 18.6, plug === "x2" ? y + 8.5 : y + h - 8.5],
  };
}

/** Black tags over the names of the holes in use (drawn after the wires). */
export function drawHoleTags(page: PdfPage, front: ModuleFront, holes: readonly number[]): void {
  const pinOf = pinLookup(front.type);
  for (const n of holes) {
    const [cx, cy] = front.tagAt(n);
    drawTag(page, cx, cy, holeName(front.type, pinOf(n)), Math.min(8, front.pitch - 3.2));
  }
}

// ---------------------------------------------------------------------------
// Front of the PLC itself: only its supply plug X4 matters for the wiring
// ---------------------------------------------------------------------------

export interface BaseFront {
  box: Box;
  /** Pole `i` (0–3, from the left) of X4. */
  x4: (i: number) => P2;
}

export function baseWidth(platform: PlanPlatform): number {
  return platform === "revpi_core" ? 92 : platform === "revpi_compact" ? 230 : 140;
}

export function drawBaseFront(page: PdfPage, x: number, y: number, h: number, platform: PlanPlatform, name: string): BaseFront {
  const w = baseWidth(platform);
  page.roundRect(x + 3, y + 3, w, h, 4, { fill: GREY_LIGHT });
  page.roundRect(x, y, w, h, 4, { fill: FILL, stroke: INK, lineWidth: 1.4 });
  fillTextSafe(page, name, x + w / 2, y + 22, {
    size: 12,
    minSize: 8,
    font: "bold",
    color: INK,
    align: "center",
    maxWidth: w - 12,
  });
  const socket = (sx: number, sy: number, sw: number, sh: number) => {
    page.roundRect(sx, sy, sw, sh, 1.6, { fill: GREY_LIGHT, stroke: GREY_DARK, lineWidth: 0.9 });
    page.rect(sx + 3, sy + 3, sw - 6, sh - 6, { fill: GREY });
  };
  // Network and USB sockets, only as landmarks.
  const two = platform !== "revpi_core";
  socket(x + 12, y + 40, 30, 26);
  if (two) socket(x + 48, y + 40, 30, 26);
  socket(x + 12, y + 76, 34, 11);
  socket(x + 12, y + 92, 34, 11);
  // X4 at the bottom right.
  const pitch = 18.6;
  const pw = pitch * 4 + 1;
  const px = x + w - pw - 5;
  const py = y + h - 17;
  page.text("X4", px, py - 14, { size: 8, font: "bold", color: INK });
  page.roundRect(px, py, pw, 15, 2, { fill: INK_SOFT, stroke: INK, lineWidth: 0.9 });
  for (let i = 0; i < 4; i++) {
    const cx = px + 0.5 + (i + 0.5) * pitch;
    page.circle(cx, py + 7.5, 4.4, { fill: GREY, stroke: INK, lineWidth: 0.7 });
    page.line(cx - 2.7, py + 9.4, cx + 2.7, py + 5.6, { stroke: INK, lineWidth: 1 });
    page.text(["24V", "0V", "–", "–"][i]!, cx, py - 3.4, { size: 6.6, font: "bold", color: INK, align: "center" });
  }
  return { box: { x, y, w, h }, x4: (i) => [px + 0.5 + (i + 0.5) * pitch, py + 7.5] };
}

// ---------------------------------------------------------------------------
// 24 V power supply: mains poles at one side, 24 V poles at the other
// ---------------------------------------------------------------------------

export const PSU_W = 104;
export const PSU_H = 150;

export interface PsuPorts {
  mains: P2[];
  plus: P2;
  minus: P2;
}

export function drawPsu(page: PdfPage, x: number, y: number): PsuPorts {
  const w = PSU_W;
  const h = PSU_H;
  page.roundRect(x + 3, y + 3, w, h, 4, { fill: GREY_LIGHT });
  page.roundRect(x, y, w, h, 4, { fill: PAPER, stroke: INK, lineWidth: 1.4 });
  page.text("24 V", x + w / 2, y + h / 2 + 5, { size: 17, font: "bold", color: INK, align: "center" });
  const port = (px: number, py: number, label: string, dir: number): P2 => {
    page.circle(px, py, 4.6, { fill: INK });
    page.text(label, px + dir * 9, py + 3.8, { size: 10.5, font: "bold", color: INK, align: dir > 0 ? "left" : "right" });
    return [px, py];
  };
  return {
    mains: [
      port(x + 10, y + 22, "L", 1),
      port(x + 10, y + 42, "N", 1),
      port(x + 10, y + h - 22, "PE", 1),
    ],
    plus: port(x + w - 10, y + 22, "+V", -1),
    minus: port(x + w - 10, y + h - 22, "−V", -1),
  };
}
