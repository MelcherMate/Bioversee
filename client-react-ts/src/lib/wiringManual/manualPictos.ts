/**
 * Wordless pictures for the manual: tools, ✗/✓ rules, check steps, wires.
 * Each draws around a centre point (cx, cy).
 */
import type { Box2d } from "./hardwareDrawings";
import { drawDeviceIcon } from "./manualBlocks";
import {
  drawVerdict,
  FILL,
  FILL_DARK,
  fillTextSafe,
  GREY,
  GREY_DARK,
  GREY_LIGHT,
  INK,
  INK_SOFT,
  PAPER,
  WIRE_STYLE,
} from "./manualStyle";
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

export function drawMultimeter(page: PdfPage, cx: number, cy: number): void {
  const x = cx - 10;
  const lead = { stroke: INK, lineWidth: 1.1 };
  page.cubic(
    x - 4,
    cy + 17,
    x - 4,
    cy + 32,
    x + 24,
    cy + 30,
    x + 24,
    cy + 10,
    lead,
  );
  page.cubic(
    x + 4,
    cy + 17,
    x + 4,
    cy + 27,
    x + 33,
    cy + 27,
    x + 33,
    cy + 14,
    lead,
  );
  page.line(x + 24, cy - 6, x + 24, cy - 15, { stroke: INK, lineWidth: 0.9 });
  page.roundRect(x + 22, cy - 6, 4, 16, 1.5, {
    fill: INK_SOFT,
    stroke: INK,
    lineWidth: 0.6,
  });
  page.line(x + 33, cy - 2, x + 33, cy - 11, { stroke: INK, lineWidth: 0.9 });
  page.roundRect(x + 31, cy - 2, 4, 16, 1.5, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 0.6,
  });
  page.roundRect(x - 14, cy - 20, 28, 40, 4, {
    fill: FILL,
    stroke: INK,
    lineWidth: 1,
  });
  page.rect(x - 10, cy - 16, 20, 9, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 0.7,
  });
  page.text("V", x, cy - 9.4, {
    size: 6.5,
    font: "bold",
    color: INK,
    align: "center",
  });
  page.circle(x, cy + 4, 6.2, { fill: PAPER, stroke: INK, lineWidth: 0.9 });
  page.line(x, cy + 4, x + 3.6, cy - 0.6, {
    stroke: INK,
    lineWidth: 1.1,
    lineCap: "round",
  });
  page.circle(x - 4, cy + 15.5, 1.6, { fill: INK });
  page.circle(x + 4, cy + 15.5, 1.6, { fill: INK });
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

function arrowLeft(page: PdfPage, x0: number, x1: number, y: number): void {
  page.line(x0, y, x1 + 5, y, { stroke: INK, lineWidth: 1.2 });
  page.polygon(
    [
      [x1 + 6, y - 3.4],
      [x1, y],
      [x1 + 6, y + 3.4],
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

/** A supply wired to a GPIO pin; `burnt` adds the damage burst. */
export function drawPinWithSource(
  page: PdfPage,
  cx: number,
  cy: number,
  volts: string,
  burnt: boolean,
): void {
  page.roundRect(cx - 48, cy - 14, 32, 28, 3, {
    fill: FILL,
    stroke: INK,
    lineWidth: 0.9,
  });
  fillTextSafe(page, volts, cx - 32, cy + 3, {
    size: 8.5,
    font: "bold",
    maxWidth: 28,
    align: "center",
  });
  page.roundRect(cx + 4, cy - 12, 42, 22, 2, {
    fill: PAPER,
    stroke: GREY_DARK,
    lineWidth: 0.8,
  });
  for (let i = 0; i < 4; i++) {
    for (let r = 0; r < 2; r++) {
      page.circle(cx + 10 + i * 10, cy - 6 + r * 10, 2.6, {
        fill: GREY_LIGHT,
        stroke: GREY_DARK,
        lineWidth: 0.55,
      });
    }
  }
  const px = cx + 10;
  const py = cy + 4;
  page.line(cx - 16, py, px, py, {
    stroke: INK,
    lineWidth: 1.6,
    lineCap: "round",
  });
  if (burnt) burst(page, px, py, 9);
  page.circle(px, py, 2.6, { fill: INK });
  page.text("GPIO", cx + 25, cy + 21, {
    size: 6.5,
    font: "bold",
    color: GREY_DARK,
    align: "center",
  });
}

/** Damage burst (star) around a point. */
function burst(page: PdfPage, x: number, y: number, r: number): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
  }
  page.polygon(pts, { fill: PAPER, stroke: INK, lineWidth: 0.9 });
}

/** Screw terminal in side view: wire entry on the left at `x`, screw on top. */
function sideTerminal(page: PdfPage, x: number, cy: number): void {
  page.rect(x, cy - 15, 30, 30, { fill: FILL, stroke: INK, lineWidth: 0.9 });
  page.rect(x, cy - 4.5, 12, 9, { fill: PAPER, stroke: INK, lineWidth: 0.8 });
  page.rect(x + 15, cy - 21, 12, 6, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 0.9,
  });
  page.line(x + 21, cy - 21, x + 21, cy - 18, { stroke: INK, lineWidth: 1 });
}

