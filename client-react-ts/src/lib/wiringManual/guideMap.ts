/**
 * Overview of one module or board: every device on it with its cable to the
 * PLC. The number at each device is the card that shows its wires one by one.
 */
import { boardSpec } from "../boardLayout";
import type { PlanModule } from "../plcWiringPlan";
import { g, type GuideCard, type Translate } from "./guideCards";
import { deviceKind, drawDevice } from "./guideDevices";
import { drawHoleTags, drawWire, laneSlots, moduleHeight, pinLookup, type Box, type P2 } from "./guideKit";
import { drawFront, frontWidth } from "./guidePiKit";
import { fillTextSafe, FILL_DARK, INK, INK_SOFT, PAPER } from "./manualStyle";
import type { PdfPage } from "./pdfWriter";

/** What sits between the device and the PLC. */
type Via = "relay" | "input" | "converter";

interface Entry {
  num: number;
  card: GuideCard;
  kind: ReturnType<typeof deviceKind>;
  via: Via | null;
  side: "L" | "R";
  /** Where the cable goes in: a hole, or a pole of the upper plug. */
  hole?: number;
  pole?: number;
}

const LINE = 3.2;
const ICON = 38;
const TILE = 19;

function entriesOf(m: PlanModule, cards: readonly GuideCard[], firstNum: number): Entry[] {
  return m.rows.map((row, i) => {
    const card = cards[i]!;
    const pi = !m.type.startsWith("revpi_");
    const via: Via | null =
      row.cls === "do" ? "relay" : pi && row.cls === "di" ? "input" : m.type === "gpio" && row.cls === "ao" ? "converter" : null;
    const base = { num: firstNum + i, card, kind: deviceKind(row), via };
    if (card.pole !== undefined) return { ...base, side: card.pole < 2 ? "L" : "R", pole: card.pole } as Entry;
    const hole = card.holes![0]!;
    return { ...base, side: pinLookup(m.type)(hole).side, hole } as Entry;
  });
}

/** Outer poles first: their cable runs in the topmost lane. */
function sortKey(m: PlanModule, e: Entry): number {
  if (e.pole !== undefined) return -10 + (e.side === "L" ? -e.pole : e.pole - 3);
  return pinLookup(m.type)(e.hole!).row;
}

export function mapNeedsPage(m: PlanModule, cards: readonly GuideCard[]): boolean {
  const list = entriesOf(m, cards, 1);
  return Math.max(...(["L", "R"] as const).map((s) => list.filter((e) => e.side === s).length)) > 7;
}

function drawViaMark(page: PdfPage, via: Via, cx: number, cy: number): void {
  page.roundRect(cx - 9.5, cy - 7, 19, 14, 2, { fill: FILL_DARK, stroke: INK, lineWidth: 1 });
  if (via !== "relay") {
    page.text(via === "input" ? "IN" : "0–10", cx, cy + 2.5, { size: via === "input" ? 7.6 : 6.4, font: "bold", color: INK, align: "center" });
    return;
  }
  page.line(cx - 6, cy + 1.5, cx - 2.5, cy + 1.5, { stroke: INK, lineWidth: 1.1 });
  page.line(cx - 2.5, cy + 1.5, cx + 3, cy - 3, { stroke: INK, lineWidth: 1.3 });
  page.line(cx + 2.5, cy + 1.5, cx + 6, cy + 1.5, { stroke: INK, lineWidth: 1.1 });
}

