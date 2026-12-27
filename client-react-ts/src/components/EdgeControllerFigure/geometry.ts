/**
 * Static art of the edge controller figure: a training board with a
 * Revolution Pi on a 35 mm DIN rail, wired into a slotted duct, with a pilot
 * lamp on the base. World units are millimetres: x runs along the rail, y out
 * of the board toward the viewer, z up. Everything is built once at load.
 */
import * as k from "../iso/iso-kit";
import type { Flat, Plan, Point3 } from "../iso/iso-kit";

export const WIDTH = 620;
export const HEIGHT = 480;

// --- Layout ------------------------------------------------------------------
const BASE: Plan = { x: -18, y: -30, w: 286, d: 176, r: 8 };
const BASE_Z = -14;
const FOOT_Z = -19;
const PLATE: Plan = { x: 0, y: -3, w: 222, d: 3, r: 0.8 };
const PLATE_TOP = 166;
const HOLDER: Plan = { x: -4, y: 0, w: 230, d: 8, r: 1 };
const HOLDER_TOP = 10;
const DUCT: Plan = { x: 6, y: 0, w: 210, d: 116, r: 1.5 };
const DUCT_Z0 = 12;
const DUCT_Z1 = 42;
const RAIL_X0 = 8;
const RAIL_X1 = 214;
const RAIL_Z0 = 84;
const RAIL_Z1 = 119;
const HAT_Y = 7.5;

type ModuleId = "psu" | "dio" | "aio" | "connect" | "relays" | "terminals";

const PSU = { x: 18, w: 34, front: 64, z0: 56, z1: 148 };
const DIO = { x: 54, w: 22.5, front: 100, z0: 54, z1: 150 };
const AIO = { x: 77, w: 22.5, front: 100, z0: 54, z1: 150 };
const CONNECT = { x: 100, w: 31, front: 100, z0: 54, z1: 150 };
const RELAY = { x: 134, w: 6.2, count: 4, front: 76, z0: 66, z1: 140 };
const TERMINAL = { x: 161, w: 5.2, count: 6, front: 50, z0: 72, z1: 132 };
const END_L = { x: 8, w: 8 };
const END_R = { x: 194.4, w: 8 };
const BOX: Plan = { x: 228, y: 30, w: 32, d: 34, r: 3 };
const BOX_TOP = 26;
const LAMP: [number, number] = [BOX.x + BOX.w / 2, BOX.y + BOX.d / 2];
const LABEL: Plan = { x: 6, y: 124, w: 64, d: 17, r: 2 };

export const P = k.fitProjection(
  [
    ...k.boxCorners(BASE, FOOT_Z, 0),
    [PLATE.x, PLATE.y, PLATE_TOP],
    [PLATE.x + PLATE.w, 0, PLATE_TOP],
    [LAMP[0], LAMP[1], BOX_TOP + 9],
  ],
  WIDTH,
  HEIGHT,
  { pad: 26, headroom: 10, azimuth: 58 }
);

// --- Helpers ---------------------------------------------------------------
const at = (point: Point3): Flat => k.iso(point, P);
const S = (paths: k.SolidPaths, style?: k.SolidStyle) => k.solidSvg(paths, style);
const L = (d: string, style?: k.LineStyle) => k.lineSvg(d, style);
const D = (points: Flat[], style?: { size?: number; tone?: k.Tone }) => k.dotsSvg(points, style);
const box = (plan: Plan, z0: number, z1: number, steps = 3, bevel = 0) => k.slabOf(plan, z0, z1 - z0, P, steps, bevel);
const n = (value: number) => Math.round(value * 100) / 100;
/** A group drawn in the vertical plane y (a front face): local (x, -z). */
const onFace = (y: number, body: string) => `<g transform="${k.sideMatrix([0, y], 0, P, "left")}">${body}</g>`;
const circleAt = (x: number, z: number, r: number, cls: string, extra = "") =>
  `<circle class="${cls}" cx="${n(x)}" cy="${n(-z)}" r="${r}"${extra}/>`;
