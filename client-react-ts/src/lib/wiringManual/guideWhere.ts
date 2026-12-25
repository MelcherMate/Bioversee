/**
 * Where a page or a card works: the PLC on its rail, or the Raspberry Pi with
 * its boards. What is in use is black, the rest is only outlined.
 */
import type { PlanModule, WiringPlan } from "../plcWiringPlan";
import { moduleName, type Translate } from "./guideCards";
import type { Box } from "./guideKit";
import { piBoards, type BoardKind } from "./guidePiCards";
import { platformName } from "./guidePower";
import { FILL, FILL_DARK, fillTextSafe, GREY, GREY_DARK, GREY_LIGHT, INK, PAPER } from "./manualStyle";
import type { PdfPage } from "./pdfWriter";

/** Modules left of the base, as on the real rail. */
export const railModules = (plan: WiringPlan): PlanModule[] => plan.modules.filter((m) => m.type.startsWith("revpi_"));

const baseUnits = (plan: WiringPlan): number =>
  plan.platform === "revpi_core" ? 1 : plan.platform === "revpi_compact" ? 4.4 : 2;

/** Colours of one unit: in use, not in use, or part of a picture that shows them all. */
function unitInk(on: boolean | null): { fill: string; line: string; text: string; detail: string; lineWidth: number } {
  if (on === null) return { fill: FILL, line: INK, text: INK, detail: FILL_DARK, lineWidth: 1.2 };
  return on
    ? { fill: INK, line: INK, text: PAPER, detail: PAPER, lineWidth: 1 }
    : { fill: PAPER, line: GREY, text: GREY_DARK, detail: GREY_LIGHT, lineWidth: 0.8 };
}

/** Front of the rail, as high as `b`. Without `focus` everything is drawn in full. Returns the left edge. */
export function drawRail(page: PdfPage, b: Box, align: "center" | "right", plan: WiringPlan, focus?: readonly string[]): number {
  const mods = railModules(plan);
  const units = mods.length + baseUnits(plan);
  const over = b.h * 0.2;
  const unit = Math.min(b.h * 0.48, (b.w - over * 2) / units);
  const w = unit * units + over * 2;
  const left = align === "right" ? b.x + b.w - w : b.x + (b.w - w) / 2;
  const x0 = left + over;
  const named = b.h > 50;
  const air = unit * 0.04;
  page.rect(left, b.y + b.h * 0.42, w, b.h * 0.16, { fill: GREY_LIGHT, stroke: focus ? GREY : INK, lineWidth: focus ? 0.7 : 1 });
  const name = (text: string, x: number, width: number, color: string) => {
    if (named) fillTextSafe(page, text, x + width / 2, b.y + b.h * 0.2, { size: 11, minSize: 5.5, font: "bold", color, align: "center", maxWidth: width - 5 });
  };
  mods.forEach((m, i) => {
    const x = x0 + i * unit;
    const ink = unitInk(focus ? focus.includes(m.key) : null);
    page.roundRect(x + air, b.y, unit - air * 2, b.h, Math.min(3, unit * 0.14), { fill: ink.fill, stroke: ink.line, lineWidth: ink.lineWidth });
    page.rect(x + unit * 0.27, b.y + b.h * 0.27, unit * 0.46, b.h * 0.6, { fill: ink.detail, stroke: focus ? undefined : GREY, lineWidth: 0.8 });
    name(moduleName(m), x, unit, ink.text);
    if (!focus) page.rect(x + unit - Math.min(9, unit * 0.22), b.y - 4, Math.min(18, unit * 0.44), 7, { fill: INK });
  });
  const bx = x0 + mods.length * unit;
  const bw = unit * baseUnits(plan);
  const ink = unitInk(focus ? focus.includes("base") : null);
  page.roundRect(bx + air, b.y, bw - air * 2, b.h, Math.min(3, unit * 0.14), { fill: ink.fill, stroke: ink.line, lineWidth: ink.lineWidth });
  name(platformName(plan.platform), bx, bw, ink.text);
  const port = Math.min(b.h * 0.18, bw * 0.3);
  const detail = focus ? ink.detail : GREY;
  page.rect(bx + bw * 0.16, b.y + b.h * 0.3, port, port, { fill: detail });
  if (baseUnits(plan) > 1) page.rect(bx + bw * 0.16 + port * 1.35, b.y + b.h * 0.3, port, port, { fill: detail });
  page.rect(bx + bw * 0.16, b.y + b.h * 0.36 + port, port, port * 0.4, { fill: detail });
  return left;
}

const BOARD_SIZE: Record<BoardKind, [w: number, h: number]> = {
  gpio: [22, 30],
  relay: [12, 30],
  input: [12, 30],
  converter: [11, 13],
  ads1115: [10, 18],
  mcp4728: [10, 18],
  mcp23017: [9, 26],
};

/** Small picture with its right edge at `right`, `h` high. Returns the left edge. */
export function drawWhere(page: PdfPage, t: Translate, plan: WiringPlan, focus: readonly string[], right: number, y: number, h: number, maxW: number): number {
  if (plan.platform !== "raspberry_pi") return drawRail(page, { x: right - maxW, y, w: maxW, h }, "right", plan, focus);
  const boards = piBoards(t, plan);
  const k = h / 30;
  const total = boards.reduce((sum, b) => sum + BOARD_SIZE[b.kind][0] + 3, -3) * k;
  const s = k * Math.min(1, maxW / total);
  let x = right - total * (s / k);
  const left = x;
  for (const { key, kind } of boards) {
    const [w, bh] = [BOARD_SIZE[kind][0] * s, BOARD_SIZE[kind][1] * k];
    const ink = unitInk(focus.includes(key));
    page.roundRect(x, y, w, bh, 1.6 * k, { fill: ink.fill, stroke: ink.line, lineWidth: ink.lineWidth });
    if (kind === "gpio") {
      page.rect(x + w * 0.66, y + 3 * k, w * 0.18, 20 * k, { fill: ink.detail });
      page.rect(x + w * 0.12, y + 25 * k, w * 0.5, 3 * k, { fill: ink.detail });
      page.rect(x + w * 0.16, y + 9 * k, w * 0.3, 6 * k, { fill: ink.detail });
    } else page.rect(x + w * 0.32, y + 3 * k, w * 0.36, bh - 6 * k, { fill: ink.detail });
    x += w + 3 * s;
  }
  return left;
}
