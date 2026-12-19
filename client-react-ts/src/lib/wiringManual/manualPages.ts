/**
 * Pages of the assembly manual: cover, rules, parts, one card per step and
 * the final check. Wordless: only numbers, plant tags and labels.
 */
import type { ElectricalClass, WiringPlan } from "../plcWiringPlan";
import {
  classifyPartIcon,
  drawPartSilhouette,
  shortPartCode,
  type Box2d,
  type PartIconKind,
} from "./hardwareDrawings";
import { drawPiOverview } from "./manualOverview";
import {
  drawCart,
  drawFerruleWire,
  drawFrayed,
  drawJumper,
  drawLaptop,
  drawLeds,
  drawLoad,
  drawMultimeter,
  drawPinWithSource,
  drawPolarity,
  drawScrewdriver,
  drawSocket,
  drawStripper,
  drawTug,
  rulePanel,
  scaled,
} from "./manualPictos";
import { drawPiPinout, PINOUT_HEIGHT } from "./manualPinout";
import { drawScene, layoutScene, type SceneLayout } from "./manualRouter";
import {
  buildPiSteps,
  SCENE_WIDTH,
  type ManualStep,
  type StepPartKind,
  type Translate,
  type WireRow,
} from "./manualSteps";
import {
  drawCheckbox,
  drawMarker,
  drawWireSwatch,
  fillTextSafe,
  FILL,
  GREY,
  GREY_DARK,
  GREY_LIGHT,
  INK,
  INK_SOFT,
  PAPER,
  WIRE_LABEL,
  type WireKind,
} from "./manualStyle";
import { A4_H, A4_W, measureText, PdfDoc, type PdfPage } from "./pdfWriter";

export interface ManualMeta {
  plantName: string;
  plcId: string;
  platformLabel: string;
  date: string;
}

const MX = 34;
const CW = A4_W - MX * 2;
const TOP = 72;
const BOTTOM = A4_H - 46;
const GAP = 12;

// ---------------------------------------------------------------------------
// Company header and footer
// ---------------------------------------------------------------------------

function drawHeader(page: PdfPage, meta: ManualMeta): void {
  page.bioverseeWordmark(MX, 26, 94, GREY_DARK);
  const rx = A4_W - MX;
  page.text(`${meta.plantName} · ${meta.plcId}`, rx, 35, {
    size: 9.5,
    font: "bold",
    color: INK,
    align: "right",
    maxWidth: 260,
  });
  page.text(`${meta.platformLabel} · ${meta.date}`, rx, 47, {
    size: 7.5,
    color: GREY,
    align: "right",
    maxWidth: 260,
  });
  page.line(MX, 57, A4_W - MX, 57, { stroke: GREY_LIGHT, lineWidth: 0.8 });
}

function newPage(doc: PdfDoc, meta: ManualMeta): PdfPage {
  const page = doc.addPage();
  drawHeader(page, meta);
  return page;
}

function drawFooters(pages: readonly PdfPage[], meta: ManualMeta): void {
  pages.forEach((page, i) => {
    const y = A4_H - 23;
    page.line(MX, y - 10, A4_W - MX, y - 10, { stroke: GREY_LIGHT, lineWidth: 0.7 });
    page.text(`Bioversee · ${meta.plantName} · ${meta.plcId} (${meta.platformLabel})`, MX, y, {
      size: 7.2,
      color: GREY,
      maxWidth: CW - 70,
    });
    page.text(`${i + 1} / ${pages.length}`, A4_W - MX, y, {
      size: 7.6,
      font: "bold",
      color: INK,
      align: "right",
    });
  });
}

/** Black number tile used for steps and checks. */
function numberTile(page: PdfPage, x: number, y: number, s: number, n: number): void {
  page.roundRect(x, y, s, s, s * 0.16, { fill: INK });
  const size = s * (n > 9 ? 0.5 : 0.58);
  page.text(String(n), x + s / 2, y + s / 2 + size * 0.36, {
    size,
    font: "bold",
    color: PAPER,
    align: "center",
  });
}

// ---------------------------------------------------------------------------
// Cover: plant, PLC plate, the finished build, tools
// ---------------------------------------------------------------------------

const IO_CODE: [ElectricalClass, string][] = [
  ["do", "DO"],
  ["di", "DI"],
  ["ao", "AO"],
  ["ai", "AI"],
  ["rtd", "T"],
];

