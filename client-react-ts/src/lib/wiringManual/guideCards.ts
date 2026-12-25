/**
 * Wiring cards: one card per device. The picture shows the device, every wire
 * that leaves it and the hole each wire goes into; the list under it says the
 * same in words. Holes come from boardPinouts.json. This file has what all
 * cards share and the device cards of a KUNBUS RevPi; the Raspberry Pi ones are
 * in guidePiCards.ts.
 */
import { boardSpec, moduleIndex, type BoardPin } from "../boardLayout";
import type { PlanModule, PlanModuleType, PlanRow } from "../plcWiringPlan";
import { deviceKind, drawDevice, type DeviceKind } from "./guideDevices";
import {
  drawCable,
  drawClip,
  drawDisc,
  drawHoleTags,
  drawLead,
  drawLeadLabel,
  drawRelay,
  drawStrip,
  drawTag,
  holeName,
  MODULE_W,
  RELAY_W,
  type RelayNames,
  type RelayPorts,
  STRIP_H,
  stripWidth,
  type Box,
  type ModuleFront,
  type P2,
  type Strip,
  type WireLook,
} from "./guideKit";
import { drawFront, frontWidth } from "./guidePiKit";
import { drawWarning } from "./manualPictos";
import { FILL, FILL_DARK, GREY, INK, INK_SOFT, PAPER, fillTextSafe } from "./manualStyle";
import { wrapText, type PdfPage } from "./pdfWriter";

export type Translate = (key: string, params?: Record<string, unknown>) => string;

/** Terminal strips. A Raspberry Pi has one for each pin that several boards share. */
export type StripKind = "strip24" | "strip0" | "strip33" | "stripGnd" | "stripSda" | "stripScl" | "stripData";

export const STRIPS: Record<StripKind, { look: "plus" | "low" | "minus" | "signal"; label: string }> = {
  strip24: { look: "plus", label: "+24 V" },
  strip0: { look: "minus", label: "0 V" },
  strip33: { look: "low", label: "3.3 V" },
  stripGnd: { look: "minus", label: "GND" },
  stripSda: { look: "signal", label: "SDA" },
  stripScl: { look: "signal", label: "SCL" },
  stripData: { look: "signal", label: "DATA" },
};

/**
 * What a wire end sits in; the parts page counts strips, clips, ferrules and
 * jumpers from it. `pin`: a pin that takes a jumper plug. `screw`: a terminal
 * of a relay, of a power supply or of a board.
 */
export type EndKind = StripKind | "clip" | "hole" | "plug" | "pin" | "screw" | "device" | "mains" | "earth";

export interface WireEnd {
  kind: EndKind;
  text: string;
  /** How to find it ("left column, 2nd from the top"). */
  where?: string;
}

export interface WireLine {
  look: WireLook;
  from: WireEnd;
  to: WireEnd;
  electrician?: boolean;
}

export interface GuideCard {
  /** Modules the card works on (black on the small rail). */
  modules: readonly string[];
  title: string;
  subtitle: string;
  badge: string;
  wires: WireLine[];
  note?: string;
  /** The same wires again on each of these modules, one tick box each. */
  repeat?: string[];
  /** Holes (or the X2 pole) in use, for the overview of the module. */
  holes?: number[];
  pole?: number;
  draw: (page: PdfPage, b: Box) => void;
}

/** Height of every card picture. */
export const PICTURE_H = 228;

export const g = (t: Translate, key: string, params?: Record<string, unknown>): string =>
  t(`wiring.guide.${key}`, params);

/** "DIO 1", "ADS1115 2": how the sheet calls a module. */
export function moduleName(m: Pick<PlanModule, "key" | "type">): string {
  if (m.type === "gpio") return "Raspberry Pi";
  const spec = boardSpec(m.type);
  return `${spec?.model?.replace("RevPi ", "") ?? spec?.chip ?? m.type} ${moduleIndex(m.key)}`;
}

// ---------------------------------------------------------------------------
// Picture coordinates: device at the left, PLC at the right; `flip` mirrors it
// so the wires always reach the PLC from the side their hole is on.
// ---------------------------------------------------------------------------

export class Stage {
  constructor(
    readonly page: PdfPage,
    readonly b: Box,
    readonly flip: boolean
  ) {}

  x(v: number): number {
    return this.flip ? this.b.x + this.b.w - v : this.b.x + v;
  }

