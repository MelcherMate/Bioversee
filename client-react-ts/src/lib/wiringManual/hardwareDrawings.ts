/**
 * Wordless, monochrome IKEA-style 3D isometric hardware scenes, 2D magnifier
 * close-ups, do/don't pictograms, tool line-art, and part silhouettes.
 */
import type { PlanModule, PlanModuleType, PlanPlatform, WiringPlan } from "../plcWiringPlan";
import {
  circleRing,
  drawCylinder,
  drawMagnifier2d,
  drawMotionArrow3d,
  drawOnZ,
  drawPinHeader3d,
  drawScrewdriverCue3d,
  drawScrewTerminalBlock3d,
  drawSlab,
  drawWire3d,
  fitIsoBounds,
  iso,
  type IsoCamera,
  type IsoTone,
  type Pt2,
  type Pt3,
} from "./isoEngine";
import type { PdfPage } from "./pdfWriter";

export interface Box2d {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------------------
// 1. Wordless IKEA Pictogram Bar (Page 1 Top: Tools + Do/Don't Panels)
// ---------------------------------------------------------------------------

function drawVerdictBadge(page: PdfPage, cx: number, cy: number, ok: boolean): void {
  const r = 6.5;
  if (ok) {
    page.circle(cx, cy, r, { fill: "#1D1D1F" });
    page.checkmark(cx, cy, 4.4, "#FFFFFF", 1.35);
  } else {
    page.circle(cx, cy, r, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 1.2 });
    page.line(cx - 3.1, cy - 3.1, cx + 3.1, cy + 3.1, { stroke: "#1D1D1F", lineWidth: 1.3 });
    page.line(cx + 3.1, cy - 3.1, cx - 3.1, cy + 3.1, { stroke: "#1D1D1F", lineWidth: 1.3 });
  }
}

