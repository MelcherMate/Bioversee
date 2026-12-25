/**
 * Small pictures of the wiring guide: tools, wires, plug and socket, laptop.
 */
import type { Box2d } from "./hardwareDrawings";
import { FILL, FILL_DARK, GREY, GREY_DARK, GREY_LIGHT, INK, INK_SOFT, PAPER } from "./manualStyle";
import type { PdfPage } from "./pdfWriter";

/** Dupont jumper wire, female on both ends. */
export function drawJumper(page: PdfPage, b: Box2d): void {
  const y = b.y + b.h / 2;
  const x0 = b.x + 4;
  const x1 = b.x + b.w - 4;
  page.cubic(
    x0 + 9,
    y,
    x0 + b.w * 0.35,
    y - b.h * 0.42,
    x1 - b.w * 0.35,
    y + b.h * 0.42,
    x1 - 9,
    y,
    {
      stroke: INK,
      lineWidth: 1.4,
    },
  );
  page.rect(x0, y - 2.6, 9, 5.2, {
    fill: INK_SOFT,
    stroke: INK,
    lineWidth: 0.6,
  });
  page.rect(x1 - 9, y - 2.6, 9, 5.2, {
    fill: INK_SOFT,
    stroke: INK,
    lineWidth: 0.6,
  });
}

/** Stripped wire with a crimped ferrule. */
export function drawFerruleWire(page: PdfPage, b: Box2d): void {
  const y = b.y + b.h / 2;
  const x0 = b.x + 3;
  const x1 = b.x + b.w - 3;
  page.line(x0, y, x1 - 14, y, {
    stroke: INK,
    lineWidth: 2.6,
    lineCap: "round",
  });
  page.rect(x1 - 15, y - 2.4, 5, 4.8, {
    fill: GREY_LIGHT,
    stroke: INK,
    lineWidth: 0.6,
  });
  page.rect(x1 - 10, y - 1.5, 10, 3, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 0.7,
  });
}

export function drawScrewdriver(page: PdfPage, cx: number, cy: number): void {
  page.roundRect(cx - 34, cy - 6, 30, 12, 5, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 1,
  });
  page.line(cx - 28, cy - 2.5, cx - 10, cy - 2.5, {
    stroke: GREY,
    lineWidth: 0.6,
  });
  page.line(cx - 28, cy + 2.5, cx - 10, cy + 2.5, {
    stroke: GREY,
    lineWidth: 0.6,
  });
  page.rect(cx - 4, cy - 1.5, 30, 3, {
    fill: FILL,
    stroke: INK,
    lineWidth: 0.8,
  });
  page.polygon(
    [
      [cx + 26, cy - 1.9],
      [cx + 33, cy - 1],
      [cx + 33, cy + 1],
      [cx + 26, cy + 1.9],
    ],
    { fill: INK },
  );
}
/** Draws `fn` scaled by `s` around (cx, cy); line widths and text scale too. */
export function scaled(
  page: PdfPage,
  cx: number,
  cy: number,
  s: number,
  fn: () => void,
): void {
  const f = (v: number) => String(Math.round(v * 1000) / 1000);
  page.save();
  page.raw(
    `${f(s)} 0 0 ${f(s)} ${f(cx * (1 - s))} ${f((page.height - cy) * (1 - s))} cm`,
  );
  fn();
  page.restore();
}

export function drawStripper(page: PdfPage, cx: number, cy: number): void {
  const grip = { fill: INK_SOFT, stroke: INK, lineWidth: 0.8 };
  page.polygon(
    [
      [cx - 6, cy - 4],
      [cx - 38, cy - 13],
      [cx - 39, cy - 7.5],
      [cx - 7, cy - 0.6],
    ],
    grip,
  );
  page.polygon(
    [
      [cx - 6, cy + 4],
      [cx - 38, cy + 13],
      [cx - 39, cy + 7.5],
      [cx - 7, cy + 0.6],
    ],
    grip,
  );
  const jaw = { fill: FILL, stroke: INK, lineWidth: 0.9 };
  page.polygon(
    [
      [cx - 2, cy - 5],
      [cx + 30, cy - 4],
      [cx + 32, cy - 0.8],
      [cx - 2, cy - 0.8],
    ],
    jaw,
  );
  page.polygon(
    [
      [cx - 2, cy + 5],
      [cx + 30, cy + 4],
      [cx + 32, cy + 0.8],
      [cx - 2, cy + 0.8],
    ],
    jaw,
  );
  // Stripping notches, small to large.
  [11, 17, 23].forEach((dx, i) => {
    page.circle(cx + dx, cy, 1 + i * 0.4, {
      fill: PAPER,
      stroke: INK,
      lineWidth: 0.6,
    });
  });
  page.circle(cx - 1, cy, 3.6, { fill: PAPER, stroke: INK, lineWidth: 1 });
  page.circle(cx - 1, cy, 1.1, { fill: INK });
}

