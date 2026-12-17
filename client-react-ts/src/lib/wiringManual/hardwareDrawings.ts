/**
 * Datasheet-accurate, monochrome IKEA-style 3D isometric hardware models and
 * 2D pinout blueprints, built to real mechanical dimensions and matching
 * `src/lib/boardPinouts.json` + `BoardDrawings.tsx` pin-for-pin:
 *
 *   - Raspberry Pi 4 Model B: official 85 × 56 mm mechanical layout, 58 × 49 mm
 *     M2.5 hex standoffs, 2×20 J8 GPIO + 2×2 PoE header, RF shield can, BCM2711
 *     SoC, LPDDR4, VL805, 45°-rotated Ethernet PHY, DSI/CSI ZIF ribbon latches,
 *     top-right Gigabit RJ45 + dual USB 3.0 + dual USB 2.0 stacks, and bottom
 *     USB-C (11.2 mm), Micro-HDMI0 (26.0 mm), Micro-HDMI1 (39.5 mm), 3.5 mm TRRS (53.5 mm).
 *   - ADS1115 & MCP4728: real 25.4 × 17.8 mm 1×10-pin I²C breakouts (MSOP-10 IC,
 *     2 mounting holes, exact 10 pads VDD..A3 / VCC..VD — no fake screw blocks).
 *   - MCP23017: real notched 28-pin DIP-28 IC (2×14 gull-wing legs) on carrier board.
 *   - 8-Channel Relay Board: real 138 × 56 mm Songle SRD module (8 relay cubes,
 *     8×3 NC/COM/NO screw cages, 8 PC817 optocouplers, 1×10 IN header + JD-VCC jumper).
 *   - PWM-to-0–10 V Converter: 33 × 33 mm LM358 module with Bourns multi-turn trimmer pot.
 *   - KUNBUS Revolution Pi (Connect 45 mm, Core 22.5 mm, Compact 160.6 mm, and
 *     DIO / DI / DO / AIO / MIO 22.5 mm): true DIN EN 43880 3-tier stepped
 *     polycarbonate housings on profiled TH35 top-hat DIN rail, recessed top X2
 *     & bottom X4 4-pole Combicon plugs, top PiBridge U-connectors, status LEDs,
 *     and single vertical 28-pin (2×14) spring-clamp front I/O connectors.
 *   - Mean Well HDR-30-24 (35 mm stepped DIN PSU: upper +V/+V/-V/-V, lower L/N)
 *     and Phoenix Contact PLC-RSC-24DC/21 (6.2 mm ultra-slim stepped DIN relay slices).
 */