const rectAt = (x0: number, z0: number, w: number, h: number, rx: number, cls: string, extra = "") =>
  `<rect class="${cls}" x="${n(x0)}" y="${n(-(z0 + h))}" width="${n(w)}" height="${n(h)}" rx="${rx}"${extra}/>`;
/** Printed text on a face: rule lines that may stop on the bare face. */
const ruleAt = (x0: number, x1: number, z: number, tone: k.LineTone = "lo") =>
  `<path class="iso-line" data-tone="${tone}" data-free="" d="M${n(x0)} ${n(-z)}H${n(x1)}"/>`;
/** A slotted screw head on a front face. */
const screwAt = (x: number, z: number, r = 1.05) =>
  `${circleAt(x, z, r, "edge-screw")}<path class="iso-line" data-tone="mid" d="M${n(x - r * 0.62)} ${n(-z + r * 0.36)}L${n(x + r * 0.62)} ${n(-z - r * 0.36)}"/>`;
const pathThrough = (points: Point3[]) => k.pathOf(points.map(at));
function curve(a: Point3, c1: Point3, c2: Point3, b: Point3, steps = 18): Point3[] {
  const out: Point3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push([0, 1, 2].map((j) => u * u * u * a[j] + 3 * u * u * t * c1[j] + 3 * u * t * t * c2[j] + t * t * t * b[j]) as Point3);
  }
  return out;
}
/** A wire with a ferrule dot at each end. */
const wire = (points: Point3[], tone: k.LineTone = "mid") =>
  `<g class="iso-wire edge-wire" data-tone="${tone}">${L(pathThrough(points), { tone })}${[points[0], points[points.length - 1]]
    .map((p) => {
      const [x, y] = at(p);
      return `<circle class="iso-wire-end" cx="${n(x)}" cy="${n(y)}" r="0.9"/>`;
    })
    .join("")}</g>`;
/** A thicker sheathed cable. */
const cable = (points: Point3[], className = "") => {
  const d = pathThrough(points);
  return `<g class="edge-cable${className ? ` ${className}` : ""}"><path class="edge-cable__sheath" d="${d}"/><path class="edge-cable__core" d="${d}"/></g>`;
};
const group = (attrs: string, body: string) => `<g ${attrs}>${body}</g>`;
/** Darker solids (plugs, terminal rows, jacks). */
const dark = (body: string) => `<g class="edge-dark">${body}</g>`;

// --- Base, plate, holder -------------------------------------------------------
function base(): string {
  const out = [`<path class="iso-halo" d="${k.haloOf(BASE, FOOT_Z, -BASE_Z, P)}"/>`];
  const feet = [...k.corners(BASE, 20)].sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));
  for (const [x, y] of feet) {
    out.push(S(k.cylinder(x, y, 8.5, FOOT_Z, 1.6, P, 28), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 6.6, FOOT_Z + 1.6, BASE_Z - FOOT_Z - 1.6, P, 28), { tone: "mid" }));
  }
  out.push(S(box(BASE, BASE_Z, 0, 8, 1.4), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(BASE, 5), 0, P), { tone: "faint" }));
  const screws = k.corners(BASE, 9);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.4, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.5 }));
  // Label plate with the controller's tag, the one engraved word in the drawing.
  out.push(S(box(LABEL, 0, 0.9, 4), { tone: "lo", crease: "none" }));
  out.push(L(k.planOutline(k.insetPlan(LABEL, 1.6), 0.9, P, 4), { tone: "faint" }));
  out.push(k.faceTextSvg(k.topMatrix([LABEL.x + 7, LABEL.y + 8.4], 0.9, P, "x"), "PLC-101", { size: 6.2, tone: "mid" }));
  out.push(L(k.lineOnTop([LABEL.x + 7, LABEL.y + 11.6], [LABEL.x + 40, LABEL.y + 11.6], 0.9, P), { tone: "lo", free: true }));
  out.push(L(k.lineOnTop([LABEL.x + 7, LABEL.y + 13.8], [LABEL.x + 30, LABEL.y + 13.8], 0.9, P), { tone: "faint", free: true }));
  out.push(D([at([LABEL.x + 3.4, LABEL.y + LABEL.d / 2, 0.9]), at([LABEL.x + LABEL.w - 3.4, LABEL.y + LABEL.d / 2, 0.9])], { size: 0.45 }));
  return out.join("");
}

