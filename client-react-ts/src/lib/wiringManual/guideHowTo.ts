/**
 * Picture panels of the guide: what to know before the first wire, how to
 * connect one, and the final check. Every panel is one picture and one or two
 * short sentences.
 */
import type { WiringPlan } from "../plcWiringPlan";
import { g, type Translate } from "./guideCards";
import {
  drawCable,
  drawClip,
  drawDisc,
  drawHoleTags,
  drawLead,
  drawModuleFront,
  drawStrip,
  drawWire,
  MODULE_W,
  stripWidth,
  type Box,
  type P2,
  type WireLook,
} from "./guideKit";
import { drawFront } from "./guidePiKit";
import { drawLaptop, drawSocket, drawWarning, scaled } from "./manualPictos";
import { drawCheckbox, drawVerdict, FILL, FILL_DARK, GREY, GREY_DARK, GREY_LIGHT, INK, INK_SOFT, PAPER } from "./manualStyle";
import { measureText, wrapText, type PdfPage } from "./pdfWriter";

export interface Panel {
  title: string;
  text: string;
  draw: (page: PdfPage, b: Box) => void;
}

const center = (b: Box): P2 => [b.x + b.w / 2, b.y + b.h / 2];

// ---------------------------------------------------------------------------
// Small parts used by several panels
// ---------------------------------------------------------------------------

function arrow(page: PdfPage, a: P2, b: P2, w = 2.2): void {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [ux, uy] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  const h = w * 3.4;
  page.line(a[0], a[1], b[0] - ux * h * 0.8, b[1] - uy * h * 0.8, { stroke: INK, lineWidth: w });
  page.polygon(
    [
      [b[0], b[1]],
      [b[0] - ux * h - uy * h * 0.55, b[1] - uy * h + ux * h * 0.55],
      [b[0] - ux * h + uy * h * 0.55, b[1] - uy * h - ux * h * 0.55],
    ],
    { fill: INK }
  );
}

/** Thick insulated wire from the left with `bare` points of copper at its end. */
function bigWire(page: PdfPage, x0: number, x1: number, y: number, bare: number): void {
  page.line(x0, y, x1 - bare, y, { stroke: INK, lineWidth: 15, lineCap: "butt" });
  page.line(x0, y, x1 - bare - 1.4, y, { stroke: "#B9B9BE", lineWidth: 12.2, lineCap: "butt" });
  page.line(x0, y - 2.6, x1 - bare - 1.4, y - 2.6, { stroke: "#DEDEE2", lineWidth: 2.4, lineCap: "butt" });
  if (bare <= 0) return;
  page.rect(x1 - bare, y - 4.4, bare, 8.8, { fill: PAPER, stroke: INK, lineWidth: 1.1 });
  for (const dy of [-1.6, 1.4]) page.line(x1 - bare + 1, y + dy, x1 - 1, y + dy, { stroke: GREY_DARK, lineWidth: 0.7 });
}

/** The same wire with a crimped ferrule: collar and metal sleeve. */
function bigFerrule(page: PdfPage, x0: number, tip: number, y: number): void {
  bigWire(page, x0, tip - 46, y, 0);
  page.polygon(
    [
      [tip - 48, y - 9.5],
      [tip - 34, y - 9.5],
      [tip - 28, y - 5],
      [tip - 28, y + 5],
      [tip - 34, y + 9.5],
      [tip - 48, y + 9.5],
    ],
    { fill: GREY_LIGHT, stroke: INK, lineWidth: 1.3 }
  );
  page.rect(tip - 28, y - 4.2, 28, 8.4, { fill: PAPER, stroke: INK, lineWidth: 1.3 });
}

/** Two rows of the PLC plug, enlarged: round hole left, release tab right. */
function bigPlug(page: PdfPage, x: number, y: number): { hole: P2; tab: P2 } {
  const w = 82;
  const h = 78;
  page.roundRect(x, y, w, h, 3, { fill: "#D2D2D7", stroke: INK, lineWidth: 1.4 });
  page.line(x + 2, y + h / 2, x + w - 2, y + h / 2, { stroke: GREY_DARK, lineWidth: 1 });
  for (const cy of [y + 20, y + 58]) {
    page.circle(x + 24, cy, 11, { fill: INK });
    page.roundRect(x + 45, cy - 12, 26, 24, 2.4, { fill: GREY, stroke: INK, lineWidth: 1.2 });
  }
  return { hole: [x + 24, y + 20], tab: [x + 58, y + 20] };
}

