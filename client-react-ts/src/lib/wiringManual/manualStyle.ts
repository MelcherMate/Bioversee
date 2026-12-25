/**
 * Look of the wiring guide: black and white with grey tones, so it prints
 * the same on any printer.
 */
import { measureText, type PdfFont, type PdfPage } from "./pdfWriter";

export const INK = "#1D1D1F";
export const INK_SOFT = "#3A3A3C";
/** Footers, secondary lines. */
export const GREY_DARK = "#5A5A5F";
/** Faint text, thin lines. */
export const GREY = "#8E8E93";
/** Faint outlines, separators. */
export const GREY_LIGHT = "#C7C7CC";
/** Board bodies. */
export const FILL = "#F2F2F5";
export const FILL_DARK = "#E2E2E7";
export const PAPER = "#FFFFFF";

/** Number in a black circle: the same number at both ends of a wire. */
export function drawMarker(page: PdfPage, cx: number, cy: number, n: number, r = 6): void {
  page.circle(cx, cy, r + 0.9, { fill: PAPER });
  page.circle(cx, cy, r, { fill: INK });
  const s = String(n);
  const size = s.length > 1 ? r * 1.02 : r * 1.22;
  page.text(s, cx, cy + size * 0.36, { size, font: "bold", color: PAPER, align: "center" });
}

/** ✓ (filled) or ✗ (outlined) verdict badge. */
export function drawVerdict(page: PdfPage, cx: number, cy: number, ok: boolean, r = 7): void {
  if (ok) {
    page.circle(cx, cy, r, { fill: INK });
    page.checkmark(cx, cy, r * 0.68, PAPER, 1.5);
    return;
  }
  page.circle(cx, cy, r, { fill: PAPER, stroke: INK, lineWidth: 1.3 });
  const d = r * 0.46;
  page.line(cx - d, cy - d, cx + d, cy + d, { stroke: INK, lineWidth: 1.5 });
  page.line(cx + d, cy - d, cx - d, cy + d, { stroke: INK, lineWidth: 1.5 });
}

/** Small tick box for the installer. */
export function drawCheckbox(page: PdfPage, x: number, y: number, s = 8.5): void {
  page.roundRect(x, y, s, s, 1.2, { fill: PAPER, stroke: GREY, lineWidth: 0.85 });
}

/** Text that shrinks (down to `minSize`) until it fits `maxWidth`. */
export function fillTextSafe(
  page: PdfPage,
  str: string,
  x: number,
  y: number,
  opts: {
    size: number;
    minSize?: number;
    maxWidth: number;
    font?: PdfFont;
    color?: string;
    align?: "left" | "center" | "right";
  }
): void {
  const font = opts.font ?? "regular";
  let size = opts.size;
  const min = opts.minSize ?? size * 0.75;
  while (size > min && measureText(str, size, font) > opts.maxWidth) size -= 0.25;
  page.text(str, x, y, {
    size,
    font,
    color: opts.color ?? INK,
    align: opts.align,
    maxWidth: opts.maxWidth,
  });
}
