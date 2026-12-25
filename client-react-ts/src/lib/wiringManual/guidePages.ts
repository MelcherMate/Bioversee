/**
 * Pages of the wiring guide: cover, how to read it, parts, putting the PLC
 * together, one card per device (two on a page), power and the final check.
 * Black and white.
 */
import type { PlanModule, WiringPlan } from "../plcWiringPlan";
import { deviceCards, g, moduleName, PICTURE_H, type GuideCard, type Translate, type WireLine } from "./guideCards";
import { checkPanels, connectPanels, drawPanels, startPanels } from "./guideHowTo";
import { drawDisc, drawWire, type Box } from "./guideKit";
import { drawModuleMap, mapNeedsPage } from "./guideMap";
import { piBoards, piDeviceCards, piPowerCards, type BoardKind } from "./guidePiCards";
import { powerCards } from "./guidePower";
import { drawCoverScene, drawMount, drawParts, drawPlace } from "./guideScenes";
import { drawWarning } from "./manualPictos";
import { drawCheckbox, FILL, fillTextSafe, GREY, GREY_DARK, GREY_LIGHT, INK, INK_SOFT, PAPER } from "./manualStyle";
import { A4_H, A4_W, measureText, PdfDoc, wrapText, type PdfPage } from "./pdfWriter";

export interface GuideMeta {
  plantName: string;
  plcId: string;
  platformLabel: string;
  date: string;
}

export const MX = 34;
export const CW = A4_W - MX * 2;
export const TOP = 68;
export const BOTTOM = A4_H - 42;
export const GAP = 12;
const CARD_H = (BOTTOM - TOP - GAP) / 2;
const HEAD_H = 46;
const PAD = 12;

// ---------------------------------------------------------------------------
// Page frame
// ---------------------------------------------------------------------------

export function newPage(doc: PdfDoc, meta: GuideMeta): PdfPage {
  const page = doc.addPage();
  page.bioverseeWordmark(MX, 24, 94, GREY_DARK);
  page.text(`${meta.plantName} · ${meta.plcId}`, A4_W - MX, 35, {
    size: 9.5,
    font: "bold",
    color: INK,
    align: "right",
    maxWidth: 300,
  });
  page.text(`${meta.platformLabel} · ${meta.date}`, A4_W - MX, 47, {
    size: 8,
    color: GREY_DARK,
    align: "right",
    maxWidth: 300,
  });
  page.line(MX, 56, A4_W - MX, 56, { stroke: GREY_LIGHT, lineWidth: 0.8 });
  return page;
}

export function drawFooters(pages: readonly PdfPage[], meta: GuideMeta): void {
  pages.forEach((page, i) => {
    const y = A4_H - 21;
    page.text(`Bioversee · ${meta.plantName} · ${meta.plcId}`, MX, y, { size: 7.6, color: GREY_DARK, maxWidth: CW - 70 });
    page.text(`${i + 1} / ${pages.length}`, A4_W - MX, y, { size: 9, font: "bold", color: INK, align: "right" });
  });
}

export function numberTile(page: PdfPage, x: number, y: number, s: number, text: string): void {
  page.roundRect(x, y, s, s, s * 0.17, { fill: INK });
  const size = s * (text.length > 2 ? 0.42 : text.length > 1 ? 0.52 : 0.6);
  page.text(text, x + s / 2, y + s / 2 + size * 0.36, { size, font: "bold", color: PAPER, align: "center" });
}

// ---------------------------------------------------------------------------
// Small picture of the PLC: where a card works
// ---------------------------------------------------------------------------

const BOARD_SIZE: Record<BoardKind, [w: number, h: number]> = {
  gpio: [22, 30],
  relay: [12, 30],
  input: [12, 30],
  converter: [11, 13],
  ads1115: [10, 18],
  mcp4728: [10, 18],
  mcp23017: [9, 26],
};