  p(x: number, y: number): P2 {
    return [this.x(x), this.b.y + y];
  }

  box(x: number, y: number, w: number, h: number): Box {
    return { x: this.flip ? this.x(x + w) : this.x(x), y: this.b.y + y, w, h };
  }

  caption(x: number, y: number, text: string, maxWidth = 120): void {
    fillTextSafe(this.page, text, this.x(x), this.b.y + y, {
      size: 9.5,
      minSize: 7.5,
      font: "bold",
      color: INK_SOFT,
      align: "center",
      maxWidth,
    });
  }

  strip(
    x: number,
    y: number,
    kind: StripKind,
    holes: number,
    labelAt: "device" | "plc",
    entry: "top" | "bottom" | "both" = kind === "strip24" ? "bottom" : "top"
  ): Strip {
    const b = this.box(x, y, stripWidth(holes), STRIP_H);
    return drawStrip(this.page, b.x, b.y, {
      ...STRIPS[kind],
      holes,
      entry,
      labelAt: (labelAt === "device") === this.flip ? "right" : "left",
    });
  }

  module(m: Pick<PlanModule, "key" | "type">, opts: { x?: number; y?: number; pitch?: number } = {}): ModuleFront {
    const w = frontWidth(m.type);
    const b = this.box(opts.x ?? this.b.w - w, opts.y ?? 0, w, 0);
    return drawFront(this.page, b.x, b.y, m, PICTURE_H - (opts.y ?? 0), opts.pitch);
  }

  /** The device with its cable up and over to (x, y), where the wires come out. */
  device(kind: DeviceKind, box: [number, number, number, number], path: readonly [number, number][]): void {
    const b = this.box(...box);
    const exit = drawDevice(this.page, kind, b);
    const [first] = path;
    if (!first) return;
    drawCable(this.page, [exit, [exit[0], this.b.y + first[1]], ...path.map(([x, y]) => this.p(x, y))]);
  }
}

// ---------------------------------------------------------------------------
// Wire ends in words
// ---------------------------------------------------------------------------

export function pinsOf(type: PlanModuleType, channelId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of boardSpec(type)?.pins ?? []) {
    if (p.ch !== channelId || p.n === undefined) continue;
    // An output has two joined "−" holes; the last one is next to its "+".
    out.set(p.part ?? "main", p.n);
  }
  return out;
}

function pinByNumber(type: PlanModuleType, n: number): BoardPin {
  const pin = boardSpec(type)?.pins.find((p) => p.n === n);
  if (!pin) throw new Error(`${type} has no hole ${n}`);
  return pin;
}

/** "left column, 2nd from the top" */
export function holeWhere(t: Translate, type: PlanModuleType, n: number): string {
  const pin = pinByNumber(type, n);
  const spec = boardSpec(type)!;
  const top = pin.row < spec.rows / 2;
  const place = g(t, top ? "fromTop" : "fromBottom", { count: top ? pin.row + 1 : spec.rows - pin.row, ordinal: true });
  return spec.cols === 1 ? place : `${g(t, pin.side === "L" ? "columnLeft" : "columnRight")}, ${place}`;
}

/** "+24 V strip", "SDA strip" */
export function stripName(t: Translate, kind: StripKind): string {
  if (kind === "strip24" || kind === "strip0" || kind === "strip33") return g(t, kind);
  return g(t, "stripNamed", { name: STRIPS[kind].label });
}

export const ends = (t: Translate) => ({
  strip24: (): WireEnd => ({ kind: "strip24", text: g(t, "strip24"), where: g(t, "anyHole") }),
  strip0: (): WireEnd => ({ kind: "strip0", text: g(t, "strip0"), where: g(t, "anyHole") }),
  strip: (kind: StripKind): WireEnd => ({ kind, text: stripName(t, kind), where: g(t, "anyHole") }),
  clip: (): WireEnd => ({ kind: "clip", text: g(t, "clip") }),
  hole: (type: PlanModuleType, n: number): WireEnd => ({
    kind: "hole",
    text: g(t, "hole", { hole: holeName(type, pinByNumber(type, n)) || n }),
    where: holeWhere(t, type, n),
  }),
  relay: (terminal: string): WireEnd => ({ kind: "screw", text: `${g(t, "relay")} ${terminal}` }),
  device: (text: string): WireEnd => ({ kind: "device", text }),
  mains: (pole: string): WireEnd => ({ kind: "mains", text: `${g(t, "deviceSupply")} ${pole}` }),
});