function ioChips(page: PdfPage, plan: WiringPlan, x: number, y: number): void {
  let cx = x;
  for (const [cls, code] of IO_CODE) {
    const n = plan.counts[cls];
    if (!n) continue;
    const num = String(n);
    const nw = measureText(num, 9, "bold") + 10;
    const cw = measureText(code, 8, "bold") + 12;
    page.roundRect(cx, y, nw + cw, 17, 3.5, { fill: PAPER, stroke: INK, lineWidth: 0.9 });
    page.clipRoundRect(cx, y, nw + cw, 17, 3.5, () => {
      page.rect(cx, y, nw, 17, { fill: INK });
    });
    page.text(num, cx + nw / 2, y + 12, { size: 9, font: "bold", color: PAPER, align: "center" });
    page.text(code, cx + nw + cw / 2, y + 11.8, { size: 8, font: "bold", color: INK, align: "center" });
    cx += nw + cw + 7;
  }
}

/** Rating-plate style tag with the PLC id. */
function idPlate(page: PdfPage, b: Box2d, meta: ManualMeta): void {
  page.roundRect(b.x, b.y, b.w, b.h, 5, { fill: FILL, stroke: INK, lineWidth: 1.1 });
  for (const [dx, dy] of [
    [7, 7],
    [b.w - 7, 7],
    [7, b.h - 7],
    [b.w - 7, b.h - 7],
  ] as const) {
    page.circle(b.x + dx, b.y + dy, 2, { fill: PAPER, stroke: GREY_DARK, lineWidth: 0.6 });
  }
  page.text("PLC", b.x + 18, b.y + 19, { size: 7.5, font: "bold", color: GREY_DARK });
  fillTextSafe(page, meta.plcId, b.x + 18, b.y + 39, {
    size: 17,
    minSize: 10,
    font: "bold",
    maxWidth: b.w - 34,
  });
  page.text(meta.date, b.x + 18, b.y + b.h - 11, { size: 7.5, color: GREY_DARK });
}

/** `title` cut after the last "→" or "·" that still fits, ending in "…". */
function cutTitle(title: string, width: number, size: number): string {
  if (measureText(title, size, "bold") <= width) return title;
  const words = title.split(" ");
  for (let n = words.length - 1; n > 0; n--) {
    if (words[n - 1] !== "→" && words[n - 1] !== "·") continue;
    const cut = `${words.slice(0, n).join(" ")} …`;
    if (measureText(cut, size, "bold") <= width) return cut;
  }
  return title;
}

/** One line per step: number, label, page. The last line is the final check. */
function drawStepIndex(page: PdfPage, b: Box2d, entries: readonly IndexEntry[]): void {
  page.roundRect(b.x, b.y, b.w, b.h, 6, { fill: PAPER, stroke: GREY_LIGHT, lineWidth: 0.9 });
  const cols = 2;
  const perCol = Math.ceil(entries.length / cols);
  const colW = (b.w - 24 - 20) / cols;
  const rowH = Math.min(24, (b.h - 20) / Math.max(1, perCol));
  entries.forEach((e, i) => {
    const x = b.x + 12 + Math.floor(i / perCol) * (colW + 20);
    const y = b.y + 10 + (i % perCol) * rowH;
    const tile = rowH - 6;
    numberTile(page, x, y + 3, tile, e.num);
    const tx = x + tile + 8;
    const base = y + rowH / 2 + 3.2;
    const pageText = String(e.page);
    const pw = measureText(pageText, 9, "bold");
    const maxW = colW - tile - pw - 30;
    const label = e.label ? cutTitle(e.label, maxW, 9) : "";
    if (label) {
      page.text(label, tx, base, { size: 9, font: "bold", color: INK, maxWidth: maxW });
    } else {
      page.checkmark(tx + 6, base - 3.2, 6, INK, 1.8);
    }
    const lw = label ? Math.min(maxW, measureText(label, 9, "bold")) : 14;
    const dotsFrom = Math.min(tx + lw + 6, x + colW - pw - 10);
    page.line(dotsFrom, base, x + colW - pw - 6, base, { stroke: GREY_LIGHT, lineWidth: 0.9, dash: [0.8, 2.6] });
    page.text(pageText, x + colW, base, { size: 9, font: "bold", color: INK, align: "right" });
  });
}