/** Crimping tool: parallel grips, jaws at the right. */
export function drawCrimper(page: PdfPage, cx: number, cy: number): void {
  for (const d of [-1, 1]) {
    page.polygon(
      [
        [cx + 2, cy + d * 2],
        [cx - 10, cy + d * 9],
        [cx - 40, cy + d * 17],
        [cx - 42, cy + d * 11.5],
        [cx - 12, cy + d * 3],
      ],
      { fill: INK_SOFT, stroke: INK, lineWidth: 0.8, lineJoin: "round" },
    );
  }
  page.roundRect(cx - 4, cy - 13, 34, 26, 4, { fill: FILL, stroke: INK, lineWidth: 1 });
  page.rect(cx + 8, cy - 7, 16, 14, { fill: PAPER, stroke: INK, lineWidth: 0.8 });
  page.polygon([[cx + 8, cy - 7], [cx + 24, cy - 7], [cx + 16, cy - 1]], { fill: INK });
  page.polygon([[cx + 8, cy + 7], [cx + 24, cy + 7], [cx + 16, cy + 1]], { fill: INK });
  page.circle(cx, cy, 2, { fill: INK });
}

function bolt(page: PdfPage, x: number, y: number): void {
  page.polygon(
    [
      [x + 2, y],
      [x - 4, y + 10],
      [x, y + 10],
      [x - 3, y + 18],
      [x + 6, y + 7],
      [x + 2, y + 7],
      [x + 6, y],
    ],
    { fill: INK },
  );
}

function arrowRight(page: PdfPage, x0: number, x1: number, y: number): void {
  page.line(x0, y, x1 - 5, y, { stroke: INK, lineWidth: 1.2 });
  page.polygon(
    [
      [x1 - 6, y - 3.4],
      [x1, y],
      [x1 - 6, y + 3.4],
    ],
    { fill: INK },
  );
}

/** Wall socket (side view) with a plug coming from the right. */
export function drawSocket(
  page: PdfPage,
  cx: number,
  cy: number,
  plugged: boolean,
): void {
  page.rect(cx - 40, cy - 24, 8, 48, {
    fill: FILL_DARK,
    stroke: INK,
    lineWidth: 0.9,
  });
  for (let i = 0; i < 5; i++) {
    const y = cy - 20 + i * 10;
    page.line(cx - 40, y + 6, cx - 32, y, { stroke: GREY, lineWidth: 0.5 });
  }
  page.rect(cx - 32, cy - 13, 5, 26, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 0.9,
  });
  const fx = plugged ? cx - 27 : cx - 6;
  if (!plugged) {
    const prong = { stroke: INK, lineWidth: 1.8, lineCap: "butt" as const };
    page.line(fx, cy - 5, fx - 11, cy - 5, prong);
    page.line(fx, cy + 5, fx - 11, cy + 5, prong);
  }
  page.cubic(fx + 22, cy, fx + 34, cy, cx + 34, cy + 20, cx + 46, cy + 20, {
    stroke: INK,
    lineWidth: 2.2,
  });
  page.rect(fx + 18, cy - 3, 5, 6, { fill: INK, stroke: null });
  page.roundRect(fx, cy - 11, 19, 22, 3, {
    fill: INK_SOFT,
    stroke: INK,
    lineWidth: 0.9,
  });
  if (plugged) bolt(page, cx - 15, cy - 34);
  else arrowRight(page, cx - 26, cx + 8, cy - 18);
}

/** Laptop with live values ticked. */
export function drawLaptop(page: PdfPage, cx: number, cy: number): void {
  page.roundRect(cx - 34, cy - 28, 68, 42, 3, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 1.1,
  });
  page.rect(cx - 30, cy - 24, 60, 34, { fill: FILL });
  [26, 18, 30].forEach((w, i) => {
    const y = cy - 16 + i * 10;
    page.circle(cx - 24, y, 2.2, { fill: INK });
    page.rect(cx - 19, y - 1.6, w, 3.2, { fill: GREY_DARK });
    page.checkmark(cx + 22, y, 3.4, INK, 1.2);
  });
  page.polygon(
    [
      [cx - 38, cy + 14],
      [cx + 38, cy + 14],
      [cx + 45, cy + 21],
      [cx - 45, cy + 21],
    ],
    { fill: FILL_DARK, stroke: INK, lineWidth: 0.9 },
  );
}

/** Shopping cart: the part still has to be bought. */
export function drawCart(page: PdfPage, x: number, y: number, s = 1): void {
  const ink = {
    stroke: INK,
    lineWidth: 1.1 * s,
    lineCap: "round" as const,
    lineJoin: "round" as const,
  };
  page.polyline(
    [
      [x, y],
      [x + 2.6 * s, y],
      [x + 4.6 * s, y + 7.5 * s],
      [x + 11.5 * s, y + 7.5 * s],
      [x + 13 * s, y + 2.4 * s],
      [x + 3.4 * s, y + 2.4 * s],
    ],
    ink,
  );
  page.circle(x + 5.4 * s, y + 10 * s, 1.15 * s, { fill: INK });
  page.circle(x + 10.6 * s, y + 10 * s, 1.15 * s, { fill: INK });
}

/** Warning triangle with "!". */
export function drawWarning(
  page: PdfPage,
  cx: number,
  cy: number,
  s = 10,
): void {
  page.polygon(
    [
      [cx, cy - s],
      [cx + s * 1.1, cy + s * 0.8],
      [cx - s * 1.1, cy + s * 0.8],
    ],
    { fill: PAPER, stroke: INK, lineWidth: Math.min(1.4, s * 0.17), lineJoin: "round" },
  );
  page.line(cx, cy - s * 0.45, cx, cy + s * 0.2, {
    stroke: INK,
    lineWidth: s * 0.18,
    lineCap: "round",
  });
  page.circle(cx, cy + s * 0.48, s * 0.1, { fill: INK });
}