function plate(): string {
  const out: string[] = [];
  out.push(S(box(PLATE, 0, PLATE_TOP, 2, 0.4), { tone: "mid" }));
  const screws: [number, number][] = [
    [7, PLATE_TOP - 7],
    [PLATE.w - 7, PLATE_TOP - 7],
  ];
  out.push(
    onFace(
      0,
      screws
        .map(([x, z]) => `${circleAt(x, z, 2.6, "edge-ring")}${circleAt(x, z, 1.1, "edge-screw")}`)
        .join("")
    )
  );
  out.push(S(box(HOLDER, 0, HOLDER_TOP, 2, 0.5), { tone: "mid" }));
  out.push(L(k.lineOnTop([HOLDER.x, HOLDER.y + 4], [HOLDER.x + HOLDER.w, HOLDER.y + 4], HOLDER_TOP, P), { tone: "faint" }));
  out.push(D([12, 70, 150, 214].map((x) => at([x, HOLDER.y + 4, HOLDER_TOP])), { size: 0.45 }));
  return out.join("");
}

// --- Duct and rail -------------------------------------------------------------
/** Slot centres along the duct; wires drop into the nearest one. */
const SLOT_PITCH = 7;
const SLOTS = Array.from({ length: Math.floor((DUCT.w - 8) / SLOT_PITCH) + 1 }, (_, i) => DUCT.x + 4 + i * SLOT_PITCH);
const slotNear = (x: number) => SLOTS.reduce((best, s) => (Math.abs(s - x) < Math.abs(best - x) ? s : best), SLOTS[0]);

function duct(): string {
  const out: string[] = [];
  const seam = k.sideSeam(DUCT, DUCT_Z1 - 3.2, P, 3);
  out.push(S(box(DUCT, DUCT_Z0, DUCT_Z1, 3, 0.5), { tone: "mid", inner: L(seam, { tone: "faint" }) }));
  const slots = SLOTS.map((x) => k.planOutline({ x: x - 1.25, y: 14, w: 2.5, d: DUCT.d - 20, r: 1.25 }, DUCT_Z1, P, 3)).join("");
  out.push(L(slots, { tone: "faint" }));
  return out.join("");
}

function rail(): string {
  const out: string[] = [];
  out.push(S(box({ x: RAIL_X0, y: 0, w: RAIL_X1 - RAIL_X0, d: 1.3, r: 0.2 }, RAIL_Z0, RAIL_Z1, 2), { tone: "mid" }));
  out.push(S(box({ x: RAIL_X0, y: 1.3, w: RAIL_X1 - RAIL_X0, d: HAT_Y - 1.3, r: 0.3 }, RAIL_Z0 + 4, RAIL_Z1 - 4, 2, 0.3), { tone: "mid" }));
  const slots: string[] = [];
  for (let x = RAIL_X0 + 6; x + 15 <= RAIL_X1 - 2; x += 25) slots.push(rectAt(x, (RAIL_Z0 + RAIL_Z1) / 2 - 2.6, 15, 5.2, 2.6, "edge-hole"));
  out.push(onFace(HAT_Y, slots.join("")));
  return out.join("");
}

function endStop(x: number): string {
  const plan: Plan = { x, y: 0, w: 8, d: 24, r: 1 };
  return (
    S(box(plan, RAIL_Z0 - 5, RAIL_Z1 + 5, 3, 0.4), { tone: "mid" }) +
    L(k.ring(x + 4, 15, 2, RAIL_Z1 + 5, P, 14), { tone: "lo" }) +
    D([at([x + 4, 15, RAIL_Z1 + 5])], { size: 0.5 })
  );
}

// --- Modules -----------------------------------------------------------------
type Part = { x: number; w: number; front: number; z0: number; z1: number };

