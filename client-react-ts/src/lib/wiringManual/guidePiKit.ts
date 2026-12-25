/**
 * Boards of a Raspberry Pi controller as you look at them: the Pi with its pin
 * header, the MCP23017 chip, the ADS1115 / MCP4728 boards, and plain boxes for
 * the boards between a device and the Pi. Pins come from boardPinouts.json.
 */
import { boardSpec, moduleIndex } from "../boardLayout";
import type { PlanModule, PlanModuleType } from "../plcWiringPlan";
import { drawModuleFront, holeName, MODULE_W, pinLookup, PLUG_FILL, type Box, type ModuleFront, type P2 } from "./guideKit";
import { FILL, FILL_DARK, fillTextSafe, GREY, GREY_DARK, GREY_LIGHT, INK, INK_SOFT, PAPER } from "./manualStyle";
import { measureText, type PdfPage } from "./pdfWriter";

const PI_W = 104;
const CHIP_W = 104;
const BREAKOUT_W = 92;

export function frontWidth(type: PlanModuleType): number {
  if (type === "gpio") return PI_W;
  if (type === "mcp23017") return CHIP_W;
  if (type === "ads1115" || type === "mcp4728") return BREAKOUT_W;
  return MODULE_W;
}

/** Pin nobody uses in this picture; a jumper plug or a tag marks the others. */
function drawFreePin(page: PdfPage, cx: number, cy: number, r: number): void {
  page.rect(cx - r, cy - r, r * 2, r * 2, { fill: PAPER, stroke: GREY, lineWidth: 0.6 });
}

const noPole = (): P2 => {
  throw new Error("no plug on this board");
};

/** The Pi with its USB sockets pointing down: pin 1 is then the top left one. */
function drawPiFront(page: PdfPage, x: number, y: number, h: number): ModuleFront {
  const pinOf = pinLookup("gpio");
  const pitch = (h - 24) / 20;
  const top = y + 10;
  const colX = { L: x + 71, R: x + 84 } as const;
  const rowY = (row: number) => top + (row + 0.5) * pitch;

  // USB sockets stick out at the bottom, clear of the pin numbers beside the header.
  const sockets = [x + 5, x + 29] as const;
  for (const ux of sockets) {
    page.roundRect(ux, y + h - 16, 22, 21, 1.5, { fill: FILL_DARK, stroke: INK, lineWidth: 1.1 });
    page.rect(ux + 3, y + h - 3, 16, 5, { fill: GREY });
  }
  page.roundRect(x + 3, y + 3, PI_W, h - 6, 7, { fill: GREY_LIGHT });
  page.roundRect(x, y, PI_W, h - 6, 7, { fill: FILL, stroke: INK, lineWidth: 1.4 });
  for (const ux of sockets) {
    page.roundRect(ux, y + h - 24, 22, 18, 1.5, { fill: FILL_DARK, stroke: GREY, lineWidth: 0.8 });
    page.text("USB", ux + 11, y + h - 12.6, { size: 6.8, font: "bold", color: INK, align: "center" });
  }
  page.circle(x + 9, y + 9, 3.4, { fill: PAPER, stroke: GREY, lineWidth: 0.9 });
  // Chip and name sit beside pins 17 to 27, which no wire of the guide uses.
  const chip = top + pitch * 8.2;
  page.roundRect(x + 11, chip, 25, 25, 2, { fill: GREY_LIGHT, stroke: GREY, lineWidth: 0.8 });
  page.text("Raspberry", x + 5, chip + 36, { size: 7.2, font: "bold", color: INK });
  page.text("Pi", x + 5, chip + 45, { size: 7.2, font: "bold", color: INK });

  page.roundRect(x + 63.5, top - 2, 28, pitch * 20 + 4, 2, { fill: PLUG_FILL, stroke: GREY_DARK, lineWidth: 0.9 });
  const r = Math.min(3.1, pitch * 0.32);
  for (const pin of boardSpec("gpio")?.pins ?? []) {
    const cx = colX[pin.side];
    const cy = rowY(pin.row);
    drawFreePin(page, cx, cy, r);
    page.text(String(pin.n), pin.side === "L" ? x + 57 : x + 98, cy + 2.2, { size: 6, color: GREY_DARK, align: "center" });
  }
  return {
    box: { x, y, w: PI_W, h },
    pitch,
    type: "gpio",
    hole: (n) => [colX[pinOf(n).side], rowY(pinOf(n).row)],
    tagAt: (n) => [pinOf(n).side === "L" ? x + 55 : x + 100, rowY(pinOf(n).row)],
    pole: noPole,
  };
}