interface IndexEntry {
  num: number;
  /** Empty for the final check (drawn as a tick). */
  label: string;
  page: number;
}

function renderCover(page: PdfPage, plan: WiringPlan, meta: ManualMeta, entries: readonly IndexEntry[]): void {
  const plateW = 170;
  const textW = CW - plateW - 20;
  fillTextSafe(page, meta.plantName, MX, 103, { size: 24, minSize: 15, font: "bold", maxWidth: textW });
  page.text(meta.platformLabel, MX, 122, { size: 10.5, color: GREY_DARK, maxWidth: textW });
  ioChips(page, plan, MX, 133);
  idPlate(page, { x: A4_W - MX - plateW, y: 78, w: plateW, h: 72 }, meta);

  const oy = 164;
  const oh = 300;
  page.roundRect(MX, oy, CW, oh, 8, { fill: PAPER, stroke: INK, lineWidth: 1 });
  drawPiOverview(page, plan, { x: MX + 16, y: oy + 12, w: CW - 32, h: oh - 24 }, null);

  const perCol = Math.ceil(entries.length / 2);
  const ih = Math.min(24 * perCol + 20, 170);
  const iy = oy + oh + GAP;
  drawStepIndex(page, { x: MX, y: iy, w: CW, h: ih }, entries);

  const ty = iy + ih + GAP;
  const th = BOTTOM - ty;
  const tools: [(cx: number, cy: number) => void, string][] = [
    [(cx, cy) => drawScrewdriver(page, cx, cy), "2.5 mm"],
    [(cx, cy) => drawStripper(page, cx, cy), "0.5–1.5 mm²"],
    [(cx, cy) => drawFerruleWire(page, { x: cx - 36, y: cy - 8, w: 72, h: 16 }), "6 mm"],
    [(cx, cy) => drawMultimeter(page, cx, cy), "V · mA"],
  ];
  const tw = (CW - GAP * (tools.length - 1)) / tools.length;
  const s = Math.min(1.45, (th - 34) / 56);
  tools.forEach(([draw, label], i) => {
    const x = MX + i * (tw + GAP);
    page.roundRect(x, ty, tw, th, 6, { fill: PAPER, stroke: GREY_LIGHT, lineWidth: 0.9 });
    const cx = x + tw / 2;
    const cy = ty + (th - 24) / 2 + 2;
    scaled(page, cx, cy, s, () => draw(cx, cy));
    page.text(label, cx, ty + th - 12, { size: 9.5, font: "bold", color: INK, align: "center" });
  });
}

// ---------------------------------------------------------------------------
// Rules: ✗ / ✓ pictures, then how to read the steps
// ---------------------------------------------------------------------------

type Picture = (cx: number, cy: number) => void;

/** Rules for this build: relay and 4–20 mA rules only when it has them. */
function renderRules(page: PdfPage, plan: WiringPlan, tr: Translate): void {
  const relay = tr("wiring.manual.relay", "Relay").toUpperCase();
  const all: [Picture, Picture, boolean][] = [
    [(cx, cy) => drawSocket(page, cx, cy + 5, true), (cx, cy) => drawSocket(page, cx, cy + 5, false), true],
    [(cx, cy) => drawFrayed(page, cx, cy + 2, false), (cx, cy) => drawFrayed(page, cx, cy, true), true],
    [
      (cx, cy) => drawPinWithSource(page, cx, cy, "24 V", true),
      (cx, cy) => drawPinWithSource(page, cx, cy, "3V3", false),
      true,
    ],
    [
      (cx, cy) => drawLoad(page, cx, cy, false, relay),
      (cx, cy) => drawLoad(page, cx, cy, true, relay),
      plan.counts.do > 0,
    ],
    [
      (cx, cy) => drawPolarity(page, cx, cy, false),
      (cx, cy) => drawPolarity(page, cx, cy, true),
      plan.rows.some((r) => r.cls === "ai"),
    ],
  ];
  const rules = all.filter(([, , on]) => on);
  const legendH = 122;
  const ph = (BOTTOM - TOP - legendH - GAP * rules.length) / rules.length;
  const scale = Math.max(1.5, Math.min(2, ph / 72));
  rules.forEach(([bad, good], i) => {
    rulePanel(page, { x: MX, y: TOP + i * (ph + GAP), w: CW, h: ph }, bad, good, scale);
  });
  drawLegend(page, { x: MX, y: BOTTOM - legendH, w: CW, h: legendH });
}