const INSULATION = {
  stroke: INK_SOFT,
  lineWidth: 5.5,
  lineCap: "butt" as const,
};

/** Wire with a ferrule whose sleeve ends at `tip`. */
function ferruleEnd(page: PdfPage, x0: number, tip: number, cy: number): void {
  page.line(x0, cy, tip - 24, cy, INSULATION);
  page.rect(tip - 24, cy - 3.4, 6, 6.8, {
    fill: GREY_LIGHT,
    stroke: INK,
    lineWidth: 0.7,
  });
  page.rect(tip - 18, cy - 2, 18, 4, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 0.7,
  });
}

/** ✗: frayed strands at the terminal. ✓: ferrule, 6 mm. */
export function drawFrayed(
  page: PdfPage,
  cx: number,
  cy: number,
  ok: boolean,
): void {
  const entry = cx + 12;
  sideTerminal(page, entry, cy);
  if (ok) {
    const tip = entry - 3;
    ferruleEnd(page, cx - 46, tip, cy);
    const dim = { stroke: GREY_DARK, lineWidth: 0.7 };
    page.line(tip - 18, cy + 10, tip, cy + 10, dim);
    page.line(tip - 18, cy + 7, tip - 18, cy + 13, dim);
    page.line(tip, cy + 7, tip, cy + 13, dim);
    page.text("6 mm", tip - 9, cy + 21, {
      size: 7,
      font: "bold",
      color: INK,
      align: "center",
    });
    arrowRight(page, tip - 22, tip + 2, cy - 11);
    return;
  }
  const sx = entry - 14;
  page.line(cx - 46, cy, sx, cy, INSULATION);
  const ends: [number, number][] = [
    [entry + 7, cy - 1.2],
    [entry + 5, cy + 2.2],
    [entry - 3, cy - 10],
    [entry - 1, cy + 10],
    [entry + 2, cy - 6.5],
    [entry - 5, cy + 7],
    [entry + 1, cy + 4.6],
  ];
  ends.forEach(([ex, ey], i) => {
    page.line(sx, cy - 2 + i * 0.66, ex, ey, {
      stroke: GREY_DARK,
      lineWidth: 0.6,
    });
  });
}

function gpioStub(page: PdfPage, x: number, cy: number): [number, number] {
  page.roundRect(x, cy - 11, 22, 22, 2, {
    fill: PAPER,
    stroke: GREY_DARK,
    lineWidth: 0.8,
  });
  for (const [dx, dy] of [
    [6, -5],
    [16, -5],
    [6, 5],
    [16, 5],
  ] as const) {
    page.circle(x + dx, cy + dy, 2.6, {
      fill: GREY_LIGHT,
      stroke: GREY_DARK,
      lineWidth: 0.55,
    });
  }
  page.text("GPIO", x + 11, cy + 20, {
    size: 6.5,
    font: "bold",
    color: GREY_DARK,
    align: "center",
  });
  return [x + 16, cy + 5];
}