import type { PlanModule, PlanModuleType, PlanPlatform, WiringPlan } from "../plcWiringPlan";
import {
  circleRing,
  drawCylinder,
  drawHexPrism,
  drawMagnifier2d,
  drawMotionArrow3d,
  drawOnFaceX,
  drawOnFaceY,
  drawOnZ,
  drawPinHeader3d,
  drawProfileExtrudeX,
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

export function drawIkeaTopPictograms(page: PdfPage, box: Box2d): void {
  const gap = 10;
  const w1 = 152;
  const w2 = (box.w - w1 - gap * 2) / 2;
  const w3 = w2;

  // Panel 1: Hand Tools (2.5 mm terminal screwdriver, 6 mm ferruled wire, multimeter)
  const b1: Box2d = { x: box.x, y: box.y, w: w1, h: box.h };
  page.roundRect(b1.x, b1.y, b1.w, b1.h, 6, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  const cy = b1.y + b1.h / 2;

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
  page.cubic(mx + 22, cy + 19, mx + 32, cy + 22, mx + 36, cy + 6, mx + 38, cy - 6, {
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  page.line(mx + 38, cy - 6, mx + 38, cy - 13, { stroke: "#1D1D1F", lineWidth: 1.3 });

  // Panel 2: Power Plugged (✕) vs Power Unplugged (✓)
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

  const p2Lx = b2.x + b2.w * 0.25;
  page.rect(p2Lx + 6, cy - 9, 10, 18, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.85 });
  page.roundRect(p2Lx - 9, cy - 6, 15, 12, 2.2, {
    fill: "#52525B",
    stroke: "#1D1D1F",
    lineWidth: 0.85,
  });
  page.line(p2Lx - 18, cy, p2Lx - 9, cy, { stroke: "#1D1D1F", lineWidth: 1.3 });
  drawVerdictBadge(page, p2Lx, b2.y + 13, false);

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

  // Panel 3: Direct Motor on Logic Pin (✕) vs Relay Contact Isolation (✓)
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

  const p3Rx = b3.x + b3.w * 0.75;
  page.rect(p3Rx - 27, cy + 1, 10, 12, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.8 });
  page.line(p3Rx - 17, cy + 7, p3Rx - 9, cy + 7, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.roundRect(p3Rx - 9, cy - 1, 16, 16, 2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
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
// 2. Real-Life Hardware Model Builders (1 unit = 1 mm or exact proportional CAD)
// ---------------------------------------------------------------------------

/**
 * Official Raspberry Pi 4 Model B (`85.0 × 56.0 mm`, `R3.0 mm` corners, `1 unit = 1 mm`).
 * Exact mounting pattern (`58 × 49 mm` -> `(3.5, 3.5)` & `(61.5, 52.5)`),
 * top-right Gigabit RJ45 + 2× USB 3.0 + 2× USB 2.0, bottom USB-C (11.2 mm),
 * Micro-HDMI0 (26.0 mm), Micro-HDMI1 (39.5 mm), CSI/DSI ZIF latches, 3.5 mm TRRS (53.5 mm),
 * RF shield can, BCM2711 SoC, LPDDR4, VL805, 45° Ethernet PHY, 2×20 GPIO + 2×2 PoE.
 */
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
  const W = 85.0;
  const D = 56.0;
  const standoffH = 4.0;
  const pcbZ = oz + standoffH;
  const pcbH = 1.6;
  const topZ = pcbZ + pcbH;
  const ghost = Boolean(opts.ghost);
  const bodyTone: IsoTone = ghost ? "ghost" : "focus";
  const metalTone: IsoTone = ghost ? "ghost" : "shade";
  const chipTone: IsoTone = ghost ? "ghost" : "ink";
  const lineCol = ghost ? "#A1A1AA" : "#1D1D1F";

  // Official Pi 4B M2.5 mounting hole pattern: 58.0 × 49.0 mm (23.5 mm inset from USB/RJ45 edge!)
  const holes: readonly [number, number][] = [
    [ox + 3.5, oy + 3.5],
    [ox + 61.5, oy + 3.5],
    [ox + 3.5, oy + 52.5],
    [ox + 61.5, oy + 52.5],
  ];

  // 1. M2.5 hexagonal standoffs underneath PCB
  for (const [hx, hy] of holes) {
    drawHexPrism(page, cam, hx, hy, 2.7, oz, standoffH, metalTone);
  }

  // 2. MicroSD card protruding 2.5 mm from left underside slot
  drawSlab(
    page,
    cam,
    { x: ox - 2.5, y: oy + 22.0, w: 5.5, d: 12.0, r: 0.6 },
    pcbZ - 1.1,
    1.1,
    chipTone
  );

  // 3. Main 85 × 56 mm PCB with R3.0 corners
  drawSlab(page, cam, { x: ox, y: oy, w: W, d: D, r: 3.0 }, pcbZ, pcbH, bodyTone, {
    shadow: !ghost,
  });

  // Annular M2.5 copper pad rings + Ø 2.75 mm screw bores on PCB top
  for (const [hx, hy] of holes) {
    drawOnZ(page, cam, circleRing(hx, hy, 3.0, 14), topZ + 0.04, {
      fill: "#FFFFFF",
      stroke: lineCol,
      lineWidth: 0.45,
      closed: true,
    });
    drawOnZ(page, cam, circleRing(hx, hy, 1.38, 12), topZ + 0.06, {
      fill: ghost ? "#F4F4F6" : "#52525B",
      stroke: lineCol,
      lineWidth: 0.4,
      closed: true,
    });
  }

  // 4. 40-pin 2×20 GPIO Header J8 (2.54 mm pitch = 50.8 × 5.1 mm) between top mounting holes
  const gpioX = ox + 7.1;
  const gpioY = oy + 1.0;
  const pitch = 2.54;
  const activeSet = new Set<string>();
  for (const pn of opts.activeHeaderPins ?? []) {
    if (pn < 1 || pn > 40) continue;
    const col = Math.floor((pn - 1) / 2);
    const row = pn % 2 === 1 ? 1 : 0;
    activeSet.add(`${col},${row}`);
  }
  drawPinHeader3d(page, cam, {
    x: gpioX,
    y: gpioY,
    z: topZ,
    cols: 20,
    rows: 2,
    pitch,
    pinH: 6.0,
    ghost,
    activePins: activeSet,
    pin1Square: opts.pin1Square ?? true,
  });

  // 2×2 PoE header immediately below GPIO pins 39/40 (x = 56..61, y = 7.4..12.5)
  drawPinHeader3d(page, cam, {
    x: ox + 55.6,
    y: oy + 7.4,
    z: topZ,
    cols: 2,
    rows: 2,
    pitch: 2.54,
    pinH: 5.5,
    ghost,
  });

  // 5. Back-to-front surface components across the PCB interior:
  // 5a. Stamped RF Wireless/BT metal shield can (top-left, below Pin 1..10)
  drawSlab(
    page,
    cam,
    { x: ox + 7.5, y: oy + 9.0, w: 11.5, d: 13.0, r: 0.8 },
    topZ,
    2.2,
    metalTone
  );
  drawOnZ(
    page,
    cam,
    [
      [ox + 9.2, oy + 10.7],
      [ox + 17.3, oy + 10.7],
      [ox + 17.3, oy + 20.3],
      [ox + 9.2, oy + 20.3],
    ],
    topZ + 2.24,
    { stroke: ghost ? "#D4D4D8" : "#71717A", lineWidth: 0.35, closed: true }
  );

  // 5b. LPDDR4 SDRAM chip (above SoC) + VIA VL805 USB 3.0 controller
  drawSlab(
    page,
    cam,
    { x: ox + 26.5, y: oy + 9.8, w: 14.5, d: 10.0, r: 0.4 },
    topZ,
    1.3,
    chipTone
  );
  drawSlab(
    page,
    cam,
    { x: ox + 49.5, y: oy + 14.5, w: 9.0, d: 9.0, r: 0.4 },
    topZ,
    1.2,
    chipTone
  );

  // 5c. Left-edge MIPI DSI Display vertical ZIF ribbon latch slot
  drawSlab(
    page,
    cam,
    { x: ox + 2.2, y: oy + 17.5, w: 2.8, d: 22.0, r: 0.3 },
    topZ,
    4.6,
    bodyTone
  );
  drawSlab(
    page,
    cam,
    { x: ox + 2.0, y: oy + 17.0, w: 3.2, d: 23.0, r: 0.3 },
    topZ + 4.6,
    1.1,
    chipTone
  );

  // 5d. Broadcom BCM2711 SoC (substrate + silver heatspreader cap)
  drawSlab(
    page,
    cam,
    { x: ox + 26.0, y: oy + 23.0, w: 15.0, d: 15.0, r: 0.5 },
    topZ,
    0.9,
    chipTone
  );
  drawSlab(
    page,
    cam,
    { x: ox + 27.0, y: oy + 24.0, w: 13.0, d: 13.0, r: 0.8 },
    topZ + 0.9,
    1.5,
    metalTone
  );

  // 5e. BCM54213PE Gigabit Ethernet PHY rotated at 45° (signature Pi 4B diamond chip!)
  const phyCx = ox + 58.0;
  const phyCy = oy + 31.0;
  const phyR = 4.2;
  const diamond: Pt2[] = [
    [phyCx, phyCy - phyR],
    [phyCx + phyR, phyCy],
    [phyCx, phyCy + phyR],
    [phyCx - phyR, phyCy],
  ];
  drawOnZ(page, cam, diamond, topZ + 1.1, {
    fill: ghost ? "#F4F4F6" : "#3F3F46",
    stroke: lineCol,
    lineWidth: 0.5,
    closed: true,
  });

  // 5f. PMIC & SMD power inductors near USB-C
  drawSlab(page, cam, { x: ox + 11.0, y: oy + 39.5, w: 5.5, d: 5.5, r: 0.3 }, topZ, 1.1, chipTone);
  drawSlab(page, cam, { x: ox + 17.5, y: oy + 40.5, w: 3.5, d: 3.5, r: 0.3 }, topZ, 1.8, metalTone);

  // 6. Right-Edge Connectors (x = ox + 85, overhanging 2 mm to ox + 87)
  //    Sorted strictly by increasing Y: (1) Top RJ45 Ethernet -> (2) Mid USB 3.0 -> (3) Bot USB 2.0!
  const portFrontX = ox + 87.0;

  // 6a. Gigabit Ethernet RJ45 (y = 2.8..18.8, w = 21.2, d = 16.0, h = 13.6)
  drawSlab(
    page,
    cam,
    { x: ox + 65.8, y: oy + 2.8, w: 21.2, d: 16.0, r: 0.5 },
    topZ,
    13.6,
    metalTone
  );
  // Recessed RJ45 socket cavity + top latch notch + LEDs on front-right face `x = ox + 87`
  drawOnFaceX(page, cam, portFrontX + 0.05, oy + 5.2, topZ + 2.2, 11.2, 8.2, {
    fill: ghost ? "#ECECF0" : "#27272A",
    stroke: lineCol,
    lineWidth: 0.5,
  });
  drawOnFaceX(page, cam, portFrontX + 0.06, oy + 8.6, topZ + 10.4, 4.4, 1.8, {
    fill: ghost ? "#ECECF0" : "#27272A",
    stroke: lineCol,
    lineWidth: 0.45,
  });

  // 6b. Dual Stacked USB 3.0 Type-A Tower (y = 21.8..36.4, w = 17.5, d = 14.6, h = 15.6)
  drawSlab(
    page,
    cam,
    { x: ox + 69.5, y: oy + 21.8, w: 17.5, d: 14.6, r: 0.5 },
    topZ,
    15.6,
    metalTone
  );
  for (const uz of [topZ + 2.0, topZ + 9.0]) {
    drawOnFaceX(page, cam, portFrontX + 0.05, oy + 23.4, uz, 11.4, 4.8, {
      fill: ghost ? "#ECECF0" : "#27272A",
      stroke: lineCol,
      lineWidth: 0.45,
    });
    drawOnFaceX(page, cam, portFrontX + 0.08, oy + 24.4, uz + 2.2, 9.4, 1.3, {
      fill: "#FFFFFF",
      stroke: lineCol,
      lineWidth: 0.35,
    });
  }

  // 6c. Dual Stacked USB 2.0 Type-A Tower (y = 39.6..54.2, w = 17.5, d = 14.6, h = 15.6)
  drawSlab(
    page,
    cam,
    { x: ox + 69.5, y: oy + 39.6, w: 17.5, d: 14.6, r: 0.5 },
    topZ,
    15.6,
    metalTone
  );
  for (const uz of [topZ + 2.0, topZ + 9.0]) {
    drawOnFaceX(page, cam, portFrontX + 0.05, oy + 41.2, uz, 11.4, 4.8, {
      fill: ghost ? "#ECECF0" : "#27272A",
      stroke: lineCol,
      lineWidth: 0.45,
    });
    drawOnFaceX(page, cam, portFrontX + 0.08, oy + 42.2, uz + 2.2, 9.4, 1.3, {
      fill: ghost ? "#F4F4F6" : "#A1A1AA",
      stroke: lineCol,
      lineWidth: 0.35,
    });
  }

  // 7. Bottom Front-Edge Connectors (y = oy + 56, overhanging 1.2 mm to oy + 57.2)
  //    Official centers: USB-C = 11.2 mm, HDMI0 = 26.0 mm, HDMI1 = 39.5 mm, CSI = 46.2 mm, Audio = 53.5 mm!
  const frontY = oy + 57.2;

  // 7a. USB-C 5V Power Port (center 11.2 mm, 9.0 × 7.5 × 3.2 mm)
  drawSlab(
    page,
    cam,
    { x: ox + 6.7, y: oy + 49.7, w: 9.0, d: 7.5, r: 1.0 },
    topZ,
    3.2,
    metalTone
  );
  drawOnFaceY(page, cam, frontY + 0.05, ox + 7.9, topZ + 0.8, 6.6, 1.6, {
    fill: ghost ? "#ECECF0" : "#27272A",
    stroke: lineCol,
    lineWidth: 0.4,
  });

  // 7b. Micro-HDMI 0 (center 26.0 mm, 6.8 × 7.5 × 3.0 mm)
  drawSlab(
    page,
    cam,
    { x: ox + 22.6, y: oy + 49.7, w: 6.8, d: 7.5, r: 0.5 },
    topZ,
    3.0,
    metalTone
  );
  drawOnFaceY(page, cam, frontY + 0.05, ox + 23.7, topZ + 0.8, 4.6, 1.4, {
    fill: ghost ? "#ECECF0" : "#27272A",
    stroke: lineCol,
    lineWidth: 0.38,
  });

  // 7c. Micro-HDMI 1 (center 39.5 mm, 6.8 × 7.5 × 3.0 mm)
  drawSlab(
    page,
    cam,
    { x: ox + 36.1, y: oy + 49.7, w: 6.8, d: 7.5, r: 0.5 },
    topZ,
    3.0,
    metalTone
  );
  drawOnFaceY(page, cam, frontY + 0.05, ox + 37.2, topZ + 0.8, 4.6, 1.4, {
    fill: ghost ? "#ECECF0" : "#27272A",
    stroke: lineCol,
    lineWidth: 0.38,
  });

  // 7d. MIPI CSI Camera vertical ZIF ribbon latch slot (between HDMI1 and Audio!)
  drawSlab(
    page,
    cam,
    { x: ox + 45.0, y: oy + 33.5, w: 2.8, d: 21.5, r: 0.3 },
    topZ,
    4.6,
    bodyTone
  );
  drawSlab(
    page,
    cam,
    { x: ox + 44.8, y: oy + 33.0, w: 3.2, d: 22.2, r: 0.3 },
    topZ + 4.6,
    1.1,
    chipTone
  );

  // 7e. 3.5 mm TRRS Audio/AV Jack (center 53.5 mm, molded housing + front barrel sleeve)
  drawSlab(
    page,
    cam,
    { x: ox + 50.3, y: oy + 43.0, w: 6.4, d: 13.0, r: 0.5 },
    topZ,
    5.8,
    chipTone
  );
  drawSlab(
    page,
    cam,
    { x: ox + 51.3, y: oy + 56.0, w: 4.4, d: 2.0, r: 1.6 },
    topZ + 0.9,
    4.0,
    metalTone
  );
  drawOnFaceY(page, cam, oy + 58.05, ox + 52.3, topZ + 1.9, 2.4, 2.0, {
    fill: "#1D1D1F",
  });

  if (opts.mountCues) {
    drawScrewdriverCue3d(page, cam, [ox + 3.5, oy + 52.5, topZ + 0.5]);
    drawScrewdriverCue3d(page, cam, [ox + 61.5, oy + 3.5, topZ + 0.5]);
  }

  if (opts.unpluggedPower) {
    // Unplugged USB-C connector aligned accurately with x = 11.2 mm, spaced clear of M2.5 screw!
    drawSlab(
      page,
      cam,
      { x: ox + 8.6, y: oy + 69.0, w: 5.2, d: 4.2, r: 0.9 },
      topZ + 0.4,
      2.2,
      "shade"
    );
    drawSlab(
      page,
      cam,
      { x: ox + 7.2, y: oy + 73.2, w: 8.0, d: 11.0, r: 1.5 },
      topZ - 0.3,
      3.8,
      "ink"
    );
    drawWire3d(
      page,
      cam,
      [
        [ox + 11.2, oy + 84.2, topZ + 1.6],
        [ox + 11.2, oy + 92.0, topZ + 1.6],
      ],
      { width: 2.1, startDot: false, endDot: false }
    );
    drawMotionArrow3d(
      page,
      cam,
      [ox + 11.2, oy + 60.5, topZ + 1.8],
      [ox + 11.2, oy + 67.8, topZ + 1.8],
      { crossOut: true }
    );
  }

  const pin3d = (pinNumber: number): Pt3 => {
    const clamped = Math.max(1, Math.min(40, pinNumber));
    const col = Math.floor((clamped - 1) / 2);
    const row = clamped % 2 === 1 ? 1 : 0;
    return [
      gpioX + 0.4 + (col + 0.5) * pitch,
      gpioY + 0.4 + (row + 0.5) * pitch,
      topZ + 7.8,
    ];
  };

  return {
    pin3d,
    usbC3d: [ox + 11.2, frontY, topZ + 1.6],
  };
}

/**
 * Exact 10-pin I²C Breakout (`ADS1115` / `MCP4728`, `25.4 × 17.8 mm` = `28 × 19.5` units)
 * OR 28-pin `MCP23017` notched DIP-28 IC on carrier socket (`boardPinouts.json` exact match!).
 *
 * Notice: NO fake screw terminal blocks! `ADS1115` and `MCP4728` have a single 1×10-pin
 * header (`0: VDD/VCC, 1: GND, 2: SCL, 3: SDA, 4: ADDR/LDAC, 5: ALRT/RDY, 6..9: A0..A3 / VA..VD`)
 * plus a 10-lead MSOP-10 IC and 2 mounting holes, matching real life!
 */
export function drawI2cModule3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: {
    type?: PlanModuleType;
    ghost?: boolean;
    activePins?: readonly number[]; // 0..9 on 10-pin header
  } = {}
): {
  pin3d: (idx: number) => Pt3;
  centerTop: Pt3;
} {
  const ghost = Boolean(opts.ghost);
  const lineCol = ghost ? "#A1A1AA" : "#1D1D1F";

  if (opts.type === "mcp23017") {
    // True 28-pin DIP-28 MCP23017 IC on a 40 × 20 mm carrier socket PCB
    const w = 40.0;
    const d = 20.0;
    const topZ = oz + 1.8;
    drawSlab(
      page,
      cam,
      { x: ox, y: oy, w, d, r: 1.6 },
      oz,
      1.8,
      ghost ? "ghost" : "focus",
      { shadow: !ghost }
    );
    const pitch = 2.54;
    const startX = ox + 2.2;
    // Two rows of 14 metal IC socket legs (y = oy + 4.5 and y = oy + 13.5)
    for (let c = 0; c < 14; c++) {
      const lx = startX + c * pitch;
      drawSlab(
        page,
        cam,
        { x: lx, y: oy + 3.4, w: 0.9, d: 2.2, r: 0.1 },
        topZ,
        2.4,
        ghost ? "ghost" : "shade",
        { steps: 1 }
      );
    }
    // Molded charcoal DIP-28 package body with half-moon orientation notch at left end!
    drawSlab(
      page,
      cam,
      { x: ox + 1.6, y: oy + 5.4, w: 36.2, d: 9.2, r: 0.5 },
      topZ + 0.6,
      3.2,
      ghost ? "ghost" : "ink"
    );
    // Half-moon notch & Pin 1 dimple on DIP top face
    drawOnZ(page, cam, circleRing(ox + 2.4, oy + 10.0, 1.5, 10), topZ + 3.85, {
      fill: ghost ? "#F4F4F6" : "#27272A",
      stroke: ghost ? "#D4D4D8" : "#A1A1AA",
      lineWidth: 0.4,
      closed: true,
    });
    drawOnZ(page, cam, circleRing(ox + 4.8, oy + 12.8, 0.7, 8), topZ + 3.85, {
      fill: "#FFFFFF",
      closed: true,
    });
    // Front row of 14 DIP legs
    for (let c = 0; c < 14; c++) {
      const lx = startX + c * pitch;
      drawSlab(
        page,
        cam,
        { x: lx, y: oy + 14.4, w: 0.9, d: 2.2, r: 0.1 },
        topZ,
        2.4,
        ghost ? "ghost" : "shade",
        { steps: 1 }
      );
    }
    // Map indices 0..3 -> VDD(pin 9), VSS(pin 10), SCL(pin 12), SDA(pin 13); 4 -> A0; 6..9 -> GPA0..3
    const dipPin = (idx: number): Pt3 => {
      if (idx === 0) return [startX + 8 * pitch + 0.45, oy + 4.2, topZ + 2.6]; // VDD
      if (idx === 1) return [startX + 9 * pitch + 0.45, oy + 4.2, topZ + 2.6]; // VSS
      if (idx === 2) return [startX + 11 * pitch + 0.45, oy + 4.2, topZ + 2.6]; // SCL
      if (idx === 3) return [startX + 12 * pitch + 0.45, oy + 4.2, topZ + 2.6]; // SDA
      if (idx === 4) return [startX + 13 * pitch + 0.45, oy + 15.6, topZ + 2.6]; // A0
      const ch = Math.max(0, Math.min(7, idx - 6));
      return [startX + (7 - ch) * pitch + 0.45, oy + 15.6, topZ + 2.6];
    };
    return {
      pin3d: dipPin,
      centerTop: [ox + w / 2, oy + d / 2, topZ + 3.9],
    };
  }

  // Real 10-pin ADS1115 / MCP4728 Breakout PCB (28.0 × 19.5 × 1.6 mm, proportional to 1.0" × 0.7")
  const w = 28.5;
  const d = 19.5;
  const topZ = oz + 1.6;
  drawSlab(
    page,
    cam,
    { x: ox, y: oy, w, d, r: 1.5 },
    oz,
    1.6,
    ghost ? "ghost" : "focus",
    { shadow: !ghost }
  );

  // Two real mounting holes on the opposite long edge (y = oy + d - 3.0)
  for (const mx of [ox + 3.2, ox + w - 3.2]) {
    drawOnZ(page, cam, circleRing(mx, oy + d - 3.0, 1.9, 12), topZ + 0.04, {
      fill: "#FFFFFF",
      stroke: lineCol,
      lineWidth: 0.42,
      closed: true,
    });
    drawOnZ(page, cam, circleRing(mx, oy + d - 3.0, 1.0, 10), topZ + 0.06, {
      fill: ghost ? "#F4F4F6" : "#52525B",
      closed: true,
    });
  }

  // Single 1×10-pin 2.54 mm pitch header along top-back edge (pins 1..10: VDD..A3 / VCC..VD)
  const pitch = 2.54;
  const hx = ox + (w - (10 * pitch + 0.8)) / 2;
  const hy = oy + 1.4;
  const act = new Set<string>((opts.activePins ?? []).map((i) => `${i},0`));
  drawPinHeader3d(page, cam, {
    x: hx,
    y: hy,
    z: topZ,
    cols: 10,
    rows: 1,
    pitch,
    pinH: 5.2,
    ghost,
    activePins: act,
  });

  // MSOP-10 / VSSOP-10 IC in center of board with 5 tiny leads on left & right sides
  const icX = ox + 10.5;
  const icY = oy + 8.6;
  const icW = 7.5;
  const icD = 5.4;
  for (let l = 0; l < 5; l++) {
    const ly = icY + 0.5 + l * 1.05;
    drawOnZ(
      page,
      cam,
      [
        [icX - 1.3, ly],
        [icX + icW + 1.3, ly],
        [icX + icW + 1.3, ly + 0.45],
        [icX - 1.3, ly + 0.45],
      ],
      topZ + 0.1,
      { fill: lineCol, closed: true }
    );
  }
  drawSlab(page, cam, { x: icX, y: icY, w: icW, d: icD, r: 0.3 }, topZ, 1.3, ghost ? "ghost" : "ink");
  // Pin-1 dimple on MSOP-10
  drawOnZ(page, cam, circleRing(icX + 1.3, icY + 1.3, 0.45, 8), topZ + 1.34, {
    fill: "#FFFFFF",
    closed: true,
  });

  // SMD passives & dual STEMMA QT / Qwiic JST-SH 4-pin ports on MCP4728 (Adafruit 4470 blueprint!)
  if (opts.type === "mcp4728") {
    for (const qx of [ox + 0.6, ox + w - 4.8]) {
      drawSlab(
        page,
        cam,
        { x: qx, y: oy + 8.2, w: 4.2, d: 5.4, r: 0.35 },
        topZ,
        2.8,
        ghost ? "ghost" : "part"
      );
      drawSlab(
        page,
        cam,
        { x: qx + 0.8, y: oy + 9.2, w: 2.6, d: 3.4, r: 0.2 },
        topZ + 0.5,
        1.8,
        ghost ? "ghost" : "ink",
        { steps: 1 }
      );
    }
  } else {
    for (const [sx, sy] of [
      [ox + 4.8, oy + 8.6],
      [ox + 4.8, oy + 11.6],
      [ox + 20.6, oy + 8.6],
      [ox + 20.6, oy + 11.6],
    ] as const) {
      drawSlab(
        page,
        cam,
        { x: sx, y: sy, w: 2.6, d: 1.4, r: 0.15 },
        topZ,
        0.8,
        ghost ? "ghost" : "shade",
        { steps: 1 }
      );
    }
  }

  return {
    pin3d: (idx: number) => {
      const clamped = Math.max(0, Math.min(9, idx));
      return [hx + 0.4 + (clamped + 0.5) * pitch, hy + 0.4 + 0.5 * pitch, topZ + 7.0];
    },
    centerTop: [ox + w / 2, oy + d / 2, topZ + 1.5],
  };
}

/**
 * Real 8-Channel Opto-Isolated Songle `SRD-05VDC-SL-C` Relay Module (`138 × 56 mm` proportions).
 * Features:
 *   - 4 corner M3 mounting holes
 *   - Back 1×10-pin male control header (`GND, IN1..IN8, VCC`) + 3-pin `JD-VCC` jumper cap
 *   - 8 × 4-pin `PC817` optocouplers
 *   - 8 distinct Songle cube relays (`K1..K8`)
 *   - 8 × 3-pole (`24` screws total!) `NC | COM | NO` terminal blocks along the front edge
 */
export function drawSongleRelay8Board3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: { ghost?: boolean; scale?: number } = {}
): {
  inPin3d: (chIdx: number) => Pt3;
  com3d: (chIdx: number) => Pt3;
  no3d: (chIdx: number) => Pt3;
} {
  const s = opts.scale ?? 0.58; // 138 × 56 mm * 0.58 => 80.0 × 32.5 mm fits harmoniously with 85×56 Pi!
  const w = 138 * s;
  const d = 56 * s;
  const pcbH = 1.6;
  const topZ = oz + pcbH;
  const ghost = Boolean(opts.ghost);
  const lineCol = ghost ? "#A1A1AA" : "#1D1D1F";

  drawSlab(
    page,
    cam,
    { x: ox, y: oy, w, d, r: 2.0 },
    oz,
    pcbH,
    ghost ? "ghost" : "focus",
    { shadow: !ghost }
  );

  // 4 corner M3 mounting holes
  for (const [hx, hy] of [
    [ox + 2.8, oy + 2.8],
    [ox + w - 2.8, oy + 2.8],
    [ox + 2.8, oy + d - 2.8],
    [ox + w - 2.8, oy + d - 2.8],
  ] as const) {
    drawOnZ(page, cam, circleRing(hx, hy, 1.5, 10), topZ + 0.04, {
      fill: "#FFFFFF",
      stroke: lineCol,
      lineWidth: 0.4,
      closed: true,
    });
  }

  // Back-left 3-pin JD-VCC jumper cap + 1×10-pin control header (GND, IN1..IN8, VCC)
  drawSlab(
    page,
    cam,
    { x: ox + 6.5, y: oy + 2.0, w: 4.2, d: 2.2, r: 0.3 },
    topZ,
    4.6,
    ghost ? "ghost" : "ink"
  );
  const inPitch = 2.0;
  const inX = ox + 13.0;
  const inY = oy + 1.8;
  drawPinHeader3d(page, cam, {
    x: inX,
    y: inY,
    z: topZ,
    cols: 10,
    rows: 1,
    pitch: inPitch,
    pinH: 4.4,
    ghost,
    activePins: ghost ? undefined : new Set(["1,0", "2,0"]),
  });

  // 8 channels across X: PC817 optocouplers -> Songle SRD relay cubes -> 3-pole NC/COM/NO screw cages
  const chPitch = (w - 9.0) / 8;
  const chStartX = ox + 4.5;

  // Row 1 (furthest back, y ≈ oy + 6.5): 8 × PC817 optocouplers
  for (let i = 0; i < 8; i++) {
    const cx = chStartX + i * chPitch;
    drawSlab(
      page,
      cam,
      { x: cx + chPitch * 0.2, y: oy + 6.4, w: chPitch * 0.56, d: 3.4, r: 0.2 },
      topZ,
      1.2,
      ghost ? "ghost" : "ink"
    );
  }

  // Row 2 (middle, y ≈ oy + 11.2): 8 distinct Songle SRD-05VDC-SL-C cube relays (19 × 15.5 × 15 mm * s)
  const relD = 18.5 * s;
  const relH = 15.2 * s;
  for (let i = 0; i < 8; i++) {
    const cx = chStartX + i * chPitch;
    const rw = chPitch - 0.9;
    drawSlab(
      page,
      cam,
      { x: cx + 0.45, y: oy + 11.0, w: rw, d: relD, r: 0.45 },
      topZ,
      relH,
      ghost ? "ghost" : "shade"
    );
    // Molded top engraving line on each Songle relay cube
    drawOnZ(
      page,
      cam,
      [
        [cx + 1.4, oy + 12.2],
        [cx + rw - 0.5, oy + 12.2],
        [cx + rw - 0.5, oy + 11.0 + relD - 1.2],
        [cx + 1.4, oy + 11.0 + relD - 1.2],
      ],
      topZ + relH + 0.04,
      { stroke: ghost ? "#D4D4D8" : "#71717A", lineWidth: 0.3, closed: true }
    );
  }

  // Row 3 (front edge, y ≈ oy + d - 7.5): 8 × 3-pole NC/COM/NO screw terminal blocks
  const tbY = oy + d - 6.8;
  const tbD = 5.4;
  const tbH = 6.2;
  for (let i = 0; i < 8; i++) {
    const cx = chStartX + i * chPitch + 0.3;
    const polePitch = (chPitch - 1.2) / 3;
    drawScrewTerminalBlock3d(page, cam, {
      x: cx,
      y: tbY,
      z: topZ,
      poles: 3,
      along: "x",
      pitch: polePitch,
      depth: tbD,
      height: tbH,
      tone: ghost ? "ghost" : "part",
      activePoles: !ghost && i === 0 ? new Set([1, 2]) : undefined,
    });
    // Wire entry cages on front vertical face of each 3-pole block
    for (let p = 0; p < 3; p++) {
      const px = cx + 0.5 + p * polePitch + polePitch * 0.2;
      drawOnFaceY(page, cam, tbY + tbD + 0.04, px, topZ + 1.0, polePitch * 0.6, 2.4, {
        fill: ghost ? "#ECECF0" : "#27272A",
      });
    }
  }

  return {
    inPin3d: (chIdx: number) => {
      const clamped = Math.max(0, Math.min(7, chIdx));
      return [inX + 0.4 + (clamped + 1.5) * inPitch, inY + 0.4 + 0.5 * inPitch, topZ + 6.2];
    },
    com3d: (chIdx: number) => {
      const i = Math.max(0, Math.min(7, chIdx));
      const polePitch = (chPitch - 1.2) / 3;
      return [chStartX + i * chPitch + 0.8 + 1.5 * polePitch, tbY + tbD / 2, topZ + tbH + 0.1];
    },
    no3d: (chIdx: number) => {
      const i = Math.max(0, Math.min(7, chIdx));
      const polePitch = (chPitch - 1.2) / 3;
      return [chStartX + i * chPitch + 0.8 + 2.5 * polePitch, tbY + tbD / 2, topZ + tbH + 0.1];
    },
  };
}

/**
 * Real `33 × 33 mm` `LM358` PWM-to-0–10 V Converter Module with 2 screw blocks,
 * SOIC-8 op-amp, and rectangular Bourns 3296 multi-turn calibration trimmer pot!
 */
export function drawPwm010vModule3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  ghost = false
): {
  pwmIn3d: Pt3;
  vout3d: Pt3;
} {
  const s = 26.0;
  const topZ = oz + 1.6;
  drawSlab(
    page,
    cam,
    { x: ox, y: oy, w: s, d: s, r: 1.5 },
    oz,
    1.6,
    ghost ? "ghost" : "focus",
    { shadow: !ghost }
  );
  // Back 4-pole input terminal block (VCC, GND, PWM, GND)
  drawScrewTerminalBlock3d(page, cam, {
    x: ox + 3.0,
    y: oy + 2.0,
    z: topZ,
    poles: 4,
    along: "x",
    pitch: 4.6,
    depth: 5.0,
    height: 5.5,
    tone: ghost ? "ghost" : "part",
    activePoles: ghost ? undefined : new Set([2]),
  });
  // Bourns 3296 rectangular trimmer pot with top brass adjustment screw
  drawSlab(
    page,
    cam,
    { x: ox + 3.5, y: oy + 9.5, w: 8.5, d: 4.5, r: 0.3 },
    topZ,
    6.8,
    ghost ? "ghost" : "shade"
  );
  drawCylinder(page, cam, ox + 5.2, oy + 11.7, 1.1, topZ + 6.8, 1.0, ghost ? "ghost" : "ink", 10);
  // LM358 SOIC-8 op-amp
  drawSlab(
    page,
    cam,
    { x: ox + 15.0, y: oy + 10.5, w: 6.5, d: 5.0, r: 0.3 },
    topZ,
    1.3,
    ghost ? "ghost" : "ink"
  );
  // Front 2-pole 0-10V output screw terminal block (VOUT, GND)
  drawScrewTerminalBlock3d(page, cam, {
    x: ox + 7.0,
    y: oy + s - 7.4,
    z: topZ,
    poles: 2,
    along: "x",
    pitch: 5.2,
    depth: 5.2,
    height: 5.8,
    tone: ghost ? "ghost" : "part",
    activePoles: ghost ? undefined : new Set([0, 1]),
  });

  return {
    pwmIn3d: [ox + 3.5 + 2.5 * 4.6, oy + 4.5, topZ + 5.6],
    vout3d: [ox + 7.5 + 0.5 * 5.2, oy + s - 4.8, topZ + 5.9],
  };
}

/**
 * Real axial through-hole resistor (`150 Ω` / `4.7 kΩ`) with contoured ceramic body,
 * 4 precision resistance bands, and bent wire leads landing at `pA` and `pB`.
 */
export function drawAxialResistor3d(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  z: number,
  leadA: Pt3,
  leadB: Pt3
): void {
  drawWire3d(page, cam, [leadA, [cx - 4.5, cy, z + 1.8]], { width: 1.1, endDot: false });
  drawWire3d(page, cam, [[cx + 4.5, cy, z + 1.8], leadB], { width: 1.1, startDot: false });
  // End caps + waisted resistor body (dog-bone profile)
  drawSlab(page, cam, { x: cx - 4.4, y: cy - 2.1, w: 2.2, d: 4.2, r: 1.2 }, z, 3.4, "focus");
  drawSlab(page, cam, { x: cx - 2.4, y: cy - 1.8, w: 4.8, d: 3.6, r: 1.0 }, z + 0.2, 3.0, "focus");
  drawSlab(page, cam, { x: cx + 2.2, y: cy - 2.1, w: 2.2, d: 4.2, r: 1.2 }, z, 3.4, "focus");
  for (const bx of [cx - 3.0, cx - 1.0, cx + 0.8, cx + 2.7]) {
    drawOnZ(
      page,
      cam,
      [
        [bx, cy - 1.7],
        [bx + 0.7, cy - 1.7],
        [bx + 0.7, cy + 1.7],
        [bx, cy + 1.7],
      ],
      z + 3.45,
      { fill: "#1D1D1F", closed: true }
    );
  }
}

/**
 * Real waterproof stainless-steel temperature probe (`DS18B20` / 3-wire `Pt100`):
 * `Ø 6 × 50 mm` seamless rolled stainless sheath, M12 hexagonal process wrench nut,
 * stepped crimp collar, and heat-shrink strain-relief boot.
 */
export function drawStainlessProbe3d(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  oz: number,
  ghost = false
): Pt3 {
  const metal: IsoTone = ghost ? "ghost" : "focus";
  const boot: IsoTone = ghost ? "ghost" : "ink";
  drawCylinder(page, cam, cx, cy, 2.8, oz, 15.0, metal, 18);
  drawHexPrism(page, cam, cx, cy, 4.4, oz + 15.0, 3.2, ghost ? "ghost" : "shade");
  drawCylinder(page, cam, cx, cy, 3.3, oz + 18.2, 2.4, metal, 16);
  drawCylinder(page, cam, cx, cy, 2.4, oz + 20.6, 3.6, boot, 14);
  return [cx, cy, oz + 24.2];
}

/**
 * Real industrial PG13.5 / M12 `4–20 mA` process sensor transmitter (pH / DO / Pressure):
 * slotted immersion sensor guard tip, stainless probe shaft, PG13.5 hex wrench flats,
 * cylindrical transmitter head, and top cable gland nut.
 */
export function drawProcessTransmitter3d(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  oz: number,
  ghost = false
): { plus3d: Pt3; minus3d: Pt3 } {
  const metal: IsoTone = ghost ? "ghost" : "shade";
  const body: IsoTone = ghost ? "ghost" : "focus";
  // Immersion probe shaft + PG13.5 hex wrench nut + transmitter head + top M12 cable gland
  drawCylinder(page, cam, cx, cy, 3.4, oz, 8.5, metal, 16);
  drawHexPrism(page, cam, cx, cy, 5.8, oz + 8.5, 3.2, metal);
  drawCylinder(page, cam, cx, cy, 7.2, oz + 11.7, 10.5, body, 20);
  drawHexPrism(page, cam, cx, cy, 3.8, oz + 22.2, 2.6, ghost ? "ghost" : "ink");
  drawCylinder(page, cam, cx, cy, 2.8, oz + 24.8, 1.8, metal, 12);
  return {
    plus3d: [cx - 1.2, cy, oz + 26.6],
    minus3d: [cx + 1.2, cy, oz + 26.6],
  };
}

/**
 * Real industrial dosing pump / flanged electric actuator motor (with mounting foot,
 * finned motor stator housing, end bell, and top terminal junction box!).
 */
export function drawActuatorMotor3d(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  oz: number,
  ghost = false
): Pt3 {
  const body: IsoTone = ghost ? "ghost" : "focus";
  const dark: IsoTone = ghost ? "ghost" : "ink";
  const shade: IsoTone = ghost ? "ghost" : "shade";
  // Base mounting plate
  drawSlab(page, cam, { x: cx - 8.5, y: cy - 7.5, w: 17.0, d: 15.0, r: 1.5 }, oz, 2.0, shade);
  // Cylindrical motor stator + stepped drive shaft collar
  drawCylinder(page, cam, cx, cy, 6.8, oz + 2.0, 12.5, body, 20);
  drawCylinder(page, cam, cx, cy, 4.2, oz + 14.5, 1.8, shade, 16);
  drawCylinder(page, cam, cx, cy, 1.6, oz + 16.3, 3.2, dark, 12);
  // Side electrical conduit/terminal box on front-left of stator
  drawSlab(
    page,
    cam,
    { x: cx - 4.5, y: cy + 4.8, w: 6.5, d: 4.5, r: 0.6 },
    oz + 6.5,
    5.5,
    shade
  );
  return [cx - 1.2, cy + 7.2, oz + 12.0];
}

// ---------------------------------------------------------------------------
// 3. True Stepped `DIN EN 43880` KUNBUS RevPi + Mean Well HDR + Phoenix Relay
// ---------------------------------------------------------------------------

/**
 * Exact 2D `(y, z)` side cross-section of a KUNBUS Revolution Pi stepped DIN-rail
 * housing (`96 mm` H × `110.5 mm` D, scaled by `0.45` => `z: 0..43.2, y: 4..52`):
 *   - Rear TH35 DIN-rail latch recess at `y: 4..7.2, z: 14..29.2`
 *   - Rear base tier: `y: 4..27, z: 0..43.2`
 *   - Middle connector step (holds top X2 & bottom X4 4-pole plugs!): `y: 27..39, z: 6.2..37.0`
 *   - Front raised nose faceplate: `y: 39..49.5, z: 10.5..32.7`
 */
const REVPI_STEPPED_PROFILE: readonly Pt2[] = [
  [4.0, 0.0],
  [27.0, 0.0],
  [27.0, 6.2],
  [39.0, 6.2],
  [39.0, 10.5],
  [49.5, 10.5],
  [49.5, 32.7],
  [39.0, 32.7],
  [39.0, 37.0],
  [27.0, 37.0],
  [27.0, 43.2],
  [4.0, 43.2],
  [4.0, 29.2],
  [7.0, 29.2],
  [7.0, 14.0],
  [4.0, 14.0],
];

/** Mean Well HDR-30-24 stepped DIN-rail PSU profile (`90 mm` H × `54.5 mm` D, scaled): */
const MEANWELL_HDR_PROFILE: readonly Pt2[] = [
  [4.0, 1.5],
  [24.0, 1.5],
  [24.0, 7.5],
  [35.5, 7.5],
  [35.5, 13.0],
  [44.0, 13.0],
  [44.0, 30.2],
  [35.5, 30.2],
  [35.5, 35.7],
  [24.0, 35.7],
  [24.0, 41.7],
  [4.0, 41.7],
  [4.0, 29.2],
  [7.0, 29.2],
  [7.0, 14.0],
  [4.0, 14.0],
];

/** Phoenix Contact PLC-RSC-24DC/21 6.2 mm slim stepped DIN relay terminal block profile: */
const PHOENIX_SLIM_RELAY_PROFILE: readonly Pt2[] = [
  [4.0, 2.5],
  [24.0, 2.5],
  [24.0, 8.5],
  [34.0, 8.5],
  [34.0, 14.5],
  [42.0, 14.5],
  [42.0, 28.7],
  [34.0, 28.7],
  [34.0, 34.7],
  [24.0, 34.7],
  [24.0, 40.7],
  [4.0, 40.7],
  [4.0, 29.2],
  [7.0, 29.2],
  [7.0, 14.0],
  [4.0, 14.0],
];

/** True TH35 × 7.5 mm top-hat DIN rail profile (`Ω` cross-section): */
const TH35_DIN_RAIL_PROFILE: readonly Pt2[] = [
  [3.6, 12.2],
  [5.0, 12.2],
  [5.0, 15.2],
  [6.8, 15.2],
  [6.8, 28.0],
  [5.0, 28.0],
  [5.0, 31.0],
  [3.6, 31.0],
  [3.6, 26.8],
  [5.4, 26.8],
  [5.4, 16.4],
  [3.6, 16.4],
];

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
    showSlimRelays?: boolean;
  }
): {
  basePower3d: Pt3;
  psuPlus3d: Pt3;
  psuMinus3d: Pt3;
  piBridge3d: Pt3;
  moduleConnectorMid3d: (modIdx: number) => Pt3;
  moduleConnectorLow3d: (modIdx: number) => Pt3;
  slimRelayCoil3d: Pt3;
  slimRelayContact3d: Pt3;
} {
  // Shift profile helper by (oy, oz)
  const shiftYZ = (prof: readonly Pt2[]): Pt2[] =>
    prof.map(([y, z]) => [oy + y, oz + z]);

  const ioMods = opts.modules.filter((m) => m.type.startsWith("revpi_"));
  // True width proportions (0.45 units/mm):
  //   Mean Well HDR-30-24: 35 mm -> 15.8 u
  //   RevPi Connect:       45 mm -> 20.4 u
  //   RevPi Core:        22.5 mm -> 10.4 u
  //   RevPi Compact:    160.6 mm -> 54.0 u (compact 9-TE DIN housing)
  //   RevPi DIO/AIO/MIO: 22.5 mm -> 10.4 u
  //   Phoenix PLC-RSC:    6.2 mm ->  3.4 u per slice
  const psuW = opts.showPsu ? 15.8 : 0;
  const psuGap = opts.showPsu ? 4.5 : 0;
  const baseX = ox + psuW + psuGap;
  const baseW =
    opts.platform === "revpi_compact"
      ? 54.0
      : opts.platform === "revpi_core"
        ? 10.8
        : 20.4;
  const modW = 10.4;
  const modGap = 0.6; // RevPi modules sit flush shoulder-to-shoulder on the DIN rail!
  const relaySlices = opts.showSlimRelays ? 3 : 0;
  const relayStartX =
    baseX + baseW + ioMods.length * (modW + modGap) + (relaySlices > 0 ? 5.0 : 0);
  const totalSpan =
    psuW +
    psuGap +
    baseW +
    ioMods.length * (modW + modGap) +
    (relaySlices > 0 ? 5.0 + relaySlices * 3.8 : 0) +
    16;

  // 1. Profiled TH35 × 7.5 mm Top-Hat DIN Rail (`Ω` cross-section + oval mounting slots!)
  const railActive = Boolean(opts.focusAll || opts.explodePiBridge);
  drawProfileExtrudeX(
    page,
    cam,
    ox - 8,
    ox - 8 + totalSpan,
    shiftYZ(TH35_DIN_RAIL_PROFILE),
    railActive ? "shade" : "ghost"
  );

  // 2. Mean Well HDR-30-24 Stepped DIN-Rail 24 V DC Power Supply (leftmost on rail)
  let psuPlus3d: Pt3 = [ox + 4, oy + 31, oz + 36];
  let psuMinus3d: Pt3 = [ox + 10, oy + 31, oz + 36];
  if (opts.showPsu) {
    const psuFocus = Boolean(opts.focusPsu || opts.focusAll);
    const psuTone: IsoTone = psuFocus ? "focus" : "ghost";
    const psuLine = psuFocus ? "#1D1D1F" : "#A1A1AA";
    // Lower stepped shelf (z = oz + 1.8..7.5) drawn BEFORE extruded body for true overhang occlusion!
    drawScrewTerminalBlock3d(page, cam, {
      x: ox + 2.4,
      y: oy + 26.5,
      z: oz + 2.2,
      poles: 2,
      along: "x",
      pitch: 4.2,
      depth: 8.2,
      height: 5.0,
      tone: psuFocus ? "shade" : "ghost",
    });
    drawProfileExtrudeX(
      page,
      cam,
      ox,
      ox + psuW,
      shiftYZ(MEANWELL_HDR_PROFILE),
      psuTone,
      { shadow: psuFocus }
    );
    // Upper stepped shelf (z = oz + 35.7, y = oy + 25..34): 4-pole DC output (+V, +V, -V, -V)
    drawScrewTerminalBlock3d(page, cam, {
      x: ox + 1.4,
      y: oy + 26.0,
      z: oz + 35.7,
      poles: 4,
      along: "x",
      pitch: 3.1,
      depth: 6.5,
      height: 3.2,
      tone: psuFocus ? "part" : "ghost",
      activePoles: psuFocus ? new Set([0, 2]) : undefined,
    });
    // Front nose details (y = oy + 44.05): DC OK LED + "+V ADJ" trimmer pot + Mean Well louvers
    drawOnFaceY(page, cam, oy + 44.06, ox + 2.5, oz + 26.5, 2.0, 2.0, {
      fill: psuFocus ? "#1D1D1F" : "#D4D4D8",
    });
    drawOnFaceY(page, cam, oy + 44.06, ox + 6.2, oz + 26.3, 2.4, 2.4, {
      fill: "#FFFFFF",
      stroke: psuLine,
      lineWidth: 0.45,
    });
    for (let v = 0; v < 3; v++) {
      drawOnFaceY(page, cam, oy + 44.06, ox + 2.2, oz + 15.5 + v * 2.6, psuW - 4.4, 1.0, {
        fill: psuFocus ? "#E4E4E9" : "#F4F4F6",
        stroke: psuLine,
        lineWidth: 0.3,
      });
    }
    psuPlus3d = [ox + 1.9 + 0.5 * 3.1, oy + 29.2, oz + 39.0];
    psuMinus3d = [ox + 1.9 + 2.5 * 3.1, oy + 29.2, oz + 39.0];
  }

  // 3. KUNBUS RevPi Base Module (Connect 45 mm / Core 22.5 mm / Compact 160.6 mm)
  const baseActive = Boolean(opts.focusBase || opts.focusAll);
  const baseTone: IsoTone = baseActive ? "focus" : "ghost";
  const baseLine = baseActive ? "#1D1D1F" : "#A1A1AA";
  const noseY = oy + 49.55;

  // Bottom X4 4-pole 24V DC power & functional earth Combicon plug (all RevPi base units!)
  // Drawn BEFORE `drawProfileExtrudeX` so the overhanging front nose (`z = oz + 10.5`)
  // naturally occludes the socket top while the lower plug body peeks out underneath!
  drawScrewTerminalBlock3d(page, cam, {
    x: baseX + 2.0,
    y: oy + 30.0,
    z: oz + 0.4,
    poles: 4,
    along: "x",
    pitch: opts.platform === "revpi_core" ? 1.8 : 3.2,
    depth: 8.6,
    height: 5.6,
    tone: baseActive ? "ink" : "ghost",
    activePoles: baseActive ? new Set([0, 1, 3]) : undefined,
  });
  if (opts.platform === "revpi_compact") {
    drawScrewTerminalBlock3d(page, cam, {
      x: baseX + 18.0,
      y: oy + 30.0,
      z: oz + 0.6,
      poles: 10,
      along: "x",
      pitch: 3.2,
      depth: 8.4,
      height: 5.4,
      tone: baseActive ? "part" : "ghost",
    });
  }

  drawProfileExtrudeX(
    page,
    cam,
    baseX,
    baseX + baseW,
    shiftYZ(REVPI_STEPPED_PROFILE),
    baseTone,
    { shadow: baseActive }
  );

  // Cooling louver vents on top rear shoulder (z = oz + 43.22)
  for (let lv = 0; lv < 3; lv++) {
    const ly = oy + 8.0 + lv * 3.6;
    drawOnZ(
      page,
      cam,
      [
        [baseX + 2.0, ly],
        [baseX + baseW - 2.0, ly],
        [baseX + baseW - 2.0, ly + 1.3],
        [baseX + 2.0, ly + 1.3],
      ],
      oz + 43.24,
      { fill: baseActive ? "#E4E4E9" : "#F4F4F6", stroke: baseLine, lineWidth: 0.28, closed: true }
    );
  }

  // Top X2 / Compact upper screw terminal banks on the visible upper stepped shelf (z = oz + 37.0)!
  if (opts.platform === "revpi_compact") {
    drawScrewTerminalBlock3d(page, cam, {
      x: baseX + 18.0,
      y: oy + 29.0,
      z: oz + 37.0,
      poles: 10,
      along: "x",
      pitch: 3.2,
      depth: 7.2,
      height: 3.4,
      tone: baseActive ? "part" : "ghost",
    });
  } else if (opts.platform === "revpi_connect") {
    // Top X2 4-pole screw plug on upper shelf
    drawScrewTerminalBlock3d(page, cam, {
      x: baseX + 2.5,
      y: oy + 29.5,
      z: oz + 37.0,
      poles: 4,
      along: "x",
      pitch: 3.4,
      depth: 7.2,
      height: 3.4,
      tone: baseActive ? "shade" : "ghost",
    });
  }

  // Front Nose Faceplate Details of KUNBUS RevPi Base (`y = noseY`):
  // Status LED column on top-left (PWR, A1, A2, A3)
  for (let led = 0; led < 3; led++) {
    drawOnFaceY(page, cam, noseY, baseX + 2.0, oz + 29.2 - led * 2.4, 1.4, 1.3, {
      fill: led === 0 && baseActive ? "#1D1D1F" : "#FFFFFF",
      stroke: baseLine,
      lineWidth: 0.4,
    });
  }

  if (opts.platform === "revpi_core") {
    // Narrow 22.5 mm RevPi Core front ports: 2× USB-A stacked + 1× RJ45 + Micro-USB + Micro-HDMI
    for (const uz of [oz + 26.5, oz + 22.5]) {
      drawOnFaceY(page, cam, noseY, baseX + 4.4, uz, 4.8, 2.6, {
        fill: baseActive ? "#27272A" : "#ECECF0",
        stroke: baseLine,
        lineWidth: 0.42,
      });
    }
    // Single RJ45 Ethernet
    drawOnFaceY(page, cam, noseY, baseX + 2.2, oz + 14.5, 6.4, 6.2, {
      fill: baseActive ? "#27272A" : "#ECECF0",
      stroke: baseLine,
      lineWidth: 0.5,
    });
    drawOnFaceY(page, cam, noseY, baseX + 2.4, oz + 11.6, 2.6, 1.5, {
      fill: baseActive ? "#27272A" : "#ECECF0",
      stroke: baseLine,
      lineWidth: 0.38,
    });
    drawOnFaceY(page, cam, noseY, baseX + 5.8, oz + 11.6, 2.8, 1.5, {
      fill: baseActive ? "#27272A" : "#ECECF0",
      stroke: baseLine,
      lineWidth: 0.38,
    });
  } else {
    // RevPi Connect (45 mm) & RevPi Compact:
    // Upper-right 2 × USB-A sockets
    for (const uz of [oz + 27.5, oz + 23.8]) {
      drawOnFaceY(page, cam, noseY, baseX + 9.2, uz, 7.6, 2.7, {
        fill: baseActive ? "#27272A" : "#ECECF0",
        stroke: baseLine,
        lineWidth: 0.45,
      });
      drawOnFaceY(page, cam, noseY + 0.03, baseX + 10.0, uz + 1.1, 6.0, 0.7, {
        fill: "#FFFFFF",
      });
    }
    // Side-by-side Dual RJ45 Gigabit Ethernet sockets (A & B) with upper latch notches!
    for (const rx of [baseX + 2.2, baseX + 11.0]) {
      drawOnFaceY(page, cam, noseY, rx, oz + 14.8, 7.2, 6.8, {
        fill: baseActive ? "#27272A" : "#ECECF0",
        stroke: baseLine,
        lineWidth: 0.5,
      });
      drawOnFaceY(page, cam, noseY + 0.02, rx + 2.2, oz + 21.6, 2.8, 1.0, {
        fill: baseActive ? "#27272A" : "#ECECF0",
        stroke: baseLine,
        lineWidth: 0.4,
      });
    }
    // Lower row: Micro-USB (flash), Micro-HDMI, and 4-pole RS485 socket
    drawOnFaceY(page, cam, noseY, baseX + 2.4, oz + 11.5, 3.2, 1.6, {
      fill: baseActive ? "#27272A" : "#ECECF0",
      stroke: baseLine,
      lineWidth: 0.38,
    });
    drawOnFaceY(page, cam, noseY, baseX + 6.8, oz + 11.5, 3.6, 1.6, {
      fill: baseActive ? "#27272A" : "#ECECF0",
      stroke: baseLine,
      lineWidth: 0.38,
    });
    drawOnFaceY(page, cam, noseY, baseX + 11.8, oz + 11.3, 6.4, 2.2, {
      fill: baseActive ? "#52525B" : "#ECECF0",
      stroke: baseLine,
      lineWidth: 0.4,
    });
    if (opts.platform === "revpi_compact") {
      // Right 2/3 of RevPi Compact front nose: DI 1..8, DO 1..8, and AI/AO status LED matrix!
      drawOnFaceY(page, cam, noseY, baseX + 21.5, oz + 12.2, 30.0, 18.6, {
        fill: "#FFFFFF",
        stroke: baseLine,
        lineWidth: 0.35,
      });
      for (let col = 0; col < 8; col++) {
        for (const lz of [oz + 26.8, oz + 15.2]) {
          drawOnFaceY(page, cam, noseY + 0.03, baseX + 23.4 + col * 3.3, lz, 1.5, 1.5, {
            fill: baseActive && col < 2 ? "#1D1D1F" : "#F4F4F6",
            stroke: baseLine,
            lineWidth: 0.32,
          });
        }
      }
    }
  }

  // 4. Neighbouring KUNBUS RevPi I/O Expansion Modules (`22.5 mm` = `10.4` u stepped housings!)
  const midPts: Pt3[] = [];
  const lowPts: Pt3[] = [];
  let firstBridgePt: Pt3 = [baseX + baseW, oy + 19, oz + 44];

  ioMods.forEach((mod, i) => {
    const mx = baseX + baseW + modGap + i * (modW + modGap);
    const focused = Boolean(
      opts.focusAll || opts.explodePiBridge || opts.focusModuleTypes?.has(mod.type)
    );
    const mTone: IsoTone = focused ? "focus" : "ghost";
    const mLine = focused ? "#1D1D1F" : "#A1A1AA";

    // Bottom X4 4-pole module supply plug drawn BEFORE `drawProfileExtrudeX` for true overhang occlusion!
    drawScrewTerminalBlock3d(page, cam, {
      x: mx + 1.4,
      y: oy + 29.0,
      z: oz + 2.2,
      poles: 4,
      along: "x",
      pitch: 1.7,
      depth: 7.5,
      height: 3.8,
      tone: focused ? "shade" : "ghost",
    });

    drawProfileExtrudeX(page, cam, mx, mx + modW, shiftYZ(REVPI_STEPPED_PROFILE), mTone, {
      shadow: focused,
      dashed: mod.extra,
    });

    // Top X2 4-pole supply plug (present on DIO, DI, DO per boardPinouts.json!)
    if (mod.type === "revpi_dio" || mod.type === "revpi_di" || mod.type === "revpi_do") {
      drawScrewTerminalBlock3d(page, cam, {
        x: mx + 1.4,
        y: oy + 29.5,
        z: oz + 37.0,
        poles: 4,
        along: "x",
        pitch: 1.7,
        depth: 7.0,
        height: 3.2,
        tone: focused ? "shade" : "ghost",
      });
    }

    // Front nose top: 3 status LEDs (POWER, IN, OUT)
    for (let led = 0; led < 3; led++) {
      drawOnFaceY(page, cam, noseY, mx + 1.8 + led * 2.6, oz + 30.2, 1.4, 1.3, {
        fill: led === 0 && focused ? "#1D1D1F" : "#FFFFFF",
        stroke: mLine,
        lineWidth: 0.38,
      });
    }

    // Front nose body: THE REAL KUNBUS 28-PIN (2×14) VERTICAL SPRING-CLAMP CONNECTOR!
    // Protrudes 2.2 units from front nose (`y = oy + 49.5..51.7`), `z = oz + 11.2..29.4`
    const plugZ0 = oz + 11.2;
    const plugH = mod.type === "revpi_mio" ? 14.5 : 18.2;
    if (mod.type === "revpi_mio") {
      // MIO also has upper 4-pin X2 DIO block above the 28-pin plug
      drawSlab(
        page,
        cam,
        { x: mx + 2.2, y: oy + 49.5, w: modW - 4.4, d: 2.2, r: 0.3 },
        oz + 26.4,
        3.2,
        focused ? "shade" : "ghost"
      );
    }
    drawSlab(
      page,
      cam,
      { x: mx + 1.8, y: oy + 49.5, w: modW - 3.6, d: 2.3, r: 0.35 },
      plugZ0,
      plugH,
      focused ? "ink" : "ghost"
    );
    // 14 rows × 2 columns of spring-clamp wire entry orifices on the 28-pin front face!
    const plugFaceY = oy + 51.84;
    const rowStep = (plugH - 1.4) / 14;
    for (let r = 0; r < 14; r += 2) {
      const rz = plugZ0 + 0.8 + r * rowStep;
      drawOnFaceY(page, cam, plugFaceY, mx + 3.0, rz, 1.3, 0.9, {
        fill: "#FFFFFF",
      });
      drawOnFaceY(page, cam, plugFaceY, mx + modW - 4.3, rz, 1.3, 0.9, {
        fill: "#FFFFFF",
      });
    }

    midPts.push([mx + modW / 2, plugFaceY, plugZ0 + plugH * 0.68]);
    lowPts.push([mx + modW / 2, plugFaceY, plugZ0 + plugH * 0.28]);

    // Top PiBridge U-connector straddling the seam between module i-1 and module i
    // Sits in the top roof recess (`y = oy + 14..23`, `z = oz + 43.2`)!
    const bx = mx - modGap / 2 - 3.8;
    const bw = 7.6;
    const bridgeZ = opts.explodePiBridge ? oz + 50.5 : oz + 43.2;
    drawSlab(
      page,
      cam,
      { x: bx, y: oy + 14.5, w: bw, d: 8.5, r: 0.7 },
      bridgeZ,
      3.4,
      opts.explodePiBridge || opts.focusAll ? "ink" : "ghost"
    );
    if (i === 0) {
      firstBridgePt = [bx + bw / 2, oy + 18.7, bridgeZ + 1.7];
    }
    if (opts.explodePiBridge) {
      drawMotionArrow3d(
        page,
        cam,
        [bx + bw / 2, oy + 18.7, bridgeZ + 8.5],
        [bx + bw / 2, oy + 18.7, oz + 44.2],
        { dashedTrail: [bx + bw / 2, oy + 18.7, oz + 43.2] }
      );
    }
  });

  // 5. Optional Phoenix Contact PLC-RSC-24DC/21 6.2 mm Ultra-Slim DIN-Rail Relay Slices!
  let slimRelayCoil3d: Pt3 = [relayStartX + 1.7, oy + 38, oz + 12];
  let slimRelayContact3d: Pt3 = [relayStartX + 1.7, oy + 38, oz + 32];
  if (relaySlices > 0) {
    const sliceW = 3.4;
    const sliceGap = 0.35;
    for (let s = 0; s < relaySlices; s++) {
      const sx = relayStartX + s * (sliceW + sliceGap);
      drawProfileExtrudeX(
        page,
        cam,
        sx,
        sx + sliceW,
        shiftYZ(PHOENIX_SLIM_RELAY_PROFILE),
        s === 0 ? "focus" : "shade"
      );
      // Pluggable miniature white relay cartridge inserted in center front nose + ejector tab
      drawSlab(
        page,
        cam,
        { x: sx + 0.4, y: oy + 41.8, w: sliceW - 0.8, d: 2.2, r: 0.2 },
        oz + 16.5,
        10.5,
        s === 0 ? "ink" : "shade"
      );
    }
    slimRelayCoil3d = [relayStartX + 1.7, oy + 38.0, oz + 11.5];
    slimRelayContact3d = [relayStartX + 1.7, oy + 29.0, oz + 35.0];
  }

  const fallbackMid: Pt3 = [baseX + baseW - 6, oy + 36, oz + 37];
  const fallbackLow: Pt3 = [baseX + baseW - 6, oy + 36, oz + 6];

  return {
    basePower3d: [baseX + 3.8, oy + 37.5, oz + 1.2],
    psuPlus3d,
    psuMinus3d,
    piBridge3d: firstBridgePt,
    moduleConnectorMid3d: (idx: number) => midPts[idx] ?? midPts[0] ?? fallbackMid,
    moduleConnectorLow3d: (idx: number) => lowPts[idx] ?? lowPts[0] ?? fallbackLow,
    slimRelayCoil3d,
    slimRelayContact3d,
  };
}