export function drawModuleMap(
  page: PdfPage,
  b: Box,
  t: Translate,
  m: PlanModule,
  cards: readonly GuideCard[],
  firstNum: number
): void {
  const all = entriesOf(m, cards, firstNum);
  const legend = (["relay", "input", "converter"] as const).filter((via) => all.some((e) => e.via === via));
  const text = g(t, "map.hint");
  page.text(text, b.x, b.y + 9, { size: 9.5, color: INK });
  legend.forEach((via, i) => {
    const x = b.x + (i * b.w) / legend.length;
    const y = b.y + b.h - 8;
    drawViaMark(page, via, x + 10, y);
    fillTextSafe(page, g(t, `map.${via}`), x + 23, y + 3.2, { size: 9, minSize: 6.5, color: INK, maxWidth: b.w / legend.length - 26 });
  });
  const area: Box = { x: b.x, y: b.y + 18, w: b.w, h: b.h - 18 - (legend.length ? 20 : 4) };
  const topRoom = all.some((e) => e.pole !== undefined) ? 34 : 0;
  const big = area.h > 420;
  const pitch = big ? 21 : 10.8;
  const revpi = m.type.startsWith("revpi_");
  const h = revpi ? moduleHeight(pitch) : Math.min(area.h - 4, big ? 420 : 236);
  const w = frontWidth(m.type);
  // A board with one row of pins stands at the left: all cables come from the right.
  const front = drawFront(
    page,
    boardSpec(m.type)?.cols === 1 ? b.x + 70 : b.x + (b.w - w) / 2,
    area.y + topRoom + Math.max(0, (area.h - topRoom - h) / 2),
    m,
    h,
    pitch
  );

  const bySide = { L: [] as Entry[], R: [] as Entry[] };
  for (const e of all) bySide[e.side].push(e);
  const most = Math.max(bySide.L.length, bySide.R.length);
  const roomy = most <= 3;

  for (const side of ["L", "R"] as const) {
    const list = bySide[side].sort((p, q) => sortKey(m, p) - sortKey(m, q));
    if (!list.length) continue;
    const x = (v: number) => (side === "L" ? b.x + v : b.x + b.w - v);
    const step = Math.min(roomy ? 118 : 56, area.h / list.length);
    const icon: Box = roomy ? { x: TILE + 6, y: 0, w: 80, h: step - 38 } : { x: TILE + 102, y: 0, w: ICON, h: Math.min(ICON, step - 7) };
    const y0 = area.y + (area.h - step * list.length) / 2;
    const target = (e: Entry): P2 => (e.pole !== undefined ? front.pole("x2", e.pole) : front.hole(e.hole!));

    // Devices first: each cable starts at the gland of its device.
    const exits = list.map((e, i) => {
      const top = y0 + i * step + (roomy ? 9 : 6);
      const left = side === "L" ? x(icon.x) : x(icon.x + icon.w);
      return { exit: drawDevice(page, e.kind, { x: left, y: top, w: icon.w, h: icon.h }), top };
    });
    // Above the whole device: the gland of a pump sits lower than its outlet.
    const ys = exits.map(({ exit, top }) => (roomy ? Math.min(exit[1] - 7, top - 4) : Math.min(exit[1] - 4, top - 2)));

    const lane0 = icon.x + icon.w + (list.some((e) => e.via) ? 26 : 5);
    const lane1 = (side === "L" ? front.box.x - b.x : b.x + b.w - front.box.x - front.box.w) - (revpi ? 9 : 14);
    const poles = list.filter((e) => e.pole !== undefined).length;
    const slot = [
      ...Array.from({ length: poles }, (_, i) => poles - 1 - i),
      ...laneSlots(ys.slice(poles), list.slice(poles).map((e) => target(e)[1])),
    ];
    const slots = Math.max(...slot) + 1;
    const gap = Math.min(roomy ? 12 : 7, (lane1 - lane0) / Math.max(1, slots - 1));
    const w = roomy ? 4.4 : LINE;

    list.forEach((e, i) => {
      const { exit } = exits[i]!;
      const y = ys[i]!;
      const at = target(e);
      const lx = x(lane1 - slot[i]! * gap);
      const path: P2[] = [exit, [exit[0], y]];
      if (e.pole !== undefined) {
        const yTop = front.box.y - 24 + (side === "L" ? 1 - e.pole : e.pole - 2) * 9;
        path.push([lx, y], [lx, yTop], [at[0], yTop], at);
      } else if (Math.abs(at[1] - y) < 0.6) path.push(at);
      else path.push([lx, y], [lx, at[1]], at);
      drawWire(page, path, "signal", w);
      page.circle(at[0], at[1], 3.2, { fill: INK });
      if (e.via) drawViaMark(page, e.via, x(icon.x + icon.w + 13), y);
    });
    list.forEach((e, i) => {
      const { top } = exits[i]!;
      const midY = roomy ? top + TILE / 2 : top + icon.h / 2;
      const tx = side === "L" ? x(0) : x(TILE);
      page.roundRect(tx, midY - TILE / 2, TILE, TILE, 3.4, { fill: INK });
      const label = String(e.num);
      const size = label.length > 2 ? 8.4 : 11;
      page.text(label, tx + TILE / 2, midY + size * 0.36, { size, font: "bold", color: PAPER, align: "center" });
      const text = (str: string, dy: number, opts: { size: number; font?: "bold"; color?: string }) => {
        if (roomy) fillTextSafe(page, str, x(icon.x + icon.w / 2), top + icon.h + 11 + dy, { ...opts, minSize: 6.4, maxWidth: 126, align: "center" });
        else fillTextSafe(page, str, x(TILE + 5 + (side === "L" ? 0 : 92)), midY - 1.6 + dy, { ...opts, minSize: 6.4, maxWidth: 92 });
      };
      text(e.card.title, 0, { size: roomy ? 10.4 : 9.6, font: "bold" });
      text(e.card.subtitle, roomy ? 11.4 : 10.6, { size: roomy ? 9.4 : 8.6, color: INK_SOFT });
    });
  }
  const tagged = all.flatMap((e) => e.card.holes ?? []);
  if (tagged.length) drawHoleTags(page, front, tagged);
}