/** ✗: motor straight on a GPIO pin. ✓: GPIO switches a relay, the relay the motor. */
export function drawLoad(
  page: PdfPage,
  cx: number,
  cy: number,
  viaRelay: boolean,
  relayLabel: string,
): void {
  const [px, py] = gpioStub(page, cx - 52, cy);
  const wire = {
    stroke: INK,
    lineWidth: 1.5,
    lineCap: "round" as const,
    lineJoin: "round" as const,
  };
  const mx = cx + 38;
  if (viaRelay) {
    page.polyline(
      [
        [px, py],
        [px + 7, py],
        [px + 7, cy],
        [cx - 13, cy],
      ],
      wire,
    );
    page.line(cx + 9, cy, mx - 12, cy, wire);
    page.roundRect(cx - 13, cy - 12, 22, 24, 2, {
      fill: FILL,
      stroke: INK,
      lineWidth: 0.9,
    });
    page.rect(cx - 10, cy - 6, 7, 12, {
      fill: PAPER,
      stroke: INK,
      lineWidth: 0.7,
    });
    page.line(cx - 10, cy + 6, cx - 3, cy - 6, { stroke: INK, lineWidth: 0.7 });
    page.circle(cx + 1, cy + 5, 1.1, { fill: INK });
    page.line(cx + 1, cy + 5, cx + 6, cy - 3, { stroke: INK, lineWidth: 0.9 });
    page.circle(cx + 6, cy + 5, 1.1, { fill: INK });
    fillTextSafe(page, relayLabel, cx - 2, cy + 21, {
      size: 6.5,
      font: "bold",
      color: GREY_DARK,
      maxWidth: 40,
      align: "center",
    });
  } else {
    page.polyline(
      [
        [px, py],
        [px + 7, py],
        [px + 7, cy],
        [mx - 12, cy],
      ],
      wire,
    );
    burst(page, px, py, 9);
    page.circle(px, py, 2.6, { fill: INK });
  }
  drawDeviceIcon(page, mx, cy, 12, "motor");
}

/** 24 V loop to a 4–20 mA transmitter: ✓ + to +, ✗ crossed. */
export function drawPolarity(
  page: PdfPage,
  cx: number,
  cy: number,
  ok: boolean,
): void {
  const l = cx - 50;
  const r = cx + 22;
  page.roundRect(l, cy - 20, 30, 40, 3, {
    fill: FILL,
    stroke: INK,
    lineWidth: 0.9,
  });
  page.text("24 V", l + 13, cy + 3, {
    size: 6.8,
    font: "bold",
    color: INK,
    align: "center",
  });
  page.roundRect(r, cy - 20, 28, 40, 8, {
    fill: PAPER,
    stroke: INK,
    lineWidth: 0.9,
  });
  page.text("4–20", r + 16, cy + 1, {
    size: 6.2,
    font: "bold",
    color: INK,
    align: "center",
  });
  page.text("mA", r + 16, cy + 8, {
    size: 6.2,
    font: "bold",
    color: INK,
    align: "center",
  });
  const yp = cy - 11;
  const ym = cy + 11;
  const plus = {
    ...WIRE_STYLE.supply,
    lineCap: "round" as const,
    lineJoin: "round" as const,
  };
  const minus = {
    ...WIRE_STYLE.ground,
    lineCap: "round" as const,
    lineJoin: "round" as const,
  };
  const a = l + 30;
  if (ok) {
    page.line(a, yp, r, yp, plus);
    page.line(a, ym, r, ym, minus);
  } else {
    page.polyline(
      [
        [a, yp],
        [cx - 10, yp],
        [cx + 4, ym],
        [r, ym],
      ],
      plus,
    );
    page.polyline(
      [
        [a, ym],
        [cx - 10, ym],
        [cx + 4, yp],
        [r, yp],
      ],
      minus,
    );
  }
  for (const [x, side] of [
    [a, -1],
    [r, 1],
  ] as const) {
    page.circle(x, yp, 2.4, { fill: INK });
    page.circle(x, ym, 2.4, { fill: PAPER, stroke: INK, lineWidth: 0.9 });
    const tx = x + side * 6;
    const align = side < 0 ? "right" : "left";
    page.text("+", tx, yp + 2.6, {
      size: 7.5,
      font: "bold",
      color: INK,
      align,
    });
    page.text("−", tx, ym + 2.6, {
      size: 7.5,
      font: "bold",
      color: INK,
      align,
    });
  }
}