// ---------------------------------------------------------------------------
// 4. Exact Part Silhouettes & Short Model Codes (Page 1 Visual Inventory Grid)
// ---------------------------------------------------------------------------

export type PartIconKind =
  | "pi"
  | "revpi_connect"
  | "revpi_core"
  | "revpi_compact"
  | "revpi_io"
  | "relay_board"
  | "ads_dac"
  | "mcp4728"
  | "mcp23017"
  | "pwm_010v"
  | "resistor"
  | "probe"
  | "transmitter"
  | "actuator"
  | "psu"
  | "din_relay";

export function classifyPartIcon(partName: string): PartIconKind {
  const s = partName.toLowerCase();
  if (s.includes("raspberry pi")) return "pi";
  if (s.includes("revpi compact")) return "revpi_compact";
  if (s.includes("revpi core")) return "revpi_core";
  if (
    s.includes("revpi dio") ||
    s.includes("revpi di ") ||
    s.includes("revpi do") ||
    s.includes("revpi aio") ||
    s.includes("revpi mio")
  ) {
    return "revpi_io";
  }
  if (s.includes("revpi")) return "revpi_connect";
  if (s.includes("interposing relay")) return "din_relay";
  if (s.includes("relay board") || s.includes("input board")) return "relay_board";
  if (s.includes("mcp23017")) return "mcp23017";
  if (s.includes("mcp4728")) return "mcp4728";
  if (s.includes("pwm to 0")) return "pwm_010v";
  if (s.includes("resistor")) return "resistor";
  if (s.includes("ds18b20") || s.includes("pt100") || s.includes("temperature probe")) {
    return "probe";
  }
  if (s.includes("power supply")) return "psu";
  if (s.includes("transmitter") || s.includes("loop-powered")) return "transmitter";
  if (s.includes("actuator")) return "actuator";
  return "ads_dac";
}