function screwdriver(page: PdfPage, tip: P2, angle: number, len = 62): void {
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const at = (d: number, o = 0): P2 => [tip[0] + ux * d - uy * o, tip[1] + uy * d + ux * o];
  page.polygon([at(0, -3.4), at(0, 3.4), at(6, 2), at(len * 0.5, 2), at(len * 0.5, -2), at(6, -2)], {
    fill: PAPER,
    stroke: INK,
    lineWidth: 1.1,
    lineJoin: "round",
  });
  page.polygon([at(len * 0.5, -5.5), at(len * 0.56, -7.5), at(len, -7.5), at(len + 4, -4), at(len + 4, 4), at(len, 7.5), at(len * 0.56, 7.5), at(len * 0.5, 5.5)], {
    fill: INK_SOFT,
    stroke: INK,
    lineWidth: 1.1,
    lineJoin: "round",
  });
}

// ---------------------------------------------------------------------------
// Before you start
// ---------------------------------------------------------------------------

function wireLooks(t: Translate, page: PdfPage, b: Box, pi: boolean): void {
  const rows: (readonly [look: WireLook, name: string, use: string])[] = [
    ["plus", "plus", "plusUse"],
    ...(pi ? ([["low", "low", "lowUse"]] as const) : []),
    ["minus", pi ? "gnd" : "minus", "minusUse"],
    ["signal", "signal", "signalUse"],
    ...(pi ? [] : ([["earth", "earth", "earthUse"]] as const)),
  ];
  const h = b.h / rows.length;
  rows.forEach(([look, name, use], i) => {
    const y = b.y + (i + 0.5) * h;
    drawWire(page, [[b.x + 6, y], [b.x + 74, y]], look, 7);
    page.text(g(t, `look.${name}`), b.x + 86, y - 1.2, { size: 11, font: "bold", color: INK });
    page.text(g(t, `look.${use}`), b.x + 86, y + 10.5, { size: 9.4, color: INK_SOFT, maxWidth: b.x + b.w - 90 - b.x });
  });
}

function sameNumber(t: Translate, page: PdfPage, b: Box): void {
  const x0 = b.x + b.w / 2 - 105;
  const y = b.y + b.h / 2;
  const a = drawStrip(page, x0, y - 48, { look: "plus", label: "+24 V", holes: 3, entry: "bottom", labelAt: "left" });
  const c = drawStrip(page, x0 + 125, y + 22, { look: "signal", label: g(t, "plc"), holes: 3, entry: "top", labelAt: "left" });
  const from = a.hole(1);
  const to = c.hole(1);
  drawLead(page, [from, [from[0], y + 2], [to[0], y + 2], to], "plus", { start: true, end: true }, 5.6);
  drawDisc(page, [from[0], y - 5], 1, 8);
  drawDisc(page, [to[0] - 22, y + 2], 1, 8);
}

function electricianPicture(t: Translate, page: PdfPage, b: Box): void {
  const w = Math.min(190, b.w - 10);
  const x = b.x + (b.w - w) / 2;
  page.roundRect(x, b.y + 4, w, b.h - 8, 7, { fill: "#EDEDF0", stroke: GREY, lineWidth: 1.2, dash: [5, 4] });
  drawWarning(page, x + 40, b.y + b.h / 2 + 2, 22);
  page.text("230 V", x + 76, b.y + b.h / 2 - 1, { size: 21, font: "bold", color: INK });
  page.text(g(t, "electricianOnly"), x + 76, b.y + b.h / 2 + 15, { size: 9.5, font: "bold", color: INK, maxWidth: w - 80 });
}