/** The Pi and its boards side by side; the ones in use are black. */
function drawMiniBoards(page: PdfPage, right: number, y: number, plan: WiringPlan, focus: readonly string[], t: Translate): number {
  const boards = piBoards(t, plan);
  const total = boards.reduce((sum, b) => sum + BOARD_SIZE[b.kind][0] + 3, -3);
  const s = Math.min(1, 160 / total);
  let x = right - total * s;
  const left = x;
  for (const { key, kind } of boards) {
    const [w, h] = [BOARD_SIZE[kind][0] * s, BOARD_SIZE[kind][1]];
    const on = focus.includes(key);
    const mark = on ? PAPER : GREY_LIGHT;
    page.roundRect(x, y, w, h, 1.6, { fill: on ? INK : PAPER, stroke: on ? INK : GREY, lineWidth: 0.9 });
    if (kind === "gpio") {
      page.rect(x + w * 0.66, y + 3, w * 0.18, 20, { fill: mark });
      page.rect(x + w * 0.12, y + 25, w * 0.5, 3, { fill: mark });
      page.rect(x + w * 0.16, y + 9, w * 0.3, 6, { fill: mark });
    } else page.rect(x + w * 0.32, y + 3, w * 0.36, h - 6, { fill: mark });
    x += w + 3 * s;
  }
  return left;
}

function railModules(plan: WiringPlan): PlanModule[] {
  return plan.modules.filter((m) => m.type.startsWith("revpi_"));
}

/** Modules left of the base, as on the real rail; the ones in use are black. */
function drawMiniRail(page: PdfPage, right: number, y: number, plan: WiringPlan, focus: readonly string[]): number {
  const mods = railModules(plan);
  const baseW = plan.platform === "revpi_core" ? 11 : plan.platform === "revpi_compact" ? 40 : 22;
  const mw = Math.min(11, (170 - baseW) / Math.max(1, mods.length) - 1.5);
  const h = 30;
  const w = mods.length * (mw + 1.5) + baseW;
  const x0 = right - w;
  page.line(x0 - 7, y + h / 2 - 3, right + 5, y + h / 2 - 3, { stroke: GREY, lineWidth: 1 });
  page.line(x0 - 7, y + h / 2 + 3, right + 5, y + h / 2 + 3, { stroke: GREY, lineWidth: 1 });
  mods.forEach((m, i) => {
    const x = x0 + i * (mw + 1.5);
    const on = focus.includes(m.key);
    page.roundRect(x, y, mw, h, 1.6, { fill: on ? INK : PAPER, stroke: on ? INK : GREY, lineWidth: 0.9 });
    page.rect(x + mw * 0.26, y + 7, mw * 0.48, h - 13, { fill: on ? PAPER : GREY_LIGHT });
  });
  const bx = right - baseW;
  const on = focus.includes("base");
  page.roundRect(bx, y, baseW, h, 1.6, { fill: on ? INK : PAPER, stroke: on ? INK : GREY, lineWidth: 0.9 });
  const port = Math.min(7, baseW * 0.3);
  page.rect(bx + 3, y + 8, port, 6, { fill: on ? PAPER : GREY_LIGHT });
  if (baseW > 12) page.rect(bx + baseW - 3 - port, y + 8, port, 6, { fill: on ? PAPER : GREY_LIGHT });
  page.rect(bx + 3, y + 18, port, 5, { fill: on ? PAPER : GREY_LIGHT });
  return x0 - 7;
}

// ---------------------------------------------------------------------------
// Device card: picture on top, the same wires in words below
// ---------------------------------------------------------------------------

const EXACT = new Set(["hole", "plug", "pin"]);