export function shortPartCode(partName: string): string {
  const s = partName.toLowerCase();
  if (s.includes("raspberry pi")) return "Raspberry Pi 4";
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
  if (s.includes("interposing relay")) return "PLC-RSC 24 V";
  if (s.includes("24 v dc power")) return "24 V DC PSU";
  if (s.includes("4–20 ma") || s.includes("4-20 ma")) return "4–20 mA";
  if (s.includes("0–10 v") || s.includes("0-10 v")) return "0–10 V";
  return partName.split("(")[0]!.trim().slice(0, 16);
}

/**
 * Renders the EXACT miniature 3D hardware model inside each Page 1 inventory card!
 */
export function drawPartSilhouette(page: PdfPage, kind: PartIconKind, box: Box2d): void {
  switch (kind) {
    case "pi": {
      const cam = fitIsoBounds({ x: [-3, 88], y: [0, 59], z: [0, 22] }, box, { pad: 2 });
      drawRaspberryPi3d(page, cam, 0, 0, 0);
      break;
    }
    case "revpi_connect":
    case "revpi_core":
    case "revpi_compact": {
      const platform: PlanPlatform =
        kind === "revpi_compact"
          ? "revpi_compact"
          : kind === "revpi_core"
            ? "revpi_core"
            : "revpi_connect";
      const w = kind === "revpi_compact" ? 56 : kind === "revpi_core" ? 14 : 24;
      const cam = fitIsoBounds({ x: [-6, w + 8], y: [2, 52], z: [-1, 46] }, box, {
        pad: 2,
        azimuth: 39,
        elevation: 28,
      });
      drawRevPiDinStack3d(page, cam, 0, 0, 0, {
        platform,
        modules: [],
        focusAll: true,
      });
      break;
    }
    case "revpi_io": {
      const dummyMod: PlanModule = {
        key: "revpi_dio#1",
        type: "revpi_dio",
        label: "RevPi DIO #1",
        address: null,
        extra: false,
        rows: [],
        channels: [],
      };
      const cam = fitIsoBounds({ x: [18, 36], y: [2, 53], z: [-1, 47] }, box, {
        pad: 2,
        azimuth: 39,
        elevation: 28,
      });
      drawScrewTerminalBlock3d(page, cam, {
        x: 21.4,
        y: 29.0,
        z: 2.2,
        poles: 4,
        along: "x",
        pitch: 1.7,
        depth: 7.5,
        height: 3.8,
      });
      drawProfileExtrudeX(page, cam, 20, 30.4, REVPI_STEPPED_PROFILE, "focus");
      drawScrewTerminalBlock3d(page, cam, {
        x: 21.4,
        y: 29.5,
        z: 37,
        poles: 4,
        along: "x",
        pitch: 1.7,
        depth: 7,
        height: 3.2,
      });
      drawSlab(page, cam, { x: 21.8, y: 49.5, w: 6.8, d: 2.3, r: 0.35 }, 11.2, 18.2, "ink");
      void dummyMod;
      break;
    }
    case "relay_board": {
      const cam = fitIsoBounds({ x: [0, 82], y: [0, 34], z: [0, 12] }, box, { pad: 2 });
      drawSongleRelay8Board3d(page, cam, 0, 0, 0);
      break;
    }
    case "ads_dac": {
      const cam = fitIsoBounds({ x: [0, 29], y: [0, 20], z: [0, 9] }, box, { pad: 2 });
      drawI2cModule3d(page, cam, 0, 0, 0, { type: "ads1115" });
      break;
    }
    case "mcp4728": {
      const cam = fitIsoBounds({ x: [0, 29], y: [0, 20], z: [0, 9] }, box, { pad: 2 });
      drawI2cModule3d(page, cam, 0, 0, 0, { type: "mcp4728" });
      break;
    }
    case "mcp23017": {
      const cam = fitIsoBounds({ x: [0, 41], y: [0, 21], z: [0, 7] }, box, { pad: 2 });
      drawI2cModule3d(page, cam, 0, 0, 0, { type: "mcp23017" });
      break;
    }
    case "pwm_010v": {
      const cam = fitIsoBounds({ x: [0, 27], y: [0, 27], z: [0, 10] }, box, { pad: 2 });
      drawPwm010vModule3d(page, cam, 0, 0, 0);
      break;
    }
    case "resistor": {
      const cam = fitIsoBounds({ x: [0, 22], y: [4, 18], z: [0, 8] }, box, { pad: 2 });
      drawAxialResistor3d(page, cam, 11, 11, 2, [1, 11, 3.8], [21, 11, 3.8]);
      break;
    }
    case "probe": {
      const cam = fitIsoBounds({ x: [0, 20], y: [0, 20], z: [0, 27] }, box, { pad: 2 });
      const top = drawStainlessProbe3d(page, cam, 11, 11, 0);
      drawWire3d(page, cam, [top, [3, 4, 25]], { variant: "double", endDot: false });
      break;
    }
    case "transmitter": {
      const cam = fitIsoBounds({ x: [0, 22], y: [0, 22], z: [0, 28] }, box, { pad: 2 });
      drawProcessTransmitter3d(page, cam, 11, 11, 0);
      break;
    }
    case "actuator": {
      const cam = fitIsoBounds({ x: [0, 22], y: [0, 22], z: [0, 21] }, box, { pad: 2 });
      drawActuatorMotor3d(page, cam, 11, 11, 0);
      break;
    }
    case "psu": {
      const cam = fitIsoBounds({ x: [-2, 18], y: [2, 46], z: [0, 44] }, box, {
        pad: 2,
        azimuth: 39,
        elevation: 28,
      });
      drawProfileExtrudeX(page, cam, 0, 15.8, MEANWELL_HDR_PROFILE, "focus");
      drawScrewTerminalBlock3d(page, cam, {
        x: 1.4,
        y: 26,
        z: 35.7,
        poles: 4,
        along: "x",
        pitch: 3.1,
        depth: 6.5,
        height: 3.2,
      });
      drawScrewTerminalBlock3d(page, cam, {
        x: 2.0,
        y: 26.5,
        z: 4.5,
        poles: 2,
        along: "x",
        pitch: 4.2,
        depth: 6.0,
        height: 3.0,
      });
      break;
    }
    case "din_relay": {
      const cam = fitIsoBounds({ x: [-1, 14], y: [2, 45], z: [1, 42] }, box, {
        pad: 2,
        azimuth: 39,
        elevation: 28,
      });
      for (let s = 0; s < 3; s++) {
        const sx = s * 3.8;
        drawProfileExtrudeX(
          page,
          cam,
          sx,
          sx + 3.4,
          PHOENIX_SLIM_RELAY_PROFILE,
          s === 1 ? "focus" : "shade"
        );
        drawSlab(page, cam, { x: sx + 0.4, y: 41.8, w: 2.6, d: 2.2, r: 0.2 }, 16.5, 10.5, "ink");
      }
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Hero Assembly (Page 1 Center Figure — True Hardware Proportions)
// ---------------------------------------------------------------------------

export function drawHeroAssembly3d(page: PdfPage, plan: WiringPlan, box: Box2d): void {
  if (plan.platform === "raspberry_pi") {
    const i2cMods = plan.modules.filter((m) =>
      ["mcp23017", "ads1115", "mcp4728"].includes(m.type)
    );
    const hasRelay = plan.counts.do > 0 || plan.counts.di > 0;
    const hasOw = plan.modules.some((m) => m.type === "onewire");
    const hasPwm = plan.modules
      .filter((m) => m.type === "gpio")
      .flatMap((m) => m.rows)
      .some((r) => r.cls === "ao");

    const cam = fitIsoBounds(
      { x: [-6, 158], y: [-8, 114], z: [-3, 28] },
      box,
      { pad: 8, azimuth: 41, elevation: 30 }
    );

    // Subtle mounting baseplate
    drawSlab(page, cam, { x: -5, y: -6, w: 162, d: 118, r: 4 }, -2.2, 2.2, "base");

    const activePins: number[] = [];
    if (i2cMods.length > 0) activePins.push(1, 3, 5, 6);
    if (hasOw) activePins.push(7, 9, 17);
    if (plan.counts.do > 0) activePins.push(11, 13, 15);
    if (plan.counts.ao > 0) activePins.push(12, 33);

    const pi = drawRaspberryPi3d(page, cam, 2, 4, 0, { activeHeaderPins: activePins });

    // Right bench column: real 10-pin I²C breakouts / DIP-28 MCP23017 (generously spaced by 28 mm!)
    i2cMods.slice(0, 3).forEach((mod, idx) => {
      const brk = drawI2cModule3d(page, cam, 102, 2 + idx * 28, 0, {
        type: mod.type,
        activePins: [0, 1, 2, 3],
      });
      if (idx === 0) {
        drawWire3d(page, cam, [
          pi.pin3d(3),
          [pi.pin3d(3)[0], -2, 16],
          [brk.pin3d(3)[0], -2, 16],
          brk.pin3d(3),
        ]);
        drawWire3d(
          page,
          cam,
          [
            pi.pin3d(5),
            [pi.pin3d(5)[0], -4, 17.5],
            [brk.pin3d(2)[0], -4, 17.5],
            brk.pin3d(2),
          ],
          { variant: "dashed" }
        );
      } else {
        drawWire3d(page, cam, [
          [108, 2 + (idx - 1) * 28 + 2.5, 9],
          [97, 2 + (idx - 1) * 28 + 15, 12],
          [97, 2 + idx * 28 + 2.5, 12],
          brk.pin3d(3),
        ]);
      }
    });

    if (hasPwm && i2cMods.length < 3) {
      const pwm = drawPwm010vModule3d(page, cam, 104, 2 + i2cMods.length * 28, 0);
      drawWire3d(page, cam, [
        pi.pin3d(12),
        [pi.pin3d(12)[0], -1, 15],
        [pwm.pwmIn3d[0], -1, 15],
        pwm.pwmIn3d,
      ]);
    }

    // Front bench row: real 8-channel Songle relay board
    if (hasRelay) {
      const rel = drawSongleRelay8Board3d(page, cam, 4, 70, 0);
      drawWire3d(page, cam, [
        pi.pin3d(11),
        [pi.pin3d(11)[0], 0, 16.5],
        [-2, 0, 16.5],
        [-2, 72, 12],
        rel.inPin3d(0),
      ]);
    }

    // Front-right corner: real stainless DS18B20 probe positioned clear of all 3 I²C slots!
    if (hasOw) {
      const probeX = i2cMods.length >= 3 ? 104 : 138;
      const probeY = i2cMods.length >= 3 ? 96 : 88;
      const probeTop = drawStainlessProbe3d(page, cam, probeX, probeY, 0);
      drawWire3d(
        page,
        cam,
        [
          pi.pin3d(7),
          [pi.pin3d(7)[0], -5, 19],
          [148, -5, 19],
          [148, probeY, 25],
          probeTop,
        ],
        { variant: "double" }
      );
    }
    return;
  }

  // KUNBUS RevPi Stepped DIN-Rail Stack + Mean Well HDR-30-24 + Phoenix Slim Relays
  const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
  const baseW =
    plan.platform === "revpi_compact"
      ? 54
      : plan.platform === "revpi_core"
        ? 11
        : 21;
  const hasDo = plan.counts.do > 0;
  const spanX = 24 + baseW + ioCount * 11 + (hasDo ? 20 : 0) + 12;

  const cam = fitIsoBounds(
    { x: [-10, spanX], y: [0, 54], z: [-1, 48] },
    box,
    { pad: 10, azimuth: 39, elevation: 28 }
  );

  const stack = drawRevPiDinStack3d(page, cam, 0, 0, 2, {
    platform: plan.platform,
    modules: plan.modules,
    showPsu: true,
    focusAll: true,
    showSlimRelays: hasDo,
  });

  // 24 V DC wires from Mean Well HDR upper +V/-V shelf down into RevPi bottom X4 Combicon plug
  drawWire3d(page, cam, [
    stack.psuPlus3d,
    [stack.psuPlus3d[0], 46, 44],
    [stack.psuPlus3d[0], 46, 1.0],
    [stack.basePower3d[0], 46, 1.0],
    stack.basePower3d,
  ]);
}

// ---------------------------------------------------------------------------
// 6. Step-by-Step 3D Scenes + Exact Datasheet 2D Circular Magnifiers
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
      const cam = fitIsoBounds({ x: [-4, 89], y: [0, 94], z: [0, 26] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 0, 0, 0, {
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
      const cam = fitIsoBounds({ x: [-3, 144], y: [-6, 68], z: [0, 22] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 0, 4, 0, {
        ghost: true,
        activeHeaderPins: [1, 3, 5, 6],
      });
      const count = Math.max(1, Math.min(2, i2cMods.length));
      let focusPt: Pt2 = iso(pi.pin3d(3), cam);
      for (let i = 0; i < count; i++) {
        const modType = i2cMods[i]?.type ?? "ads1115";
        const brk = drawI2cModule3d(page, cam, 98, 4 + i * 31, 0, {
          type: modType,
          activePins: [0, 1, 2, 3, 4],
        });
        if (i === 0) {
          drawWire3d(page, cam, [
            pi.pin3d(1),
            [pi.pin3d(1)[0], 0, 15],
            [brk.pin3d(0)[0], 0, 15],
            brk.pin3d(0),
          ]);
          drawWire3d(
            page,
            cam,
            [
              pi.pin3d(6),
              [pi.pin3d(6)[0], -2, 16.5],
              [brk.pin3d(1)[0], -2, 16.5],
              brk.pin3d(1),
            ],
            { variant: "dashed" }
          );
          drawWire3d(page, cam, [
            pi.pin3d(3),
            [pi.pin3d(3)[0], -4, 18],
            [brk.pin3d(3)[0], -4, 18],
            brk.pin3d(3),
          ]);
          drawWire3d(
            page,
            cam,
            [
              pi.pin3d(5),
              [pi.pin3d(5)[0], -6, 19.5],
              [brk.pin3d(2)[0], -6, 19.5],
              brk.pin3d(2),
            ],
            { variant: "dashed" }
          );
          focusPt = iso(brk.pin3d(4), cam);
        } else {
          drawWire3d(page, cam, [
            [106, 7, 9],
            [93, 18, 13],
            [93, 37, 13],
            brk.pin3d(3),
          ]);
        }
      }
      drawMagnifier2d(page, {
        target: focusPt,
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: (p, x, y, r) => drawZoomPiI2cBoard(p, x, y, r, i2cMods),
      });
      break;
    }

    case "pi_onewire": {
      const cam = fitIsoBounds({ x: [-3, 134], y: [-6, 62], z: [0, 27] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 0, 4, 0, {
        ghost: true,
        activeHeaderPins: [7, 9, 17],
      });
      // 3-pole terminal block + real axial 4.7 kOhm resistor + stainless DS18B20 probe
      drawScrewTerminalBlock3d(page, cam, {
        x: 96,
        y: 12,
        z: 0,
        poles: 3,
        along: "x",
        pitch: 5.2,
        depth: 7.0,
        height: 6.5,
        tone: "focus",
        activePoles: new Set([0, 1, 2]),
      });
      drawScrewdriverCue3d(page, cam, [104.3, 15.5, 7.0]);
      drawAxialResistor3d(page, cam, 101.5, 5.5, 3.0, [99.1, 12.5, 6.6], [104.3, 12.5, 6.6]);

      drawWire3d(page, cam, [
        pi.pin3d(17),
        [pi.pin3d(17)[0], -1, 16],
        [99.1, -1, 16],
        [99.1, 15.5, 6.6],
      ]);
      drawWire3d(
        page,
        cam,
        [
          pi.pin3d(7),
          [pi.pin3d(7)[0], -3, 17.5],
          [104.3, -3, 17.5],
          [104.3, 15.5, 6.6],
        ],
        { variant: "dashed" }
      );
      drawWire3d(page, cam, [
        pi.pin3d(9),
        [pi.pin3d(9)[0], -5, 19],
        [109.5, -5, 19],
        [109.5, 15.5, 6.6],
      ]);

      const probeTop = drawStainlessProbe3d(page, cam, 122, 44, 0);
      drawWire3d(
        page,
        cam,
        [[104.3, 19.0, 4.0], [104.3, 36, 4.0], [122, 36, 24.5], probeTop],
        { variant: "double" }
      );

      drawMagnifier2d(page, {
        target: iso([101.5, 5.5, 5.5], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomOneWirePullup,
      });
      break;
    }

    case "pi_ai_shunt": {
      const cam = fitIsoBounds({ x: [0, 106], y: [0, 56], z: [0, 30] }, stageBox, { pad: 6 });
      // Ghosted Mean Well 24 V loop PSU on left + real 10-pin ADS1115 breakout + axial 150 Ohm shunt + PG13.5 sensor
      drawProfileExtrudeX(
        page,
        cam,
        2,
        18,
        MEANWELL_HDR_PROFILE.map(([y, z]) => [y * 0.65, z * 0.62]),
        "ghost"
      );
      const adc = drawI2cModule3d(page, cam, 34, 18, 0, {
        type: "ads1115",
        activePins: [1, 6], // pin 2 = GND (idx 1), pin 7 = A0 (idx 6)!
      });
      // Real contoured 150 Ohm axial shunt resistor bridged between GND (idx 1) and A0 (idx 6)!
      drawAxialResistor3d(page, cam, 48.0, 10.0, 3.0, adc.pin3d(1), adc.pin3d(6));

      const tx = drawProcessTransmitter3d(page, cam, 88, 34, 0);

      // +24V -> Transmitter+ ; Transmitter- -> ADS1115 A0 (idx 6) ; PSU 0V -> ADS1115 GND (idx 1)
      drawWire3d(page, cam, [
        [7, 20, 23],
        [7, 3, 27],
        [tx.plus3d[0], 3, 27],
        tx.plus3d,
      ]);
      drawWire3d(page, cam, [
        tx.minus3d,
        [tx.minus3d[0], 48, 27],
        [adc.pin3d(6)[0], 48, 13],
        adc.pin3d(6),
      ]);
      drawWire3d(
        page,
        cam,
        [[13, 20, 23], [13, 42, 11], [adc.pin3d(1)[0], 42, 11], adc.pin3d(1)],
        { variant: "dashed" }
      );

      drawMagnifier2d(page, {
        target: iso([48.0, 10.0, 5.0], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomAds1115Shunt,
      });
      break;
    }

    case "pi_relay_do": {
      const cam = fitIsoBounds({ x: [-3, 136], y: [0, 88], z: [0, 24] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 0, 2, 0, {
        ghost: true,
        activeHeaderPins: [11, 13, 15, 4, 6],
      });
      const rel = drawSongleRelay8Board3d(page, cam, 18, 48, 0);
      drawScrewdriverCue3d(page, cam, rel.no3d(0));
      const motorTerm = drawActuatorMotor3d(page, cam, 118, 66, 0);

      drawWire3d(page, cam, [
        pi.pin3d(11),
        [pi.pin3d(11)[0], -2, 16],
        [-2, -2, 16],
        [-2, 50, 11],
        rel.inPin3d(0),
      ]);
      drawWire3d(
        page,
        cam,
        [rel.no3d(0), [rel.no3d(0)[0], 85, 8], [118, 85, 8], motorTerm],
        { variant: "double" }
      );

      drawMagnifier2d(page, {
        target: iso(rel.no3d(0), cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRelayContact,
      });
      break;
    }

    case "pi_ao_010v": {
      const hasDac = plan.modules.some((m) => m.type === "mcp4728");
      const cam = fitIsoBounds({ x: [-3, 136], y: [-4, 66], z: [0, 23] }, stageBox, { pad: 6 });
      const pi = drawRaspberryPi3d(page, cam, 0, 4, 0, {
        ghost: true,
        activeHeaderPins: hasDac ? [1, 3, 5, 6] : [12, 33, 6],
      });
      let outPt: Pt3;
      if (hasDac) {
        const dac = drawI2cModule3d(page, cam, 96, 8, 0, {
          type: "mcp4728",
          activePins: [0, 1, 2, 3, 6], // VA = idx 6
        });
        drawWire3d(page, cam, [
          pi.pin3d(3),
          [pi.pin3d(3)[0], -2, 16],
          [dac.pin3d(3)[0], -2, 16],
          dac.pin3d(3),
        ]);
        outPt = dac.pin3d(6);
        const motorTerm = drawActuatorMotor3d(page, cam, 118, 48, 0);
        drawWire3d(page, cam, [
          outPt,
          [outPt[0], 3.5, 13.5],
          [129, 3.5, 13.5],
          [129, 55, 12],
          motorTerm,
        ]);
      } else {
        const pwm = drawPwm010vModule3d(page, cam, 96, 8, 0);
        drawScrewdriverCue3d(page, cam, pwm.vout3d);
        drawWire3d(page, cam, [
          pi.pin3d(12),
          [pi.pin3d(12)[0], -2, 16],
          [pwm.pwmIn3d[0], -2, 16],
          pwm.pwmIn3d,
        ]);
        outPt = pwm.vout3d;
        const motorTerm = drawActuatorMotor3d(page, cam, 116, 48, 0);
        drawWire3d(page, cam, [outPt, [outPt[0], 42, 11], motorTerm]);
      }

      drawMagnifier2d(page, {
        target: iso(outPt, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: (p, x, y, r) => drawZoom010V(p, x, y, r, hasDac),
      });
      break;
    }

    case "revpi_rail": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const baseW =
        plan.platform === "revpi_compact" ? 54 : plan.platform === "revpi_core" ? 11 : 21;
      const spanX = baseW + ioCount * 11 + 14;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [0, 53], z: [-1, 63] },
        stageBox,
        { pad: 8, azimuth: 39, elevation: 28 }
      );
      const stack = drawRevPiDinStack3d(page, cam, 0, 0, 2, {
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
      const baseW =
        plan.platform === "revpi_compact" ? 54 : plan.platform === "revpi_core" ? 11 : 21;
      const spanX = 22 + baseW + ioCount * 11 + 14;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [0, 55], z: [-1, 50] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const stack = drawRevPiDinStack3d(page, cam, 0, 0, 2, {
        platform: plan.platform,
        modules: plan.modules,
        showPsu: true,
        focusPsu: true,
        focusBase: true,
      });
      drawScrewdriverCue3d(page, cam, stack.psuPlus3d);
      drawWire3d(page, cam, [
        stack.psuPlus3d,
        [stack.psuPlus3d[0], 46.5, 43],
        [stack.psuPlus3d[0], 46.5, 1.2],
        [stack.basePower3d[0], 46.5, 1.2],
        stack.basePower3d,
      ]);
      drawWire3d(
        page,
        cam,
        [
          stack.psuMinus3d,
          [stack.psuMinus3d[0], 48.5, 41],
          [stack.psuMinus3d[0], 48.5, 0.2],
          [stack.basePower3d[0] + 3.0, 48.5, 0.2],
          [stack.basePower3d[0] + 3.0, stack.basePower3d[1], stack.basePower3d[2]],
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
      const baseW =
        plan.platform === "revpi_compact" ? 54 : plan.platform === "revpi_core" ? 11 : 21;
      const spanX = baseW + ioCount * 11 + 36;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [0, 68], z: [-1, 46] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const focusTypes = new Set<PlanModuleType>([
        "revpi_dio",
        "revpi_do",
        "revpi_di",
        "revpi_mio",
      ]);
      const stack = drawRevPiDinStack3d(page, cam, 0, 0, 2, {
        platform: plan.platform,
        modules: plan.modules,
        focusModuleTypes: focusTypes,
        focusBase: plan.platform === "revpi_compact",
        showSlimRelays: true,
      });
      const dioIdx = Math.max(
        0,
        plan.modules
          .filter((m) => m.type.startsWith("revpi_"))
          .findIndex((m) => focusTypes.has(m.type))
      );
      const motorTerm = drawActuatorMotor3d(page, cam, spanX - 10, 56, 2);

      const outPt = stack.moduleConnectorLow3d(dioIdx);
      drawWire3d(page, cam, [
        outPt,
        [outPt[0], 56, outPt[2]],
        [stack.slimRelayCoil3d[0], 56, 13.5],
        stack.slimRelayCoil3d,
      ]);
      drawWire3d(
        page,
        cam,
        [
          stack.slimRelayContact3d,
          [stack.slimRelayContact3d[0], 29, 43],
          [spanX - 11, 29, 43],
          motorTerm,
        ],
        { variant: "double" }
      );

      drawMagnifier2d(page, {
        target: iso(outPt, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRevPiDio28Pin,
      });
      break;
    }

    case "revpi_analog": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const baseW =
        plan.platform === "revpi_compact" ? 54 : plan.platform === "revpi_core" ? 11 : 21;
      const spanX = baseW + ioCount * 11 + 28;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [0, 66], z: [-1, 46] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const focusTypes = new Set<PlanModuleType>(["revpi_aio", "revpi_mio"]);
      const stack = drawRevPiDinStack3d(page, cam, 0, 0, 2, {
        platform: plan.platform,
        modules: plan.modules,
        focusModuleTypes: focusTypes,
        focusBase: plan.platform === "revpi_compact",
      });
      const aioIdx = Math.max(
        0,
        plan.modules
          .filter((m) => m.type.startsWith("revpi_"))
          .findIndex((m) => focusTypes.has(m.type))
      );
      const tx = drawProcessTransmitter3d(page, cam, spanX - 10, 52, 2);

      const aiPt = stack.moduleConnectorLow3d(aioIdx);
      drawWire3d(page, cam, [aiPt, [aiPt[0], 58, aiPt[2]], [tx.minus3d[0], 58, 28.6], tx.minus3d]);

      drawMagnifier2d(page, {
        target: iso(aiPt, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRevPiAio28Pin,
      });
      break;
    }

    case "revpi_pt100": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const baseW =
        plan.platform === "revpi_compact" ? 54 : plan.platform === "revpi_core" ? 11 : 21;
      const spanX = baseW + ioCount * 11 + 26;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [0, 66], z: [-1, 46] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const focusTypes = new Set<PlanModuleType>(["revpi_aio"]);
      const stack = drawRevPiDinStack3d(page, cam, 0, 0, 2, {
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
      const probeTop = drawStainlessProbe3d(page, cam, spanX - 10, 52, 2);
      const rtdPt = stack.moduleConnectorMid3d(aioIdx);
      drawWire3d(
        page,
        cam,
        [rtdPt, [rtdPt[0], 56, rtdPt[2]], [spanX - 10, 56, 26.2], probeTop],
        { variant: "double" }
      );

      drawMagnifier2d(page, {
        target: iso(rtdPt, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        drawInside: drawZoomRevPiPt100Pins,
      });
      break;
    }
  }
}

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
      const cam = fitIsoBounds(
        { x: [0, 46], y: [0, 36], z: [0, 28] },
        { x: px + 8, y: py + 20, w: panelW - 16, h: panelH - 30 },
        { pad: 4 }
      );
      drawSlab(page, cam, { x: 4, y: 8, w: 38, d: 24, r: 2 }, 0, 2.5, "focus", { shadow: true });
      drawSlab(page, cam, { x: 4, y: 5, w: 38, d: 3, r: 1.2 }, 2.5, 22, "ink");
      drawSlab(page, cam, { x: 6.5, y: 8.1, w: 33, d: 0.5, r: 0.3 }, 5, 17, "part");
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
// 7. Datasheet-Exact 2D Pinout Blueprints Inside Circular Magnifiers
// ---------------------------------------------------------------------------

function drawZoomPiHeaderPin1(page: PdfPage, cx: number, cy: number, r: number): void {
  // Exact top-left PCB corner of Raspberry Pi 4B: M2.5 mounting hole (3.5, 3.5),
  // J8 silkscreen, and Pins 1..10 with Pin 1's square solder pad!
  const bw = r * 1.62;
  const bh = r * 1.12;
  const bx = cx - bw * 0.44;
  const by = cy - bh / 2;

  // Rounded top-left PCB corner (extending off right/bottom of lens like a real board crop!)
  page.roundRect(bx - 12, by, bw + 26, bh + 24, 9, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.1,
  });
  // Official M2.5 mounting hole at top-left corner with annular copper ring
  const mHx = bx - 1.5;
  const mHy = cy;
  page.circle(mHx, mHy, 6.2, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.85 });
  page.circle(mHx, mHy, 3.0, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.85 });
  page.text("J8", bx - 1.5, by + 10.5, {
    size: 4.8,
    font: "mono",
    color: "#6E6E73",
    align: "center",
  });

  // 2×5 section of J8 40-pin shroud
  const shroudX = bx + 9;
  const shroudW = bw - 10;
  const shroudY = cy - 11;
  const shroudH = 22;
  page.rect(shroudX, shroudY, shroudW, shroudH, { fill: "#1D1D1F" });
  // White silkscreen outline + Pin-1 corner bevel mark on PCB
  page.polyline(
    [
      [shroudX - 1.8, shroudY + shroudH - 9],
      [shroudX - 1.8, shroudY + shroudH + 1.8],
      [shroudX + 9, shroudY + shroudH + 1.8],
    ],
    { stroke: "#1D1D1F", lineWidth: 0.9 }
  );

  const cols = 5;
  const pitch = (shroudW - 4) / cols;
  const yEven = shroudY + 5.8;
  const yOdd = shroudY + shroudH - 5.8;
  const evenNames = ["5V", "5V", "GND", "TX", "RX"];
  const oddNames = ["3V3", "SDA", "SCL", "1W", "GND"];

  for (let c = 0; c < cols; c++) {
    const px = shroudX + 2 + (c + 0.5) * pitch;
    const pEven = c * 2 + 2;
    const pOdd = c * 2 + 1;

    page.text(`${pEven}`, px, shroudY - 8.2, {
      size: 5.6,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
    page.text(evenNames[c]!, px, shroudY - 2.2, {
      size: 4.4,
      font: "mono",
      color: "#6E6E73",
      align: "center",
    });
    // Square gold header post inside circular pad
    page.circle(px, yEven, 2.9, { fill: "#FFFFFF" });
    page.rect(px - 1.1, yEven - 1.1, 2.2, 2.2, { fill: "#1D1D1F" });

    if (pOdd === 1) {
      page.rect(px - 3.8, yOdd - 3.8, 7.6, 7.6, { fill: "#FFFFFF" });
      page.rect(px - 1.3, yOdd - 1.3, 2.6, 2.6, { fill: "#1D1D1F" });
    } else {
      page.circle(px, yOdd, 2.9, { fill: "#FFFFFF" });
      page.rect(px - 1.1, yOdd - 1.1, 2.2, 2.2, { fill: "#1D1D1F" });
    }

    page.text(oddNames[c]!, px, shroudY + shroudH + 6.8, {
      size: 4.4,
      font: "mono",
      color: pOdd === 1 ? "#1D1D1F" : "#6E6E73",
      align: "center",
    });
    page.text(`${pOdd}`, px, shroudY + shroudH + 13.8, {
      size: 6.0,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
  }
}

/**
 * Exact 2D blueprint of the real 10-pin `ADS1115` / `MCP4728` breakout PCB
 * (or notched `DIP-28 MCP23017` when only `mcp23017` is used!), matching
 * `boardPinouts.json` & `BoardDrawings.tsx` pin-for-pin!
 */
function drawZoomPiI2cBoard(
  page: PdfPage,
  cx: number,
  cy: number,
  r: number,
  i2cMods: readonly PlanModule[]
): void {
  const firstType = i2cMods[0]?.type ?? "ads1115";
  if (firstType === "mcp23017") {
    // True DIP-28 top-down blueprint (notch at top, pins 9..13 VDD/VSS/NC/SCL/SDA & 15..18 A0..A2/RST)
    const bx = cx - 18;
    const by = cy - r * 0.76;
    const bw = 36;
    const bh = r * 1.52;
    page.roundRect(bx, by, bw, bh, 2.5, {
      fill: "#FFFFFF",
      stroke: "#1D1D1F",
      lineWidth: 1.05,
    });
    // Half-moon DIP notch at top center
    page.circle(cx, by, 4.5, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.85 });
    page.text("MCP23017", cx, cy - 14, {
      size: 4.8,
      font: "mono",
      color: "#6E6E73",
      align: "center",
    });
    const leftPins: [string, string, string][] = [
      ["9", "VDD", "1"],
      ["10", "VSS", "6"],
      ["12", "SCL", "5"],
      ["13", "SDA", "3"],
    ];
    leftPins.forEach(([pNum, name, piPin], idx) => {
      const py = cy - 4 + idx * 9.5;
      page.rect(bx - 5, py - 2, 5, 4, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.7 });
      page.text(`${pNum}:${name}`, bx + 2.5, py + 1.6, {
        size: 4.5,
        font: "mono",
        color: "#1D1D1F",
      });
      page.line(cx - r * 0.76 + 10, py, bx - 5, py, {
        stroke: "#1D1D1F",
        lineWidth: 1.0,
        dash: idx % 2 === 1 ? [2, 1.5] : undefined,
      });
      page.circle(cx - r * 0.76 + 6, py, 3.8, { fill: "#1D1D1F" });
      page.text(piPin, cx - r * 0.76 + 6, py + 1.7, {
        size: 4.8,
        font: "bold",
        color: "#FFFFFF",
        align: "center",
      });
    });
    const rightPins = ["18:RST→3V3", "17:A2", "16:A1", "15:A0"];
    rightPins.forEach((lbl, idx) => {
      const py = cy - 4 + idx * 9.5;
      page.rect(bx + bw, py - 2, 5, 4, { fill: "#F4F4F6", stroke: "#1D1D1F", lineWidth: 0.7 });
      page.text(lbl, bx + bw + 6.5, py + 1.6, {
        size: 4.3,
        font: "mono",
        color: "#1D1D1F",
      });
    });
    return;
  }

  // Real 10-pin ADS1115 / MCP4728 Breakout PCB blueprint (`VDD, GND, SCL, SDA, ADDR/LDAC, ALRT/RDY, A0..A3`)
  const isDac = firstType === "mcp4728";
  const pins = isDac
    ? ["VCC", "GND", "SCL", "SDA", "LDAC", "RDY", "VA", "VB", "VC", "VD"]
    : ["VDD", "GND", "SCL", "SDA", "ADDR", "ALRT", "A0", "A1", "A2", "A3"];

  const pcbX = cx - 4;
  const pcbW = r * 0.78;
  const pcbH = r * 1.38;
  const pcbY = cy - pcbH / 2;

  page.roundRect(pcbX, pcbY, pcbW, pcbH, 4, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  // Two right-side mounting holes + center MSOP-10 IC with 2×5 leads!
  page.circle(pcbX + pcbW - 6.5, pcbY + 6.5, 2.8, {
    fill: "#F4F4F6",
    stroke: "#1D1D1F",
    lineWidth: 0.7,
  });
  page.circle(pcbX + pcbW - 6.5, pcbY + pcbH - 6.5, 2.8, {
    fill: "#F4F4F6",
    stroke: "#1D1D1F",
    lineWidth: 0.7,
  });
  const icX = pcbX + pcbW - 17;
  const icY = cy - 9;
  for (let l = 0; l < 5; l++) {
    page.line(icX - 2.2, icY + 2 + l * 3.5, icX + 12.2, icY + 2 + l * 3.5, {
      stroke: "#1D1D1F",
      lineWidth: 0.75,
    });
  }
  page.rect(icX, icY, 10, 18, { fill: "#1D1D1F" });
  page.circle(icX + 2.4, icY + 2.6, 0.9, { fill: "#FFFFFF" });

  // All 10 real through-hole pads down the left edge of the breakout PCB!
  const stepY = (pcbH - 11) / 9;
  const padX = pcbX + 6.2;
  const piBusPins: Record<number, [string, boolean]> = {
    0: ["1", false], // Pi Pin 1 (3V3) -> VDD/VCC
    1: ["6", true], // Pi Pin 6 (GND) -> GND
    2: ["5", true], // Pi Pin 5 (SCL) -> SCL
    3: ["3", false], // Pi Pin 3 (SDA) -> SDA
  };

  pins.forEach((name, idx) => {
    const py = pcbY + 5.5 + idx * stepY;
    page.circle(padX, py, 2.1, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.75 });
    page.circle(padX, py, 0.85, { fill: "#1D1D1F" });
    page.text(name, padX + 4.0, py + 1.6, {
      size: 4.3,
      font: idx <= 4 ? "bold" : "mono",
      color: "#1D1D1F",
    });

    const bus = piBusPins[idx];
    if (bus) {
      const [piNum, dashed] = bus;
      const bx = cx - r * 0.57;
      page.circle(bx, py, 3.6, { fill: "#1D1D1F" });
      page.text(piNum, bx, py + 1.6, {
        size: 4.6,
        font: "bold",
        color: "#FFFFFF",
        align: "center",
      });
      page.line(bx + 4.0, py, padX - 2.1, py, {
        stroke: "#1D1D1F",
        lineWidth: 1.1,
        dash: dashed ? [2.2, 1.6] : undefined,
      });
    }
  });

  // ADDR / LDAC jumper strapping callout on left-bottom
  const strapY = pcbY + 5.5 + 4 * stepY;
  const addrTargets = ["GND", "VDD", "SDA", "SCL"];
  const num = Number(i2cMods[0]?.key.split("#")[1] ?? 1);
  const targetName = isDac ? "GND" : addrTargets[(num - 1) % 4]!;
  page.polyline(
    [
      [padX - 2.1, strapY],
      [cx - r * 0.62, strapY],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.0 }
  );
  page.text(`→${targetName}`, cx - r * 0.62, strapY + 7.2, {
    size: 4.8,
    font: "mono",
    color: "#1D1D1F",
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

  // Contoured axial 4.7 kOhm pull-up resistor between 3V3 and GPIO4
  const rx = cx - 5;
  page.line(rx, y3v, rx, yDq, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.circle(rx, y3v, 2.0, { fill: "#1D1D1F" });
  page.circle(rx, yDq, 2.0, { fill: "#1D1D1F" });
  page.roundRect(rx - 4.0, y3v + 4, 8.0, 12, 2.4, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  for (const by of [y3v + 6.8, y3v + 9.8, y3v + 12.8]) {
    page.line(rx - 3.3, by, rx + 3.3, by, { stroke: "#1D1D1F", lineWidth: 0.9 });
  }
  page.text("4.7 kΩ", rx + 5.8, y3v + 12, { size: 5.7, font: "bold", color: "#1D1D1F" });

  // Waterproof DS18B20 stainless sheath + crimped hex collar at bottom-right (well inside circle)
  const px = cx + 25;
  page.line(px - 3.5, y3v, px - 3.5, cy + 19, { stroke: "#1D1D1F", lineWidth: 1.0 });
  page.line(px, yDq, px, cy + 19, { stroke: "#1D1D1F", lineWidth: 1.0, dash: [2, 1.5] });
  page.line(px + 3.5, yGnd, px + 3.5, cy + 19, { stroke: "#1D1D1F", lineWidth: 1.0 });
  page.rect(px - 4.5, cy + 18, 9, 3.8, { fill: "#1D1D1F" });
  page.roundRect(px - 3.6, cy + 21.8, 7.2, 12.5, 3.3, {
    fill: "#F4F4F6",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
}

/**
 * Exact 2D close-up of the real 10-pin `ADS1115` breakout pads (`GND` pad #2 and
 * `A0..A3` pads #7..10) with an axial `150 Ω` shunt resistor across `A0` & `GND`!
 */
function drawZoomAds1115Shunt(page: PdfPage, cx: number, cy: number, r: number): void {
  const pcbX = cx + 12;
  const pcbW = r * 0.68;
  const pcbY = cy - 34;
  const pcbH = 68;

  page.roundRect(pcbX, pcbY, pcbW, pcbH, 4, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  page.text("ADS1115", pcbX + 5, pcbY + 8.5, {
    size: 5.0,
    font: "bold",
    color: "#1D1D1F",
  });

  // Real breakout pads shown in vertical order: GND, ..., A0, A1, A2, A3
  const padX = pcbX + 6.5;
  const rows: [string, number][] = [
    ["GND", cy - 17],
    ["A0", cy + 5],
    ["A1", cy + 14],
    ["A2", cy + 23],
  ];
  rows.forEach(([lbl, py]) => {
    page.circle(padX, py, 2.4, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.8 });
    page.circle(padX, py, 0.9, { fill: "#1D1D1F" });
    page.text(lbl, padX + 4.5, py + 1.8, {
      size: 5.2,
      font: lbl === "GND" || lbl === "A0" ? "bold" : "mono",
      color: "#1D1D1F",
    });
  });
  // Ellipsis dots between GND (pin 2) and A0 (pin 7)
  page.circle(padX, cy - 8, 0.7, { fill: "#86868B" });
  page.circle(padX, cy - 4.5, 0.7, { fill: "#86868B" });

  const yGnd = cy - 17;
  const yA0 = cy + 5;

  // Axial 150 Ohm resistor bridged across GND and A0
  const sx = cx - 2;
  page.line(sx, yGnd, padX - 2.4, yGnd, {
    stroke: "#1D1D1F",
    lineWidth: 1.25,
    dash: [2.6, 1.8],
  });
  page.line(sx, yA0, padX - 2.4, yA0, { stroke: "#1D1D1F", lineWidth: 1.3 });
  page.line(sx, yGnd, sx, yA0, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.circle(sx, yGnd, 1.9, { fill: "#1D1D1F" });
  page.circle(sx, yA0, 1.9, { fill: "#1D1D1F" });
  page.roundRect(sx - 4.2, cy - 13, 8.4, 14, 2.4, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  for (const by of [cy - 9.8, cy - 6.3, cy - 2.8]) {
    page.line(sx - 3.4, by, sx + 3.4, by, { stroke: "#1D1D1F", lineWidth: 0.85 });
  }
  page.text("150 Ω", sx - 6.8, cy - 4.5, {
    size: 5.8,
    font: "bold",
    color: "#1D1D1F",
    align: "right",
  });

  // 2-wire 4-20 mA transmitter loop on left
  const lx = cx - r * 0.74;
  page.text("0V", lx + 2, yGnd + 2, { size: 5.4, font: "mono", color: "#1D1D1F" });
  page.line(lx + 13, yGnd, sx, yGnd, {
    stroke: "#1D1D1F",
    lineWidth: 1.2,
    dash: [2.6, 1.8],
  });

  page.text("+24V", lx, cy + 21, { size: 5.4, font: "mono", color: "#1D1D1F" });
  page.polyline(
    [
      [lx + 20, cy + 19],
      [cx - 21, cy + 19],
      [cx - 21, cy + 12],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.2 }
  );
  page.circle(cx - 21, yA0, 6.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.text("mA", cx - 21, yA0 + 1.8, {
    size: 5.0,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(cx - 14.5, yA0, sx, yA0, { stroke: "#1D1D1F", lineWidth: 1.3 });
}

function drawZoomRelayContact(page: PdfPage, cx: number, cy: number, r: number): void {
  // Real Songle 3-pole terminal block [ NC | COM | NO ] with PCB switch-contact silkscreen above!
  const bw = r * 1.34;
  const bx = cx - bw / 2;
  const by = cy - 22;
  const xs = [bx + bw * 0.18, bx + bw * 0.5, bx + bw * 0.82];

  // Real silkscreen relay contact symbol above the 3 screws (COM wiper resting on NC, open to NO)
  page.line(xs[0]!, by, xs[0]!, by - 7, { stroke: "#6E6E73", lineWidth: 0.8 });
  page.line(xs[1]!, by, xs[1]!, by - 4, { stroke: "#1D1D1F", lineWidth: 0.95 });
  page.line(xs[1]!, by - 4, xs[0]! + 2, by - 7.5, { stroke: "#1D1D1F", lineWidth: 0.95 });
  page.line(xs[2]!, by, xs[2]!, by - 7, { stroke: "#1D1D1F", lineWidth: 0.95 });
  page.circle(xs[2]!, by - 7, 1.2, { fill: "#1D1D1F" });

  page.roundRect(bx, by, bw, 21, 2.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  // Partition dividers between the 3 screw cages
  page.line(bx + bw / 3, by, bx + bw / 3, by + 21, { stroke: "#D2D2D7", lineWidth: 0.65 });
  page.line(bx + (bw * 2) / 3, by, bx + (bw * 2) / 3, by + 21, {
    stroke: "#D2D2D7",
    lineWidth: 0.65,
  });

  const labels = ["NC", "COM", "NO"];
  xs.forEach((x, i) => {
    page.circle(x, by + 7.5, 3.5, {
      fill: i === 0 ? "#F4F4F6" : "#FFFFFF",
      stroke: "#1D1D1F",
      lineWidth: 0.85,
    });
    page.line(x - 2.2, by + 6.4, x + 2.2, by + 8.6, { stroke: "#1D1D1F", lineWidth: 0.7 });
    page.text(labels[i]!, x, by + 18, {
      size: 5.6,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
  });

  page.polyline(
    [
      [cx - r * 0.68, cy + 13],
      [xs[1]!, cy + 13],
      [xs[1]!, by + 21],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.35 }
  );
  page.text("+24V", cx - r * 0.68, cy + 10, { size: 5.5, font: "mono", color: "#1D1D1F" });

  page.polyline(
    [
      [xs[2]!, by + 21],
      [xs[2]!, cy + 21],
      [cx + 7, cy + 21],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.35 }
  );
  page.circle(cx - 1, cy + 22, 7.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  page.text("M", cx - 1, cy + 24.4, {
    size: 6.6,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(cx - 8.5, cy + 22, cx - r * 0.68, cy + 22, {
    stroke: "#1D1D1F",
    lineWidth: 1.25,
    dash: [2.8, 2],
  });
  page.text("0V", cx - r * 0.68, cy + 29, { size: 5.4, font: "mono", color: "#1D1D1F" });
}

function drawZoom010V(
  page: PdfPage,
  cx: number,
  cy: number,
  r: number,
  hasDac: boolean
): void {
  const bw = 28;
  const lx = cx - r * 0.76;
  const rx = cx + r * 0.76 - bw;
  page.roundRect(lx, cy - 20, bw, 40, 3, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  if (hasDac) {
    page.text("MCP4728", lx + bw / 2, cy - 11, {
      size: 4.4,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
    page.text("VA..D", lx + bw - 3, cy + 1, {
      size: 4.8,
      font: "mono",
      color: "#1D1D1F",
      align: "right",
    });
    page.text("GND", lx + bw - 3, cy + 13, {
      size: 4.8,
      font: "mono",
      color: "#1D1D1F",
      align: "right",
    });
  } else {
    // Draw Bourns trimmer pot + 2-pole screw cage on PWM module!
    page.rect(lx + 4, cy - 15, 7, 11, {
      fill: "#F4F4F6",
      stroke: "#1D1D1F",
      lineWidth: 0.7,
    });
    page.circle(lx + 7.5, cy - 12, 1.6, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.6 });
    page.circle(lx + bw - 6, cy - 1, 2.4, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.75 });
    page.circle(lx + bw - 6, cy + 12, 2.4, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.75 });
  }

  page.roundRect(rx, cy - 20, bw, 40, 3, {
    fill: "#F7F7F9",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.circle(rx + bw / 2, cy + 3, 7.0, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.text("M", rx + bw / 2, cy + 5.4, {
    size: 6.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });

  page.line(lx + bw, cy - 1, rx, cy - 1, { stroke: "#1D1D1F", lineWidth: 1.4 });
  page.text("0–10V", cx, cy - 4, {
    size: 5.2,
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
    size: 5.2,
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
  // True width proportions: Connect = 2× width of 22.5 mm I/O modules; Core = 1× width!
  const ioMods = plan.modules
    .filter((m) => m.type.startsWith("revpi_"))
    .slice(0, 3)
    .map((m) => m.type.replace("revpi_", "").toUpperCase());
  const baseWide = plan.platform !== "revpi_core";
  const unitW = Math.min(18, (r * 1.54) / ((baseWide ? 2 : 1) + ioMods.length));
  const baseW = baseWide ? unitW * 2 : unitW;
  const totalW = baseW + ioMods.length * unitW;
  const startX = cx - totalW / 2;

  // TH35 DIN rail bar behind modules
  page.rect(cx - r * 0.78, cy + 1, r * 1.56, 9, {
    fill: "#ECECEF",
    stroke: "#1D1D1F",
    lineWidth: 0.75,
  });

  // Base module (Connect 45 mm / Core 22.5 mm)
  page.roundRect(startX + 0.8, cy - 15, baseW - 1.6, 38, 2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  // Dual RJ45 outlines on Connect front
  if (baseWide) {
    page.rect(startX + 4, cy + 5, baseW / 2 - 5, 8, {
      fill: "#F4F4F6",
      stroke: "#1D1D1F",
      lineWidth: 0.6,
    });
    page.rect(startX + baseW / 2 + 1, cy + 5, baseW / 2 - 5, 8, {
      fill: "#F4F4F6",
      stroke: "#1D1D1F",
      lineWidth: 0.6,
    });
  }
  const baseLabel =
    plan.platform === "revpi_compact"
      ? "COMPACT"
      : plan.platform === "revpi_core"
        ? "CORE"
        : "CONNECT";
  page.text(baseLabel, startX + baseW / 2, cy - 2, {
    size: plan.platform === "revpi_compact" ? 4.4 : 4.8,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });

  // Narrow 22.5 mm I/O modules + top PiBridge U-connectors
  ioMods.forEach((name, idx) => {
    const x = startX + baseW + idx * unitW;
    page.roundRect(x + 0.8, cy - 15, unitW - 1.6, 38, 2, {
      fill: "#FFFFFF",
      stroke: "#1D1D1F",
      lineWidth: 0.95,
    });
    page.rect(x + 3.2, cy - 4, unitW - 6.4, 21, {
      fill: "#27272A",
    });
    page.text(name, x + unitW / 2, cy - 7.5, {
      size: 4.5,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });

    // Top PiBridge U-plug straddling seam `x`
    page.roundRect(x - 4.5, cy - 23, 9, 7, 1.5, { fill: "#1D1D1F" });
    page.line(x, cy - 33, x, cy - 25, { stroke: "#1D1D1F", lineWidth: 1.35 });
    page.polygon(
      [
        [x, cy - 23.5],
        [x - 2.2, cy - 27.5],
        [x + 2.2, cy - 27.5],
      ],
      { fill: "#1D1D1F" }
    );
  });
}

function drawZoomRevPiPowerX4(page: PdfPage, cx: number, cy: number, r: number): void {
  // Real KUNBUS X4 4-pole flanged Combicon pluggable screw connector: [ 1:+24V | 2:0V | 3:— | 4:FE ]
  const bw = r * 1.36;
  const bx = cx - bw / 2;
  const by = cy - 24;
  const pw = bw / 4;

  // Flanged locking ears on left & right of Combicon plug
  page.roundRect(bx - 5, by + 3, bw + 10, 17, 2, {
    fill: "#52525B",
    stroke: "#1D1D1F",
    lineWidth: 0.85,
  });
  page.roundRect(bx, by, bw, 24, 2.5, { fill: "#1D1D1F" });
  page.text("X4", bx - 2.5, by - 2.5, { size: 5.5, font: "bold", color: "#1D1D1F" });

  const names = ["+24V", "0V", "—", "FE"];
  names.forEach((n, i) => {
    const px = bx + (i + 0.5) * pw;
    // Slotted captive screw + pin number
    page.circle(px, by + 8, 3.6, { fill: "#FFFFFF" });
    page.line(px - 2.2, by + 7, px + 2.2, by + 9, { stroke: "#1D1D1F", lineWidth: 0.75 });
    page.text(n, px, by + 19.5, {
      size: 5.2,
      font: "bold",
      color: "#FFFFFF",
      align: "center",
    });
    if (i !== 2) {
      page.line(px, by + 24, px, cy + 20, {
        stroke: "#1D1D1F",
        lineWidth: 1.4,
        dash: i === 1 ? [2.8, 2] : undefined,
      });
    }
  });
  const feX = bx + 3.5 * pw;
  page.line(feX - 5.5, cy + 20, feX + 5.5, cy + 20, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.line(feX - 3.5, cy + 22.8, feX + 3.5, cy + 22.8, { stroke: "#1D1D1F", lineWidth: 1.0 });
  page.line(feX - 1.6, cy + 25.5, feX + 1.6, cy + 25.5, { stroke: "#1D1D1F", lineWidth: 1.0 });
}

/**
 * Exact 2D close-up of the KUNBUS `RevPi DIO` 28-pin (`2×14`) spring-clamp connector
 * (pins `15: O_1`, `16: O_2`, `17: O_3`, `18: O_4` with square wire orifices & side
 * push-release tabs from `boardPinouts.json`) driving the `6.2 mm` `PLC-RSC` slim relay!
 */
function drawZoomRevPiDio28Pin(page: PdfPage, cx: number, cy: number, r: number): void {
  // Left: section of KUNBUS 28-pin 2-column spring-clamp plug (pins 15..20 = O_1..O_6)
  const plugX = cx - r * 0.74;
  const plugW = 34;
  const plugY = cy - 26;
  const plugH = 52;
  page.roundRect(plugX, plugY, plugW, plugH, 2.5, {
    fill: "#27272A",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  const pairs: [string, string][] = [
    ["15", "16"],
    ["17", "18"],
    ["19", "20"],
  ];
  pairs.forEach(([pL, pR], row) => {
    const ry = plugY + 12 + row * 14;
    // Left & right spring-clamp push tabs + round wire orifices
    page.rect(plugX + 2.2, ry - 2.5, 2.5, 5, { fill: "#FFFFFF" });
    page.circle(plugX + 9.5, ry, 2.6, { fill: "#FFFFFF" });
    page.text(pL, plugX + 9.5, ry + 7.2, {
      size: 4.3,
      font: "mono",
      color: "#E4E4E7",
      align: "center",
    });

    page.circle(plugX + plugW - 9.5, ry, 2.6, { fill: "#FFFFFF" });
    page.rect(plugX + plugW - 4.7, ry - 2.5, 2.5, 5, { fill: "#FFFFFF" });
    page.text(pR, plugX + plugW - 9.5, ry + 7.2, {
      size: 4.3,
      font: "mono",
      color: "#E4E4E7",
      align: "center",
    });
  });

  // Middle: Phoenix Contact 6.2 mm PLC-RSC slim relay slice (A1/A2 coil, 11/14 contact)
  const relX = cx - 4;
  const relW = 22;
  page.roundRect(relX, cy - 24, relW, 48, 2, {
    fill: "#F7F7F9",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("14", relX + relW / 2, cy - 14, {
    size: 5.0,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("11", relX + relW / 2, cy - 5, {
    size: 5.0,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(relX + 3, cy + 1, relX + relW - 3, cy + 1, { stroke: "#D2D2D7", lineWidth: 0.6 });
  page.text("A1", relX + relW / 2, cy + 10, {
    size: 5.0,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("A2", relX + relW / 2, cy + 19, {
    size: 5.0,
    font: "mono",
    color: "#6E6E73",
    align: "center",
  });

  // Pin 15 (O_1) -> Relay A1
  const p15x = plugX + 9.5;
  const p15y = plugY + 12;
  page.polyline(
    [
      [p15x, p15y],
      [cx - 8, p15y],
      [cx - 8, cy + 8],
      [relX, cy + 8],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.35 }
  );

  // Relay 14 -> Motor (M) on right
  const mx = cx + 31;
  page.line(relX + relW, cy - 16, mx, cy - 16, { stroke: "#1D1D1F", lineWidth: 1.35 });
  page.line(mx, cy - 16, mx, cy - 4, { stroke: "#1D1D1F", lineWidth: 1.35 });
  page.circle(mx, cy + 3.5, 7.2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("M", mx, cy + 6, {
    size: 6.4,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
}

/**
 * Exact 2D close-up of the KUNBUS `RevPi AIO` 28-pin connector bottom rows
 * (`Pin 28: AI1+`, `Pin 26: AI1 shunt`, `Pin 24: AI1−` from `boardPinouts.json` lines 1296–1342!):
 * Shows the real KUNBUS `28 ↔ 26` current-shunt wire jumper + 2-wire `4–20 mA` loop!
 */
function drawZoomRevPiAio28Pin(page: PdfPage, cx: number, cy: number, r: number): void {
  const plugX = cx + 6;
  const plugW = r * 0.72;
  const plugY = cy - 27;
  const plugH = 54;

  page.roundRect(plugX, plugY, plugW, plugH, 2.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  page.text("AIO", plugX + plugW / 2, plugY + 9, {
    size: 5.4,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });

  // Exact RevPi AIO right-column pins for AI1: 24 (AI1-), 26 (shunt), 28 (AI1+)
  const pins: [string, string, number][] = [
    ["24", "AI−", cy - 10],
    ["26", "SHNT", cy + 4],
    ["28", "AI+", cy + 18],
  ];
  const holeX = plugX + 7;
  pins.forEach(([num, lbl, py]) => {
    page.circle(holeX, py, 2.4, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.85 });
    page.circle(holeX, py, 1.0, { fill: "#1D1D1F" });
    page.text(`${num}:${lbl}`, holeX + 4.5, py + 1.8, {
      size: 4.8,
      font: "mono",
      color: "#1D1D1F",
    });
  });

  // Real KUNBUS 4-20 mA jumper loop bridging Pin 28 (AI1+) and Pin 26 (AI1 shunt)!
  page.polyline(
    [
      [holeX - 2.4, cy + 4],
      [plugX - 5, cy + 4],
      [plugX - 5, cy + 18],
      [holeX - 2.4, cy + 18],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.25 }
  );

  // +24V -> (mA) -> Pin 28 (AI1+); Pin 24 (AI1-) -> 0V
  const sx = cx - 22;
  page.text("0V", sx - 11, cy - 8, { size: 5.3, font: "mono", color: "#1D1D1F" });
  page.line(sx + 1, cy - 10, holeX - 2.4, cy - 10, {
    stroke: "#1D1D1F",
    lineWidth: 1.2,
    dash: [2.6, 1.8],
  });

  page.text("+24V", sx - 15, cy + 3, { size: 5.3, font: "mono", color: "#1D1D1F" });
  page.line(sx + 3, cy + 4, sx + 3, cy + 11.2, { stroke: "#1D1D1F", lineWidth: 1.25 });
  page.circle(sx + 3, cy + 18, 6.6, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.text("mA", sx + 3, cy + 19.8, {
    size: 5.0,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(sx + 9.6, cy + 18, plugX - 5, cy + 18, { stroke: "#1D1D1F", lineWidth: 1.35 });
}

/**
 * Exact 2D close-up of the KUNBUS `RevPi AIO` 28-pin connector `RTD1` rows
 * (`Pin 10: RTD1 −(I)`, `Pin 12: RTD1 −`, `Pin 14: RTD1 +`, `Pin 16: RTD1 +(I)`
 * straight from `boardPinouts.json` lines 1160–1226!) wired to a 3-wire `Pt100`!
 */
function drawZoomRevPiPt100Pins(page: PdfPage, cx: number, cy: number, r: number): void {
  const plugX = cx + 4;
  const plugW = r * 0.74;
  const plugY = cy - 28;
  const plugH = 56;

  page.roundRect(plugX, plugY, plugW, plugH, 2.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });

  // Exact 4 right-column pins for RTD1 on KUNBUS RevPi AIO: 10, 12, 14, 16
  const pins: [string, string, number][] = [
    ["10", "−I", cy - 18],
    ["12", "−", cy - 6],
    ["14", "+", cy + 6],
    ["16", "+I", cy + 18],
  ];
  const holeX = plugX + 7;
  pins.forEach(([num, lbl, py]) => {
    page.circle(holeX, py, 2.3, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.85 });
    page.circle(holeX, py, 0.9, { fill: "#1D1D1F" });
    page.text(`${num}:RTD${lbl}`, holeX + 4.2, py + 1.7, {
      size: 4.5,
      font: "mono",
      color: "#1D1D1F",
    });
  });

  // 3-wire Pt100 probe element on left:
  //   - Return compensation lead 1 -> Pin 10 (-I)
  //   - Return sense lead 2        -> Pin 12 (-)
  //   - Excitation lead 3          -> Pin 14 (+) bridged to Pin 16 (+I)!
  const px = cx - 26;
  page.roundRect(px - 6.5, cy - 11, 13, 22, 3, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text("Pt", px, cy + 2, {
    size: 6.0,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });

  // Two return wires from top of Pt100 -> Pin 10 & Pin 12
  page.polyline(
    [
      [px, cy - 11],
      [px, cy - 18],
      [holeX - 2.3, cy - 18],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.25 }
  );
  page.polyline(
    [
      [px + 3, cy - 11],
      [px + 3, cy - 6],
      [holeX - 2.3, cy - 6],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.1, dash: [2.4, 1.6] }
  );
  // Excitation wire from bottom of Pt100 -> Pin 14 (+), with bridge to Pin 16 (+I)!
  page.polyline(
    [
      [px, cy + 11],
      [px, cy + 6],
      [holeX - 2.3, cy + 6],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.25 }
  );
  page.polyline(
    [
      [plugX - 5, cy + 6],
      [plugX - 5, cy + 18],
      [holeX - 2.3, cy + 18],
    ],
    { stroke: "#1D1D1F", lineWidth: 1.2 }
  );
}