export type CardBody = Pick<GuideCard, "wires" | "draw" | "note" | "holes" | "pole">;

/** Number discs: [wire, x, y] in picture coordinates. */
export function discs(s: Stage, list: readonly [number, number, number][], r = 6): void {
  for (const [n, x, y] of list) drawDisc(s.page, s.p(x, y), n, r);
}

/** Discs in front of the PLC, next to each other when rows are close. */
export function plcDiscs(s: Stage, front: ModuleFront, list: readonly [number, number][]): void {
  const edge = s.flip ? front.box.x + front.box.w : front.box.x;
  const dir = s.flip ? 1 : -1;
  list.forEach(([wire, hole], i) => {
    const [, y] = front.hole(hole);
    drawDisc(s.page, [edge + dir * (20 + (i % 2) * 13), y], wire, 5.6);
  });
}

// ---------------------------------------------------------------------------
// Analog inputs: 2-wire 4–20 mA sensor on an AIO, 0–10 V sensor on a MIO
// ---------------------------------------------------------------------------

function currentLoopCard(t: Translate, row: PlanRow, m: PlanModule): CardBody {
  const e = ends(t);
  const pins = pinsOf(m.type, row.channelId);
  const plus = pins.get("+")!;
  const shunt = pins.get("shunt")!;
  const minus = pins.get("-")!;
  const kind = deviceKind(row);
  return {
    holes: [plus, shunt, minus],
    wires: [
      { look: "plus", from: e.device(g(t, "sensorPlus")), to: e.strip24() },
      { look: "signal", from: e.device(g(t, "sensorMinus")), to: e.clip() },
      { look: "signal", from: e.clip(), to: e.hole(m.type, plus) },
      { look: "signal", from: e.clip(), to: e.hole(m.type, shunt) },
      { look: "minus", from: e.hole(m.type, minus), to: e.strip0() },
    ],
    draw: (page, b) => {
      const s = new Stage(page, b, plus % 2 === 1);
      const plc = s.module(m);
      const p24 = s.strip(150, 2, "strip24", 6, "plc");
      const p0 = s.strip(262, PICTURE_H - STRIP_H, "strip0", 6, "device");
      const yPlus = plc.hole(plus)[1];
      const yShunt = plc.hole(shunt)[1];
      const yMinus = plc.hole(minus)[1];
      const clipY = Math.min(yShunt - b.y + 34, 156);
      const ports = drawClip(page, s.x(318), b.y + clipY);
      if (s.flip) ports.reverse();
      s.device(kind, [0, 88, 116, 118], [[142, 72]]);
      s.caption(58, 221, g(t, `dev.${kind}`));

      const [a, c, d] = ports as [P2, P2, P2];
      const up = p24.hole(1);
      const down = p0.hole(1);
      drawLead(page, [s.p(142, 67), [up[0], b.y + 67], up], "plus", { end: true });
      drawLead(page, [s.p(142, 77), [a[0], b.y + 77], a], "signal", { end: true });
      drawLead(page, [c, [c[0], yPlus], plc.hole(plus)], "signal", { start: true, end: true });
      drawLead(page, [d, [d[0], yShunt], plc.hole(shunt)], "signal", { start: true, end: true });
      drawLead(page, [plc.hole(minus), [down[0], yMinus], down], "minus", { start: true, end: true });

      drawHoleTags(page, plc, [plus, shunt, minus]);
      drawLeadLabel(page, s.x(150), b.y + 55, "+", "center", 13);
      drawLeadLabel(page, s.x(150), b.y + 89, "−", "center", 13);
      s.caption(266, clipY + 20, g(t, "clip"), 50);
      discs(s, [[1, 169, 47]]);
      discs(s, [
        [2, 186, 77],
        [2, 282, 77],
        [3, 318, clipY - 11],
        [4, 332, clipY - 11],
      ], 5.6);
      drawDisc(page, [down[0], b.y + PICTURE_H - STRIP_H - 13], 5, 6);
      plcDiscs(s, plc, [
        [3, plus],
        [4, shunt],
        [5, minus],
      ]);
    },
  };
}