/** Chip with 2 × 14 legs, the notch at the top. */
function drawChipFront(page: PdfPage, x: number, y: number, h: number, number: number | null): ModuleFront {
  const pinOf = pinLookup("mcp23017");
  const pitch = Math.min(h > 300 ? 21 : 13, (h - 34) / 14);
  const top = y + 26;
  const bodyX = x + 19;
  const bodyW = CHIP_W - 38;
  const legX = { L: x + 9, R: x + CHIP_W - 9 } as const;
  const rowY = (row: number) => top + 4 + (row + 0.5) * pitch;
  const bodyH = pitch * 14 + 8;
  page.text("MCP23017", x + CHIP_W / 2 - (number === null ? 0 : 8), y + 16, { size: 9.4, font: "bold", color: INK, align: "center" });
  if (number !== null) numberCircle(page, x + CHIP_W - 13, y + 12.6, number);
  for (const pin of boardSpec("mcp23017")?.pins ?? []) {
    const cy = rowY(pin.row);
    const lx = pin.side === "L" ? x + 4 : x + CHIP_W - 20;
    page.rect(lx, cy - 2.6, 16, 5.2, { fill: PAPER, stroke: GREY, lineWidth: 0.7 });
  }
  page.roundRect(bodyX, top, bodyW, bodyH, 3, { fill: FILL_DARK, stroke: INK, lineWidth: 1.4 });
  page.circle(bodyX + bodyW / 2, top + 0.6, 5, { fill: PAPER, stroke: INK, lineWidth: 1.2 });
  page.rect(bodyX + bodyW / 2 - 7, top - 7, 14, 6.6, { fill: PAPER });
  for (const pin of boardSpec("mcp23017")?.pins ?? []) {
    const cy = rowY(pin.row) + 2.2;
    const left = pin.side === "L";
    page.text(String(pin.n), left ? bodyX + 9 : bodyX + bodyW - 9, cy, { size: 6.2, font: "bold", color: INK, align: "center" });
    page.text(pin.name === "NC" ? "" : pin.name, left ? bodyX + 17.6 : bodyX + bodyW - 17.6, cy, {
      size: 4.6,
      color: INK_SOFT,
      align: left ? "left" : "right",
    });
  }
  return {
    box: { x, y, w: CHIP_W, h },
    pitch,
    type: "mcp23017",
    hole: (n) => [legX[pinOf(n).side], rowY(pinOf(n).row)],
    tagAt: (n) => [pinOf(n).side === "L" ? bodyX + 9 : bodyX + bodyW - 9, rowY(pinOf(n).row)],
    pole: noPole,
  };
}

function numberCircle(page: PdfPage, cx: number, cy: number, n: number): void {
  page.circle(cx, cy, 6.6, { fill: PAPER, stroke: INK, lineWidth: 1.1 });
  page.text(String(n), cx, cy + 3.4, { size: 9.6, font: "bold", color: INK, align: "center" });
}

/** Small board with one row of ten pins at its right edge. */
function drawBreakoutFront(page: PdfPage, x: number, y: number, h: number, type: PlanModuleType, number: number | null): ModuleFront {
  const spec = boardSpec(type);
  const pinOf = pinLookup(type);
  const pitch = Math.min(18, (h - 40) / 10);
  const top = y + 32;
  const boardH = pitch * 10 + 40;
  const pinX = x + BREAKOUT_W - 11;
  const rowY = (row: number) => top + (row + 0.5) * pitch;
  page.roundRect(x + 3, y + 3, BREAKOUT_W, boardH, 5, { fill: GREY_LIGHT });
  page.roundRect(x, y, BREAKOUT_W, boardH, 5, { fill: FILL, stroke: INK, lineWidth: 1.4 });
  page.text(spec?.chip ?? "", x + 8, y + 19, { size: 10, font: "bold", color: INK });
  if (number !== null) numberCircle(page, x + BREAKOUT_W - 12, y + 15.4, number);
  page.roundRect(x + 10, top + pitch * 3.6, 26, 34, 2, { fill: GREY_LIGHT, stroke: GREY, lineWidth: 0.8 });
  page.roundRect(pinX - 7.5, top - 2, 15, pitch * 10 + 4, 2, { fill: PLUG_FILL, stroke: GREY_DARK, lineWidth: 0.9 });
  for (const pin of spec?.pins ?? []) {
    const cy = rowY(pin.row);
    drawFreePin(page, pinX, cy, 3.4);
    page.text(holeName(type, pin), pinX - 12, cy + 3, { size: 8.4, color: GREY_DARK, align: "right" });
  }
  return {
    box: { x, y, w: BREAKOUT_W, h: boardH },
    pitch: Math.min(pitch, 12),
    type,
    hole: (n) => [pinX, rowY(pinOf(n).row)],
    // The tag ends where the printed name ends, so it covers all of it.
    tagAt: (n) => [pinX - 11 - Math.max(12, measureText(holeName(type, pinOf(n)), 8, "bold") + 4.4) / 2, rowY(pinOf(n).row)],
    pole: noPole,
  };
}