function body(m: Part, tone: k.Tone = "hi", vents = false): string {
  const shell = box({ x: m.x, y: HAT_Y, w: m.w, d: m.front - HAT_Y, r: 1.3 }, m.z0, m.z1, 3, 0.5);
  const cover = box({ x: m.x + 0.9, y: m.front, w: m.w - 1.8, d: 0.6, r: 0.6 }, m.z0 + 1.2, m.z1 - 1.2, 3);
  // Cooling slots across the top, clear of the front edge.
  const count = vents ? Math.max(0, Math.floor((m.front - HAT_Y - 22) / 6)) : 0;
  const slots = Array.from({ length: count }, (_, i) =>
    k.planOutline({ x: m.x + 3.6, y: HAT_Y + 10 + i * 6, w: m.w - 7.2, d: 2.2, r: 1.1 }, m.z1, P, 3)
  ).join("");
  return S(shell, { tone }) + (slots ? L(slots, { tone: "lo" }) : "") + S(cover, { tone, crease: "none" });
}

/** A screw plug on a module front, with its screws in one or two rows. */
function plug(m: Part, z0: number, z1: number, rows: number, perRow: number): { svg: string; screws: number[] } {
  const plan: Plan = { x: m.x + 1.7, y: m.front + 0.6, w: m.w - 3.4, d: 5.2, r: 0.5 };
  const front = plan.y + plan.d;
  const pitch = plan.w / perRow;
  const xs = Array.from({ length: perRow }, (_, i) => plan.x + pitch * (i + 0.5));
  const zs = rows === 1 ? [(z0 + z1) / 2] : [z0 + (z1 - z0) * 0.72, z0 + (z1 - z0) * 0.3];
  const screws = zs.flatMap((z) => xs.map((x) => screwAt(x, z, Math.min(1.05, pitch * 0.3)))).join("");
  return { svg: dark(S(box(plan, z0, z1, 2, 0.3), { tone: "mid" })) + onFace(front, screws), screws: xs };
}

/** Status LEDs on a face: `data-led` names the live ones. */
const led = (x: number, z: number, name: string, on = false, blink = false) =>
  `${circleAt(x, z, 2.4, "edge-led-glow", ` data-glow="${name}"${on ? " data-on=\"\"" : ""}${blink ? " data-blink=\"\"" : ""}`)}${circleAt(x, z, 1.15, "edge-led", ` data-led="${name}"${on ? " data-on=\"\"" : ""}${blink ? " data-blink=\"\"" : ""}`)}`;

/** Wires from a plug's screws down into the duct, one slot each, never crossing. */
function drops(xs: number[], y: number, zTop: number): string {
  const sorted = [...xs].sort((a, b) => a - b);
  const centre = sorted.reduce((sum, x) => sum + x, 0) / sorted.length;
  const first = SLOTS.indexOf(slotNear(centre)) - Math.floor((sorted.length - 1) / 2);
  return sorted
    .map((x, i) => {
      const slot = SLOTS[Math.min(SLOTS.length - 1, Math.max(0, first + i))];
      return wire(curve([x, y, zTop], [x, y, zTop - 6], [slot, y, DUCT_Z1 + 6], [slot, y, DUCT_Z1], 10));
    })
    .join("");
}

function psu(): string {
  const m = { ...PSU };
  const out: string[] = [body(m, "hi", true)];
  const face: string[] = [];
  for (let i = 0; i < 5; i++) face.push(rectAt(m.x + 6, 92 + i * 4.2, m.w - 12, 2, 1, "edge-vent"));
  face.push(led(m.x + 8, 130, "psu-ok", true));
  face.push(`${circleAt(m.x + m.w - 9, 130, 2.4, "edge-screw")}<path class="iso-line" data-tone="mid" d="M${n(m.x + m.w - 10.6)} ${n(-130)}H${n(m.x + m.w - 7.4)}"/>`);
  face.push(ruleAt(m.x + 6, m.x + 20, 120), ruleAt(m.x + 6, m.x + 15, 117, "faint"));
  out.push(onFace(m.front + 0.6, face.join("")));
  // Screw terminal rows: DC out on top, AC in at the bottom; screws face up.
  for (const [z0, z1, count] of [
    [m.z1 - 8, m.z1, 4],
    [m.z0, m.z0 + 8, 3],
  ] as const) {
    const plan: Plan = { x: m.x + 2, y: m.front - 8, w: m.w - 4, d: 8.6, r: 0.6 };
    out.push(dark(S(box(plan, z0, z1, 2, 0.3), { tone: "mid" })));
    const xs = Array.from({ length: count }, (_, i) => plan.x + (plan.w / count) * (i + 0.5));
    out.push(L(xs.map((x) => k.ring(x, plan.y + 4.3, 1.5, z1, P, 12)).join(""), { tone: "lo" }));
    out.push(D(xs.map((x) => at([x, plan.y + 4.3, z1])), { size: 0.45, tone: "hi" }));
  }
  const acIn = [0, 1].map((i) => m.x + 2 + ((m.w - 4) / 3) * (i + 0.5));
  out.push(drops(acIn, m.front - 3.7, m.z0));
  return group('data-module="psu"', out.join(""));
}