// ---------------------------------------------------------------------------
// Pt100 temperature probe with three wires
// ---------------------------------------------------------------------------

function pt100Card(t: Translate, row: PlanRow, m: PlanModule): CardBody {
  const e = ends(t);
  const pins = pinsOf(m.type, row.channelId);
  const single = pins.get("+")!;
  const twinA = pins.get("-")!;
  const twinB = pins.get("-I")!;
  const around = twinB % 2 !== twinA % 2;
  return {
    holes: [single, twinA, twinB],
    wires: [
      { look: "signal", from: e.device(g(t, "probeSingle")), to: e.hole(m.type, single) },
      { look: "twin", from: e.device(g(t, "probeTwin")), to: e.hole(m.type, twinA) },
      { look: "twin", from: e.device(g(t, "probeTwin")), to: e.hole(m.type, twinB) },
    ],
    note: g(t, "probeNote"),
    draw: (page, b) => {
      const s = new Stage(page, b, single % 2 === 1);
      const plc = s.module(m, { x: b.w - MODULE_W - (around ? 18 : 0) });
      const yS = plc.hole(single)[1] - b.y;
      const yA = plc.hole(twinA)[1] - b.y;
      const yB = plc.hole(twinB)[1] - b.y;
      const mid = around ? yA + 8 : yA;
      s.device("probe", [0, 52, 132, 154], [
        [172, 34],
        [172, mid],
        [212, mid],
      ]);
      s.caption(66, 221, g(t, "dev.probe"));
      const fan = (dy: number, y: number): P2[] => [s.p(212, mid + dy), s.p(232, mid + dy), s.p(248, y)];
      drawLead(page, [...fan(-3.6, yS), plc.hole(single)], "signal", { end: true });
      drawLead(page, [...fan(0, yA), plc.hole(twinA)], "twin", { end: true });
      if (around) {
        // This hole is in the other column: pass below the plug and come back.
        const under = plc.box.y + plc.box.h - 20;
        const side = s.flip ? plc.box.x - 11 : plc.box.x + MODULE_W + 11;
        // It runs where the names of X4 are printed; this card does not need them.
        page.rect(plc.box.x + 1, under - 4, MODULE_W - 2, 8, { fill: FILL });
        drawLead(
          page,
          [s.p(212, mid + 3.6), s.p(236, mid + 3.6), [s.x(236), under], [side, under], [side, plc.hole(twinB)[1]], plc.hole(twinB)],
          "twin",
          { end: true }
        );
      } else {
        drawLead(page, [...fan(3.6, yB), plc.hole(twinB)], "twin", { end: true });
      }
      drawHoleTags(page, plc, [single, twinA, twinB]);
      discs(s, [
        [1, 268, yS],
        [2, 282, yA],
        [3, 268, around ? 208 : yB],
      ], 5.6);
      plcDiscs(s, plc, around ? [[1, single], [2, twinA]] : [[1, single], [2, twinA], [3, twinB]]);
      if (around) drawDisc(page, [s.flip ? plc.box.x - 11 : plc.box.x + MODULE_W + 11, b.y + yB + 26], 3, 5.6);
    },
  };
}

// ---------------------------------------------------------------------------
// 0–10 V outputs
// ---------------------------------------------------------------------------

/** Small plug with a note: the device gets its power elsewhere. */
export function ownPowerNote(s: Stage, t: Translate, x: number, y: number, w: number): void {
  const { page } = s;
  const lines = wrapText(g(t, "ownPower"), w - 50, 9);
  const b = s.box(x, y, w, Math.max(46, lines.length * 11.4 + 14));
  page.roundRect(b.x, b.y, b.w, b.h, 5, { fill: PAPER, stroke: GREY, lineWidth: 0.9, dash: [3, 2.4] });
  const cx = b.x + 21;
  const cy = b.y + b.h / 2;
  page.line(cx - 14, cy, cx - 5, cy, { stroke: INK, lineWidth: 2 });
  page.roundRect(cx - 6, cy - 7, 11, 14, 2.5, { fill: FILL_DARK, stroke: INK, lineWidth: 1.1 });
  page.line(cx + 5, cy - 3.4, cx + 11, cy - 3.4, { stroke: INK, lineWidth: 1.8 });
  page.line(cx + 5, cy + 3.4, cx + 11, cy + 3.4, { stroke: INK, lineWidth: 1.8 });
  const top = cy - (lines.length * 11.4) / 2 + 8.6;
  lines.forEach((line, i) => page.text(line, b.x + 42, top + i * 11.4, { size: 9, color: INK }));
}