/** Front of any board of the plan, `h` high at most. `plug`: see `drawModuleFront`. */
export function drawFront(
  page: PdfPage,
  x: number,
  y: number,
  m: Pick<PlanModule, "key" | "type">,
  h: number,
  revpiPitch?: number,
  plug?: "x2" | "x4"
): ModuleFront {
  const index = moduleIndex(m.key);
  if (m.type === "gpio") return drawPiFront(page, x, y, h);
  if (m.type === "mcp23017") return drawChipFront(page, x, y, h, index);
  if (m.type === "ads1115" || m.type === "mcp4728") return drawBreakoutFront(page, x, y, h, m.type, index);
  return drawModuleFront(page, x, y, m.type, index, revpiPitch, plug);
}

// ---------------------------------------------------------------------------
// Boxes and resistors between the device and the Pi
// ---------------------------------------------------------------------------

/** Plain board with named screw terminals at its left and right edge. */
export function drawUnit(
  page: PdfPage,
  b: Box,
  title: readonly string[],
  ports: readonly { x: "left" | "right"; y: number; label: string }[]
): P2[] {
  page.roundRect(b.x + 2.4, b.y + 2.4, b.w, b.h, 4, { fill: GREY_LIGHT });
  page.roundRect(b.x, b.y, b.w, b.h, 4, { fill: PAPER, stroke: INK, lineWidth: 1.3 });
  const titleH = title.length * 12 + 6;
  page.clipRoundRect(b.x, b.y, b.w, b.h, 4, () => page.rect(b.x, b.y, b.w, titleH, { fill: FILL_DARK }));
  page.roundRect(b.x, b.y, b.w, b.h, 4, { stroke: INK, lineWidth: 1.3 });
  page.line(b.x, b.y + titleH, b.x + b.w, b.y + titleH, { stroke: INK, lineWidth: 0.9 });
  title.forEach((line, i) =>
    fillTextSafe(page, line, b.x + b.w / 2, b.y + 12.5 + i * 12, { size: 9.6, minSize: 6.6, font: "bold", color: INK, align: "center", maxWidth: b.w - 8 })
  );
  return ports.map((p) => {
    const left = p.x === "left";
    const at: P2 = [left ? b.x + 9 : b.x + b.w - 9, b.y + titleH + p.y];
    page.circle(at[0], at[1], 4.6, { fill: INK });
    page.text(p.label, at[0] + (left ? 9 : -9), at[1] + 3.6, { size: 10, font: "bold", color: INK, align: left ? "left" : "right" });
    return at;
  });
}

/** Resistor on a vertical or horizontal piece of wire, centred at `c`. */
export function drawResistor(page: PdfPage, c: P2, label: string, vertical: boolean, labelSide: "left" | "right" = "right"): void {
  const [w, h] = vertical ? [12, 30] : [30, 12];
  page.roundRect(c[0] - w / 2 - 1.4, c[1] - h / 2 - 1.4, w + 2.8, h + 2.8, 5, { fill: PAPER });
  page.roundRect(c[0] - w / 2, c[1] - h / 2, w, h, 4, { fill: GREY_LIGHT, stroke: INK, lineWidth: 1.3 });
  for (const d of [-7, -1, 5]) {
    if (vertical) page.line(c[0] - w / 2, c[1] + d, c[0] + w / 2, c[1] + d, { stroke: INK, lineWidth: 2 });
    else page.line(c[0] + d, c[1] - h / 2, c[0] + d, c[1] + h / 2, { stroke: INK, lineWidth: 2 });
  }
  if (vertical) page.text(label, c[0] + (labelSide === "right" ? 12 : -12), c[1] + 4, { size: 10.5, font: "bold", color: INK, align: labelSide === "right" ? "left" : "right" });
  else page.text(label, c[0], c[1] + 17, { size: 10.5, font: "bold", color: INK, align: "center" });
}
