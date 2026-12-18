/**
 * Small 3D view of the whole controller build. The cover shows it complete;
 * each step shows it with only the boards of that step drawn solid, so the
 * reader sees where the step happens.
 */
import type { WiringPlan } from "../plcWiringPlan";
import {
  drawI2cModule3d,
  drawPwm010vModule3d,
  drawRaspberryPi3d,
  drawSongleRelay8Board3d,
  drawStainlessProbe3d,
  type Box2d,
} from "./hardwareDrawings";
import { drawSlab, fitIsoBounds } from "./isoEngine";
import type { FocusKey } from "./manualSteps";
import type { PdfPage } from "./pdfWriter";

/** `focus` null = everything solid (cover). */
export function drawPiOverview(
  page: PdfPage,
  plan: WiringPlan,
  box: Box2d,
  focus: readonly FocusKey[] | null
): void {
  const on = (k: FocusKey) => focus === null || focus.includes(k);
  const i2cMods = plan.modules.filter((m) => ["mcp23017", "ads1115", "mcp4728"].includes(m.type));
  const hasRelay = plan.counts.do > 0 || plan.counts.di > 0;
  const hasOw = plan.modules.some((m) => m.type === "onewire" && m.rows.length > 0);
  const hasPwm = plan.rows.some((r) => r.cls === "ao" && r.moduleKey.startsWith("gpio#"));

  // Only the back edge reaches up; tall parts sit further forward, so a low
  // z range fits the drawing tighter without cutting anything off.
  const cam = fitIsoBounds({ x: [-6, 158], y: [-8, 114], z: [-3, 8] }, box, {
    pad: 3,
    azimuth: 41,
    elevation: 30,
  });
  drawSlab(page, cam, { x: -5, y: -6, w: 162, d: 118, r: 4 }, -2.2, 2.2, "base");
  drawRaspberryPi3d(page, cam, 2, 4, 0, { ghost: !on("pi") });
  i2cMods.slice(0, 3).forEach((mod, idx) => {
    drawI2cModule3d(page, cam, 102, 2 + idx * 28, 0, { type: mod.type, ghost: !on("i2c") });
  });
  if (hasPwm && i2cMods.length < 3) {
    drawPwm010vModule3d(page, cam, 104, 2 + i2cMods.length * 28, 0, !on("pwm"));
  }
  if (hasRelay) drawSongleRelay8Board3d(page, cam, 4, 70, 0, { ghost: !on("relay") });
  if (hasOw) {
    const probeX = i2cMods.length >= 3 ? 104 : 138;
    const probeY = i2cMods.length >= 3 ? 96 : 88;
    drawStainlessProbe3d(page, cam, probeX, probeY, 0, !on("onewire"));
  }
}