/** Upper half of a module, enlarged: the third hole of the right column. */
function findHole(t: Translate, page: PdfPage, b: Box, plan: WiringPlan): void {
  const type = plan.modules.find((m) => m.type.startsWith("revpi_"))?.type ?? "revpi_dio";
  const s = 1.2;
  const x = b.x + b.w / 2 - MODULE_W / 2;
  page.save();
  page.clipRoundRect(b.x, b.y - 4, b.w, b.h + 4, 2, () => {
    scaled(page, b.x + b.w / 2, b.y, s, () => {
      const front = drawModuleFront(page, x, b.y, type, 1);
      const hole = type === "revpi_di" ? 11 : 23;
      const at = front.hole(hole);
      const first = front.hole(type === "revpi_di" ? 15 : 27);
      const cx = x + MODULE_W + 15;
      drawLead(page, [[b.x + b.w, at[1]], at], "signal", { end: true });
      drawHoleTags(page, front, [hole]);
      for (let i = 0; i < 3; i++) {
        const y = first[1] + i * front.pitch;
        page.circle(cx, y, 5, { fill: PAPER, stroke: INK, lineWidth: 1 });
        page.text(String(i + 1), cx, y + 2.7, { size: 7.4, font: "bold", color: INK, align: "center" });
      }
      page.text(g(t, "columnRight"), x + MODULE_W + 9, first[1] - 11, { size: 7.8, color: INK_SOFT });
      page.text(g(t, "columnLeft"), x - 6, first[1] - 11, { size: 7.8, color: INK_SOFT, align: "right" });
    });
  });
  page.restore();
}

const PI = { key: "gpio#1", type: "gpio" } as const;

/** The whole Pi small, and the top of its pin header enlarged. */
function findPin(t: Translate, page: PdfPage, b: Box): void {
  const small = b.h / 236;
  const x0 = b.x + 4;
  const y0 = b.y + 2;
  scaled(page, x0, y0, small, () => drawFront(page, x0, y0, PI, 226));
  const pin1: P2 = [x0 + 71 * small, y0 + 15 * small];
  page.circle(pin1[0], pin1[1], 5.4, { stroke: INK, lineWidth: 1.6 });
  const s = 1.62;
  const view: Box = { x: b.x + b.w - 138, y: b.y, w: 138, h: b.h };
  page.save();
  page.clipRoundRect(view.x, view.y, view.w, view.h, 3, () => {
    page.rect(view.x, view.y, view.w, view.h, { fill: FILL });
    const zx = view.x - 62;
    scaled(page, zx, view.y + 18, s, () => {
      const front = drawFront(page, zx, view.y + 18, PI, 226);
      const at = front.hole(11);
      drawLead(page, [[zx + 30, at[1]], at], "signal", { end: "pin" });
      drawHoleTags(page, front, [11]);
      for (let i = 0; i < 6; i++) {
        const y = front.hole(1 + i * 2)[1];
        page.circle(zx + 114, y, 4.4, { fill: PAPER, stroke: INK, lineWidth: 0.8 });
        page.text(String(i + 1), zx + 114, y + 2.2, { size: 6.2, font: "bold", color: INK, align: "center" });
      }
    });
    page.rect(view.x, view.y, view.w, 15, { fill: FILL });
    page.text(g(t, "columnLeft"), view.x + 53, view.y + 10.5, { size: 8.4, color: INK_SOFT, align: "right" });
  });
  page.restore();
  page.roundRect(view.x, view.y, view.w, view.h, 3, { stroke: GREY, lineWidth: 1 });
}

function tickBox(page: PdfPage, b: Box): void {
  const w = 170;
  const x = b.x + (b.w - w) / 2;
  const h = 27;
  const y0 = b.y + b.h / 2 - h * 1.5;
  (["plus", "signal", "minus"] as const).forEach((look, i) => {
    const y = y0 + i * h;
    if (i % 2 === 0) page.roundRect(x, y, w, h, 3, { fill: FILL });
    drawCheckbox(page, x + 9, y + h / 2 - 8, 16);
    if (i < 2) page.checkmark(x + 17, y + h / 2, 8, INK, 2.6);
    drawDisc(page, [x + 46, y + h / 2], i + 1, 8);
    drawWire(page, [[x + 66, y + h / 2], [x + 104, y + h / 2]], look, 6);
    page.line(x + 114, y + h / 2, x + 158, y + h / 2, { stroke: GREY, lineWidth: 4, lineCap: "round" });
  });
}