/** Wire kinds, "same number = same wire", tick when done. */
function drawLegend(page: PdfPage, b: Box2d): void {
  page.roundRect(b.x, b.y, b.w, b.h, 7, { fill: PAPER, stroke: INK, lineWidth: 1 });
  const col = b.w / 3;
  for (let i = 1; i < 3; i++) {
    page.line(b.x + col * i, b.y + 14, b.x + col * i, b.y + b.h - 14, { stroke: GREY_LIGHT, lineWidth: 0.8 });
  }

  const kinds: WireKind[] = ["supply", "ground", "signal"];
  kinds.forEach((k, i) => {
    const y = b.y + 34 + i * 27;
    drawWireSwatch(page, b.x + 30, y, 70, k);
    page.text(WIRE_LABEL[k], b.x + 114, y + 3.6, { size: 10, font: "bold", color: INK });
  });

  // Two boards, the wire between them, the same marker at both ends.
  const x2 = b.x + col;
  const ax = x2 + 46;
  const bx = x2 + col - 46;
  const laneY = b.y + b.h - 24;
  for (const x of [ax, bx]) {
    page.roundRect(x - 26, b.y + 18, 52, 22, 3, { fill: FILL, stroke: INK, lineWidth: 0.9 });
    page.circle(x, b.y + 40, 2.6, { fill: INK });
  }
  page.polyline(
    [
      [ax, b.y + 40],
      [ax, laneY],
      [bx, laneY],
      [bx, b.y + 40],
    ],
    { stroke: GREY_DARK, lineWidth: 1.3, lineJoin: "round" }
  );
  drawMarker(page, ax, b.y + 62, 3, 7);
  drawMarker(page, bx, b.y + 62, 3, 7);

  // Tick each wire in the table once it is in.
  const x3 = b.x + col * 2;
  const cy = b.y + b.h / 2;
  drawCheckbox(page, x3 + 34, cy - 9, 18);
  page.text("→", x3 + col / 2, cy + 4, { size: 14, color: GREY_DARK, align: "center" });
  drawCheckbox(page, x3 + col - 52, cy - 9, 18);
  page.checkmark(x3 + col - 43, cy + 0.5, 8, INK, 2);
}

// ---------------------------------------------------------------------------
// Parts: everything the build needs, with counts; cart = still to buy
// ---------------------------------------------------------------------------

type PartPicture = PartIconKind | "jumper" | "wire" | "ferrule";

interface PartCard {
  picture: PartPicture;
  qty: number;
  label: string;
  add: number;
}

function drawFerrule(page: PdfPage, b: Box2d): void {
  const cy = b.y + b.h / 2;
  const x = b.x + b.w / 2 - 15;
  page.rect(x, cy - 4.5, 9, 9, { fill: GREY_LIGHT, stroke: INK, lineWidth: 0.8 });
  page.rect(x + 9, cy - 2.6, 22, 5.2, { fill: PAPER, stroke: INK, lineWidth: 0.8 });
}

function drawPicture(page: PdfPage, picture: PartPicture | StepPartKind, b: Box2d): void {
  if (picture === "jumper") drawJumper(page, b);
  else if (picture === "wire") drawFerruleWire(page, b);
  else if (picture === "ferrule") drawFerrule(page, b);
  else drawPartSilhouette(page, picture, b);
}

/** Terminal kind of a net end ("pin", "screw", "lead"). */
function endKind(step: ManualStep, block: string, term: string): string | null {
  for (const row of step.scene?.rows ?? []) {
    const b = row.find((x) => x.id === block);
    if (b) return b.terminals.find((t) => t.id === term)?.kind ?? null;
  }
  return null;
}