/** Top-of-PSU DC terminal positions, for the 24 V jumpers. */
const PSU_OUT: Point3[] = [0, 1].map((i) => [PSU.x + 2 + ((PSU.w - 4) / 4) * (i + 2.5), PSU.front - 3.7, PSU.z1] as Point3);

function ioModule(m: Part, id: "dio" | "aio", ins: number): string {
  const out: string[] = [body(m, "hi", true)];
  const face: string[] = [];
  face.push(rectAt(m.x + m.w / 2 - 4.2, 96, 8.4, 30, 1.2, "edge-ink"));
  face.push(
    [-1.4, 1.4]
      .map((dx, i) => `<path class="iso-line" data-tone="faint" data-free="" d="M${n(m.x + m.w / 2 + dx)} ${n(-123 + i * 4)}V${n(-100)}"/>`)
      .join("")
  );
  face.push(led(m.x + 5.4, 88.5, `${id}-power`, true), led(m.x + m.w / 2, 88.5, `${id}-in`, true), led(m.x + m.w - 5.4, 88.5, `${id}-out`, true));
  out.push(onFace(m.front + 0.6, face.join("")));
  const top = plug(m, 134, 144, 1, 4);
  const bottom = plug(m, m.z0 + 4, m.z0 + 22, 2, 4);
  out.push(top.svg);
  out.push(drops(bottom.screws.slice(0, ins), m.front + 3.2, m.z0 + 4));
  out.push(bottom.svg);
  return group(`data-module="${id}"`, out.join(""));
}

function connect(): string {
  const m = { ...CONNECT };
  const out: string[] = [body(m, "hi", true)];
  const face: string[] = [];
  face.push(rectAt(m.x + 3.2, 120, m.w - 6.4, 9.5, 1.2, "edge-ink"));
  face.push(ruleAt(m.x + 6, m.x + 18, 124.8, "faint"));
  const ledNames = ["connect-pwr", "connect-a1", "connect-a2", "connect-a3"];
  ledNames.forEach((name, i) => face.push(led(m.x + 6 + i * 5.2, 113, name, i !== 3, i === 1)));
  face.push(ruleAt(m.x + 5, m.x + 25, 106), ruleAt(m.x + 5, m.x + 17, 103, "faint"));
  // Two RJ45 jacks with their link LEDs.
  for (const jx of [m.x + 3, m.x + 16.4]) {
    face.push(rectAt(jx, 68, 11.6, 12.5, 1, "edge-jack"));
    face.push(rectAt(jx + 2.6, 69.6, 6.4, 2.4, 0.6, "edge-jack-tab"));
    face.push(circleAt(jx + 1.8, 82.4, 0.75, "edge-led", ` data-led="link-${jx}" data-on=""`));
    face.push(circleAt(jx + 9.8, 82.4, 0.75, "edge-led", ` data-blink=""`));
  }
  face.push(rectAt(m.x + 6, 88, 8.6, 4.2, 0.8, "edge-jack"), rectAt(m.x + 16.4, 88, 8.6, 4.2, 0.8, "edge-jack"));
  out.push(onFace(m.front + 0.6, face.join("")));
  const top = plug(m, 134, 144, 1, 4);
  out.push(top.svg);
  // Patch cable from the left jack down into the duct.
  const jackX = m.x + 8.8;
  const plugPlan: Plan = { x: jackX - 4.6, y: m.front + 0.6, w: 9.2, d: 7.6, r: 0.8 };
  const cablePoints = curve([jackX, m.front + 4.2, 70], [jackX, m.front + 4.2, 60], [slotNear(jackX), m.front + 3.6, DUCT_Z1 + 10], [slotNear(jackX), m.front + 3.6, DUCT_Z1], 14);
  out.push(cable(cablePoints));
  out.push(S(box(plugPlan, 69, 79.5, 2, 0.4), { tone: "hi" }));
  out.push(L(k.lineOnTop([plugPlan.x + 1.6, plugPlan.y + plugPlan.d - 1.4], [plugPlan.x + plugPlan.w - 1.6, plugPlan.y + plugPlan.d - 1.4], 79.5, P), { tone: "lo" }));
  return group('data-module="connect"', out.join(""));
}