export function startPanels(t: Translate, plan: WiringPlan): Panel[] {
  const pi = plan.platform === "raspberry_pi";
  const p = (key: string, draw: Panel["draw"]): Panel => ({ title: g(t, `start.${key}`), text: g(t, `start.${key}Text`), draw });
  return [
    p("off", (page, b) => {
      const [cx, cy] = center(b);
      scaled(page, cx, cy, Math.min(2.1, b.h / 60), () => drawSocket(page, cx, cy, false));
    }),
    p("electrician", (page, b) => electricianPicture(t, page, b)),
    p("number", (page, b) => sameNumber(t, page, b)),
    p("looks", (page, b) => wireLooks(t, page, b, pi)),
    pi ? p("pin", (page, b) => findPin(t, page, b)) : p("hole", (page, b) => findHole(t, page, b, plan)),
    p("tick", tickBox),
  ];
}

// ---------------------------------------------------------------------------
// How to connect a wire
// ---------------------------------------------------------------------------

function stripWire(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  bigWire(page, cx - 88, cx + 70, cy - 4, 40);
  const x0 = cx + 30;
  const x1 = cx + 70;
  for (const x of [x0, x1]) page.line(x, cy + 8, x, cy + 26, { stroke: INK, lineWidth: 1 });
  page.line(x0, cy + 20, x1, cy + 20, { stroke: INK, lineWidth: 1.2 });
  page.text("12 mm", (x0 + x1) / 2, cy + 37, { size: 12, font: "bold", color: INK, align: "center" });
}

function crimp(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  bigFerrule(page, cx - 88, cx + 28, cy);
  // Jaws of the crimping tool from above and below.
  for (const d of [-1, 1]) {
    const y = cy + d * 8;
    page.polygon(
      [
        [cx + 3, y],
        [cx + 25, y],
        [cx + 25, y + d * 9],
        [cx + 46, y + d * 25],
        [cx + 24, y + d * 25],
        [cx + 3, y + d * 11],
      ],
      { fill: INK_SOFT, stroke: INK, lineWidth: 1.2, lineJoin: "round" }
    );
    arrow(page, [cx - 14, cy + d * 34], [cx - 14, cy + d * 14], 2.4);
  }
}

function pushIn(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  const plug = bigPlug(page, cx - 34, cy - 34);
  screwdriver(page, [plug.tab[0], plug.tab[1] + 1], 0.12, 82);
  drawDisc(page, [plug.tab[0] + 50, plug.tab[1] + 28], 1, 7);
  bigFerrule(page, cx - 118, plug.hole[0] + 1, plug.hole[1]);
  page.circle(plug.hole[0] + 1, plug.hole[1], 4.4, { fill: INK });
  arrow(page, [cx - 88, plug.hole[1] + 24], [cx - 50, plug.hole[1] + 24], 2.4);
  drawDisc(page, [cx - 101, plug.hole[1] + 24], 2, 7);
}

function pull(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  const plug = bigPlug(page, cx - 2, cy - 39);
  bigFerrule(page, cx - 104, plug.hole[0] + 7, plug.hole[1]);
  page.circle(plug.hole[0] + 3, plug.hole[1], 8.6, { fill: INK });
  arrow(page, [cx - 40, plug.hole[1] + 26], [cx - 78, plug.hole[1] + 26], 3);
}

function stripsPicture(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  const w = stripWidth(5);
  const p = drawStrip(page, cx - w - 10, cy - 34, { look: "plus", label: "+24 V", holes: 5, entry: "bottom", labelAt: "left" });
  const m = drawStrip(page, cx + 10, cy - 34, { look: "minus", label: "0 V", holes: 5, entry: "bottom", labelAt: "left" });
  for (const i of [0, 2, 3]) {
    drawLead(page, [[p.hole(i)[0], cy + 34], p.hole(i)], "plus", { end: true });
    drawLead(page, [[m.hole(i)[0], cy + 34], m.hole(i)], "minus", { end: true });
  }
}