function wireRows(page: PdfPage, t: Translate, wires: readonly WireLine[], b: Box): void {
  const TEXT = wires.length > 3 ? 9 : 10;
  const rowH = Math.min(wires.length > 3 ? 17 : 20, b.h / wires.length);
  const wFrom = Math.max(...wires.map((l) => measureText(l.from.text, TEXT, "bold")));
  const wTo = Math.max(...wires.map((l) => measureText(l.to.text, TEXT, "bold")));
  const xFrom = b.x + 70;
  const xArrow = xFrom + wFrom + 10;
  const xTo = xArrow + 20;
  const xWhere = xTo + wTo + 12;
  wires.forEach((l, i) => {
    const y = b.y + i * rowH;
    const mid = y + rowH / 2;
    const base = mid + TEXT * 0.36;
    if (i % 2 === 0) page.roundRect(b.x, y, b.w, rowH, 2, { fill: FILL });
    drawCheckbox(page, b.x + 5, mid - 4.7, 9.4);
    drawDisc(page, [b.x + 27, mid], i + 1, 5.6);
    drawWire(page, [[b.x + 38, mid], [b.x + 60, mid]], l.look);
    page.text(l.from.text, xFrom, base, { size: TEXT, font: "bold", color: INK });
    page.text("→", xArrow, base, { size: TEXT + 1, color: INK_SOFT });
    page.text(l.to.text, xTo, base, { size: TEXT, font: "bold", color: INK });
    const right = b.x + b.w - 6;
    if (l.electrician) {
      const label = g(t, "electricianOnly");
      const w = measureText(label, 8.4);
      page.text(label, right, base, { size: 8.4, color: INK, align: "right" });
      drawWarning(page, right - w - 9, mid + 0.4, 5);
      return;
    }
    // The hint that matters most: where the hole or pin is.
    const exact = [l.to, l.from].find((e) => EXACT.has(e.kind) && e.where);
    const where = exact?.where ?? l.to.where ?? l.from.where;
    if (where) fillTextSafe(page, where, xWhere, base, { size: TEXT, minSize: 7, color: INK_SOFT, maxWidth: right - xWhere });
  });
}

/** Card frame: number tile, title, name of the module and where it sits on the rail. */
function drawCardFrame(
  page: PdfPage,
  y: number,
  h: number,
  plan: WiringPlan,
  t: Translate,
  head: { num: number | null; title: string; subtitle: string; badge: string; modules: readonly string[] }
): void {
  page.roundRect(MX, y, CW, h, 8, { fill: PAPER, stroke: INK, lineWidth: 1.1 });
  let tx = MX + 14;
  if (head.num !== null) {
    numberTile(page, MX + 9, y + 8, 31, String(head.num));
    tx = MX + 50;
  }
  const railX =
    plan.platform === "raspberry_pi"
      ? drawMiniBoards(page, MX + CW - 12, y + 8, plan, head.modules, t)
      : drawMiniRail(page, MX + CW - 16, y + 8, plan, head.modules);
  let maxW = railX - 14 - tx;
  if (head.badge) {
    page.text(head.badge, railX - 9, y + 28, { size: 13, font: "bold", color: INK, align: "right" });
    maxW -= measureText(head.badge, 13, "bold") + 9;
  }
  fillTextSafe(page, head.title, tx, y + 22.5, { size: 15, minSize: 10, font: "bold", maxWidth: maxW });
  fillTextSafe(page, head.subtitle, tx, y + 37, { size: 11, minSize: 8, color: INK_SOFT, maxWidth: maxW });
  page.line(MX, y + HEAD_H, MX + CW, y + HEAD_H, { stroke: INK, lineWidth: 0.8 });
}

/** "Do the same on each:" with one tick box per module. */
function drawRepeat(page: PdfPage, t: Translate, names: readonly string[], x: number, y: number, w: number): number {
  const label = g(t, "power.repeat");
  page.text(label, x, y + 9, { size: 9.4, font: "bold", color: INK });
  let cx = x + measureText(label, 9.4, "bold") + 10;
  let cy = y;
  for (const name of names) {
    const nw = measureText(name, 9.4) + 24;
    if (cx + nw > x + w) {
      cx = x;
      cy += 14;
    }
    drawCheckbox(page, cx, cy, 9.4);
    page.text(name, cx + 13, cy + 8.4, { size: 9.4, color: INK });
    cx += nw;
  }
  return cy + 14 - y;
}

function drawCard(page: PdfPage, y: number, num: number, card: GuideCard, plan: WiringPlan, t: Translate): void {
  drawCardFrame(page, y, CARD_H, plan, t, { num, ...card });
  const top = y + HEAD_H + 7;
  card.draw(page, { x: MX + PAD, y: top, w: CW - PAD * 2, h: PICTURE_H });
  let listY = top + PICTURE_H + 7;
  if (card.note) {
    const r = page.wrappedText(card.note, MX + PAD, listY + 8, CW - PAD * 2, { size: 9, color: INK, maxLines: 3, lineHeight: 11 });
    listY += r.lines * 11 + 2;
  }
  if (card.repeat) listY += drawRepeat(page, t, card.repeat, MX + PAD, listY, CW - PAD * 2) + 2;
  wireRows(page, t, card.wires, { x: MX + 6, y: listY, w: CW - 12, h: y + CARD_H - 5 - listY });
}