/** Upper (coil) and lower (contact) screw positions of each interface relay. */
function relays(): string {
  const out: string[] = [];
  for (let i = 0; i < RELAY.count; i++) {
    const x = RELAY.x + i * RELAY.w;
    const m: Part = { x, w: RELAY.w, front: RELAY.front, z0: RELAY.z0, z1: RELAY.z1 };
    const parts: string[] = [body(m, "hi")];
    const face: string[] = [];
    face.push(rectAt(x + 1.1, 90, RELAY.w - 2.2, 22, 0.8, "edge-relay"));
    face.push(`<path class="iso-line" data-tone="lo" d="M${n(x + 1.1)} ${n(-101)}H${n(x + RELAY.w - 1.1)}"/>`);
    face.push(led(x + RELAY.w / 2, 122, `relay-${i}`));
    face.push(ruleAt(x + 1.6, x + RELAY.w - 1.6, 84, "faint"));
    parts.push(onFace(RELAY.front + 0.6, face.join("")));
    const top: Plan = { x: x + 0.5, y: RELAY.front + 0.6, w: RELAY.w - 1, d: 4.6, r: 0.4 };
    const bottom: Plan = { ...top };
    parts.push(dark(S(box(top, RELAY.z1 - 9, RELAY.z1 - 1, 2), { tone: "mid" })));
    parts.push(onFace(top.y + top.d, screwAt(x + RELAY.w / 2, RELAY.z1 - 5, 1.3)));
    parts.push(drops([x + RELAY.w / 2], RELAY.front + 3, RELAY.z0 + 1));
    parts.push(dark(S(box(bottom, RELAY.z0 + 1, RELAY.z0 + 9, 2), { tone: "mid" })));
    parts.push(onFace(bottom.y + bottom.d, screwAt(x + RELAY.w / 2, RELAY.z0 + 5, 1.3)));
    out.push(group(`data-relay="${i}"`, parts.join("")));
  }
  return group('data-module="relays"', out.join(""));
}

function terminals(): string {
  const out: string[] = [];
  for (let i = 0; i < TERMINAL.count; i++) {
    const x = TERMINAL.x + i * TERMINAL.w;
    const plan: Plan = { x, y: HAT_Y, w: TERMINAL.w, d: TERMINAL.front - HAT_Y, r: 0.4 };
    out.push(S(box(plan, TERMINAL.z0, TERMINAL.z1, 2, 0.3), { tone: "mid" }));
    const face = [
      circleAt(x + TERMINAL.w / 2, TERMINAL.z1 - 8, 1.5, "edge-hole"),
      screwAt(x + TERMINAL.w / 2, TERMINAL.z1 - 16, 1.2),
      screwAt(x + TERMINAL.w / 2, TERMINAL.z0 + 16, 1.2),
      circleAt(x + TERMINAL.w / 2, TERMINAL.z0 + 8, 1.5, "edge-hole"),
    ];
    out.push(onFace(TERMINAL.front, face.join("")));
    out.push(drops([x + TERMINAL.w / 2], TERMINAL.front - 2.5, TERMINAL.z0));
  }
  const endPlate: Plan = { x: TERMINAL.x + TERMINAL.count * TERMINAL.w, y: HAT_Y, w: 1.2, d: TERMINAL.front - HAT_Y + 2, r: 0.3 };
  out.push(S(box(endPlate, TERMINAL.z0 - 2, TERMINAL.z1 + 2, 2), { tone: "mid" }));
  return group('data-module="terminals"', out.join(""));
}