function leverClip(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  const s = 1.22;
  const at = (x: number, open: boolean, wires: number) => {
    scaled(page, x, cy, s, () => {
      const holes = drawClip(page, x, cy - 6);
      if (open) {
        const [hx] = holes[1]!;
        // Raised lever.
        page.rect(hx - 5.4, cy + 6, 10.8, 15.5, { fill: PAPER });
        page.roundRect(hx - 4.8, cy + 17, 9.6, 17, 2, { fill: FILL_DARK, stroke: INK, lineWidth: 0.9 });
      }
      for (let i = 0; i < wires; i++) {
        const h = holes[i]!;
        drawLead(page, [[h[0], cy - 32], h], "signal", { end: true });
      }
    });
  };
  at(cx - 74, true, 1);
  arrow(page, [cx - 74, cy + 24], [cx - 74, cy + 39], 2.2);
  arrow(page, [cx - 18, cy + 4], [cx + 18, cy + 4], 2.6);
  at(cx + 74, false, 3);
}

/** Black plug of a jumper wire, open towards `dir`. */
function bigJumperPlug(page: PdfPage, tip: number, y: number, dir: 1 | -1): void {
  const x = dir > 0 ? tip - 44 : tip;
  page.roundRect(x, y - 9, 44, 18, 2, { fill: INK_SOFT, stroke: INK, lineWidth: 1.3 });
  page.rect(dir > 0 ? tip - 21 : tip + 9, y - 5, 12, 5, { fill: GREY });
}

function thinWire(page: PdfPage, x0: number, x1: number, y: number): void {
  page.line(x0, y, x1, y, { stroke: INK, lineWidth: 8, lineCap: "butt" });
  page.line(x0, y, x1, y, { stroke: "#B9B9BE", lineWidth: 5.4, lineCap: "butt" });
}

function jumper(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  const x = cx + 34;
  // Pins of a board, seen from the side.
  page.roundRect(x + 30, cy - 44, 40, 88, 3, { fill: "#D2D2D7", stroke: INK, lineWidth: 1.4 });
  page.rect(x + 20, cy - 40, 12, 80, { fill: INK_SOFT, stroke: INK, lineWidth: 1.1 });
  for (const dy of [-26, 0, 26]) page.rect(x - 14, cy + dy - 2.6, 34, 5.2, { fill: PAPER, stroke: INK, lineWidth: 1.1 });
  thinWire(page, cx - 112, x - 22, cy - 26);
  bigJumperPlug(page, x + 19, cy - 26, 1);
  thinWire(page, cx - 112, cx - 62, cy + 13);
  bigJumperPlug(page, cx - 20, cy + 13, 1);
  arrow(page, [cx - 12, cy + 13], [x - 20, cy + 6], 2.6);
}

function halfJumper(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  const up = cy - 14;
  const low = cy + 34;
  thinWire(page, cx - 66, cx + 66, up);
  bigJumperPlug(page, cx - 104, up, -1);
  bigJumperPlug(page, cx + 104, up, 1);
  // Scissors at the cut.
  const c: P2 = [cx + 44, up];
  page.line(c[0], up - 15, c[0], up + 15, { stroke: INK, lineWidth: 1.2, dash: [3, 2.4] });
  for (const d of [-1, 1]) {
    page.line(c[0] + d * 5, up - 24, c[0] - d * 3.4, up - 6, { stroke: INK, lineWidth: 2 });
    page.circle(c[0] + d * 7, up - 29, 4.4, { fill: PAPER, stroke: INK, lineWidth: 1.6 });
  }
  arrow(page, [cx - 6, up + 14], [cx - 6, low - 12], 2.4);
  thinWire(page, cx - 66, cx + 34, low);
  bigJumperPlug(page, cx - 104, low, -1);
  page.polygon([[cx + 32, low - 7], [cx + 44, low - 7], [cx + 49, low - 4], [cx + 49, low + 4], [cx + 44, low + 7], [cx + 32, low + 7]], {
    fill: GREY_LIGHT,
    stroke: INK,
    lineWidth: 1.2,
  });
  page.rect(cx + 49, low - 3.4, 26, 6.8, { fill: PAPER, stroke: INK, lineWidth: 1.2 });
}