// ---------------------------------------------------------------------------
// Flow of half-page and full-page blocks
// ---------------------------------------------------------------------------

class Flow {
  private page: PdfPage | null = null;
  private half = 0;
  constructor(
    private readonly doc: PdfDoc,
    private readonly meta: GuideMeta
  ) {}

  /** Next free half page, or a whole one. Returns the page and the top edge. */
  next(full = false): { page: PdfPage; y: number } {
    if (!this.page || this.half > 1 || (full && this.half > 0)) {
      this.page = newPage(this.doc, this.meta);
      this.half = 0;
    }
    const y = TOP + this.half * (CARD_H + GAP);
    this.half += full ? 2 : 1;
    return { page: this.page, y };
  }

  /** The next block starts on a new page. */
  break(): void {
    this.page = null;
  }

  get pageNumber(): number {
    return this.doc.getPages().length;
  }
}

function heading(page: PdfPage, title: string, sub?: string): number {
  page.text(title, MX, TOP + 19, { size: 20, font: "bold", color: INK, maxWidth: CW });
  if (!sub) return TOP + 32;
  page.text(sub, MX, TOP + 35, { size: 11, color: INK_SOFT, maxWidth: CW });
  return TOP + 48;
}

// ---------------------------------------------------------------------------
// Cover
// ---------------------------------------------------------------------------

interface Section {
  title: string;
  detail?: string;
  page: number;
}

/** What the plan itself says cannot work, before anyone buys or wires anything. Returns where the page goes on. */
function drawWarnings(page: PdfPage, y: number, plan: WiringPlan, t: Translate): number {
  for (const key of plan.warnings) {
    const lines = wrapText(t(key), CW - 58, 10.5, "bold");
    const h = Math.max(34, lines.length * 13 + 14);
    page.roundRect(MX, y, CW, h, 6, { fill: PAPER, stroke: INK, lineWidth: 2 });
    drawWarning(page, MX + 24, y + h / 2, 12);
    lines.forEach((line, i) => page.text(line, MX + 46, y + (h - lines.length * 13) / 2 + 10 + i * 13, { size: 10.5, font: "bold", color: INK }));
    y += h + 8;
  }
  return y;
}

function drawCover(page: PdfPage, plan: WiringPlan, t: Translate, sections: readonly Section[]): void {
  page.text(g(t, "title"), MX, TOP + 27, { size: 29, font: "bold", color: INK, maxWidth: CW });
  page.text(g(t, "titleSub"), MX, TOP + 45, { size: 12.5, color: INK_SOFT, maxWidth: CW });
  const cols = sections.length > 9 ? 2 : 1;
  const rows = Math.ceil(sections.length / cols);
  const rowH = 22;
  const listH = rows * rowH;
  const y0 = BOTTOM - listH;
  const warned = drawWarnings(page, TOP + 58, plan, t);
  const hero: Box = { x: MX, y: warned, w: CW, h: y0 - GAP - warned };
  page.roundRect(hero.x, hero.y, hero.w, hero.h, 8, { fill: PAPER, stroke: INK, lineWidth: 1.1 });
  drawCoverScene(page, { x: hero.x + 14, y: hero.y + 12, w: hero.w - 28, h: hero.h - 24 }, plan, t);
  const w = (CW - (cols - 1) * GAP) / cols;
  sections.forEach((s, i) => {
    const x = MX + Math.floor(i / rows) * (w + GAP);
    const y = y0 + (i % rows) * rowH;
    if ((i % rows) % 2 === 0) page.roundRect(x, y, w, rowH, 3, { fill: FILL });
    const base = y + rowH / 2 + 4;
    const pageText = g(t, "page", { page: s.page });
    const pw = measureText(pageText, 10.5, "bold");
    page.text(pageText, x + w - 9, base, { size: 10.5, font: "bold", color: INK, align: "right" });
    const tw = measureText(s.title, 11, "bold");
    fillTextSafe(page, s.title, x + 9, base, { size: 11, minSize: 8, font: "bold", maxWidth: w - pw - 34 });
    if (s.detail && tw + pw + 60 < w) {
      page.text(s.detail, x + 9 + tw + 12, base, { size: 10, color: INK_SOFT, maxWidth: w - tw - pw - 48 });
    }
  });
}