/** 24 V jumpers: PSU → DIO → AIO → Connect, one pair per hop. */
function jumpers(): string {
  const tops: Point3[][] = [DIO, AIO, CONNECT].map((m) => {
    const plan = { x: m.x + 1.7, w: m.w - 3.4 };
    const pitch = plan.w / 4;
    return [0, 1].map((i) => [plan.x + pitch * (i + 0.5), m.front + 3.2, 144] as Point3);
  });
  const out: string[] = [];
  const hops: [Point3[], Point3[]][] = [
    [PSU_OUT, tops[0]],
    [tops[0], tops[1]],
    [tops[1], tops[2]],
  ];
  for (const [from, to] of hops) {
    for (let i = 0; i < 2; i++) {
      const a = from[i];
      const b = to[i];
      const lift = 9 + i * 3;
      out.push(wire(curve(a, [a[0], a[1], a[2] + lift], [b[0], b[1], b[2] + lift], b, 16), "mid"));
    }
  }
  return out.join("");
}

function lampBox(): string {
  const out: string[] = [];
  out.push(`<path class="iso-halo" d="${k.haloOf(BOX, 0, 2, P)}" style="filter:blur(5px)"/>`);
  const seam = k.sideSeam(BOX, BOX_TOP - 4, P, 4);
  out.push(S(box(BOX, 0, BOX_TOP, 4, 0.8), { tone: "mid", inner: L(seam, { tone: "faint" }) }));
  const screws = k.corners(BOX, 3.6);
  out.push(D(screws.map(([x, y]) => at([x, y, BOX_TOP])), { size: 0.45 }));
  out.push(S(k.cylinder(LAMP[0], LAMP[1], 8.6, BOX_TOP, 2.6, P, 36, 0.4), { tone: "mid" }));
  out.push(L(k.ring(LAMP[0], LAMP[1], 7.6, BOX_TOP + 2.6, P, 36), { tone: "faint" }));
  out.push(group('data-lamp=""', S(k.cylinder(LAMP[0], LAMP[1], 6.4, BOX_TOP + 2.6, 4.6, P, 36, 0.6), { tone: "hi", className: "edge-lens" })));
  return out.join("");
}

function fieldCable(): string {
  const from: Point3 = [DUCT.x + DUCT.w, 64, 27];
  const to: Point3 = [BOX.x, LAMP[1] + 4, 12];
  const pts = curve(from, [from[0] + 7, from[1], from[2]], [to[0] - 8, to[1], to[2]], to, 16);
  return cable(pts, "edge-cable--field");
}

// --- Assembly ----------------------------------------------------------------
const BODY = [
  base(),
  plate(),
  duct(),
  rail(),
  endStop(END_L.x),
  psu(),
  ioModule(DIO, "dio", 4),
  ioModule(AIO, "aio", 3),
  connect(),
  relays(),
  terminals(),
  endStop(END_R.x),
  jumpers(),
  fieldCable(),
  lampBox(),
].join("");

export const ART = BODY;

export const MODULES: ModuleId[] = ["psu", "dio", "aio", "connect", "relays", "terminals"];
export type { ModuleId };

/** Plan rows the board switches, in DIO output order (see the sample guide). */
export const OUTPUTS = [
  { channel: "O1", tag: "DP-101", signalKey: "wiring.sig.doseAcid" },
  { channel: "O2", tag: "DP-101", signalKey: "wiring.sig.doseBase" },
  { channel: "O3", tag: "K-101", signalKey: "wiring.sig.run" },
  { channel: "O4", tag: "P-101", signalKey: "wiring.sig.run" },
] as const;
/** The pilot lamp shows the feed pump's run command (O4). */
export const LAMP_OUTPUT = 3;
