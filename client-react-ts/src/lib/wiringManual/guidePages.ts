/**
 * Pages of the wiring guide: cover, how to read it, parts, putting the PLC
 * together, one chapter per module and one for the power, the final check.
 * A chapter always starts on a new page, two cards share a page. Black and white.
 */
import type { PlanModule, WiringPlan } from "../plcWiringPlan";
import { deviceCards, ELECTRICIAN_FILL, g, moduleName, PICTURE_H, type GuideCard, type Translate, type WireLine } from "./guideCards";
import { checkPanels, connectPanels, drawPanels, startPanels } from "./guideHowTo";
import { drawDisc, drawWire, type Box } from "./guideKit";
import { drawModuleMap } from "./guideMap";
import { PI, piDeviceCards, piPowerCards } from "./guidePiCards";
import { powerCards } from "./guidePower";
import { drawCoverScene, drawMount, drawParts, drawPlace } from "./guideScenes";
import { drawWhere } from "./guideWhere";
import { drawWarning } from "./manualPictos";
import { drawCheckbox, FILL, fillTextSafe, GREY, GREY_DARK, INK, INK_SOFT, PAPER } from "./manualStyle";
import { A4_H, A4_W, measureText, PdfDoc, wrapText, type PdfPage } from "./pdfWriter";

export interface GuideMeta {
  plantName: string;
  plcId: string;
  platformLabel: string;
  date: string;
}

const MX = 34;
const CW = A4_W - MX * 2;
const TOP = 62;
const BOTTOM = A4_H - 36;
const GAP = 12;
/** Two cards on a page, with clear white space between them. */
const CARD_GAP = 26;
const CARD_H = (BOTTOM - TOP - CARD_GAP) / 2;
const HEAD_H = 46;

// ---------------------------------------------------------------------------
// Page frame
// ---------------------------------------------------------------------------

function newPage(doc: PdfDoc): PdfPage {
  const page = doc.addPage();
  page.bioverseeWordmark(MX, 24, 94, GREY_DARK);
  return page;
}

function plainPage(doc: PdfDoc, meta: GuideMeta): PdfPage {
  const page = newPage(doc);
  const right = { align: "right", maxWidth: 300 } as const;
  page.text(`${meta.plantName} · ${meta.plcId}`, A4_W - MX, 33, { ...right, size: 9.5, font: "bold", color: INK });
  page.text(`${meta.platformLabel} · ${meta.date}`, A4_W - MX, 45, { ...right, size: 8, color: GREY_DARK });
  return page;
}

export function drawFooters(pages: readonly PdfPage[], meta: GuideMeta): void {
  pages.forEach((page, i) => {
    const y = A4_H - 18;
    page.text(`Bioversee · ${meta.plantName} · ${meta.plcId}`, MX, y, { size: 7.6, color: GREY_DARK, maxWidth: CW - 70 });
    page.text(`${i + 1} / ${pages.length}`, A4_W - MX, y, { size: 9, font: "bold", color: INK, align: "right" });
  });
}

// ---------------------------------------------------------------------------
// Card: picture on top, the same wires in words below
// ---------------------------------------------------------------------------

const EXACT = new Set(["hole", "plug", "pin"]);