function partCards(plan: WiringPlan, steps: readonly ManualStep[]): PartCard[] {
  const cards: PartCard[] = plan.parts.map((p) => ({
    picture: classifyPartIcon(p.name),
    qty: p.qty,
    label: shortPartCode(p.name),
    add: p.add,
  }));
  const total = (kind: StepPartKind) =>
    steps.reduce((s, st) => s + st.parts.filter((p) => p.kind === kind).reduce((a, p) => a + p.qty, 0), 0);
  const usesPsu = steps.some((s) => s.scene?.rows.some((row) => row.some((b) => b.id === "psu")));
  if (usesPsu && !cards.some((c) => c.picture === "psu")) {
    cards.push({ picture: "psu", qty: 1, label: "24 V DC", add: 0 });
  }
  const jumpers = total("jumper");
  if (jumpers) cards.push({ picture: "jumper", qty: jumpers, label: "F – F", add: 0 });
  const wires = total("wire");
  if (wires) cards.push({ picture: "wire", qty: wires, label: "0.5–1.5 mm²", add: 0 });
  // One ferrule per wire end on a screw terminal.
  let ferrules = 0;
  for (const step of steps) {
    for (const net of step.scene?.nets ?? []) {
      const [src, ...rest] = net.ends;
      if (!src) continue;
      for (const e of rest) {
        if (endKind(step, src.block, src.term) === "screw") ferrules += 1;
        if (endKind(step, e.block, e.term) === "screw") ferrules += 1;
      }
    }
  }
  if (ferrules) cards.push({ picture: "ferrule", qty: ferrules, label: "6 mm", add: 0 });
  return cards;
}

function drawPartCard(page: PdfPage, b: Box2d, card: PartCard): void {
  page.roundRect(b.x, b.y, b.w, b.h, 6, { fill: PAPER, stroke: GREY_LIGHT, lineWidth: 0.9 });
  const iw = Math.min(86, b.w * 0.5);
  drawPicture(page, card.picture, { x: b.x + 8, y: b.y + 10, w: iw, h: b.h - 20 });
  const tx = b.x + iw + 18;
  page.text(`${card.qty}×`, tx, b.y + b.h / 2 + 2, { size: 19, font: "bold", color: INK });
  fillTextSafe(page, card.label, tx, b.y + b.h / 2 + 17, {
    size: 8,
    minSize: 6.2,
    font: "bold",
    color: GREY_DARK,
    maxWidth: b.x + b.w - tx - 8,
  });
  if (card.add > 0) {
    const s = `+${card.add}`;
    const w = measureText(s, 8, "bold") + 30;
    const x = b.x + b.w - w - 7;
    const y = b.y + 7;
    page.roundRect(x, y, w, 17, 8.5, { fill: PAPER, stroke: INK, lineWidth: 0.9 });
    drawCart(page, x + 6, y + 3, 0.9);
    page.text(s, x + w - 7, y + 12, { size: 8, font: "bold", color: INK, align: "right" });
  }
}

function renderParts(page: PdfPage, plan: WiringPlan, steps: readonly ManualStep[]): void {
  const cards = partCards(plan, steps);
  const cols = 3;
  const w = (CW - GAP * (cols - 1)) / cols;
  const rows = Math.ceil(cards.length / cols);
  const h = Math.min(118, (BOTTOM - TOP - GAP * Math.max(0, rows - 1)) / Math.max(1, rows));
  cards.forEach((card, i) => {
    const x = MX + (i % cols) * (w + GAP);
    const y = TOP + Math.floor(i / cols) * (h + GAP);
    drawPartCard(page, { x, y, w, h }, card);
  });
}

// ---------------------------------------------------------------------------
// Step cards: number, parts, where on the build; the wiring; the wire list
// ---------------------------------------------------------------------------

const HEAD_H = 98;
const CONT_H = 44;
const ROW_H = 13.5;
/** Rows may tighten to this before a card is split over two pages. */
const ROW_MIN = 11.5;
/** Smallest scene scale used to keep a card on one page. */
const SCALE_MIN = 0.86;
const PAD = 12;
const TEXT = 7.4;

interface Card {
  step: ManualStep;
  num: number;
  layout: SceneLayout | null;
  scale: number;
  /** Drawn height of the scene (0 when the step has none). */
  sceneH: number;
  rowH: number;
}

interface Cols {
  from: number;
  to: number;
}

function cardHeight(card: Card, rows: number): number {
  return HEAD_H + card.sceneH + 2 * PAD + (rows ? rows * card.rowH + PAD : 0);
}

function endWidth(e: WireRow["from"]): number {
  return measureText(e.name, TEXT, "bold") + 4 + measureText(e.label, TEXT, "regular");
}