/** Tug test: a pulled wire stays in its terminal. */
export function drawTug(page: PdfPage, cx: number, cy: number): void {
  const entry = cx + 10;
  sideTerminal(page, entry, cy);
  ferruleEnd(page, cx - 46, entry + 9, cy);
  arrowLeft(page, cx - 2, cx - 34, cy - 12);
  for (const dy of [-4, 4]) {
    page.line(cx + 2, cy - 12 + dy, cx + 7, cy - 12 + dy, {
      stroke: GREY,
      lineWidth: 0.8,
    });
  }
}

/** Board edge with status LEDs lit. */
export function drawLeds(page: PdfPage, cx: number, cy: number): void {
  page.roundRect(cx - 44, cy - 8, 88, 24, 3, {
    fill: FILL,
    stroke: INK,
    lineWidth: 0.9,
  });
  [-30, -10, 10, 30].forEach((dx, i) => {
    const x = cx + dx;
    const y = cy + 4;
    const lit = i < 3;
    page.circle(x, y, 4.2, {
      fill: lit ? INK : PAPER,
      stroke: INK,
      lineWidth: 0.8,
    });
    if (!lit) return;
    for (let k = 0; k < 5; k++) {
      const a = (7 * Math.PI) / 6 + (k * Math.PI) / 6;
      page.line(
        x + Math.cos(a) * 6.5,
        y + Math.sin(a) * 6.5,
        x + Math.cos(a) * 10,
        y + Math.sin(a) * 10,
        {
          stroke: INK,
          lineWidth: 0.9,
          lineCap: "round",
        },
      );
    }
  });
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
    { fill: PAPER, stroke: INK, lineWidth: 1.4, lineJoin: "round" },
  );
  page.line(cx, cy - s * 0.45, cx, cy + s * 0.2, {
    stroke: INK,
    lineWidth: s * 0.18,
    lineCap: "round",
  });
  page.circle(cx, cy + s * 0.48, s * 0.1, { fill: INK });
}

/**
 * One rule: ✗ half (grey ground) left, ✓ half right. Each half has its
 * verdict badge on the left and the picture centred in the rest.
 */
export function rulePanel(
  page: PdfPage,
  b: Box2d,
  bad: (cx: number, cy: number) => void,
  good: (cx: number, cy: number) => void,
  scale = 1.5,
): void {
  const half = b.w / 2;
  page.roundRect(b.x, b.y, b.w, b.h, 7, { fill: PAPER, stroke: null });
  page.clipRoundRect(b.x, b.y, b.w, b.h, 7, () => {
    page.rect(b.x, b.y, half, b.h, { fill: FILL });
  });
  page.roundRect(b.x, b.y, b.w, b.h, 7, { stroke: INK, lineWidth: 1 });
  page.line(b.x + half, b.y, b.x + half, b.y + b.h, {
    stroke: GREY_LIGHT,
    lineWidth: 0.8,
  });
  const cy = b.y + b.h / 2;
  const badge = 26;
  const sides: [(cx: number, cy: number) => void, boolean][] = [
    [bad, false],
    [good, true],
  ];
  sides.forEach(([draw, ok], i) => {
    const x0 = b.x + i * half;
    drawVerdict(page, x0 + badge, cy, ok, 11);
    const cx = x0 + badge * 2 + (half - badge * 2) / 2;
    scaled(page, cx, cy, scale, () => draw(cx, cy));
  });
}