// ---------------------------------------------------------------------------
// Whole guide
// ---------------------------------------------------------------------------

export function buildGuide(plan: WiringPlan, meta: GuideMeta, t: Translate): PdfDoc {
  const doc = new PdfDoc({ mono: true });
  const cover = newPage(doc, meta);
  const sections: Section[] = [];
  const area = (top: number): Box => ({ x: MX, y: top, w: CW, h: BOTTOM - top });
  const section = (key: string, detail?: string): PdfPage => {
    const page = newPage(doc, meta);
    sections.push({ title: g(t, `section.${key}`), detail, page: doc.getPages().length });
    return page;
  };

  // All cards first: the parts page counts strips, clips and ferrules from them.
  const pi = plan.platform === "raspberry_pi";
  const modules = plan.modules
    .filter((m) => m.rows.length > 0)
    .map((m) => ({ m, cards: pi ? piDeviceCards(t, plan, m) : deviceCards(t, m) }));
  const power = pi ? piPowerCards(t, plan, modules.flatMap((x) => x.cards)) : powerCards(t, plan);
  const every = [...modules.flatMap((x) => x.cards), ...power];
  const deviceCount = every.length - power.length;

  const start = section("start");
  drawPanels(start, area(heading(start, g(t, "section.start"))), startPanels(t, plan), GAP, false);
  const connect = section("connect");
  const hasClip = every.some((c) => c.wires.some((l) => l.to.kind === "clip"));
  drawPanels(connect, area(heading(connect, g(t, "section.connect"))), connectPanels(t, pi, hasClip), GAP, false);
  const parts = section("parts");
  drawParts(parts, area(heading(parts, g(t, "section.parts"))), plan, every, t);
  const mountKey = pi ? "place" : "mount";
  const mount = section(mountKey);
  (pi ? drawPlace : drawMount)(mount, area(heading(mount, g(t, `section.${mountKey}`))), plan, t);

  const flow = new Flow(doc, meta);
  let num = 1;
  for (const { m, cards } of modules) {
    // Probes share three strips: their cards show everything, no overview needed.
    const probes = m.type === "onewire";
    const entry: Section = {
      title: probes ? g(t, "section.probes") : moduleName(m),
      detail: g(t, cards.length > 1 ? "cards" : "cardOne", { from: num, to: num + cards.length - 1 }),
      page: 0,
    };
    sections.push(entry);
    if (!probes) {
      const full = mapNeedsPage(m, cards);
      const { page, y } = flow.next(full);
      const h = full ? BOTTOM - TOP : CARD_H;
      drawCardFrame(page, y, h, plan, t, {
        num: null,
        title: g(t, "map.title", { module: moduleName(m) }),
        subtitle: g(t, pi ? "map.subPi" : "map.sub"),
        badge: "",
        modules: [m.key],
      });
      drawModuleMap(page, { x: MX + PAD, y: y + HEAD_H + 6, w: CW - PAD * 2, h: h - HEAD_H - 10 }, t, m, cards, num);
      entry.page = flow.pageNumber;
    }
    for (const card of cards) {
      const at = flow.next();
      entry.page ||= flow.pageNumber;
      drawCard(at.page, at.y, num++, card, plan, t);
    }
  }
  power.forEach((card, i) => {
    const at = flow.next();
    if (i === 0) {
      sections.push({
        title: g(t, pi ? "section.powerPi" : "section.power"),
        detail: g(t, "cards", { from: num, to: num + power.length - 1 }),
        page: flow.pageNumber,
      });
    }
    drawCard(at.page, at.y, num++, card, plan, t);
  });

  const check = section("check");
  drawPanels(
    check,
    area(heading(check, g(t, "section.check"))),
    checkPanels(
      t,
      { from: deviceCount + 1, to: every.length },
      pi ? every.some((c) => c.wires.some((l) => l.from.kind === "strip24" || l.to.kind === "strip24")) : undefined
    ),
    GAP,
    true
  );
  drawCover(cover, plan, t, sections);
  return doc;
}