function tableCols(rows: readonly WireRow[]): Cols {
  const max = (f: (r: WireRow) => number) => Math.max(56, ...rows.map(f));
  return {
    from: Math.min(165, max((r) => endWidth(r.from))) + 12,
    to: Math.min(165, max((r) => endWidth(r.to))) + 12,
  };
}

function drawStepParts(page: PdfPage, card: Card, x: number, y: number, maxW: number): void {
  let cx = x;
  for (const p of card.step.parts) {
    const q = `${p.qty}×`;
    const w = 40 + measureText(q, 10, "bold") + 12;
    if (cx + w > x + maxW) break;
    drawPicture(page, p.kind, { x: cx, y, w: 38, h: 30 });
    page.text(q, cx + 41, y + 19.5, { size: 10, font: "bold", color: INK });
    cx += w;
  }
}

/**
 * Step title in the card head: one line down to 10.5 pt, otherwise two
 * lines broken after a "→" or "·" (the second line is cut with "…").
 */
function drawStepTitle(page: PdfPage, title: string, x: number, y: number, width: number): void {
  const size = 10.5;
  if (measureText(title, size, "bold") <= width) {
    fillTextSafe(page, title, x, y + 31, { size: 12.5, minSize: size, font: "bold", maxWidth: width });
    return;
  }
  const pieces: string[] = [];
  let cur = "";
  for (const word of title.split(" ")) {
    cur = cur ? `${cur} ${word}` : word;
    if (word === "→" || word === "·") {
      pieces.push(cur);
      cur = "";
    }
  }
  if (cur) pieces.push(cur);
  let first = "";
  let i = 0;
  for (; i < pieces.length; i++) {
    const next = first ? `${first} ${pieces[i]!}` : pieces[i]!;
    if (first && measureText(next, size, "bold") > width) break;
    first = next;
  }
  const opts = { size, font: "bold" as const, color: INK, maxWidth: width };
  page.text(first, x, y + 26, opts);
  page.text(cutTitle(pieces.slice(i).join(" "), width, size), x, y + 39.5, opts);
}

function drawCardHead(page: PdfPage, card: Card, plan: WiringPlan, y: number): void {
  const x = MX;
  numberTile(page, x + PAD, y + PAD, 48, card.num);
  const ow = 184;
  const textW = CW - 72 - ow - PAD * 2;
  drawStepTitle(page, card.step.label, x + 74, y, textW);
  drawStepParts(page, card, x + 74, y + 48, textW);
  const ox = x + CW - PAD - ow;
  const oy = y + 7;
  const oh = HEAD_H - 14;
  page.roundRect(ox, oy, ow, oh, 5, { fill: FILL });
  drawPiOverview(page, plan, { x: ox + 4, y: oy + 3, w: ow - 8, h: oh - 6 }, card.step.focus);
  page.line(x + PAD, y + HEAD_H, x + CW - PAD, y + HEAD_H, { stroke: GREY_LIGHT, lineWidth: 0.8 });
}

function drawContHead(page: PdfPage, card: Card, y: number): void {
  numberTile(page, MX + PAD, y + 9, 26, card.num);
  fillTextSafe(page, card.step.label, MX + PAD + 36, y + 26.5, {
    size: 10,
    minSize: 8,
    font: "bold",
    color: GREY_DARK,
    maxWidth: CW - 80,
  });
}

function drawCardScene(page: PdfPage, card: Card, top: number, pinSteps: ReadonlyMap<number, number[]>): void {
  if (card.step.pinout) {
    drawPiPinout(page, MX + PAD, top, CW - PAD * 2, pinSteps);
    return;
  }
  const { layout } = card;
  const scene = card.step.scene;
  if (!layout || !scene) return;
  const x0 = MX + (CW - SCENE_WIDTH * card.scale) / 2;
  if (card.scale < 0.999) {
    scaled(page, x0, top, card.scale, () => drawScene(page, scene, layout, x0, top));
  } else {
    drawScene(page, scene, layout, x0, top);
  }
}