function voltageOutputCard(t: Translate, row: PlanRow, m: PlanModule, minus: number | null): CardBody {
  const e = ends(t);
  const pins = pinsOf(m.type, row.channelId);
  const out = pins.get("V+") ?? pins.get("main")!;
  const kind = deviceKind(row);
  return {
    holes: minus === null ? [out] : [out, minus],
    wires: [
      { look: "signal", from: e.device(g(t, "deviceIn")), to: e.hole(m.type, out) },
      { look: "minus", from: e.device(g(t, "deviceGnd")), to: minus === null ? e.strip0() : e.hole(m.type, minus) },
    ],
    draw: (page, b) => {
      const s = new Stage(page, b, out % 2 === 1);
      const plc = s.module(m);
      const yOut = plc.hole(out)[1] - b.y;
      const yGnd = minus === null ? null : plc.hole(minus)[1] - b.y;
      const mid = yGnd === null ? Math.min(yOut, 150) : (yOut + yGnd) / 2;
      // Holes at the top need the space above for their wires: the note moves below them.
      const under = Math.max(yOut, yGnd ?? 0) + 30;
      if (Math.min(yOut, yGnd ?? yOut) >= 80) ownPowerNote(s, t, 190, 4, 208);
      else if (yGnd !== null) ownPowerNote(s, t, 190, under, 208);
      else ownPowerNote(s, t, 266, under, 144);
      s.device(kind, [0, 58, 138, 148], [
        [168, 40],
        [168, mid],
        [206, mid],
      ]);
      s.caption(69, 221, g(t, `dev.${kind}`));
      const below = yGnd === null || yOut > yGnd ? 1 : -1;
      if (yGnd !== null) {
        drawLead(page, [s.p(206, mid - below * 3.4), s.p(224, mid - below * 3.4), s.p(240, yGnd), plc.hole(minus!)], "minus", { end: true });
        drawLead(page, [s.p(206, mid + below * 3.4), s.p(224, mid + below * 3.4), s.p(240, yOut), plc.hole(out)], "signal", { end: true });
        drawHoleTags(page, plc, [out, minus!]);
        discs(s, [
          [1, 262, yOut],
          [2, 262, yGnd],
        ]);
        plcDiscs(s, plc, [
          [1, out],
          [2, minus!],
        ]);
      } else {
        const p0 = s.strip(232, PICTURE_H - STRIP_H, "strip0", 6, "plc");
        const hole = p0.hole(1);
        drawLead(page, [s.p(206, mid + 3.4), [hole[0], b.y + mid + 3.4], hole], "minus", { end: true });
        drawLead(page, [s.p(206, mid - 3.4), s.p(224, mid - 3.4), s.p(240, yOut), plc.hole(out)], "signal", { end: true });
        drawHoleTags(page, plc, [out]);
        discs(s, [[1, 300, yOut]]);
        drawDisc(page, [hole[0], b.y + PICTURE_H - STRIP_H - 13], 2, 6);
        plcDiscs(s, plc, [[1, out]]);
      }
      const ly = (y: number, up: boolean) => b.y + y + (up ? -12 : 13);
      const gndY = yGnd ?? mid + 3.4;
      drawLeadLabel(page, s.x(284), ly(yOut, yOut < gndY), "0–10 V", "center", 9);
      if (yGnd !== null) drawLeadLabel(page, s.x(284), ly(gndY, gndY < yOut), "GND", "center", 9);
    },
  };
}