function screwPlug(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  const x = cx - 14;
  page.roundRect(x, cy - 26, 74, 52, 4, { fill: INK_SOFT, stroke: INK, lineWidth: 1.3 });
  page.roundRect(x + 4, cy + 1, 22, 17, 2, { fill: PAPER, stroke: INK, lineWidth: 1 });
  page.circle(x + 46, cy - 8, 11, { fill: GREY_LIGHT, stroke: INK, lineWidth: 1.2 });
  page.line(x + 39.5, cy - 3.5, x + 52.5, cy - 12.5, { stroke: INK, lineWidth: 2.4 });
  bigFerrule(page, cx - 116, x + 20, cy + 9.5);
  screwdriver(page, [x + 47, cy - 8], -0.3, 70);
  drawDisc(page, [cx - 60, cy + 32], 1, 7);
  drawDisc(page, [x + 88, cy + 8], 2, 7);
}

function leaflet(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  // Leaflet of the device with its wire table.
  const x = cx + 16;
  page.roundRect(x, cy - 40, 72, 80, 3, { fill: PAPER, stroke: INK, lineWidth: 1.3 });
  page.line(x + 9, cy - 29, x + 46, cy - 29, { stroke: INK, lineWidth: 3 });
  (["+", "−"] as const).forEach((sign, i) => {
    const y = cy - 9 + i * 24;
    drawWire(page, [[x + 10, y], [x + 36, y]], i ? "signal" : "plus", 6);
    page.text(sign, x + 54, y + 6, { size: 17, font: "bold", color: INK, align: "center" });
  });
  drawCable(page, [[cx - 104, cy + 2], [cx - 62, cy + 2]], 15);
  drawWire(page, [[cx - 62, cy - 2], [cx - 48, cy - 2], [cx - 34, cy - 20], [cx - 10, cy - 20]], "plus", 6);
  drawWire(page, [[cx - 62, cy + 6], [cx - 48, cy + 6], [cx - 34, cy + 24], [cx - 10, cy + 24]], "signal", 6);
  page.text("?", cx - 76, cy - 18, { size: 22, font: "bold", color: INK, align: "center" });
}

export function connectPanels(t: Translate, pi: boolean, hasClip: boolean): Panel[] {
  const p = (key: string, draw: Panel["draw"]): Panel => ({ title: g(t, `connect.${key}`), text: g(t, `connect.${key}Text`), draw });
  if (pi) {
    return [
      p("jumper", jumper),
      p("half", halfJumper),
      p("strip", stripWire),
      p("ferrule", crimp),
      p("strips", stripsPicture),
      ...(hasClip ? [p("clip", leverClip)] : []),
      p("screw", screwPlug),
      p("leaflet", leaflet),
    ];
  }
  return [
    p("strip", stripWire),
    p("ferrule", crimp),
    p("push", pushIn),
    p("pull", pull),
    p("strips", stripsPicture),
    ...(hasClip ? [p("clip", leverClip)] : []),
    p("screw", screwPlug),
    p("leaflet", leaflet),
  ];
}

// ---------------------------------------------------------------------------
// Final check
// ---------------------------------------------------------------------------

function noCopper(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  const half = b.w / 4;
  ([
    [cx - half, false],
    [cx + half, true],
  ] as const).forEach(([x, ok]) => {
    page.rect(x + 12, cy - 22, 34, 50, { fill: "#D2D2D7", stroke: INK, lineWidth: 1.3 });
    page.circle(x + 27, cy + 3, 9, { fill: INK });
    if (ok) {
      bigWire(page, x - 46, x - 4, cy + 3, 0);
      page.rect(x - 4, cy - 6.5, 20, 19, { fill: GREY_LIGHT, stroke: INK, lineWidth: 1.2 });
    } else {
      bigWire(page, x - 46, x + 20, cy + 3, 38);
    }
    drawVerdict(page, x - 26, cy - 24, ok, 8);
  });
  page.line(cx, b.y + 6, cx, b.y + b.h - 6, { stroke: GREY_LIGHT, lineWidth: 1, dash: [3, 3] });
}