function endCell(page: PdfPage, e: WireRow["from"], x: number, y: number, maxW: number): void {
  const nw = measureText(e.name, TEXT, "bold");
  page.text(e.name, x, y, { size: TEXT, font: "bold", color: INK, maxWidth: maxW });
  if (nw + 8 < maxW) {
    page.text(e.label, x + nw + 4, y, { size: TEXT, color: INK_SOFT, maxWidth: maxW - nw - 4 });
  }
}

/** "DP-101 · Acid dosing": the tag in bold. */
function unitCell(page: PdfPage, unit: string, x: number, y: number, maxW: number): void {
  const i = unit.indexOf(" · ");
  if (i < 0) {
    page.text(unit, x, y, { size: TEXT, color: GREY_DARK, maxWidth: maxW });
    return;
  }
  const tag = unit.slice(0, i);
  const tw = measureText(tag, TEXT, "bold");
  page.text(tag, x, y, { size: TEXT, font: "bold", color: INK, maxWidth: maxW });
  if (tw + 12 < maxW) {
    page.text(unit.slice(i), x + tw, y, { size: TEXT, color: GREY_DARK, maxWidth: maxW - tw });
  }
}

function drawRows(page: PdfPage, rows: readonly WireRow[], y: number, cols: Cols, rowH: number): void {
  const x = MX + PAD;
  const w = CW - PAD * 2;
  rows.forEach((row, i) => {
    const ry = y + i * rowH;
    if (i % 2 === 1) page.rect(x, ry, w, rowH, { fill: FILL });
    const mid = ry + rowH / 2;
    const base = mid + TEXT * 0.36;
    drawCheckbox(page, x + 6, mid - 4.25, 8.5);
    drawMarker(page, x + 29, mid, row.marker, 5.3);
    drawWireSwatch(page, x + 41, mid, 18, row.kind);
    let cx = x + 68;
    endCell(page, row.from, cx, base, cols.from - 10);
    cx += cols.from;
    page.text("→", cx - 4, base, { size: TEXT, color: GREY_DARK });
    cx += 12;
    endCell(page, row.to, cx, base, cols.to - 10);
    cx += cols.to;
    if (row.unit) unitCell(page, row.unit, cx, base, x + w - cx - 6);
  });
}

interface Segment {
  card: Card;
  y: number;
  h: number;
  rows: readonly WireRow[];
  first: boolean;
  cols: Cols;
}

function drawSegment(page: PdfPage, s: Segment, plan: WiringPlan, pinSteps: ReadonlyMap<number, number[]>): void {
  page.roundRect(MX, s.y, CW, s.h, 8, { fill: PAPER, stroke: INK, lineWidth: 1 });
  let ty = s.y + CONT_H;
  if (s.first) {
    drawCardHead(page, s.card, plan, s.y);
    const top = s.y + HEAD_H + PAD;
    drawCardScene(page, s.card, top, pinSteps);
    ty = top + s.card.sceneH + PAD;
    if (s.rows.length) {
      page.line(MX + PAD, ty - PAD / 2, MX + CW - PAD, ty - PAD / 2, { stroke: GREY_LIGHT, lineWidth: 0.7 });
    }
  } else {
    drawContHead(page, s.card, s.y);
  }
  drawRows(page, s.rows, ty, s.cols, s.card.rowH);
}

/**
 * A card a little taller than a page gets tighter rows, then a slightly
 * smaller scene, so it is not split for the last few wires.
 */
function fitOnePage(card: Card): void {
  const rows = card.step.rows.length;
  const avail = BOTTOM - TOP;
  if (!rows || cardHeight(card, rows) <= avail) return;
  const fixed = HEAD_H + card.sceneH + 3 * PAD;
  const squeezed = (avail - fixed) / rows;
  if (squeezed >= ROW_MIN) {
    card.rowH = squeezed;
    return;
  }
  const over = fixed + rows * ROW_MIN - avail;
  const s = (card.sceneH - over) / card.sceneH;
  if (s >= SCALE_MIN) {
    card.scale *= s;
    card.sceneH *= s;
    card.rowH = ROW_MIN;
  }
}