/** 0–10 V sensor with three wires on a MIO input. */
function voltageInputCard(t: Translate, row: PlanRow, m: PlanModule, minus: number | null): CardBody {
  const e = ends(t);
  const hole = pinsOf(m.type, row.channelId).get("main")!;
  const kind = deviceKind(row);
  return {
    holes: minus === null ? [hole] : [hole, minus],
    wires: [
      { look: "plus", from: e.device(g(t, "sensorPlus")), to: e.strip24() },
      { look: "signal", from: e.device(g(t, "sensorOut")), to: e.hole(m.type, hole) },
      { look: "minus", from: e.device(g(t, "sensorMinus")), to: minus === null ? e.strip0() : e.hole(m.type, minus) },
    ],
    note: g(t, "voltageOnly"),
    draw: (page, b) => {
      const s = new Stage(page, b, hole % 2 === 1);
      const plc = s.module(m);
      const p24 = s.strip(150, 2, "strip24", 6, "plc");
      s.device(kind, [0, 88, 116, 118], [[142, 72]]);
      s.caption(58, 221, g(t, `dev.${kind}`));
      const up = p24.hole(1);
      drawLead(page, [s.p(142, 67), [up[0], b.y + 67], up], "plus", { end: true });
      const y = plc.hole(hole)[1];
      if (minus === null) {
        const p0 = s.strip(210, PICTURE_H - STRIP_H, "strip0", 6, "plc");
        const h0 = p0.hole(1);
        drawLead(page, [s.p(142, 77), [h0[0], b.y + 77], h0], "minus", { end: true });
        drawLead(page, [s.p(142, 72), s.p(330, 72), [s.x(330), y], plc.hole(hole)], "signal", { end: true });
        drawDisc(page, [h0[0], b.y + PICTURE_H - STRIP_H - 13], 3, 6);
        drawHoleTags(page, plc, [hole]);
        discs(s, [[3, 229, 108]]);
      } else {
        const yM = plc.hole(minus)[1];
        // The lower wire turns first so the two never cross.
        const signalLower = y > yM;
        const near = signalLower ? 300 : 340;
        const far = signalLower ? 340 : 300;
        drawLead(page, [s.p(142, signalLower ? 72 : 77), s.p(far, signalLower ? 72 : 77), [s.x(far), yM], plc.hole(minus)], "minus", { end: true });
        drawLead(page, [s.p(142, signalLower ? 77 : 72), s.p(near, signalLower ? 77 : 72), [s.x(near), y], plc.hole(hole)], "signal", { end: true });
        drawHoleTags(page, plc, [hole, minus]);
        discs(s, [
          [2, near, 116],
          [3, far, 116],
        ]);
      }
      drawLeadLabel(page, s.x(150), b.y + 55, "+", "center", 13);
      // The two lower leads: which of them is the signal depends on the holes.
      const signalTop = minus === null || y <= plc.hole(minus)[1];
      drawLeadLabel(page, s.x(194), b.y + 60, signalTop ? "0–10 V" : "−", "center", signalTop ? 9 : 13);
      drawLeadLabel(page, s.x(194), b.y + 90, signalTop ? "−" : "0–10 V", "center", signalTop ? 13 : 9);
      discs(s, [[1, 169, 47]]);
      plcDiscs(s, plc, minus === null ? [[2, hole]] : [[2, hole], [3, minus]]);
    },
  };
}

// ---------------------------------------------------------------------------
// Digital points: a hole of the plug, or a pole of the MIO's upper plug (X2)
// ---------------------------------------------------------------------------

interface DigitalPoint {
  end: WireEnd;
  at: Pick<GuideCard, "holes" | "pole">;
  flip: boolean;
  /** Draws the module and returns the wire's path from `lane` into the PLC. */
  draw: (s: Stage) => { path: (lane: number) => P2[]; finish: (wire: number) => void };
}