function wireRows(page: PdfPage, t: Translate, wires: readonly WireLine[], b: Box): void {
  const rowH = Math.min(20, b.h / wires.length);
  const TEXT = rowH < 17 ? 9.4 : 10;
  const wFrom = Math.max(...wires.map((l) => measureText(l.from.text, TEXT, "bold")));
  const wTo = Math.max(...wires.map((l) => measureText(l.to.text, TEXT, "bold")));
  const xFrom = b.x + 74;
  const xArrow = xFrom + wFrom + 10;
  const xTo = xArrow + 20;
  const xWhere = xTo + wTo + 14;
  const right = b.x + b.w - 8;
  // The wires of the electrician come last: one grey field, as in the picture.
  const first = wires.findIndex((l) => l.electrician);
  if (first >= 0) {
    const h = rowH * (wires.length - first);
    const mid = b.y + first * rowH + h / 2;
    const label = g(t, "electricianOnly");
    page.roundRect(b.x, mid - h / 2, b.w, h, 5, { fill: ELECTRICIAN_FILL });
    page.text(label, right, mid + 3.5, { size: 9.6, font: "bold", color: INK, align: "right" });
    drawWarning(page, right - measureText(label, 9.6, "bold") - 14, mid + 0.6, 8.5);
  }
  wires.forEach((l, i) => {
    const mid = b.y + (i + 0.5) * rowH;
    const base = mid + TEXT * 0.36;
    drawCheckbox(page, b.x + 7, mid - 4.7, 9.4);
    drawDisc(page, [b.x + 30, mid], i + 1, 5.6);
    drawWire(page, [[b.x + 41, mid], [b.x + 63, mid]], l.look);
    page.text(l.from.text, xFrom, base, { size: TEXT, font: "bold", color: INK });
    page.text("→", xArrow, base, { size: TEXT + 1, color: INK_SOFT });
    page.text(l.to.text, xTo, base, { size: TEXT, font: "bold", color: INK });
    if (l.electrician) return;
    // The hint that matters most: where the hole or pin is.
    const exact = [l.to, l.from].find((e) => EXACT.has(e.kind) && e.where);
    const where = exact?.where ?? l.to.where ?? l.from.where;
    if (where) fillTextSafe(page, where, xWhere, base, { size: TEXT, minSize: 7, color: INK_SOFT, maxWidth: right - xWhere });
  });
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

/** `plan`: only for a card that says itself where it works; otherwise the page does. */
function drawCard(page: PdfPage, y: number, h: number, num: number, card: GuideCard, t: Translate, plan?: WiringPlan): void {
  page.line(MX, y, MX + CW, y, { stroke: INK, lineWidth: 1.6 });
  // Square at the top, where it hangs from the line.
  const text = String(num);
  const size = text.length > 2 ? 14 : text.length > 1 ? 17.5 : 20;
  page.rect(MX, y, 33, 10, { fill: INK });
  page.roundRect(MX, y, 33, 33, 5, { fill: INK });
  page.text(text, MX + 16.5, y + 16.5 + size * 0.36, { size, font: "bold", color: PAPER, align: "center" });

  let right = MX + CW;
  if (plan && card.modules.length) right = drawWhere(page, t, plan, card.modules, right, y + 8, 30, 170) - 12;
  if (card.badge) {
    page.text(card.badge, right, y + 28, { size: 13, font: "bold", color: INK, align: "right" });
    right -= measureText(card.badge, 13, "bold") + 12;
  }
  const maxWidth = right - MX - 44;
  fillTextSafe(page, card.title, MX + 44, y + 19, { size: 15, minSize: 10, font: "bold", maxWidth });
  fillTextSafe(page, card.subtitle, MX + 44, y + 33, { size: 11, minSize: 8, color: INK_SOFT, maxWidth });

  card.draw(page, { x: MX, y: y + HEAD_H, w: CW, h: PICTURE_H });
  let listY = y + HEAD_H + PICTURE_H + 10;
  if (card.note) {
    const r = page.wrappedText(card.note, MX, listY + 8, CW, { size: 9.4, color: INK, maxLines: 3, lineHeight: 11.4 });
    listY += r.lines * 11.4 + 4;
  }
  if (card.repeat) listY += drawRepeat(page, t, card.repeat, MX, listY, CW) + 3;
  wireRows(page, t, card.wires, { x: MX, y: listY, w: CW, h: y + h - listY });
}

// ---------------------------------------------------------------------------
// Chapter: everything on one module
// ---------------------------------------------------------------------------

interface Chapter {
  title: string;
  cards: readonly GuideCard[];
  /** Module all its cards work on. Without one, every card shows its own. */
  focus?: string;
  /** One line under the title. */
  hint?: string;
  /** Module with an overview of its devices, in front of the cards. */
  map?: PlanModule;
}

/** Big title with the black module on the rail. Returns where the page goes on. */
function drawOpener(page: PdfPage, chapter: Chapter, range: string, plan: WiringPlan, t: Translate): number {
  page.line(MX, TOP + 1, MX + CW, TOP + 1, { stroke: INK, lineWidth: 4 });
  const right = chapter.focus ? drawWhere(page, t, plan, [chapter.focus], MX + CW, TOP + 18, 66, 290) - 18 : MX + CW;
  fillTextSafe(page, chapter.title, MX, TOP + 50, { size: 36, minSize: 18, font: "bold", maxWidth: right - MX });
  page.text(range, MX, TOP + 72, { size: 14, color: INK_SOFT });
  if (chapter.hint) page.text(chapter.hint, MX, TOP + 98, { size: 11, color: INK, maxWidth: CW });
  return TOP + (chapter.hint ? 124 : 106);
}

/** Page after the first one of a chapter: its header keeps saying which module this is. */
function chapterPage(doc: PdfDoc, chapter: Chapter, plan: WiringPlan, t: Translate): PdfPage {
  const page = newPage(doc);
  const right = chapter.focus ? drawWhere(page, t, plan, [chapter.focus], MX + CW, 18, 30, 170) - 12 : MX + CW;
  page.text(chapter.title, right, 40, { size: 17, font: "bold", color: INK, align: "right", maxWidth: right - MX - 120 });
  return page;
}

/** `range` says which cards these are: "Cards 10–17". */
function drawChapter(doc: PdfDoc, meta: GuideMeta, chapter: Chapter, firstNum: number, range: string, plan: WiringPlan, t: Translate): void {
  const { cards, map } = chapter;
  let page = plainPage(doc, meta);
  const top = drawOpener(page, chapter, range, plan, t);
  const card = (y: number, h: number, i: number) => drawCard(page, y, h, firstNum + i, cards[i]!, t, chapter.focus ? undefined : plan);
  let next = 0;
  if (map) drawModuleMap(page, { x: MX, y: top, w: CW, h: BOTTOM - top }, t, map, cards, firstNum);
  else card(top, CARD_H + 20, next++);
  for (let half = 0; next < cards.length; half = 1 - half) {
    if (half === 0) page = chapterPage(doc, chapter, plan, t);
    card(TOP + half * (CARD_H + CARD_GAP), CARD_H, next++);
  }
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
  page.roundRect(hero.x, hero.y, hero.w, hero.h, 8, { stroke: GREY, lineWidth: 0.8 });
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
  const cover = plainPage(doc, meta);
  const sections: Section[] = [];
  /** Titled page of its own; the rest of the page is `area`. */
  const section = (key: string): { page: PdfPage; area: Box } => {
    const page = plainPage(doc, meta);
    const title = g(t, `section.${key}`);
    page.text(title, MX, TOP + 19, { size: 20, font: "bold", color: INK, maxWidth: CW });
    sections.push({ title, page: doc.getPages().length });
    return { page, area: { x: MX, y: TOP + 32, w: CW, h: BOTTOM - TOP - 32 } };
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
  drawPanels(start.page, start.area, startPanels(t, plan), GAP, false);
  const connect = section("connect");
  const hasClip = every.some((c) => c.wires.some((l) => l.to.kind === "clip"));
  drawPanels(connect.page, connect.area, connectPanels(t, pi, hasClip), GAP, false);
  const parts = section("parts");
  drawParts(parts.page, parts.area, plan, every, t);
  const mount = section(pi ? "place" : "mount");
  (pi ? drawPlace : drawMount)(mount.page, mount.area, plan, t);

  const chapters: Chapter[] = modules.map(({ m, cards }) => {
    // Probes share three strips: their cards show everything, no overview needed.
    if (m.type === "onewire") return { title: g(t, "section.probes"), cards, focus: PI.key };
    const chapter = { title: moduleName(m), cards, focus: m.key };
    // Neither does a single device.
    return cards.length > 1 ? { ...chapter, map: m, hint: g(t, "map.hint") } : chapter;
  });
  if (power.length) {
    chapters.push({
      title: g(t, pi ? "section.powerPi" : "section.power"),
      cards: power,
      ...(deviceCount ? { hint: g(t, "power.before") } : {}),
    });
  }
  let num = 1;
  for (const chapter of chapters) {
    const to = num + chapter.cards.length - 1;
    const range = g(t, to > num ? "cards" : "cardOne", { from: num, to });
    sections.push({ title: chapter.title, detail: range, page: doc.getPages().length + 1 });
    drawChapter(doc, meta, chapter, num, range, plan, t);
    num = to + 1;
  }

  const check = section("check");
  drawPanels(
    check.page,
    check.area,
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