/** Lays the step cards out page by page; returns the page each step starts on. */
function renderSteps(doc: PdfDoc, plan: WiringPlan, steps: readonly ManualStep[], meta: ManualMeta): number[] {
  const pinSteps = new Map<number, number[]>();
  steps.forEach((s, i) => {
    for (const net of s.scene?.nets ?? []) {
      for (const e of net.ends) {
        if (e.block !== "pi") continue;
        const list = pinSteps.get(Number(e.term)) ?? [];
        if (!list.includes(i + 1)) list.push(i + 1);
        pinSteps.set(Number(e.term), list);
      }
    }
  });

  const maxScene = BOTTOM - TOP - HEAD_H - 3 * PAD - 4 * ROW_H;
  const cards: Card[] = steps.map((step, i) => {
    const layout = step.scene ? layoutScene(step.scene, SCENE_WIDTH) : null;
    const natural = step.pinout ? PINOUT_HEIGHT : (layout?.height ?? 0);
    const scale = natural > maxScene ? maxScene / natural : 1;
    const card: Card = { step, num: i + 1, layout, scale, sceneH: natural * scale, rowH: ROW_H };
    fitOnePage(card);
    return card;
  });

  const starts: number[] = [];
  let page = newPage(doc, meta);
  let y = TOP;
  for (const card of cards) {
    const rows = card.step.rows;
    const cols = tableCols(rows);
    const full = cardHeight(card, rows.length);
    if (y > TOP && y + full > BOTTOM) {
      page = newPage(doc, meta);
      y = TOP;
    }
    starts.push(doc.pageCount);
    if (y + full <= BOTTOM) {
      drawSegment(page, { card, y, h: full, rows, first: true, cols }, plan, pinSteps);
      y += full + GAP;
      continue;
    }
    // Taller than a page: head and scene with the first rows, the rest continues.
    let rest = rows;
    let first = true;
    for (;;) {
      const fixed = first ? HEAD_H + card.sceneH + 3 * PAD : CONT_H + PAD;
      const fit = Math.max(1, Math.floor((BOTTOM - y - fixed) / card.rowH));
      const part = rest.slice(0, fit);
      rest = rest.slice(fit);
      const h = fixed + part.length * card.rowH;
      drawSegment(page, { card, y, h, rows: part, first, cols }, plan, pinSteps);
      y += h + GAP;
      first = false;
      if (!rest.length) break;
      page = newPage(doc, meta);
      y = TOP;
    }
  }
  return starts;
}

// ---------------------------------------------------------------------------
// Final check: tug, power, LEDs, live values
// ---------------------------------------------------------------------------

function renderCheck(page: PdfPage, firstNum: number): void {
  const checks: ((cx: number, cy: number) => void)[] = [
    (cx, cy) => drawTug(page, cx + 4, cy),
    (cx, cy) => drawSocket(page, cx, cy + 6, true),
    (cx, cy) => drawLeds(page, cx, cy),
    (cx, cy) => drawLaptop(page, cx, cy + 4),
  ];
  const w = (CW - GAP) / 2;
  const h = (BOTTOM - TOP - GAP) / 2;
  checks.forEach((draw, i) => {
    const x = MX + (i % 2) * (w + GAP);
    const y = TOP + Math.floor(i / 2) * (h + GAP);
    page.roundRect(x, y, w, h, 8, { fill: PAPER, stroke: INK, lineWidth: 1 });
    numberTile(page, x + PAD, y + PAD, 40, firstNum + i);
    drawCheckbox(page, x + w - PAD - 22, y + PAD + 9, 22);
    const cx = x + w / 2;
    const cy = y + h / 2 + 12;
    scaled(page, cx, cy, 2.1, () => draw(cx, cy));
  });
}

// ---------------------------------------------------------------------------
// Raspberry Pi manual
// ---------------------------------------------------------------------------

export function buildPiManual(plan: WiringPlan, meta: ManualMeta, tr: Translate): PdfDoc {
  const steps = buildPiSteps(plan, tr);
  const doc = new PdfDoc();
  const cover = newPage(doc, meta);
  renderRules(newPage(doc, meta), plan, tr);
  renderParts(newPage(doc, meta), plan, steps);
  const starts = renderSteps(doc, plan, steps, meta);
  renderCheck(newPage(doc, meta), steps.length + 1);
  const entries: IndexEntry[] = steps.map((st, i) => ({ num: i + 1, label: st.label, page: starts[i] ?? 0 }));
  entries.push({ num: steps.length + 1, label: "", page: doc.pageCount });
  renderCover(cover, plan, meta, entries);
  drawFooters(doc.getPages(), meta);
  return doc;
}