function powerLights(page: PdfPage, b: Box): void {
  const [cx, cy] = center(b);
  for (let i = 0; i < 3; i++) {
    const x = cx - 78 + i * 54;
    page.roundRect(x, cy - 36, 48, 74, 4, { fill: FILL, stroke: INK, lineWidth: 1.3 });
    page.rect(x + 13, cy - 8, 22, 38, { fill: GREY_LIGHT, stroke: GREY_DARK, lineWidth: 0.8 });
    page.circle(x + 12, cy - 22, 5, { fill: INK });
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      page.line(x + 12 + Math.cos(a) * 7.4, cy - 22 + Math.sin(a) * 7.4, x + 12 + Math.cos(a) * 10.4, cy - 22 + Math.sin(a) * 10.4, {
        stroke: INK,
        lineWidth: 1.1,
      });
    }
    page.text("Power", x + 25, cy - 19.4, { size: 6.4, font: "bold", color: INK });
  }
}

/** The Pi with its light on. */
function piLight(page: PdfPage, b: Box): void {
  const s = b.h / 232;
  const x = b.x + b.w / 2 - 52 * s;
  scaled(page, x, b.y, s, () => drawFront(page, x, b.y, PI, 226));
  const at: P2 = [x + 22 * s, b.y + 50 * s];
  page.circle(at[0], at[1], 4.6, { fill: INK });
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const [ux, uy] = [Math.cos(a), Math.sin(a)];
    page.line(at[0] + ux * 7.4, at[1] + uy * 7.4, at[0] + ux * 11.4, at[1] + uy * 11.4, { stroke: INK, lineWidth: 1.4 });
  }
}

/** `power`: the cards to look at again when a light stays off. `pi24`: the Pi also has a 24 V supply. */
export function checkPanels(t: Translate, power: { from: number; to: number }, pi24?: boolean): Panel[] {
  const p = (key: string, draw: Panel["draw"], text = key): Panel => ({ title: g(t, `check.${key}`), text: g(t, `check.${text}Text`, power), draw });
  const mid = (s: number, fn: (page: PdfPage, x: number, y: number) => void): Panel["draw"] => (page, b) => {
    const [cx, cy] = center(b);
    scaled(page, cx, cy, s, () => fn(page, cx, cy));
  };
  return [
    p("ticks", tickBox),
    p("pull", pull),
    p("copper", noCopper),
    p("switch", mid(1.7, (page, x, y) => drawSocket(page, x, y + 6, true)), pi24 === undefined ? "switch" : pi24 ? "switchPi" : "switchPiOnly"),
    pi24 === undefined ? p("lights", powerLights) : p("lightsPi", piLight),
    p("app", mid(1.9, (page, x, y) => drawLaptop(page, x, y + 2))),
  ];
}

// ---------------------------------------------------------------------------
// Panel grid
// ---------------------------------------------------------------------------

export function drawPanels(page: PdfPage, area: Box, panels: readonly Panel[], gap: number, numbered: boolean): void {
  const rows = Math.ceil(panels.length / 2);
  const w = (area.w - gap) / 2;
  const h = (area.h - gap * (rows - 1)) / rows;
  const texts = panels.map((panel) => panel.text.split("\n").flatMap((part) => wrapText(part, w - 24, 9.8)));
  const most = Math.max(...texts.map((lines) => lines.length));
  // Same height for all pictures of a page, with room for the longest text.
  const textH = Math.max(rows > 3 ? 60 : 66, 34.5 + (most - 1) * 11.8);
  panels.forEach((panel, i) => {
    const x = area.x + (i % 2) * (w + gap);
    const y = area.y + Math.floor(i / 2) * (h + gap);
    page.roundRect(x, y, w, h, 7, { fill: PAPER, stroke: INK, lineWidth: 1 });
    panel.draw(page, { x: x + 10, y: y + 10, w: w - 20, h: h - textH - 16 });
    let tx = x + 12;
    const ty = y + h - textH + 11;
    if (numbered) {
      drawDisc(page, [x + 20, ty - 4.2], i + 1, 8);
      tx += 22;
    }
    const size = Math.min(12.5, (12.5 * (x + w - 10 - tx)) / Math.max(1, measureText(panel.title, 12.5, "bold")));
    page.text(panel.title, tx, ty, { size, font: "bold", color: INK });
    texts[i]!.forEach((line, n) => page.text(line, x + 12, ty + 14.5 + n * 11.8, { size: 9.8, color: INK_SOFT }));
  });
}