function digitalPoint(t: Translate, row: PlanRow, m: PlanModule): DigitalPoint {
  const hole = pinsOf(m.type, row.channelId).get("main");
  if (hole !== undefined) {
    return {
      end: ends(t).hole(m.type, hole),
      at: { holes: [hole] },
      flip: hole % 2 === 1,
      draw: (s) => {
        const plc = s.module(m);
        const at = plc.hole(hole);
        return {
          path: (lane) => [[lane, at[1]], at],
          finish: (wire) => {
            drawHoleTags(s.page, plc, [hole]);
            plcDiscs(s, plc, [[wire, hole]]);
          },
        };
      },
    };
  }
  // X2 of the MIO is printed 4 3 2 1 from left to right.
  const index = 4 - Number(row.channelId.replace(/\D/g, ""));
  return {
    at: { pole: index },
    end: { kind: "plug", text: row.terminal, where: g(t, "x2Pole", { count: index + 1, ordinal: true }) },
    flip: false,
    draw: (s) => {
      const plc = s.module(m, { y: 25, pitch: 9 });
      const at = plc.pole("x2", index);
      const y = s.b.y + 11;
      return {
        path: (lane) => [[lane, y], [at[0], y], at],
        finish: (wire) => {
          drawTag(s.page, s.x(396), y, row.terminal, 8);
          drawDisc(s.page, [s.x(368), y], wire, 5.6);
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Digital inputs: a contact between +24 V and the input
// ---------------------------------------------------------------------------

function contactCard(t: Translate, row: PlanRow, m: PlanModule): CardBody {
  const e = ends(t);
  const point = digitalPoint(t, row, m);
  const kind = deviceKind(row);
  return {
    ...point.at,
    wires: [
      { look: "plus", from: e.device(g(t, "contactOne")), to: e.strip24() },
      { look: "signal", from: e.device(g(t, "contactTwo")), to: point.end },
    ],
    note: g(t, "contactNote"),
    draw: (page, b) => {
      const s = new Stage(page, b, point.flip);
      const plc = point.draw(s);
      const p24 = s.strip(170, 2, "strip24", 5, "plc");
      s.device(kind, [0, 80, 134, 126], [[162, 72]]);
      s.caption(67, 221, g(t, `dev.${kind}`));
      const up = p24.hole(1);
      const lane = s.x(336);
      drawLead(page, [s.p(162, 67), [up[0], b.y + 67], up], "plus", { end: true });
      drawLead(page, [s.p(162, 77), [lane, b.y + 77], ...plc.path(lane)], "signal", { end: true });
      discs(s, [
        [1, 189, 47],
        [2, 214, 77],
      ]);
      plc.finish(2);
    },
  };
}

// ---------------------------------------------------------------------------
// Digital outputs: the PLC switches a relay, the relay switches the device
// ---------------------------------------------------------------------------

/** Grey area with the wires only an electrician may touch. */
export function electricianArea(s: Stage, t: Translate, w: number, h: number, text = g(t, "earthNote")): void {
  const { page } = s;
  const b = s.box(-4, -2, w, h);
  page.roundRect(b.x, b.y, b.w, b.h, 6, { fill: "#EDEDF0", stroke: GREY, lineWidth: 0.9, dash: [4, 3] });
  // The words stay on the outer side; the supply box sits next to the relay.
  const tx = s.flip ? b.x + b.w - 130 : b.x + 9;
  drawWarning(page, tx + 9, b.y + 15.5, 8.5);
  page.wrappedText(g(t, "electricianOnly"), tx + 24, b.y + 19, 100, {
    size: 9.5,
    font: "bold",
    color: INK,
    lineHeight: 11,
    maxLines: 2,
  });
  page.wrappedText(text, tx, b.y + 41, 122, { size: 7.8, color: INK_SOFT, lineHeight: 9.4, maxLines: 4 });
}

/** Two poles that feed the device: L / + and N / −. */
function drawDeviceSupply(s: Stage, x: number, y: number): { n: P2; l: P2 } {
  const { page } = s;
  const b = s.box(x, y, 72, STRIP_H);
  page.roundRect(b.x + 2, b.y + 2, b.w, b.h, 3, { fill: "#C7C7CC" });
  page.roundRect(b.x, b.y, b.w, b.h, 3, { fill: PAPER, stroke: INK, lineWidth: 1.2 });
  page.line(b.x + b.w / 2, b.y, b.x + b.w / 2, b.y + b.h, { stroke: INK, lineWidth: 0.9 });
  const pole = (px: number, label: string): P2 => {
    const at = s.p(px, y + STRIP_H - 7.5);
    page.circle(at[0], at[1], 4, { fill: INK });
    page.text(label, at[0], b.y + 13.5, { size: 10, font: "bold", color: INK, align: "center" });
    return at;
  };
  return { n: pole(x + 18, "N / −"), l: pole(x + 54, "L / +") };
}

/** Wires 230 V may run in: supply to the relay contact, on to the device and back. */
export const electricianWires = (t: Translate, common: WireEnd, contact: WireEnd): WireLine[] => {
  const e = ends(t);
  return [
    { look: "plus", from: e.mains("L / +"), to: common, electrician: true },
    { look: "plus", from: contact, to: e.device(g(t, "deviceL")), electrician: true },
    { look: "minus", from: e.device(g(t, "deviceN")), to: e.mains("N / −"), electrician: true },
  ];
};

/**
 * Device, its supply and the relay contact between them, inside the grey field.
 * `first` is the number of the first of the three wires.
 */
export function drawSwitchedDevice(s: Stage, t: Translate, kind: DeviceKind, first: number, names?: RelayNames): RelayPorts {
  const { page, b } = s;
  const relay = s.box(246, 44, RELAY_W, 0);
  const port = drawRelay(page, relay.x, relay.y, s.flip ? "left" : "right", names);
  const supply = drawDeviceSupply(s, 140, 8);
  s.device(kind, [2, 88, 124, 118], [[142, 80]]);
  s.caption(64, 221, g(t, `dev.${kind}`));
  drawLead(page, [supply.l, [supply.l[0], port.c11[1]], port.c11], "plus", { start: true, end: true });
  drawLead(page, [s.p(142, 75), [supply.n[0], b.y + 75], supply.n], "minus", { end: true });
  drawLead(page, [port.c14, s.p(200, port.c14[1] - b.y), s.p(186, 84), s.p(142, 84)], "plus", { start: true });
  discs(s, [
    [first, 214, port.c11[1] - b.y],
    [first + 1, 226, port.c14[1] - b.y],
    [first + 2, 158, 54],
  ]);
  return port;
}

function relayCard(t: Translate, row: PlanRow, m: PlanModule): CardBody {
  const e = ends(t);
  const kind = deviceKind(row);
  const point = digitalPoint(t, row, m);
  return {
    ...point.at,
    wires: [
      { look: "signal", from: e.relay("A1"), to: point.end },
      { look: "minus", from: e.relay("A2"), to: e.strip0() },
      ...electricianWires(t, e.relay("11"), e.relay("14")),
    ],
    draw: (page, b) => {
      const s = new Stage(page, b, point.flip);
      electricianArea(s, t, 232, PICTURE_H + 2);
      const plc = point.draw(s);
      const p0 = s.strip(256, PICTURE_H - STRIP_H, "strip0", 6, "device");
      const port = drawSwitchedDevice(s, t, kind, 3);
      s.caption(275, 38, g(t, "relay"), 80);
      const lane = s.x(346);
      drawLead(page, [port.a1, [lane, port.a1[1]], ...plc.path(lane)], "signal", { start: true, end: true });
      const down = p0.hole(1);
      drawLead(page, [port.a2, [down[0], port.a2[1]], down], "minus", { start: true, end: true });

      plc.finish(1);
      drawDisc(page, [s.x(326), port.a1[1]], 1, 6);
      drawDisc(page, [down[0], b.y + PICTURE_H - STRIP_H - 12], 2, 6);
    },
  };
}

// ---------------------------------------------------------------------------
// One card per plan row
// ---------------------------------------------------------------------------

/** Ground holes of a MIO: the one above the signal, each used once. */
function mioGround(m: PlanModule): Map<string, number | null> {
  const free = new Set((boardSpec("revpi_mio")?.pins ?? []).filter((p) => p.role === "gnd").map((p) => p.n!));
  const out = new Map<string, number | null>();
  for (const row of m.rows) {
    if (row.cls !== "ai" && row.cls !== "ao") continue;
    const n = pinsOf(m.type, row.channelId).get("main")!;
    const pick = [n + 2, n - 2].find((g0) => free.has(g0)) ?? null;
    if (pick !== null) free.delete(pick);
    out.set(row.signal.id, pick);
  }
  return out;
}

export function deviceCards(t: Translate, m: PlanModule): GuideCard[] {
  const ground = m.type === "revpi_mio" ? mioGround(m) : null;
  return m.rows.map((row) => {
    const gnd = ground?.get(row.signal.id) ?? null;
    let body: CardBody;
    if (row.cls === "do") body = relayCard(t, row, m);
    else if (row.cls === "di") body = contactCard(t, row, m);
    else if (row.cls === "rtd") body = pt100Card(t, row, m);
    else if (row.cls === "ao") {
      body = voltageOutputCard(t, row, m, ground ? gnd : pinsOf(m.type, row.channelId).get("-")!);
    } else body = ground ? voltageInputCard(t, row, m, gnd) : currentLoopCard(t, row, m);
    return {
      modules: [m.key],
      title: row.signal.tag,
      subtitle: t(row.signal.labelKey, row.signal.labelParams),
      badge: moduleName(m),
      ...body,
    };
  });
}