/** Draws the full 3-panel wordless IKEA top bar on Page 1. */
export function drawIkeaTopPictograms(page: PdfPage, box: Box2d): void {
  const gap = 10;
  const w1 = 152; // Tools box
  const w2 = (box.w - w1 - gap * 2) / 2; // Power Do/Don't
  const w3 = w2; // Relay Isolation Do/Don't

  // --- Panel 1: Hand Tools (Screwdriver, Wire Stripper + 6mm gauge, Multimeter)
  const b1: Box2d = { x: box.x, y: box.y, w: w1, h: box.h };
  page.roundRect(b1.x, b1.y, b1.w, b1.h, 6, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  const cy = b1.y + b1.h / 2;

  // 1a. Terminal screwdriver
  const sx = b1.x + 12;
  page.roundRect(sx, cy - 13, 24, 9, 3.8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.line(sx + 5, cy - 10.2, sx + 19, cy - 10.2, { stroke: "#86868B", lineWidth: 0.55 });
  page.line(sx + 5, cy - 6.8, sx + 19, cy - 6.8, { stroke: "#86868B", lineWidth: 0.55 });
  page.rect(sx + 24, cy - 9.7, 20, 2.4, {
    fill: "#F4F4F6",
    stroke: "#1D1D1F",
    lineWidth: 0.75,
  });
  page.polygon(
    [
      [sx + 44, cy - 10.6],
      [sx + 49, cy - 9.4],
      [sx + 49, cy - 7.6],
      [sx + 44, cy - 6.4],
    ],
    { fill: "#1D1D1F" }
  );

  // 1b. Stripped wire + 6 mm ferrule dimension gauge below screwdriver
  page.roundRect(sx, cy + 6, 26, 5, 1.4, {
    fill: "#52525B",
    stroke: "#1D1D1F",
    lineWidth: 0.8,
  });
  page.rect(sx + 26, cy + 7, 14, 3, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.75,
  });
  page.line(sx + 26, cy + 14.5, sx + 40, cy + 14.5, { stroke: "#1D1D1F", lineWidth: 0.6 });
  page.line(sx + 26, cy + 12.5, sx + 26, cy + 16.5, { stroke: "#1D1D1F", lineWidth: 0.6 });
  page.line(sx + 40, cy + 12.5, sx + 40, cy + 16.5, { stroke: "#1D1D1F", lineWidth: 0.6 });
  page.text("6 mm", sx + 33, cy + 21.5, {
    size: 5.8,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });

  // 1c. Multimeter on right of Tools panel
  const mx = b1.x + 98;
  page.roundRect(mx, cy - 19, 28, 38, 3.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.rect(mx + 4, cy - 14.5, 20, 10, {
    fill: "#F4F4F6",
    stroke: "#1D1D1F",
    lineWidth: 0.7,
  });
  page.text("0.00", mx + 14, cy - 7.5, {
    size: 5.5,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.circle(mx + 14, cy + 5.5, 6.2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.8,
  });
  page.line(mx + 11, cy + 3, mx + 17, cy + 8, { stroke: "#1D1D1F", lineWidth: 1.1 });
  // Probe leads
  page.cubic(mx + 22, cy + 19, mx + 32, cy + 22, mx + 36, cy + 6, mx + 38, cy - 6, {
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  page.line(mx + 38, cy - 6, mx + 38, cy - 13, { stroke: "#1D1D1F", lineWidth: 1.3 });

  // --- Panel 2: Power Plugged (✕) vs Power Unplugged (✓)
  const b2: Box2d = { x: b1.x + w1 + gap, y: box.y, w: w2, h: box.h };
  page.roundRect(b2.x, b2.y, b2.w, b2.h, 6, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  const mid2 = b2.x + b2.w / 2;
  page.line(mid2, b2.y + 7, mid2, b2.y + b2.h - 7, {
    stroke: "#D2D2D7",
    lineWidth: 0.7,
    dash: [2.5, 2],
  });

  // Left (✕): Plug inserted in outlet + lightning spark
  const p2Lx = b2.x + b2.w * 0.25;
  page.rect(p2Lx + 6, cy - 9, 10, 18, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.85 });
  page.roundRect(p2Lx - 9, cy - 6, 15, 12, 2.2, {
    fill: "#52525B",
    stroke: "#1D1D1F",
    lineWidth: 0.85,
  });
  page.line(p2Lx - 18, cy, p2Lx - 9, cy, { stroke: "#1D1D1F", lineWidth: 1.3 });
  drawVerdictBadge(page, p2Lx, b2.y + 13, false);

  // Right (✓): Plug pulled out from outlet with unplug arrow
  const p2Rx = b2.x + b2.w * 0.75;
  page.rect(p2Rx + 11, cy - 9, 9, 18, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.85 });
  page.line(p2Rx + 7, cy - 3, p2Rx + 11, cy - 3, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.line(p2Rx + 7, cy + 3, p2Rx + 11, cy + 3, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.roundRect(p2Rx - 7, cy - 6, 14, 12, 2.2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.line(p2Rx - 14, cy, p2Rx - 22, cy, { stroke: "#1D1D1F", lineWidth: 1.5 });
  page.polygon(
    [
      [p2Rx - 24, cy],
      [p2Rx - 19.5, cy - 2.6],
      [p2Rx - 19.5, cy + 2.6],
    ],
    { fill: "#1D1D1F" }
  );
  drawVerdictBadge(page, p2Rx, b2.y + 13, true);

  // --- Panel 3: Direct Motor on Logic Pin (✕) vs Relay Contact Isolation (✓)
  const b3: Box2d = { x: b2.x + w2 + gap, y: box.y, w: w3, h: box.h };
  page.roundRect(b3.x, b3.y, b3.w, b3.h, 6, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  const mid3 = b3.x + b3.w / 2;
  page.line(mid3, b3.y + 7, mid3, b3.y + b3.h - 7, {
    stroke: "#D2D2D7",
    lineWidth: 0.7,
    dash: [2.5, 2],
  });

  // Left (✕): Board pin directly wired to Motor (M)
  const p3Lx = b3.x + b3.w * 0.25;
  page.rect(p3Lx - 22, cy + 1, 12, 12, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.8 });
  page.line(p3Lx - 10, cy + 7, p3Lx + 7, cy + 7, { stroke: "#1D1D1F", lineWidth: 1.2 });
  page.circle(p3Lx + 14, cy + 7, 7, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.9 });
  page.text("M", p3Lx + 14, cy + 9.4, {
    size: 6.5,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  drawVerdictBadge(page, p3Lx, b3.y + 13, false);

  // Right (✓): Board pin -> Relay switch box -> Motor (M)
  const p3Rx = b3.x + b3.w * 0.75;
  page.rect(p3Rx - 27, cy + 1, 10, 12, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.8 });
  page.line(p3Rx - 17, cy + 7, p3Rx - 9, cy + 7, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.roundRect(p3Rx - 9, cy - 1, 16, 16, 2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  // Switch blade icon inside relay square
  page.circle(p3Rx - 5, cy + 9, 1.3, { fill: "#1D1D1F" });
  page.circle(p3Rx + 3, cy + 9, 1.3, { fill: "#1D1D1F" });
  page.line(p3Rx - 5, cy + 9, p3Rx + 2.2, cy + 3.5, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.line(p3Rx + 7, cy + 7, p3Rx + 14, cy + 7, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.circle(p3Rx + 20, cy + 7, 6.5, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.9 });
  page.text("M", p3Rx + 20, cy + 9.3, {
    size: 6.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  drawVerdictBadge(page, p3Rx, b3.y + 13, true);
}

// ---------------------------------------------------------------------------
// 2. Monochrome Isometric Part Silhouettes & Short Model Codes (Page 1 Grid)
// ---------------------------------------------------------------------------

export type PartIconKind =
  | "pi"
  | "revpi_base"
  | "revpi_io"
  | "relay_board"
  | "breakout"
  | "resistor"
  | "probe"
  | "transmitter"
  | "actuator"
  | "psu"
  | "din_relay";

export function classifyPartIcon(partName: string): PartIconKind {
  const s = partName.toLowerCase();
  if (s.includes("raspberry pi")) return "pi";
  if (
    s.includes("revpi dio") ||
    s.includes("revpi di ") ||
    s.includes("revpi do") ||
    s.includes("revpi aio") ||
    s.includes("revpi mio")
  ) {
    return "revpi_io";
  }
  if (s.includes("revpi")) return "revpi_base";
  if (s.includes("interposing relay")) return "din_relay";
  if (s.includes("relay board") || s.includes("input board")) return "relay_board";
  if (s.includes("resistor")) return "resistor";
  if (s.includes("ds18b20") || s.includes("pt100") || s.includes("temperature probe")) {
    return "probe";
  }
  if (s.includes("power supply")) return "psu";
  if (s.includes("transmitter") || s.includes("loop-powered")) return "transmitter";
  if (s.includes("actuator")) return "actuator";
  return "breakout";
}

/** Converts verbose BOM strings into crisp 1–2 word IKEA hardware tags. */
export function shortPartCode(partName: string): string {
  const s = partName.toLowerCase();
  if (s.includes("raspberry pi")) return "Raspberry Pi";
  if (s.includes("revpi connect")) return "RevPi Connect";
  if (s.includes("revpi core")) return "RevPi Core";
  if (s.includes("revpi compact")) return "RevPi Compact";
  if (s.includes("revpi dio")) return "RevPi DIO";
  if (s.includes("revpi di ")) return "RevPi DI";
  if (s.includes("revpi do")) return "RevPi DO";
  if (s.includes("revpi aio")) return "RevPi AIO";
  if (s.includes("revpi mio")) return "RevPi MIO";
  if (s.includes("mcp23017")) return "MCP23017";
  if (s.includes("ads1115")) return "ADS1115";
  if (s.includes("mcp4728")) return "MCP4728";
  if (s.includes("pwm to 0")) return "PWM 0–10 V";
  if (s.includes("150 ")) return "150 Ω";
  if (s.includes("4.7 k")) return "4.7 kΩ";
  if (s.includes("ds18b20")) return "DS18B20";
  if (s.includes("pt100")) return "Pt100";
  if (s.includes("input board")) return "DI 24 V ×8";
  if (s.includes("relay board")) return "Relay ×8";
  if (s.includes("interposing relay")) return "Relay 24 V";
  if (s.includes("24 v dc power")) return "24 V DC";
  if (s.includes("4–20 ma") || s.includes("4-20 ma")) return "4–20 mA";
  if (s.includes("0–10 v") || s.includes("0-10 v")) return "0–10 V";
  return partName.split("(")[0]!.trim().slice(0, 16);
}

export function drawPartSilhouette(page: PdfPage, kind: PartIconKind, box: Box2d): void {
  const cam = fitIsoBounds({ x: [0, 28], y: [0, 22], z: [0, 19] }, box, { pad: 2 });

  switch (kind) {
    case "pi": {
      drawSlab(page, cam, { x: 1, y: 2, w: 26, d: 18, r: 2 }, 1, 2.2, "focus");
      drawPinHeader3d(page, cam, { x: 3, y: 3.2, z: 3.2, cols: 8, rows: 2, pitch: 1.9, pinH: 2.8 });
      drawSlab(page, cam, { x: 10, y: 9, w: 6, d: 6, r: 0.6 }, 3.2, 1.3, "shade");
      drawSlab(page, cam, { x: 21, y: 5, w: 6.5, d: 5, r: 0.4 }, 3.2, 5.2, "shade");
      drawSlab(page, cam, { x: 21, y: 12, w: 6.5, d: 6, r: 0.4 }, 3.2, 5.8, "shade");
      break;
    }
    case "revpi_base": {
      drawSlab(page, cam, { x: 5, y: 3, w: 18, d: 14, r: 1.2 }, 0, 17, "focus");
      drawSlab(page, cam, { x: 7, y: 17, w: 5.5, d: 2, r: 0.3 }, 4, 5, "shade");
      drawSlab(page, cam, { x: 14, y: 17, w: 5.5, d: 2, r: 0.3 }, 4, 5, "shade");
      drawSlab(page, cam, { x: 7, y: 6, w: 14, d: 5, r: 0.5 }, 17, 1.6, "ink");
      break;
    }
    case "revpi_io": {
      drawSlab(page, cam, { x: 8, y: 3, w: 11, d: 14, r: 1.0 }, 0, 17, "focus");
      drawSlab(page, cam, { x: 10, y: 17, w: 7, d: 2.6, r: 0.4 }, 3, 11, "ink");
      drawSlab(page, cam, { x: 9, y: 6, w: 9, d: 5, r: 0.4 }, 17, 2.0, "ink");
      break;
    }
    case "relay_board": {
      drawSlab(page, cam, { x: 1, y: 3, w: 26, d: 16, r: 1.5 }, 1, 2.0, "focus");
      for (let i = 0; i < 4; i++) {
        drawSlab(page, cam, { x: 3 + i * 5.8, y: 5, w: 4.6, d: 6.5, r: 0.4 }, 3.0, 5.2, "shade");
      }
      drawScrewTerminalBlock3d(page, cam, {
        x: 3,
        y: 13.2,
        z: 3.0,
        poles: 6,
        along: "x",
        pitch: 3.6,
        depth: 4.2,
        height: 4.2,
      });
      break;
    }
    case "breakout": {
      drawSlab(page, cam, { x: 4, y: 4, w: 20, d: 14, r: 1.5 }, 2, 2.0, "focus");
      drawSlab(page, cam, { x: 10, y: 8, w: 8, d: 6, r: 0.5 }, 4, 1.8, "ink");
      drawPinHeader3d(page, cam, { x: 6, y: 5, z: 4, cols: 6, rows: 1, pitch: 2.5, pinH: 3.0 });
      break;
    }
    case "resistor": {
      const pL = iso([1, 11, 8], cam);
      const pR = iso([27, 11, 8], cam);
      page.line(pL[0], pL[1], pR[0], pR[1], { stroke: "#1D1D1F", lineWidth: 1.3 });
      drawSlab(page, cam, { x: 7, y: 7.5, w: 14, d: 7, r: 3.2 }, 5, 6, "focus");
      for (const bx of [10, 13.5, 17]) {
        drawOnZ(
          page,
          cam,
          [
            [bx, 8],
            [bx + 1.3, 8],
            [bx + 1.3, 14],
            [bx, 14],
          ],
          11.1,
          { fill: "#1D1D1F", closed: true }
        );
      }
      break;
    }
    case "probe": {
      drawWire3d(page, cam, [
        [3, 5, 7],
        [11, 10, 7],
      ], { width: 1.8, startDot: false, endDot: false });
      drawCylinder(page, cam, 14, 12, 3.2, 4, 6, "ink", 14);
      drawCylinder(page, cam, 19, 15, 2.5, 2, 13, "focus", 16);
      break;
    }
    case "transmitter": {
      drawCylinder(page, cam, 14, 11, 4.2, 0, 7, "shade", 16);
      drawCylinder(page, cam, 14, 11, 6.8, 7, 9, "focus", 18);
      drawCylinder(page, cam, 14, 11, 4.5, 16, 1.5, "part", 14);
      break;
    }
    case "actuator": {
      drawSlab(page, cam, { x: 6, y: 6, w: 16, d: 11, r: 2 }, 0, 3, "shade");
      drawCylinder(page, cam, 14, 11.5, 6.2, 3, 11, "focus", 18);
      drawCylinder(page, cam, 14, 11.5, 2.0, 14, 4, "ink", 12);
      break;
    }
    case "psu": {
      drawSlab(page, cam, { x: 5, y: 3, w: 18, d: 15, r: 1.2 }, 0, 17, "focus");
      drawScrewTerminalBlock3d(page, cam, {
        x: 7,
        y: 14,
        z: 17,
        poles: 3,
        along: "x",
        pitch: 4.2,
        depth: 3.5,
        height: 2.5,
      });
      break;
    }
    case "din_relay": {
      for (let i = 0; i < 3; i++) {
        drawSlab(
          page,
          cam,
          { x: 6 + i * 5.2, y: 3, w: 4.4, d: 15, r: 0.6 },
          0,
          16,
          i === 1 ? "focus" : "shade"
        );
      }
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Monochrome 3D Hardware Sub-Assemblies (Ghost Context vs Bold Focus)
// ---------------------------------------------------------------------------

export function drawRaspberryPi3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: {
    ghost?: boolean;
    activeHeaderPins?: readonly number[];
    pin1Square?: boolean;
    unpluggedPower?: boolean;
    mountCues?: boolean;
  } = {}
): {
  pin3d: (pinNumber: number) => Pt3;
  usbC3d: Pt3;
} {
  const w = 64;
  const d = 44;
  const pcbZ = oz + 2.2;
  const pcbH = 2.0;
  const topZ = pcbZ + pcbH;
  const ghost = Boolean(opts.ghost);
  const bodyTone: IsoTone = ghost ? "ghost" : "focus";
  const subTone: IsoTone = ghost ? "ghost" : "shade";

  const corners: readonly [number, number][] = [
    [ox + 3.5, oy + 3.5],
    [ox + w - 3.5, oy + 3.5],
    [ox + 3.5, oy + d - 3.5],
    [ox + w - 3.5, oy + d - 3.5],
  ];

  for (const [sx, sy] of corners) {
    drawCylinder(page, cam, sx, sy, 1.8, oz, 2.2, subTone, 12);
  }

  drawSlab(page, cam, { x: ox, y: oy, w, d, r: 3.0 }, pcbZ, pcbH, bodyTone, {
    shadow: !ghost,
  });

  for (const [sx, sy] of corners) {
    drawOnZ(page, cam, circleRing(sx, sy, 1.5, 10), topZ + 0.05, {
      fill: "#FFFFFF",
      stroke: ghost ? "#A1A1AA" : "#1D1D1F",
      lineWidth: 0.45,
      closed: true,
    });
  }

  const hx = ox + 6.5;
  const hy = oy + 2.4;
  const pitch = 2.2;
  const activeSet = new Set<string>();
  for (const pn of opts.activeHeaderPins ?? []) {
    if (pn < 1 || pn > 40) continue;
    const col = Math.floor((pn - 1) / 2);
    const row = pn % 2 === 1 ? 1 : 0;
    activeSet.add(`${col},${row}`);
  }
  drawPinHeader3d(page, cam, {
    x: hx,
    y: hy,
    z: topZ,
    cols: 20,
    rows: 2,
    pitch,
    pinH: 4.4,
    ghost,
    activePins: activeSet,
    pin1Square: opts.pin1Square ?? true,
  });

  drawSlab(page, cam, { x: ox + 19, y: oy + 17, w: 12, d: 12, r: 0.8 }, topZ, 1.6, subTone);
  drawSlab(page, cam, { x: ox + 34, y: oy + 19, w: 7, d: 8.5, r: 0.5 }, topZ, 1.2, ghost ? "ghost" : "ink");

  drawSlab(page, cam, { x: ox + 52, y: oy + 11, w: 13, d: 8.5, r: 0.6 }, topZ, 8.2, subTone);
  drawSlab(page, cam, { x: ox + 52, y: oy + 21.5, w: 13, d: 8.5, r: 0.6 }, topZ, 8.2, subTone);
  drawSlab(page, cam, { x: ox + 50, y: oy + 32, w: 15, d: 10, r: 0.6 }, topZ, 9.4, subTone);

  drawSlab(page, cam, { x: ox + 8, y: oy + 38.5, w: 7.5, d: 6, r: 0.8 }, topZ, 2.8, subTone);
  drawSlab(page, cam, { x: ox + 19, y: oy + 39, w: 5.8, d: 5.5, r: 0.5 }, topZ, 2.4, subTone);
  drawSlab(page, cam, { x: ox + 27, y: oy + 39, w: 5.8, d: 5.5, r: 0.5 }, topZ, 2.4, subTone);

  if (opts.mountCues) {
    // Wordless IKEA screwdriver + corner fastener cues
    drawScrewdriverCue3d(page, cam, [ox + 3.5, oy + d - 3.5, topZ + 0.5]);
    drawScrewdriverCue3d(page, cam, [ox + w - 3.5, oy + 3.5, topZ + 0.5]);
  }

  if (opts.unpluggedPower) {
    drawSlab(
      page,
      cam,
      { x: ox + 8.6, y: oy + 51, w: 6.3, d: 9, r: 1.2 },
      topZ - 0.5,
      3.4,
      "ink"
    );
    drawWire3d(
      page,
      cam,
      [
        [ox + 11.8, oy + 60, topZ + 1.2],
        [ox + 11.8, oy + 68, topZ + 1.2],
      ],
      { width: 2.0, startDot: false, endDot: false }
    );
    drawMotionArrow3d(
      page,
      cam,
      [ox + 11.8, oy + 45.5, topZ + 1.5],
      [ox + 11.8, oy + 50.5, topZ + 1.5],
      { crossOut: true }
    );
  }

  const pin3d = (pinNumber: number): Pt3 => {
    const clamped = Math.max(1, Math.min(40, pinNumber));
    const col = Math.floor((clamped - 1) / 2);
    const row = clamped % 2 === 1 ? 1 : 0;
    return [
      hx + 0.4 + (col + 0.5) * pitch,
      hy + 0.4 + (row + 0.5) * pitch,
      topZ + 6.2,
    ];
  };

  return {
    pin3d,
    usbC3d: [ox + 11.8, oy + 44.5, topZ + 1.4],
  };
}

export function drawBreakoutBoard3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: {
    w?: number;
    d?: number;
    ghost?: boolean;
    pins?: number;
    screwPoles?: number;
  } = {}
): {
  busPin3d: (idx: number) => Pt3;
  term3d: (idx: number) => Pt3;
  centerTop: Pt3;
} {
  const w = opts.w ?? 26;
  const d = opts.d ?? 20;
  const topZ = oz + 2.0;
  const ghost = Boolean(opts.ghost);
  drawSlab(
    page,
    cam,
    { x: ox, y: oy, w, d, r: 1.8 },
    oz,
    2.0,
    ghost ? "ghost" : "focus",
    { shadow: !ghost }
  );

  const pins = opts.pins ?? 6;
  const pitch = Math.min(2.6, (w - 4) / pins);
  drawPinHeader3d(page, cam, {
    x: ox + 2,
    y: oy + 2,
    z: topZ,
    cols: pins,
    rows: 1,
    pitch,
    pinH: 3.8,
    ghost,
  });

  drawSlab(
    page,
    cam,
    { x: ox + w * 0.26, y: oy + d * 0.36, w: w * 0.48, d: d * 0.28, r: 0.5 },
    topZ,
    1.6,
    ghost ? "ghost" : "ink"
  );

  const poles = opts.screwPoles ?? 4;
  const tPitch = Math.min(3.8, (w - 4) / poles);
  drawScrewTerminalBlock3d(page, cam, {
    x: ox + 2,
    y: oy + d - 6.2,
    z: topZ,
    poles,
    along: "x",
    pitch: tPitch,
    depth: 4.5,
    height: 4.6,
    tone: ghost ? "ghost" : "shade",
    activePoles: ghost ? undefined : new Set([0]),
  });

  return {
    busPin3d: (idx: number) => [
      ox + 2.4 + (Math.min(pins - 1, idx) + 0.5) * pitch,
      oy + 2.4 + 0.5 * pitch,
      topZ + 5.6,
    ],
    term3d: (idx: number) => [
      ox + 2.5 + (Math.min(poles - 1, idx) + 0.5) * tPitch,
      oy + d - 3.9,
      topZ + 4.7,
    ],
    centerTop: [ox + w / 2, oy + d / 2, topZ + 2],
  };
}

export function drawRelayBoard3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: { ghost?: boolean; channels?: number } = {}
): {
  inPin3d: (idx: number) => Pt3;
  contact3d: (idx: number) => Pt3;
} {
  const n = Math.max(4, Math.min(8, opts.channels ?? 4));
  const cubePitch = 6.2;
  const w = n * cubePitch + 6;
  const d = 24;
  const topZ = oz + 2.0;
  const ghost = Boolean(opts.ghost);
  drawSlab(
    page,
    cam,
    { x: ox, y: oy, w, d, r: 2.0 },
    oz,
    2.0,
    ghost ? "ghost" : "focus",
    { shadow: !ghost }
  );

  const inPitch = 2.2;
  drawPinHeader3d(page, cam, {
    x: ox + 3,
    y: oy + 2,
    z: topZ,
    cols: n + 2,
    rows: 1,
    pitch: inPitch,
    pinH: 3.8,
    ghost,
  });

  for (let i = 0; i < n; i++) {
    drawSlab(
      page,
      cam,
      { x: ox + 3 + i * cubePitch, y: oy + 6.8, w: cubePitch - 1.1, d: 8.5, r: 0.5 },
      topZ,
      6.4,
      ghost ? "ghost" : "shade"
    );
  }

  drawScrewTerminalBlock3d(page, cam, {
    x: ox + 2.5,
    y: oy + 17,
    z: topZ,
    poles: n * 2,
    along: "x",
    pitch: cubePitch / 2,
    depth: 5.0,
    height: 4.8,
    tone: ghost ? "ghost" : "part",
    activePoles: ghost ? undefined : new Set([0, 1]),
  });

  return {
    inPin3d: (idx: number) => [
      ox + 3.4 + (Math.min(n + 1, idx) + 0.5) * inPitch,
      oy + 2.4 + 0.5 * inPitch,
      topZ + 5.6,
    ],
    contact3d: (idx: number) => [
      ox + 3.0 + (Math.min(n * 2 - 1, idx) + 0.5) * (cubePitch / 2),
      oy + 19.5,
      topZ + 4.9,
    ],
  };
}

export function drawRevPiDinStack3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: {
    platform: PlanPlatform;
    modules: readonly PlanModule[];
    focusModuleTypes?: ReadonlySet<PlanModuleType>;
    focusBase?: boolean;
    focusAll?: boolean;
    explodePiBridge?: boolean;
    showPsu?: boolean;
    focusPsu?: boolean;
  }
): {
  basePower3d: Pt3;
  psuOut3d: Pt3;
  piBridge3d: Pt3;
  moduleFrontTop3d: (modIdx: number) => Pt3;
  moduleFrontBot3d: (modIdx: number) => Pt3;
} {
  const ioMods = opts.modules.filter((m) => m.type.startsWith("revpi_"));
  const psuW = opts.showPsu ? 20 : 0;
  const psuGap = opts.showPsu ? 6 : 0;
  const baseX = ox + psuW + psuGap;
  const baseW = opts.platform === "revpi_compact" ? 30 : 26;
  const modW = 15;
  const modGap = 1.6;
  const totalSpan = psuW + psuGap + baseW + ioMods.length * (modW + modGap) + 18;

  // 35 mm DIN rail
  const railTone: IsoTone = opts.focusAll || opts.explodePiBridge ? "shade" : "ghost";
  drawSlab(page, cam, { x: ox - 8, y: oy, w: totalSpan, d: 3.4, r: 0.4 }, oz + 11, 15, railTone);
  drawSlab(
    page,
    cam,
    { x: ox - 8, y: oy - 0.6, w: totalSpan, d: 4.4, r: 0.3 },
    oz + 25.5,
    1.4,
    railTone
  );
  drawSlab(
    page,
    cam,
    { x: ox - 8, y: oy - 0.6, w: totalSpan, d: 4.4, r: 0.3 },
    oz + 10,
    1.4,
    railTone
  );

  // Optional 24 V DIN PSU
  let psuOut3d: Pt3 = [ox + 6, oy + 20, oz + 36];
  if (opts.showPsu) {
    const psuFocus = Boolean(opts.focusPsu || opts.focusAll);
    drawSlab(
      page,
      cam,
      { x: ox, y: oy + 3.4, w: psuW, d: 21, r: 1.2 },
      oz,
      36,
      psuFocus ? "focus" : "ghost",
      { shadow: psuFocus }
    );
    drawScrewTerminalBlock3d(page, cam, {
      x: ox + 3,
      y: oy + 18,
      z: oz + 36,
      poles: 3,
      along: "x",
      pitch: 4.2,
      depth: 4.8,
      height: 3.2,
      tone: psuFocus ? "shade" : "ghost",
      activePoles: psuFocus ? new Set([0, 1]) : undefined,
    });
    psuOut3d = [ox + 6.5, oy + 20.4, oz + 39.2];
  }

  // RevPi Base
  const baseActive = Boolean(opts.focusBase || opts.focusAll);
  drawSlab(
    page,
    cam,
    { x: baseX, y: oy + 3.4, w: baseW, d: 22, r: 1.3 },
    oz,
    38,
    baseActive ? "focus" : "ghost",
    { shadow: baseActive }
  );
  drawSlab(
    page,
    cam,
    { x: baseX + 3, y: oy + 24.5, w: baseW - 6, d: 1.8, r: 0.4 },
    oz + 24,
    10,
    baseActive ? "ink" : "ghost"
  );
  drawSlab(
    page,
    cam,
    { x: baseX + 4, y: oy + 24.5, w: 7.5, d: 2.4, r: 0.3 },
    oz + 9,
    8,
    baseActive ? "shade" : "ghost"
  );
  drawSlab(
    page,
    cam,
    { x: baseX + 14, y: oy + 24.5, w: 7.5, d: 2.4, r: 0.3 },
    oz + 9,
    8,
    baseActive ? "shade" : "ghost"
  );
  drawSlab(
    page,
    cam,
    { x: baseX + 5, y: oy + 16, w: 12, d: 7, r: 0.5 },
    oz - 1.5,
    2.5,
    baseActive ? "ink" : "ghost"
  );

  if (opts.platform === "revpi_compact") {
    drawSlab(
      page,
      cam,
      { x: baseX + 18, y: oy + 25.2, w: 9, d: 2.8, r: 0.4 },
      oz + 10,
      23,
      baseActive ? "shade" : "ghost"
    );
  }

  const frontTopPts: Pt3[] = [];
  const frontBotPts: Pt3[] = [];
  let firstBridgePt: Pt3 = [baseX + baseW, oy + 12, oz + 40];

  ioMods.forEach((mod, i) => {
    const mx = baseX + baseW + modGap + i * (modW + modGap);
    const focused = Boolean(
      opts.focusAll || opts.explodePiBridge || opts.focusModuleTypes?.has(mod.type)
    );
    drawSlab(
      page,
      cam,
      { x: mx, y: oy + 3.4, w: modW, d: 22, r: 1.1 },
      oz,
      38,
      focused ? "focus" : "ghost",
      { shadow: focused, dashed: mod.extra }
    );

    drawSlab(
      page,
      cam,
      { x: mx + 2.6, y: oy + 25.2, w: modW - 5.2, d: 3.2, r: 0.4 },
      oz + 21,
      13,
      focused ? "ink" : "ghost"
    );
    drawSlab(
      page,
      cam,
      { x: mx + 2.6, y: oy + 25.2, w: modW - 5.2, d: 3.2, r: 0.4 },
      oz + 5,
      13,
      focused ? "ink" : "ghost"
    );

    frontTopPts.push([mx + modW / 2, oy + 28.4, oz + 28]);
    frontBotPts.push([mx + modW / 2, oy + 28.4, oz + 11]);

    const bx = mx - modGap - 4.5;
    const bw = modGap + 9;
    const bridgeZ = opts.explodePiBridge ? oz + 46 : oz + 38.2;
    drawSlab(
      page,
      cam,
      { x: bx, y: oy + 8, w: bw, d: 9, r: 0.8 },
      bridgeZ,
      3.8,
      opts.explodePiBridge || opts.focusAll ? "ink" : "ghost"
    );
    if (i === 0) {
      firstBridgePt = [bx + bw / 2, oy + 12.5, bridgeZ + 1.9];
    }
    if (opts.explodePiBridge) {
      drawMotionArrow3d(
        page,
        cam,
        [bx + bw / 2, oy + 12.5, bridgeZ + 9],
        [bx + bw / 2, oy + 12.5, oz + 39.2],
        { dashedTrail: [bx + bw / 2, oy + 12.5, oz + 38.2] }
      );
    }
  });

  const fallbackTop: Pt3 = [baseX + baseW - 5, oy + 27, oz + 26];
  const fallbackBot: Pt3 = [baseX + baseW - 5, oy + 27, oz + 12];

  return {
    basePower3d: [baseX + 11, oy + 21, oz - 0.5],
    psuOut3d,
    piBridge3d: firstBridgePt,
    moduleFrontTop3d: (idx: number) => frontTopPts[idx] ?? frontTopPts[0] ?? fallbackTop,
    moduleFrontBot3d: (idx: number) => frontBotPts[idx] ?? frontBotPts[0] ?? fallbackBot,
  };
}

// ---------------------------------------------------------------------------
// 4. Clean Monochrome Hero Assembly (Page 1 Center Figure — Zero Text Noise)
// ---------------------------------------------------------------------------

export function drawHeroAssembly3d(page: PdfPage, plan: WiringPlan, box: Box2d): void {
  if (plan.platform === "raspberry_pi") {
    const i2cMods = plan.modules.filter((m) =>
      ["mcp23017", "ads1115", "mcp4728"].includes(m.type)
    );
    const hasRelay = plan.counts.do > 0 || plan.counts.di > 0;
    const hasOw = plan.modules.some((m) => m.type === "onewire");

    const cam = fitIsoBounds(
      { x: [-6, 132], y: [-6, 86], z: [-3, 22] },
      box,
      { pad: 8, azimuth: 41, elevation: 30 }
    );

    drawSlab(page, cam, { x: -4, y: -4, w: 132, d: 88, r: 4 }, -2.2, 2.2, "base");

    const activePins: number[] = [];
    if (i2cMods.length > 0) activePins.push(1, 3, 5, 6);
    if (hasOw) activePins.push(7, 9, 17);
    if (plan.counts.do > 0) activePins.push(11, 13, 15);
    if (plan.counts.ao > 0) activePins.push(12, 33);

    const pi = drawRaspberryPi3d(page, cam, 4, 6, 0, { activeHeaderPins: activePins });

    i2cMods.slice(0, 3).forEach((_mod, idx) => {
      const brk = drawBreakoutBoard3d(page, cam, 82, 4 + idx * 25, 0, { w: 28, d: 20 });
      if (idx === 0) {
        drawWire3d(page, cam, [pi.pin3d(3), [pi.pin3d(3)[0], 2, 13], [80, 2, 13], brk.busPin3d(2)]);
        drawWire3d(
          page,
          cam,
          [pi.pin3d(5), [pi.pin3d(5)[0], 0, 14.5], [83, 0, 14.5], brk.busPin3d(3)],
          { variant: "dashed" }
        );
      } else {
        drawWire3d(page, cam, [
          [86, 4 + (idx - 1) * 25 + 3, 7.5],
          [78, 4 + (idx - 1) * 25 + 14, 11],
          [78, 4 + idx * 25 + 3, 11],
          brk.busPin3d(2),
        ]);
      }
    });

    if (hasRelay) {
      const rel = drawRelayBoard3d(page, cam, 6, 56, 0, {
        channels: Math.min(6, Math.max(4, plan.counts.do)),
      });
      drawWire3d(page, cam, [
        pi.pin3d(11),
        [pi.pin3d(11)[0], 1, 15],
        [0, 1, 15],
        [0, 58, 12],
        rel.inPin3d(1),
      ]);
    }

    if (hasOw) {
      drawCylinder(page, cam, 118, 68, 2.8, 1, 15, "focus", 16);
      drawWire3d(
        page,
        cam,
        [pi.pin3d(7), [pi.pin3d(7)[0], -2, 16], [122, -2, 16], [122, 68, 16], [118, 68, 16]],
        { variant: "double" }
      );
    }
    return;
  }

  // KUNBUS RevPi DIN-Rail Hero (monochrome, all modules in crisp focus)
  const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
  const spanX = 58 + ioCount * 17;
  const cam = fitIsoBounds(
    { x: [-10, spanX], y: [-2, 36], z: [-2, 48] },
    box,
    { pad: 10, azimuth: 39, elevation: 28 }
  );

  const stack = drawRevPiDinStack3d(page, cam, 0, 4, 2, {
    platform: plan.platform,
    modules: plan.modules,
    showPsu: true,
    focusAll: true,
  });

  drawWire3d(page, cam, [
    stack.psuOut3d,
    [stack.psuOut3d[0], 29, 43],
    [stack.basePower3d[0], 30, 43],
    [stack.basePower3d[0], 30, 1],
    stack.basePower3d,
  ]);
}

// ---------------------------------------------------------------------------
// 5. Wordless Step-by-Step 3D Scenes + Large 2D Circular Magnifiers
// ---------------------------------------------------------------------------

export type ManualSceneKind =
  | "pi_mount"
  | "pi_i2c"
  | "pi_onewire"
  | "pi_ai_shunt"
  | "pi_relay_do"
  | "pi_ao_010v"
  | "revpi_rail"
  | "revpi_power"
  | "revpi_dio"
  | "revpi_analog"
  | "revpi_pt100"
  | "final_verify";

export function drawStepIllustration(
  page: PdfPage,
  kind: ManualSceneKind,
  plan: WiringPlan,
  box: Box2d
): void {
  if (kind === "final_verify") {
    drawWordlessFinalVerifyStrip(page, box);
    return;
  }

  const stageBox: Box2d = {
    x: box.x,
    y: box.y,
    w: box.w * 0.67,
    h: box.h,
  };
  const magR = Math.min(60, box.h * 0.44);
  const magCx = box.x + box.w - magR - 10;
  const magCy = box.y + box.h * 0.5;

  switch (kind) {
    case "pi_mount": {
      const cam = fitIsoBounds({ x: [0, 72], y: [0, 68], z: [0, 22] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 4, 4, 0, {
        activeHeaderPins: [1, 2],
        pin1Square: true,
        unpluggedPower: true,
        mountCues: true,
      });
      drawMagnifier2d(page, {
        target: iso(pi.pin3d(1), cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomPiHeaderPin1,
      });
      break;
    }

    case "pi_i2c": {
      const i2cMods = plan.modules.filter((m) =>
        ["mcp23017", "ads1115", "mcp4728"].includes(m.type)
      );
      const cam = fitIsoBounds({ x: [0, 112], y: [-6, 54], z: [0, 19] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 2, 6, 0, {
        ghost: true,
        activeHeaderPins: [1, 3, 5, 6],
      });
      const count = Math.max(1, Math.min(2, i2cMods.length));
      let focusPt: Pt2 = iso(pi.pin3d(3), cam);
      for (let i = 0; i < count; i++) {
        const brk = drawBreakoutBoard3d(page, cam, 76, 4 + i * 26, 0, { w: 32, d: 21 });
        if (i === 0) {
          drawWire3d(page, cam, [pi.pin3d(1), [pi.pin3d(1)[0], 1, 13], [74, 1, 13], brk.busPin3d(0)]);
          drawWire3d(
            page,
            cam,
            [pi.pin3d(6), [pi.pin3d(6)[0], -1, 14], [77, -1, 14], brk.busPin3d(1)],
            { variant: "dashed" }
          );
          drawWire3d(page, cam, [pi.pin3d(3), [pi.pin3d(3)[0], -3, 15], [80, -3, 15], brk.busPin3d(2)]);
          drawWire3d(
            page,
            cam,
            [pi.pin3d(5), [pi.pin3d(5)[0], -5, 16], [83, -5, 16], brk.busPin3d(3)],
            { variant: "dashed" }
          );
          focusPt = iso(brk.busPin3d(4), cam);
        } else {
          drawWire3d(page, cam, [[82, 9, 8], [72, 18, 12], [72, 32, 12], brk.busPin3d(2)]);
        }
      }
      drawMagnifier2d(page, {
        target: focusPt,
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: (p, x, y, r) => drawZoomPiI2cAddr(p, x, y, r, i2cMods),
      });
      break;
    }

    case "pi_onewire": {
      const cam = fitIsoBounds({ x: [0, 108], y: [-5, 52], z: [0, 24] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 2, 6, 0, {
        ghost: true,
        activeHeaderPins: [7, 9, 17],
      });
      drawScrewTerminalBlock3d(page, cam, {
        x: 74,
        y: 10,
        z: 0,
        poles: 3,
        along: "x",
        pitch: 5,
        depth: 7,
        height: 6.5,
        tone: "focus",
        activePoles: new Set([0, 1, 2]),
      });
      drawScrewdriverCue3d(page, cam, [82, 13.5, 7]);
      drawSlab(page, cam, { x: 76, y: 3, w: 8, d: 4.5, r: 1.8 }, 5.5, 3.2, "focus");

      drawWire3d(page, cam, [pi.pin3d(17), [pi.pin3d(17)[0], 0, 14], [77, 0, 14], [77, 13.5, 6.6]]);
      drawWire3d(
        page,
        cam,
        [pi.pin3d(7), [pi.pin3d(7)[0], -2, 15.2], [82, -2, 15.2], [82, 13.5, 6.6]],
        { variant: "dashed" }
      );
      drawWire3d(page, cam, [pi.pin3d(9), [pi.pin3d(9)[0], -4, 16.4], [87, -4, 16.4], [87, 13.5, 6.6]]);

      drawCylinder(page, cam, 98, 39, 3.2, 0, 18, "focus", 18);
      drawCylinder(page, cam, 98, 39, 3.9, 18, 4, "ink", 16);
      drawWire3d(
        page,
        cam,
        [
          [82, 17, 4],
          [82, 32, 4],
          [98, 39, 22],
        ],
        { variant: "double" }
      );

      drawMagnifier2d(page, {
        target: iso([80, 7, 7], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomOneWirePullup,
      });
      break;
    }

    case "pi_ai_shunt": {
      const cam = fitIsoBounds({ x: [2, 100], y: [2, 52], z: [0, 24] }, stageBox, { pad: 6 });
      drawSlab(page, cam, { x: 4, y: 6, w: 22, d: 18, r: 1.5 }, 0, 18, "ghost");
      const adc = drawBreakoutBoard3d(page, cam, 36, 10, 0, { w: 32, d: 22 });
      drawScrewdriverCue3d(page, cam, adc.term3d(0));
      drawSlab(page, cam, { x: 39, y: 34, w: 10, d: 4.5, r: 1.8 }, 2, 3.5, "focus");
      drawCylinder(page, cam, 88, 32, 4.2, 0, 9, "shade", 16);
      drawCylinder(page, cam, 88, 32, 7.5, 9, 11, "focus", 18);

      drawWire3d(page, cam, [
        [18, 22, 18],
        [18, 4, 21],
        [88, 4, 21],
        [88, 27, 20],
      ]);
      drawWire3d(page, cam, [[88, 37, 20], [88, 48, 12], [41, 48, 9], adc.term3d(0)]);
      drawWire3d(
        page,
        cam,
        [[11, 22, 18], [11, 42, 8], [52, 42, 8], adc.term3d(3)],
        { variant: "dashed" }
      );

      drawMagnifier2d(page, {
        target: iso([44, 34, 4], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoom420mAShunt,
      });
      break;
    }

    case "pi_relay_do": {
      const cam = fitIsoBounds({ x: [0, 114], y: [0, 60], z: [0, 22] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 2, 4, 0, {
        ghost: true,
        activeHeaderPins: [11, 13, 15, 4, 6],
      });
      const rel = drawRelayBoard3d(page, cam, 48, 30, 0, { channels: 4 });
      drawScrewdriverCue3d(page, cam, rel.contact3d(1));
      drawCylinder(page, cam, 102, 44, 7.5, 2, 13, "focus", 18);
      drawCylinder(page, cam, 102, 44, 2.5, 15, 4, "ink", 12);

      drawWire3d(page, cam, [pi.pin3d(11), [pi.pin3d(11)[0], 1, 14], [52, 1, 14], rel.inPin3d(1)]);
      drawWire3d(
        page,
        cam,
        [rel.contact3d(1), [56, 58, 7], [102, 58, 7], [102, 50, 12]],
        { variant: "double" }
      );

      drawMagnifier2d(page, {
        target: iso(rel.contact3d(1), cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRelayContact,
      });
      break;
    }

    case "pi_ao_010v": {
      const cam = fitIsoBounds({ x: [0, 108], y: [0, 54], z: [0, 21] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 2, 6, 0, {
        ghost: true,
        activeHeaderPins: [12, 33, 6],
      });
      const dac = drawBreakoutBoard3d(page, cam, 72, 10, 0, { w: 28, d: 19 });
      drawScrewdriverCue3d(page, cam, dac.term3d(0));
      drawCylinder(page, cam, 94, 42, 7.2, 1, 13, "focus", 18);

      drawWire3d(page, cam, [pi.pin3d(12), [pi.pin3d(12)[0], 1, 14], [76, 1, 14], dac.busPin3d(1)]);
      drawWire3d(page, cam, [dac.term3d(0), [78, 35, 7], [94, 35, 12]]);

      drawMagnifier2d(page, {
        target: iso(dac.term3d(0), cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoom010V,
      });
      break;
    }

    case "revpi_rail": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const spanX = 38 + ioCount * 17;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [-2, 34], z: [-2, 62] },
        stageBox,
        { pad: 8, azimuth: 39, elevation: 28 }
      );
      const stack = drawRevPiDinStack3d(page, cam, 0, 4, 2, {
        platform: plan.platform,
        modules: plan.modules,
        focusBase: true,
        explodePiBridge: true,
      });
      drawMagnifier2d(page, {
        target: iso(stack.piBridge3d, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: (p, x, y, r) => drawZoomRevPiBridge(p, x, y, r, plan),
      });
      break;
    }

    case "revpi_power": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const spanX = 62 + ioCount * 17;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [-2, 36], z: [-3, 48] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const stack = drawRevPiDinStack3d(page, cam, 0, 4, 2, {
        platform: plan.platform,
        modules: plan.modules,
        showPsu: true,
        focusPsu: true,
        focusBase: true,
      });
      drawScrewdriverCue3d(page, cam, stack.psuOut3d);
      drawWire3d(page, cam, [
        stack.psuOut3d,
        [stack.psuOut3d[0], 31, 42],
        [stack.basePower3d[0] - 2, 31, 42],
        [stack.basePower3d[0] - 2, 31, 0],
        stack.basePower3d,
      ]);
      drawWire3d(
        page,
        cam,
        [
          [stack.psuOut3d[0] + 4.2, stack.psuOut3d[1], stack.psuOut3d[2]],
          [stack.psuOut3d[0] + 4.2, 33, 40],
          [stack.basePower3d[0] + 2, 33, 40],
          [stack.basePower3d[0] + 2, 33, 0],
          [stack.basePower3d[0] + 2, stack.basePower3d[1], stack.basePower3d[2]],
        ],
        { variant: "dashed" }
      );
      drawMagnifier2d(page, {
        target: iso(stack.basePower3d, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRevPiPowerX4,
      });
      break;
    }

    case "revpi_dio": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const spanX = 46 + ioCount * 17;
      const cam = fitIsoBounds(
        { x: [-10, spanX + 22], y: [-2, 50], z: [-2, 44] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const focusTypes = new Set<PlanModuleType>([
        "revpi_dio",
        "revpi_do",
        "revpi_di",
        "revpi_mio",
      ]);
      const stack = drawRevPiDinStack3d(page, cam, 0, 2, 2, {
        platform: plan.platform,
        modules: plan.modules,
        focusModuleTypes: focusTypes,
      });
      const dioIdx = Math.max(
        0,
        plan.modules
          .filter((m) => m.type.startsWith("revpi_"))
          .findIndex((m) => focusTypes.has(m.type))
      );
      const rx = spanX - 4;
      drawSlab(page, cam, { x: rx, y: 18, w: 8, d: 18, r: 0.8 }, 2, 24, "focus", {
        shadow: true,
      });
      drawCylinder(page, cam, rx + 14, 38, 6.5, 2, 14, "focus", 16);

      const outPt = stack.moduleFrontBot3d(dioIdx);
      drawWire3d(page, cam, [outPt, [outPt[0], 40, 13], [rx + 4, 40, 26], [rx + 4, 28, 26]]);
      drawWire3d(
        page,
        cam,
        [[rx + 4, 36, 14], [rx + 14, 46, 14], [rx + 14, 41, 16]],
        { variant: "double" }
      );

      drawMagnifier2d(page, {
        target: iso([rx + 4, 27, 22], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRevPiRelay,
      });
      break;
    }

    case "revpi_analog": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const spanX = 42 + ioCount * 17;
      const cam = fitIsoBounds(
        { x: [-10, spanX + 20], y: [-2, 48], z: [-2, 44] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const focusTypes = new Set<PlanModuleType>(["revpi_aio", "revpi_mio"]);
      const stack = drawRevPiDinStack3d(page, cam, 0, 2, 2, {
        platform: plan.platform,
        modules: plan.modules,
        focusModuleTypes: focusTypes,
      });
      const aioIdx = Math.max(
        0,
        plan.modules
          .filter((m) => m.type.startsWith("revpi_"))
          .findIndex((m) => focusTypes.has(m.type))
      );
      const sx = spanX + 2;
      drawCylinder(page, cam, sx, 36, 4.2, 2, 8, "shade", 14);
      drawCylinder(page, cam, sx, 36, 7.2, 10, 11, "focus", 18);

      const aiPt = stack.moduleFrontTop3d(aioIdx);
      drawWire3d(page, cam, [aiPt, [aiPt[0], 42, 30], [sx, 42, 21]]);

      drawMagnifier2d(page, {
        target: iso(aiPt, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRevPiAnalog,
      });
      break;
    }

    case "revpi_pt100": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const spanX = 42 + ioCount * 17;
      const cam = fitIsoBounds(
        { x: [-10, spanX + 18], y: [-2, 48], z: [-2, 44] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const focusTypes = new Set<PlanModuleType>(["revpi_aio"]);
      const stack = drawRevPiDinStack3d(page, cam, 0, 2, 2, {
        platform: plan.platform,
        modules: plan.modules,
        focusModuleTypes: focusTypes,
      });
      const aioIdx = Math.max(
        0,
        plan.modules
          .filter((m) => m.type.startsWith("revpi_"))
          .findIndex((m) => m.type === "revpi_aio")
      );
      const px = spanX + 2;
      drawCylinder(page, cam, px, 38, 3.0, 2, 18, "focus", 16);
      drawCylinder(page, cam, px, 38, 3.8, 20, 4, "ink", 14);
      const rtdPt = stack.moduleFrontBot3d(aioIdx);
      drawWire3d(page, cam, [rtdPt, [rtdPt[0], 42, 13], [px, 38, 24]], { variant: "double" });

      drawMagnifier2d(page, {
        target: iso(rtdPt, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRevPiPt100,
      });
      break;
    }
  }
}

/**
 * Final step: 3-panel wordless IKEA verification sequence:
 *   (A) Tug wire / tighten screw + multimeter check (✓)
 *   (B) Plug in power (ON)
 *   (C) Laptop / Bioversee switch ON (✓)
 */
function drawWordlessFinalVerifyStrip(page: PdfPage, box: Box2d): void {
  const gap = 22;
  const panelW = (box.w - gap * 2 - 20) / 3;
  const panelH = Math.min(165, box.h - 24);
  const py = box.y + (box.h - panelH) / 2;

  for (let i = 0; i < 3; i++) {
    const px = box.x + 10 + i * (panelW + gap);
    page.roundRect(px, py, panelW, panelH, 8, {
      fill: "#FFFFFF",
      stroke: "#D2D2D7",
      lineWidth: 0.9,
    });
    const cx = px + panelW / 2;
    const cy = py + panelH / 2 + 4;

    if (i === 0) {
      // 1. Screw terminal + screwdriver + multimeter check
      const cam = fitIsoBounds(
        { x: [0, 36], y: [0, 28], z: [0, 22] },
        { x: px + 10, y: py + 24, w: panelW - 20, h: panelH - 36 },
        { pad: 4 }
      );
      drawScrewTerminalBlock3d(page, cam, {
        x: 6,
        y: 8,
        z: 0,
        poles: 3,
        along: "x",
        pitch: 6,
        depth: 8,
        height: 8,
        tone: "focus",
        activePoles: new Set([1]),
      });
      drawScrewdriverCue3d(page, cam, [15, 12, 8.5]);
      drawWire3d(page, cam, [
        [15, 16, 4],
        [15, 27, 4],
      ]);
      drawVerdictBadge(page, px + panelW - 16, py + 16, true);
    } else if (i === 1) {
      // 2. Plug power IN with bold insertion arrow
      page.rect(cx + 12, cy - 18, 16, 36, {
        fill: "#F4F4F6",
        stroke: "#1D1D1F",
        lineWidth: 1.0,
      });
      page.roundRect(cx - 24, cy - 12, 22, 24, 3.5, {
        fill: "#FFFFFF",
        stroke: "#1D1D1F",
        lineWidth: 1.15,
      });
      page.line(cx - 2, cy - 5, cx + 5, cy - 5, { stroke: "#1D1D1F", lineWidth: 1.6 });
      page.line(cx - 2, cy + 5, cx + 5, cy + 5, { stroke: "#1D1D1F", lineWidth: 1.6 });
      page.line(cx - 42, cy, cx - 24, cy, { stroke: "#1D1D1F", lineWidth: 2.0 });
      // Bold right arrow into socket
      page.line(cx - 18, cy - 22, cx + 4, cy - 22, { stroke: "#1D1D1F", lineWidth: 1.8 });
      page.polygon(
        [
          [cx + 9, cy - 22],
          [cx + 3, cy - 25.5],
          [cx + 3, cy - 18.5],
        ],
        { fill: "#1D1D1F" }
      );
    } else {
      // 3. Laptop with Bioversee controller toggle switched ON (✓)
      const cam = fitIsoBounds(
        { x: [0, 46], y: [0, 36], z: [0, 28] },
        { x: px + 8, y: py + 20, w: panelW - 16, h: panelH - 30 },
        { pad: 4 }
      );
      // Laptop screen with simple isometric toggle pill + signal line (0 words!)
      drawSlab(page, cam, { x: 4, y: 8, w: 38, d: 24, r: 2 }, 0, 2.5, "focus", { shadow: true });
      drawSlab(page, cam, { x: 4, y: 5, w: 38, d: 3, r: 1.2 }, 2.5, 22, "ink");
      drawSlab(page, cam, { x: 6.5, y: 8.1, w: 33, d: 0.5, r: 0.3 }, 5, 17, "part");
      // Minimal waveform + ON toggle dot on the isometric screen plane (y = 8.7)
      const sPts: Pt3[] = [
        [10, 8.7, 11],
        [16, 8.7, 15],
        [21, 8.7, 12],
        [27, 8.7, 17],
        [34, 8.7, 16],
      ];
      page.polyline(
        sPts.map((p) => iso(p, cam)),
        { stroke: "#1D1D1F", lineWidth: 1.1 }
      );
      const togPt = iso([33, 8.7, 19], cam);
      page.circle(togPt[0], togPt[1], 2.2, { fill: "#1D1D1F" });
      drawVerdictBadge(page, px + panelW - 16, py + 16, true);
    }

    if (i < 2) {
      const ax = px + panelW + gap / 2;
      const ay = py + panelH / 2;
      page.line(ax - 5, ay, ax + 3, ay, { stroke: "#1D1D1F", lineWidth: 1.4 });
      page.polygon(
        [
          [ax + 6.5, ay],
          [ax + 1.5, ay - 3],
          [ax + 1.5, ay + 3],
        ],
        { fill: "#1D1D1F" }
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 6. Clipped Monochrome 2D Magnifier Close-Ups (Pin Numbers & Symbols Only!)
// ---------------------------------------------------------------------------

function drawZoomPiHeaderPin1(page: PdfPage, cx: number, cy: number, r: number): void {
  const bw = r * 1.54;
  const bh = r * 1.06;
  const bx = cx - bw / 2;
  const by = cy - bh / 2;

  page.roundRect(bx, by, bw, bh, 5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  const shroudY = cy - 11;
  const shroudH = 22;
  page.rect(bx + 6, shroudY, bw - 12, shroudH, {
    fill: "#1D1D1F",
  });

  const cols = 5;
  const pitch = (bw - 18) / cols;
  const yEven = shroudY + 5.8;
  const yOdd = shroudY + shroudH - 5.8;
  const evenNames = ["5V", "5V", "GND", "TX", "RX"];
  const oddNames = ["3V3", "SDA", "SCL", "1W", "GND"];

  for (let c = 0; c < cols; c++) {
    const px = bx + 9 + (c + 0.5) * pitch;
    const pEven = c * 2 + 2;
    const pOdd = c * 2 + 1;

    page.text(`${pEven}`, px, shroudY - 8.5, {
      size: 5.8,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
    page.text(evenNames[c]!, px, shroudY - 2.2, {
      size: 4.5,
      font: "mono",
      color: "#6E6E73",
      align: "center",
    });
    page.circle(px, yEven, 2.9, { fill: "#FFFFFF" });

    if (pOdd === 1) {
      page.rect(px - 3.8, yOdd - 3.8, 7.6, 7.6, { fill: "#FFFFFF" });
      page.circle(px, yOdd, 1.5, { fill: "#1D1D1F" });
    } else {
      page.circle(px, yOdd, 2.9, { fill: "#FFFFFF" });
    }

    page.text(oddNames[c]!, px, shroudY + shroudH + 6.5, {
      size: 4.5,
      font: "mono",
      color: pOdd === 1 ? "#1D1D1F" : "#6E6E73",
      align: "center",
    });
    page.text(`${pOdd}`, px, shroudY + shroudH + 13.5, {
      size: 6.2,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
  }
}

function drawZoomPiI2cAddr(
  page: PdfPage,
  cx: number,
  cy: number,
  r: number,
  i2cMods: readonly PlanModule[]
): void {
  const left = cx - r * 0.72;
  const top = cy - r * 0.7;
  const rails: [string, string, boolean][] = [
    ["1", "3V3", false],
    ["6", "GND", true],
    ["3", "SDA", false],
    ["5", "SCL", true],
  ];
  rails.forEach(([pin, name, dashed], i) => {
    const y = top + 9 + i * 8.2;
    page.circle(left + 7, y, 4.4, { fill: "#1D1D1F" });
    page.text(pin, left + 7, y + 2, {
      size: 5.4,
      font: "bold",
      color: "#FFFFFF",
      align: "center",
    });
    page.line(left + 14, y, cx + r * 0.34, y, {
      stroke: "#1D1D1F",
      lineWidth: 1.25,
      dash: dashed ? [2.8, 2] : undefined,
    });
    page.circle(cx + r * 0.34, y, 1.8, { fill: "#1D1D1F" });
    page.text(name, cx + r * 0.4, y + 2, { size: 5.8, font: "mono", color: "#1D1D1F" });
  });

  const boxY = cy + 3;
  page.roundRect(cx - r * 0.74, boxY, r * 1.48, r * 0.56, 4, {
    fill: "#F7F7F9",
    stroke: "#1D1D1F",
    lineWidth: 0.75,
  });
  const addrTargets = ["GND", "VDD", "SDA", "SCL"];
  i2cMods.slice(0, 3).forEach((m, idx) => {
    const num = Number(m.key.split("#")[1] ?? 1);
    const strap =
      m.type === "ads1115"
        ? `ADDR→${addrTargets[(num - 1) % 4]!}`
        : m.type === "mcp23017"
          ? `A2..0=${((num - 1) & 7).toString(2).padStart(3, "0")}`
          : `${m.address ?? "0x60"}`;
    page.text(`${m.address ?? ""} · ${strap}`, cx, boxY + 9.5 + idx * 8.5, {
      size: 5.5,
      font: "mono",
      color: "#1D1D1F",
      align: "center",
    });
  });
}

function drawZoomOneWirePullup(page: PdfPage, cx: number, cy: number, r: number): void {
  const xL = cx - r * 0.72;
  const xWire = xL + 34;
  const xR = cx + r * 0.66;
  const y3v = cy - 23;
  const yDq = cy - 3;
  const yGnd = cy + 16;

  page.line(xWire, y3v, xR, y3v, { stroke: "#1D1D1F", lineWidth: 1.4 });
  page.line(xWire, yDq, xR, yDq, { stroke: "#1D1D1F", lineWidth: 1.4, dash: [3, 2] });
  page.line(xWire, yGnd, xR, yGnd, { stroke: "#1D1D1F", lineWidth: 1.4 });

  page.text("17 · 3V3", xWire - 4, y3v + 2, {
    size: 5.3,
    font: "mono",
    color: "#1D1D1F",
    align: "right",
  });
  page.text("7 · GPIO4", xWire - 4, yDq + 2, {
    size: 5.3,
    font: "mono",
    color: "#1D1D1F",
    align: "right",
  });
  page.text("9 · GND", xWire - 4, yGnd + 2, {
    size: 5.3,
    font: "mono",
    color: "#1D1D1F",
    align: "right",
  });

  // 4.7 kOhm resistor between 3V3 and GPIO4 (cleanly separated from right probe drop)
  const rx = cx - 5;
  page.line(rx, y3v, rx, yDq, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.circle(rx, y3v, 2.0, { fill: "#1D1D1F" });
  page.circle(rx, yDq, 2.0, { fill: "#1D1D1F" });
  page.roundRect(rx - 4.0, y3v + 4, 8.0, 12, 2.2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.text("4.7 kΩ", rx + 5.8, y3v + 12, { size: 5.7, font: "bold", color: "#1D1D1F" });

  // Probe drop
  const px = cx + 31;
  page.line(px - 3.5, y3v, px - 3.5, cy + 24, { stroke: "#1D1D1F", lineWidth: 1.0 });
  page.line(px, yDq, px, cy + 24, { stroke: "#1D1D1F", lineWidth: 1.0, dash: [2, 1.5] });
  page.line(px + 3.5, yGnd, px + 3.5, cy + 24, { stroke: "#1D1D1F", lineWidth: 1.0 });
  page.roundRect(px - 6, cy + 23, 12, 9, 2, {
    fill: "#F4F4F6",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
}

function drawZoom420mAShunt(page: PdfPage, cx: number, cy: number, r: number): void {
  const adcX = cx + 12;
  const yAx = cy - 13;
  const yGnd = cy + 15;

  page.roundRect(adcX, cy - 27, r * 0.64, 54, 4, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  page.text("ADS1115", adcX + 4, cy - 18, { size: 5.4, font: "bold", color: "#1D1D1F" });
  page.circle(adcX + 6, yAx, 2.5, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.85 });
  page.text("Ax", adcX + 11, yAx + 2, { size: 6.0, font: "mono", color: "#1D1D1F" });
  page.circle(adcX + 6, yGnd, 2.5, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.85 });
  page.text("GND", adcX + 11, yGnd + 2, { size: 6.0, font: "mono", color: "#1D1D1F" });

  // 150 Ohm shunt across Ax..GND
  const sx = cx - 2;
  page.line(sx, yAx, adcX + 6, yAx, { stroke: "#1D1D1F", lineWidth: 1.3 });
  page.line(sx, yGnd, adcX + 6, yGnd, { stroke: "#1D1D1F", lineWidth: 1.3 });
  page.line(sx, yAx, sx, yGnd, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.circle(sx, yAx, 1.9, { fill: "#1D1D1F" });
  page.circle(sx, yGnd, 1.9, { fill: "#1D1D1F" });
  page.roundRect(sx - 4.6, cy - 7, 9.2, 16, 2.4, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("150 Ω", sx - 26, cy + 3, { size: 6.2, font: "bold", color: "#1D1D1F" });

  const lx = cx - r * 0.72;
  page.text("+24V", lx, cy - 20, { size: 5.6, font: "mono", color: "#1D1D1F" });
  page.polyline(
    [
      [lx + 20, cy - 22],
      [cx - 19, cy - 22],
      [cx - 19, cy - 19],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.2 }
  );
  page.circle(cx - 19, cy - 13, 6.4, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.text("mA", cx - 19, cy - 11, {
    size: 5.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(cx - 12.6, cy - 13, sx, cy - 13, { stroke: "#1D1D1F", lineWidth: 1.3 });
  page.text("0V", lx + 6, yGnd + 2, { size: 5.6, font: "mono", color: "#1D1D1F" });
  page.line(lx + 18, yGnd, sx, yGnd, { stroke: "#1D1D1F", lineWidth: 1.2, dash: [2.8, 2] });
}

function drawZoomRelayContact(page: PdfPage, cx: number, cy: number, r: number): void {
  const bw = r * 1.32;
  const bx = cx - bw / 2;
  const by = cy - 27;
  page.roundRect(bx, by, bw, 21, 3, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  const labels = ["NC", "COM", "NO"];
  const xs = [bx + bw * 0.18, bx + bw * 0.5, bx + bw * 0.82];
  xs.forEach((x, i) => {
    page.circle(x, by + 7.5, 3.3, {
      fill: i === 0 ? "#F4F4F6" : "#FFFFFF",
      stroke: "#1D1D1F",
      lineWidth: 0.85,
    });
    page.line(x - 2, by + 6.5, x + 2, by + 8.5, { stroke: "#1D1D1F", lineWidth: 0.7 });
    page.text(labels[i]!, x, by + 18, {
      size: 5.8,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
  });

  page.polyline(
    [
      [cx - r * 0.68, cy + 12],
      [xs[1]!, cy + 12],
      [xs[1]!, by + 21],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.35 }
  );
  page.text("+24V", cx - r * 0.68, cy + 9, { size: 5.6, font: "mono", color: "#1D1D1F" });

  page.polyline(
    [
      [xs[2]!, by + 21],
      [xs[2]!, cy + 19],
      [cx + 7, cy + 19],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.35 }
  );
  page.circle(cx - 1, cy + 21, 7.6, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  page.text("M", cx - 1, cy + 23.5, {
    size: 6.8,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(cx - 8.6, cy + 21, cx - r * 0.68, cy + 21, {
    stroke: "#1D1D1F",
    lineWidth: 1.25,
    dash: [2.8, 2],
  });
  page.text("0V", cx - r * 0.68, cy + 28, { size: 5.5, font: "mono", color: "#1D1D1F" });
}

function drawZoom010V(page: PdfPage, cx: number, cy: number, r: number): void {
  const bw = 26;
  const lx = cx - r * 0.76;
  const rx = cx + r * 0.76 - bw;
  page.roundRect(lx, cy - 18, bw, 36, 3, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("OUT", lx + bw / 2, cy - 6, {
    size: 5.6,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.roundRect(rx, cy - 18, bw, 36, 3, {
    fill: "#F7F7F9",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.circle(rx + bw / 2, cy + 3, 6.8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  page.text("M", rx + bw / 2, cy + 5.4, {
    size: 6.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });

  page.line(lx + bw, cy - 1, rx, cy - 1, { stroke: "#1D1D1F", lineWidth: 1.4 });
  page.text("0–10V+", cx, cy - 4, {
    size: 5.4,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(lx + bw, cy + 12, rx, cy + 12, {
    stroke: "#1D1D1F",
    lineWidth: 1.3,
    dash: [2.8, 2],
  });
  page.text("GND", cx, cy + 19.5, {
    size: 5.4,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
}

function drawZoomRevPiBridge(
  page: PdfPage,
  cx: number,
  cy: number,
  r: number,
  plan: WiringPlan
): void {
  const mods = [
    "BASE",
    ...plan.modules
      .filter((m) => m.type.startsWith("revpi_"))
      .slice(0, 3)
      .map((m) => m.type.replace("revpi_", "").toUpperCase()),
  ];
  const slotW = Math.min(23, (r * 1.52) / mods.length);
  const startX = cx - (mods.length * slotW) / 2;

  page.rect(cx - r * 0.78, cy + 2, r * 1.56, 8, {
    fill: "#ECECEF",
    stroke: "#1D1D1F",
    lineWidth: 0.7,
  });

  mods.forEach((name, idx) => {
    const x = startX + idx * slotW;
    page.roundRect(x + 1, cy - 14, slotW - 2, 36, 2, {
      fill: "#FFFFFF",
      stroke: "#1D1D1F",
      lineWidth: 0.95,
    });
    page.text(name, x + slotW / 2, cy + 7, {
      size: 5.2,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
    if (idx > 0) {
      page.roundRect(x - 4.5, cy - 23, 9, 7, 1.5, { fill: "#1D1D1F" });
      page.line(x, cy - 33, x, cy - 25, { stroke: "#1D1D1F", lineWidth: 1.4 });
      page.polygon(
        [
          [x, cy - 23.5],
          [x - 2.3, cy - 27.5],
          [x + 2.3, cy - 27.5],
        ],
        { fill: "#1D1D1F" }
      );
    }
  });
}

function drawZoomRevPiPowerX4(page: PdfPage, cx: number, cy: number, r: number): void {
  const bw = r * 1.44;
  const bx = cx - bw / 2;
  const by = cy - 24;
  const pw = bw / 4;

  page.roundRect(bx, by, bw, 23, 3, { fill: "#1D1D1F" });
  const names = ["+24V", "0V", "—", "FE"];
  names.forEach((n, i) => {
    const px = bx + (i + 0.5) * pw;
    page.circle(px, by + 8, 3.4, { fill: "#FFFFFF" });
    page.text(n, px, by + 19, {
      size: 5.5,
      font: "bold",
      color: "#FFFFFF",
      align: "center",
    });
    if (i !== 2) {
      page.line(px, by + 23, px, cy + 19, {
        stroke: "#1D1D1F",
        lineWidth: 1.4,
        dash: i === 1 ? [2.8, 2] : undefined,
      });
    }
  });
  // Earth ground symbol under FE (pole 3)
  const feX = bx + 3.5 * pw;
  page.line(feX - 5.5, cy + 19, feX + 5.5, cy + 19, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.line(feX - 3.5, cy + 21.8, feX + 3.5, cy + 21.8, { stroke: "#1D1D1F", lineWidth: 1.0 });
  page.line(feX - 1.6, cy + 24.5, feX + 1.6, cy + 24.5, { stroke: "#1D1D1F", lineWidth: 1.0 });
}

function drawZoomRevPiRelay(page: PdfPage, cx: number, cy: number, r: number): void {
  const lx = cx - r * 0.72;
  page.roundRect(lx, cy - 21, 27, 42, 2.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("DIO", lx + 13.5, cy - 10, {
    size: 5.6,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("O_n", lx + 13.5, cy + 2, {
    size: 5.8,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("0V", lx + 13.5, cy + 14, {
    size: 5.4,
    font: "mono",
    color: "#6E6E73",
    align: "center",
  });

  page.roundRect(cx - 8, cy - 21, 23, 42, 2.5, {
    fill: "#F7F7F9",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.line(lx + 27, cy, cx - 8, cy, { stroke: "#1D1D1F", lineWidth: 1.35 });
  page.line(lx + 27, cy + 12, cx - 8, cy + 12, {
    stroke: "#1D1D1F",
    lineWidth: 1.2,
    dash: [2.8, 2],
  });
  page.text("11/14", cx + 3.5, cy - 9, {
    size: 5.2,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("A1/A2", cx + 3.5, cy + 4, {
    size: 5.2,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });

  const mx = cx + 29;
  page.line(cx + 15, cy - 11, mx, cy - 11, { stroke: "#1D1D1F", lineWidth: 1.35 });
  page.circle(mx, cy + 4, 7.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("M", mx, cy + 6.5, {
    size: 6.5,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(mx, cy - 11, mx, cy - 3.5, { stroke: "#1D1D1F", lineWidth: 1.35 });
}

function drawZoomRevPiAnalog(page: PdfPage, cx: number, cy: number, r: number): void {
  const rx = cx + 4;
  page.roundRect(rx, cy - 25, r * 0.68, 50, 3, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("AIO", rx + 17, cy - 15, {
    size: 5.6,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("AI+", rx + 17, cy - 4, {
    size: 5.8,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("AI-", rx + 17, cy + 8, {
    size: 5.8,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("AO+", rx + 17, cy + 19, {
    size: 5.8,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });

  const sx = cx - 21;
  page.text("+24V", sx - 12, cy - 16, { size: 5.4, font: "mono", color: "#1D1D1F" });
  page.line(sx + 6, cy - 18, sx + 6, cy - 11, { stroke: "#1D1D1F", lineWidth: 1.3 });
  page.circle(sx + 6, cy - 4, 6.8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.text("mA", sx + 6, cy - 2, {
    size: 5.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(sx + 12.8, cy - 4, rx, cy - 4, { stroke: "#1D1D1F", lineWidth: 1.35 });
  page.text("0V", sx - 8, cy + 10, { size: 5.4, font: "mono", color: "#1D1D1F" });
  page.line(sx + 4, cy + 8, rx, cy + 8, {
    stroke: "#1D1D1F",
    lineWidth: 1.25,
    dash: [2.8, 2],
  });
}

function drawZoomRevPiPt100(page: PdfPage, cx: number, cy: number, r: number): void {
  const rx = cx + 8;
  page.roundRect(rx, cy - 23, r * 0.64, 46, 3, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  const ys = [cy - 13, cy, cy + 13];
  const tNames = ["RTD+", "SENSE", "RTD-"];
  ys.forEach((y, i) => {
    page.circle(rx + 6, y, 2.2, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.8 });
    page.text(tNames[i]!, rx + 11, y + 2, { size: 5.2, font: "mono", color: "#1D1D1F" });
  });

  const px = cx - 25;
  page.roundRect(px - 6.5, cy - 11, 13, 22, 3, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("Pt", px, cy + 2, {
    size: 6.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });

  page.polyline(
    [
      [px, cy - 11],
      [px, ys[0]!],
      [rx + 6, ys[0]!],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.3 }
  );
  page.polyline(
    [
      [px, cy - 7],
      [px + 10, ys[1]!],
      [rx + 6, ys[1]!],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.1, dash: [2.5, 1.8] }
  );
  page.polyline(
    [
      [px, cy + 11],
      [px, ys[2]!],
      [rx + 6, ys[2]!],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.3 }
  );
}
