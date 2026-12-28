/**
 * Datasheet-accurate, monochrome 3D isometric hardware models, built to real
 * mechanical dimensions:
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
import type { PlanModule, PlanModuleType, PlanPlatform } from "../plcWiringPlan";
import { drawMotorDevice, drawProbeDevice, drawTransmitterDevice } from "./guideDevices";
import {
  circleRing,
  drawCylinder,
  drawHexPrism,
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
// Hardware models (1 unit = 1 mm or exact proportional CAD)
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
  opts: {
    ghost?: boolean;
    scale?: number;
    /** Screws drawn black, as `[channel, pole]` (pole 0 NC, 1 COM, 2 NO). Default: COM and NO of the first channel. */
    used?: readonly (readonly [number, number])[];
  } = {}
): {
  inPin3d: (chIdx: number) => Pt3;
  com3d: (chIdx: number) => Pt3;
  no3d: (chIdx: number) => Pt3;
  /** Where a wire goes into a screw terminal: the middle of its opening at the front. */
  entry3d: (chIdx: number, pole: number) => Pt3;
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
  const usedPoles = (i: number): ReadonlySet<number> | undefined => {
    if (!opts.used) return i === 0 ? new Set([1, 2]) : undefined;
    const poles = new Set(opts.used.filter(([ch]) => ch === i).map(([, pole]) => pole));
    return poles.size ? poles : undefined;
  };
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
      activePoles: ghost ? undefined : usedPoles(i),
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
    entry3d: (chIdx: number, pole: number) => {
      const i = Math.max(0, Math.min(7, chIdx));
      const polePitch = (chPitch - 1.2) / 3;
      return [chStartX + i * chPitch + 0.8 + (pole + 0.5) * polePitch, tbY + tbD, topZ + 2.2];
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
  /** Where a wire goes into the output block (pole 0 VOUT, 1 GND): the middle of its opening at the front. */
  out3d: (pole: number) => Pt3;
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
  // Wire openings at the front of the output block
  for (let p = 0; p < 2; p++) {
    drawOnFaceY(page, cam, oy + s - 2.2 + 0.04, ox + 7.5 + (p + 0.2) * 5.2, topZ + 1.0, 5.2 * 0.6, 2.4, {
      fill: ghost ? "#ECECF0" : "#27272A",
    });
  }

  return {
    pwmIn3d: [ox + 3.5 + 2.5 * 4.6, oy + 4.5, topZ + 5.6],
    vout3d: [ox + 7.5 + 0.5 * 5.2, oy + s - 4.8, topZ + 5.9],
    out3d: (pole: number) => [ox + 7.5 + (pole + 0.5) * 5.2, oy + s - 2.2, topZ + 2.2],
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
  return drawProbeDevice(page, cam, cx, cy, oz, ghost);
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
  const { plus3d, minus3d } = drawTransmitterDevice(page, cam, cx, cy, oz, ghost);
  return { plus3d, minus3d };
}

/**
 * Real industrial IEC B3 foot-mounted TEFC electric motor / actuator (with
 * mounting feet, finned motor stator housing, drive-end shield, keyed output
 * shaft, and top terminal junction box + cable gland).
 */
export function drawActuatorMotor3d(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  oz: number,
  ghost = false
): Pt3 {
  return drawMotorDevice(page, cam, cx, cy, oz, ghost);
}

// ---------------------------------------------------------------------------
// True stepped `DIN EN 43880` KUNBUS RevPi + Mean Well HDR + Phoenix Relay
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

/** Front plug of a RevPi I/O module in stack coordinates. */
export type ModulePlug3d = { x0: number; x1: number; y: number; z0: number; z1: number };

/** The 28-pin plug: 14 rows of two holes, with the same margin above and below. */
const PLUG_ROWS = 14;
const PLUG_HOLE = { w: 1.3, h: 0.66, margin: 0.9 } as const;

/** `x` of a column's holes and `z` of a row's holes (row 0 is the top one). */
function plugHoles(mx: number, modW: number, plugZ0: number, plugH: number) {
  const step = (plugH - 2 * PLUG_HOLE.margin - PLUG_HOLE.h) / (PLUG_ROWS - 1);
  return {
    x: (side: "L" | "R") => (side === "L" ? mx + 3.0 : mx + modW - 4.3),
    z: (row: number) => plugZ0 + PLUG_HOLE.margin + (PLUG_ROWS - 1 - row) * step,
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
    showSlimRelays?: boolean;
  }
): {
  basePower3d: Pt3;
  psuPlus3d: Pt3;
  psuMinus3d: Pt3;
  piBridge3d: Pt3;
  moduleConnectorMid3d: (modIdx: number) => Pt3;
  moduleConnectorLow3d: (modIdx: number) => Pt3;
  /** Front plug of an I/O module: x span, front face `y`, bottom and top `z`. */
  modulePlug3d: (modIdx: number) => ModulePlug3d;
  /** Centre of a hole of the 28-pin plug (`row` 0 is the top one, as in boardPinouts). */
  moduleHole3d: (modIdx: number, row: number, side: "L" | "R") => Pt3;
  /** Where the wire of pole `pole` (0 = left) enters the top X2 plug, on its front face. */
  modulePole3d: (modIdx: number, pole: number) => Pt3;
  /** Point on the roof of the base. */
  baseRoof3d: Pt3;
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
  const baseW =
    opts.platform === "revpi_compact"
      ? 54.0
      : opts.platform === "revpi_core"
        ? 10.8
        : 20.4;
  const modW = 10.4;
  const modGap = 0.6; // RevPi modules sit flush shoulder-to-shoulder on the DIN rail!
  // I/O modules go to the left of the base: the one side every RevPi accepts.
  const modX = ox + psuW + psuGap;
  const baseX = modX + ioMods.length * (modW + modGap);
  const relaySlices = opts.showSlimRelays ? 3 : 0;
  const relayStartX = baseX + baseW + (relaySlices > 0 ? 5.0 : 0);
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

  const noseY = oy + 49.55;

  // 3. Neighbouring KUNBUS RevPi I/O Expansion Modules (`22.5 mm` = `10.4` u stepped housings!)
  const midPts: Pt3[] = [];
  const lowPts: Pt3[] = [];
  const plugs: (ModulePlug3d & {
    hole: (row: number, side: "L" | "R") => Pt3;
    pole: (i: number) => Pt3;
  })[] = [];
  let firstBridgePt: Pt3 = [baseX, oy + 19, oz + 44];

  ioMods.forEach((mod, i) => {
    const mx = modX + i * (modW + modGap);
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
    if (mod.type !== "revpi_aio") {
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
    const plugH = 18.2;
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
    const holes = plugHoles(mx, modW, plugZ0, plugH);
    for (let r = 0; r < PLUG_ROWS; r++) {
      for (const side of ["L", "R"] as const) {
        drawOnFaceY(page, cam, plugFaceY, holes.x(side), holes.z(r), PLUG_HOLE.w, PLUG_HOLE.h, {
          fill: "#FFFFFF",
        });
      }
    }
    plugs.push({
      x0: mx + 1.8,
      x1: mx + modW - 1.8,
      y: plugFaceY,
      z0: plugZ0,
      z1: plugZ0 + plugH,
      hole: (row, side) => [holes.x(side) + PLUG_HOLE.w / 2, plugFaceY, holes.z(row) + PLUG_HOLE.h / 2],
      // Same block as the X2 plug drawn on the upper shelf: x + 0.5 + (i + 0.5) × pitch.
      pole: (i) => [mx + 1.4 + 0.5 + (i + 0.5) * 1.7, oy + 29.5 + 7.0, oz + 37.0 + 1.5],
    });

    midPts.push([mx + modW / 2, plugFaceY, plugZ0 + plugH * 0.68]);
    lowPts.push([mx + modW / 2, plugFaceY, plugZ0 + plugH * 0.28]);

  });

  // 4. KUNBUS RevPi Base Module (Connect 45 mm / Core 22.5 mm / Compact 160.6 mm)
  const baseActive = Boolean(opts.focusBase || opts.focusAll);
  const baseTone: IsoTone = baseActive ? "focus" : "ghost";
  const baseLine = baseActive ? "#1D1D1F" : "#A1A1AA";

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

  // PiBridge plugs on the roof, one over each seam (module to module, last module to base).
  ioMods.forEach((_, i) => {
    const seam = modX + (i + 1) * (modW + modGap) - modGap / 2;
    const bx = seam - 3.8;
    const bw = 7.6;
    const bridgeZ = opts.explodePiBridge ? oz + 50.5 : oz + 43.2;
    drawSlab(page, cam, { x: bx, y: oy + 14.5, w: bw, d: 8.5, r: 0.7 }, bridgeZ, 3.4, opts.explodePiBridge || opts.focusAll ? "ink" : "ghost");
    if (i === 0) firstBridgePt = [seam, oy + 18.7, bridgeZ + 1.7];
    if (opts.explodePiBridge) {
      drawMotionArrow3d(page, cam, [seam, oy + 18.7, bridgeZ + 8.5], [seam, oy + 18.7, oz + 44.2], {
        dashedTrail: [seam, oy + 18.7, oz + 43.2],
      });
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
    modulePlug3d: (idx: number) => {
      const plug = plugs[idx] ?? plugs[0];
      if (!plug) return { x0: baseX - 7, x1: baseX - 2, y: oy + 51.84, z0: oz + 11.2, z1: oz + 29.4 };
      return { x0: plug.x0, x1: plug.x1, y: plug.y, z0: plug.z0, z1: plug.z1 };
    },
    moduleHole3d: (idx: number, row: number, side: "L" | "R") =>
      (plugs[idx] ?? plugs[0])?.hole(row, side) ?? fallbackLow,
    modulePole3d: (idx: number, pole: number) => (plugs[idx] ?? plugs[0])?.pole(pole) ?? fallbackMid,
    baseRoof3d: [baseX + baseW * 0.7, oy + 20, oz + 43.3],
    slimRelayCoil3d,
    slimRelayContact3d,
  };
}

// ---------------------------------------------------------------------------
// Part pictures for the parts page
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

/** A piece of the 35 mm rail everything hangs on. */
export function drawDinRailPiece(page: PdfPage, box: Box2d): void {
  const cam = fitIsoBounds({ x: [0, 46], y: [2, 9], z: [10, 33] }, box, { pad: 2, azimuth: 39, elevation: 28 });
  drawProfileExtrudeX(page, cam, 0, 46, TH35_DIN_RAIL_PROFILE, "focus");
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
      const cam = fitIsoBounds({ x: [0.4, 22.8], y: [3.0, 15.2], z: [0, 20.6] }, box, { pad: 2 });
      drawActuatorMotor3d(page, cam, 10.6, 9.0, 0);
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
