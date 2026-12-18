/**
 * Pinout reference for the Raspberry Pi: a small top view of the board (where
 * the header and pin 1 are) and the 40-pin header enlarged. Pins this build
 * uses are filled, with the numbers of the steps that wire them.
 */
import { boardSpec } from "../boardLayout";
import { fillTextSafe, FILL, GREY, GREY_DARK, GREY_LIGHT, INK, INK_SOFT, PAPER } from "./manualStyle";
import { measureText, type PdfPage } from "./pdfWriter";

const BOARD_W = 128;
const BOARD_H = 84;
const GAP = 30;
const PITCH = 23.5;
const NAME_BAND = 22;
const STEP_BAND = 15;
const HEADER_H = 2 * PITCH + 12;

export const PINOUT_HEIGHT = BOARD_H + 6 + GAP + (STEP_BAND + NAME_BAND) * 2 + HEADER_H;

/** `steps`: pin number -> numbers of the steps that wire it. */
export function drawPiPinout(
  page: PdfPage,
  x: number,
  y: number,
  w: number,
  steps: ReadonlyMap<number, readonly number[]>
): void {
  const pins = boardSpec("gpio")?.pins ?? [];
  const bx = x + (w - BOARD_W) / 2;
  drawPiTop(page, bx, y);

  const hw = 20 * PITCH + 16;
  const hx = x + (w - hw) / 2;
  const hy = y + BOARD_H + 6 + GAP + STEP_BAND + NAME_BAND;
  const zoom = { stroke: GREY, lineWidth: 0.7, dash: [2.5, 2] };
  page.line(bx + 11, y + 11.5, hx, hy - STEP_BAND - NAME_BAND + 4, zoom);
  page.line(bx + 90, y + 11.5, hx + hw, hy - STEP_BAND - NAME_BAND + 4, zoom);

  page.roundRect(hx, hy, hw, HEADER_H, 4, { fill: FILL, stroke: INK, lineWidth: 0.9 });
  page.rect(hx + 5, hy + 4, hw - 10, HEADER_H - 8, { fill: PAPER, stroke: GREY_DARK, lineWidth: 0.7 });
  const r = PITCH * 0.33;
  for (const pin of pins) {
    const n = pin.n ?? 0;
    const cx = hx + 8 + (pin.row + 0.5) * PITCH;
    const top = pin.side === "R";
    const cy = hy + 6 + (top ? 0.5 : 1.5) * PITCH;
    const used = steps.has(n);
    if (n === 1) {
      page.rect(cx - r, cy - r, r * 2, r * 2, { fill: used ? INK : PAPER, stroke: INK, lineWidth: 0.9 });
    } else {
      page.circle(cx, cy, r, {
        fill: used ? INK : PAPER,
        stroke: used ? INK : GREY_LIGHT,
        lineWidth: used ? 0.9 : 0.7,
      });
    }
    page.text(String(n), cx, cy + 2.5, {
      size: 7,
      font: "bold",
      color: used ? PAPER : GREY,
      align: "center",
    });
    // Name next to the pin's row, alternative function further out, then steps.
    const dir = top ? -1 : 1;
    const edge = top ? hy : hy + HEADER_H;
    const nameY = edge + dir * 6 + (top ? 0 : 3.5);
    const textOpts = { maxWidth: PITCH - 1, align: "center" as const };
    fillTextSafe(page, pin.name, cx, nameY, {
      ...textOpts,
      size: 6,
      minSize: 4.8,
      font: used ? "bold" : "regular",
      color: used ? INK : GREY,
    });
    if (pin.alt) {
      fillTextSafe(page, pin.alt, cx, nameY + dir * 8, {
        ...textOpts,
        size: 5.4,
        minSize: 4.6,
        color: used ? GREY_DARK : GREY_LIGHT,
      });
    }
    const list = steps.get(n);
    if (list?.length) stepBadge(page, cx, edge + dir * (NAME_BAND + STEP_BAND / 2), list);
  }
}

function stepBadge(page: PdfPage, cx: number, cy: number, list: readonly number[]): void {
  const s = list.slice(0, 3).join("·");
  const w = Math.max(11, measureText(s, 6.2, "bold") + 6);
  page.roundRect(cx - w / 2, cy - 5.5, w, 11, 2.5, { fill: PAPER, stroke: INK, lineWidth: 0.8 });
  page.text(s, cx, cy + 2.2, { size: 6.2, font: "bold", color: INK, align: "center" });
}

/** Raspberry Pi 4 from above, ports to the right, header at the top edge. */
function drawPiTop(page: PdfPage, bx: number, by: number): void {
  const line = { stroke: INK, lineWidth: 0.8 };
  page.roundRect(bx, by, BOARD_W, BOARD_H, 5, { fill: FILL, stroke: INK, lineWidth: 0.9 });
  for (const [hx, hy] of [
    [5.3, 5.3],
    [92.6, 5.3],
    [5.3, 78.7],
    [92.6, 78.7],
  ] as const) {
    page.circle(bx + hx, by + hy, 2.4, { fill: PAPER, stroke: GREY, lineWidth: 0.6 });
  }
  page.rect(bx + 11, by + 2.2, 79, 9.3, { fill: INK_SOFT, stroke: INK, lineWidth: 0.6 });
  for (let i = 0; i < 20; i++) {
    for (let j = 0; j < 2; j++) {
      page.circle(bx + 13 + i * 3.9, by + 4.6 + j * 4.5, 0.85, { fill: GREY_LIGHT });
    }
  }
  page.rect(bx + 12, by + 8.1, 2, 2, { fill: PAPER });
  page.text("1", bx + 8.5, by + 11, { size: 5.6, font: "bold", color: INK, align: "right" });
  page.rect(bx + 36, by + 30, 22, 22, { fill: INK_SOFT, stroke: INK, lineWidth: 0.6 });
  page.rect(bx + 64, by + 33, 20, 15, { fill: GREY_DARK, stroke: INK, lineWidth: 0.6 });
  page.rect(bx + 104, by + 4, 28, 21, { fill: PAPER, ...line });
  page.rect(bx + 106, by + 31, 26, 20, { fill: PAPER, ...line });
  page.rect(bx + 106, by + 57, 26, 20, { fill: PAPER, ...line });
  page.rect(bx + 10, by + 79, 13, 8, { fill: PAPER, ...line });
  page.rect(bx + 30, by + 80, 9, 6, { fill: PAPER, ...line });
  page.rect(bx + 45, by + 80, 9, 6, { fill: PAPER, ...line });
  page.circle(bx + 66, by + 82, 3.4, { fill: PAPER, ...line });
  page.roundRect(bx + 9, by + 0.5, 83, 12.5, 2.5, { stroke: INK, lineWidth: 1.3 });
}
