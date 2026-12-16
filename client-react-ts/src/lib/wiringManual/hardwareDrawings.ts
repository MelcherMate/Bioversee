/**
 * Parametric 3D isometric hardware scenes, 2D magnifier close-ups, safety/tool
 * icons, and isometric part silhouettes for the IKEA-style wiring manual PDF.
 */
import type { PlanModule, PlanModuleType, PlanPlatform, WiringPlan } from "../plcWiringPlan";
import {
  circleRing,
  drawCalloutBadge,
  drawCylinder,
  drawMagnifier2d,
  drawMotionArrow3d,
  drawOnZ,
  drawPinHeader3d,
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
// 1. Safety & Tool Icons (IKEA top bar on Page 1)
// ---------------------------------------------------------------------------

export function drawSafetyPowerOffIcon(page: PdfPage, cx: number, cy: number, r: number): void {
  page.circle(cx, cy, r, { fill: "#FFF1F2", stroke: "#BE123C", lineWidth: 1.1 });
  // 2-prong plug silhouette + trailing cord
  page.roundRect(cx - 5.5, cy - 4, 7.5, 8, 1.8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  page.line(cx + 2, cy - 2.2, cx + 6.5, cy - 2.2, { stroke: "#1D1D1F", lineWidth: 1.2 });
  page.line(cx + 2, cy + 2.2, cx + 6.5, cy + 2.2, { stroke: "#1D1D1F", lineWidth: 1.2 });
  page.cubic(cx - 5.5, cy, cx - 9, cy, cx - 8.5, cy + 5, cx - 10.5, cy + 6, {
    stroke: "#1D1D1F",
    lineWidth: 1.1,
  });
  // Bold diagonal prohibition slash
  const d = r * 0.68;
  page.line(cx - d, cy - d, cx + d, cy + d, { stroke: "#BE123C", lineWidth: 1.5 });
}

export function drawToolFerrulesIcon(page: PdfPage, cx: number, cy: number, r: number): void {
  page.circle(cx, cy, r, { fill: "#F0FDFA", stroke: "#0F766E", lineWidth: 1.0 });
  // Insulated wire sleeve + stripped copper / ferrule tip + 6mm dimension tick
  page.roundRect(cx - 10, cy - 2.2, 10, 4.4, 1.2, {
    fill: "#0D9488",
    stroke: "#1D1D1F",
    lineWidth: 0.75,
  });
  page.rect(cx, cy - 1.4, 7.5, 2.8, {
    fill: "#E2E8F0",
    stroke: "#1D1D1F",
    lineWidth: 0.7,
  });
  page.line(cx, cy + 5.2, cx + 7.5, cy + 5.2, { stroke: "#475569", lineWidth: 0.65 });
  page.line(cx, cy + 3.8, cx, cy + 6.5, { stroke: "#475569", lineWidth: 0.65 });
  page.line(cx + 7.5, cy + 3.8, cx + 7.5, cy + 6.5, { stroke: "#475569", lineWidth: 0.65 });
}

export function drawSafetyIsolationIcon(page: PdfPage, cx: number, cy: number, r: number): void {
  page.circle(cx, cy, r, { fill: "#FEFCE8", stroke: "#B45309", lineWidth: 1.0 });
  // Opto/relay barrier symbol: 3.3V left | dashed barrier | 24V lightning bolt right
  page.line(cx, cy - r * 0.58, cx, cy + r * 0.58, {
    stroke: "#B45309",
    lineWidth: 0.85,
    dash: [2, 1.6],
  });
  page.circle(cx - 5.2, cy, 2.6, { fill: "#CCFBF1", stroke: "#0F766E", lineWidth: 0.8 });
  page.polyline(
    [
      [cx + 5.8, cy - 5.2],
      [cx + 2.8, cy + 0.3],
      [cx + 5.8, cy + 0.3],
      [cx + 3.4, cy + 5.5],
    ],
    { stroke: "#B45309", lineWidth: 1.15 }
  );
}

export function drawToolsCluster(page: PdfPage, box: Box2d): void {
  const cy = box.y + box.h / 2;
  // 1. Flathead terminal screwdriver (2.5 mm)
  const sx = box.x + 8;
  page.roundRect(sx, cy - 4.2, 18, 8.4, 3.2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.85,
  });
  page.line(sx + 4, cy - 1.6, sx + 14, cy - 1.6, { stroke: "#94A3B8", lineWidth: 0.6 });
  page.line(sx + 4, cy + 1.6, sx + 14, cy + 1.6, { stroke: "#94A3B8", lineWidth: 0.6 });
  page.rect(sx + 18, cy - 1.1, 15, 2.2, {
    fill: "#E2E8F0",
    stroke: "#1D1D1F",
    lineWidth: 0.7,
  });
  page.polygon(
    [
      [sx + 33, cy - 1.8],
      [sx + 37, cy - 0.9],
      [sx + 37, cy + 0.9],
      [sx + 33, cy + 1.8],
    ],
    { fill: "#CBD5E1", stroke: "#1D1D1F", lineWidth: 0.7 }
  );

  // 2. Multimeter icon
  const mx = sx + 48;
  page.roundRect(mx, cy - 10, 16, 20, 2.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.85,
  });
  page.rect(mx + 2.5, cy - 7.5, 11, 5.5, {
    fill: "#CCFBF1",
    stroke: "#0F766E",
    lineWidth: 0.6,
  });
  page.circle(mx + 8, cy + 2.5, 3.3, {
    fill: "#F1F5F9",
    stroke: "#1D1D1F",
    lineWidth: 0.65,
  });
  page.line(mx + 6.4, cy + 1.1, mx + 9.6, cy + 3.9, { stroke: "#1D1D1F", lineWidth: 0.8 });
}

// ---------------------------------------------------------------------------
// 2. Isometric Part Silhouette Icons (Page 1 Visual Inventory Grid)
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
  if (s.includes("revpi dio") || s.includes("revpi di ") || s.includes("revpi do") || s.includes("revpi aio") || s.includes("revpi mio")) {
    return "revpi_io";
  }
  if (s.includes("revpi")) return "revpi_base";
  if (s.includes("interposing relay")) return "din_relay";
  if (s.includes("relay board") || s.includes("input board")) return "relay_board";
  if (s.includes("resistor")) return "resistor";
  if (s.includes("ds18b20") || s.includes("pt100") || s.includes("temperature probe")) return "probe";
  if (s.includes("power supply")) return "psu";
  if (s.includes("transmitter") || s.includes("loop-powered")) return "transmitter";
  if (s.includes("actuator")) return "actuator";
  return "breakout";
}

export function drawPartSilhouette(page: PdfPage, kind: PartIconKind, box: Box2d): void {
  const cam = fitIsoBounds(
    { x: [0, 28], y: [0, 22], z: [0, 19] },
    box,
    { pad: 2.5 }
  );

  switch (kind) {
    case "pi": {
      drawSlab(page, cam, { x: 1, y: 2, w: 26, d: 18, r: 2 }, 1, 2.2, "pcb");
      drawPinHeader3d(page, cam, { x: 3, y: 3.2, z: 3.2, cols: 8, rows: 2, pitch: 1.9, pinH: 2.8 });
      drawSlab(page, cam, { x: 10, y: 9, w: 6, d: 6, r: 0.6 }, 3.2, 1.3, "metal");
      drawSlab(page, cam, { x: 21, y: 5, w: 6.5, d: 5, r: 0.4 }, 3.2, 5.2, "metal");
      drawSlab(page, cam, { x: 21, y: 12, w: 6.5, d: 6, r: 0.4 }, 3.2, 5.8, "metal");
      break;
    }
    case "revpi_base": {
      drawSlab(page, cam, { x: 5, y: 3, w: 18, d: 14, r: 1.2 }, 0, 17, "part");
      drawSlab(page, cam, { x: 7, y: 17, w: 5.5, d: 2, r: 0.3 }, 4, 5, "metal");
      drawSlab(page, cam, { x: 14, y: 17, w: 5.5, d: 2, r: 0.3 }, 4, 5, "metal");
      drawSlab(page, cam, { x: 7, y: 6, w: 14, d: 5, r: 0.5 }, 17, 1.6, "dark");
      break;
    }
    case "revpi_io": {
      drawSlab(page, cam, { x: 8, y: 3, w: 11, d: 14, r: 1.0 }, 0, 17, "active");
      drawSlab(page, cam, { x: 10, y: 17, w: 7, d: 2.6, r: 0.4 }, 3, 11, "dark");
      drawSlab(page, cam, { x: 9, y: 6, w: 9, d: 5, r: 0.4 }, 17, 2.0, "dark");
      break;
    }
    case "relay_board": {
      drawSlab(page, cam, { x: 1, y: 3, w: 26, d: 16, r: 1.5 }, 1, 2.0, "part");
      for (let i = 0; i < 4; i++) {
        drawSlab(page, cam, { x: 3 + i * 5.8, y: 5, w: 4.6, d: 6.5, r: 0.4 }, 3.0, 5.2, "blue");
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
      drawSlab(page, cam, { x: 4, y: 4, w: 20, d: 14, r: 1.5 }, 2, 2.0, "active");
      drawSlab(page, cam, { x: 10, y: 8, w: 8, d: 6, r: 0.5 }, 4, 1.8, "dark");
      drawPinHeader3d(page, cam, { x: 6, y: 5, z: 4, cols: 6, rows: 1, pitch: 2.5, pinH: 3.0 });
      break;
    }
    case "resistor": {
      const pL = iso([1, 11, 8], cam);
      const pR = iso([27, 11, 8], cam);
      page.line(pL[0], pL[1], pR[0], pR[1], { stroke: "#475569", lineWidth: 1.3 });
      drawSlab(page, cam, { x: 7, y: 7.5, w: 14, d: 7, r: 3.2 }, 5, 6, "amber");
      // Colour bands on top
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
      drawWire3d(
        page,
        cam,
        [
          [3, 5, 7],
          [11, 10, 7],
        ],
        "#1D1D1F",
        { width: 1.8, startDot: false, endDot: false }
      );
      drawCylinder(page, cam, 14, 12, 3.2, 4, 6, "dark", 14);
      drawCylinder(page, cam, 19, 15, 2.5, 2, 13, "metal", 16);
      break;
    }
    case "transmitter": {
      drawCylinder(page, cam, 14, 11, 4.2, 0, 7, "metal", 16);
      drawCylinder(page, cam, 14, 11, 6.8, 7, 9, "active", 18);
      drawCylinder(page, cam, 14, 11, 4.5, 16, 1.5, "part", 14);
      break;
    }
    case "actuator": {
      drawSlab(page, cam, { x: 6, y: 6, w: 16, d: 11, r: 2 }, 0, 3, "base");
      drawCylinder(page, cam, 14, 11.5, 6.2, 3, 11, "part", 18);
      drawCylinder(page, cam, 14, 11.5, 2.0, 14, 4, "metal", 12);
      break;
    }
    case "psu": {
      drawSlab(page, cam, { x: 5, y: 3, w: 18, d: 15, r: 1.2 }, 0, 17, "part");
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
          i === 1 ? "active" : "part"
        );
      }
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Reusable 3D Hardware Sub-Assemblies (Strict Painter's Order)
// ---------------------------------------------------------------------------

/**
 * Draws a detailed 3D Raspberry Pi board (`w=64, d=44`) at `(ox, oy, oz)`.
 * Returns key 3D pin coordinates on the 40-pin header for routing wires!
 */
export function drawRaspberryPi3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: {
    tone?: IsoTone;
    activeHeaderPins?: readonly number[]; // physical pin numbers 1..40
    pin1Square?: boolean;
    unpluggedPower?: boolean;
  } = {}
): {
  pin3d: (pinNumber: number) => Pt3;
  usbC3d: Pt3;
  headerCenter3d: Pt3;
} {
  const w = 64;
  const d = 44;
  const pcbZ = oz + 2.2;
  const pcbH = 2.0;
  const topZ = pcbZ + pcbH;

  // 1. Corner brass standoffs
  for (const [sx, sy] of [
    [ox + 3.5, oy + 3.5],
    [ox + w - 3.5, oy + 3.5],
    [ox + 3.5, oy + d - 3.5],
    [ox + w - 3.5, oy + d - 3.5],
  ] as const) {
    drawCylinder(page, cam, sx, sy, 1.8, oz, 2.2, "amber", 12);
  }

  // 2. Main rounded PCB slab
  drawSlab(page, cam, { x: ox, y: oy, w, d, r: 3.0 }, pcbZ, pcbH, opts.tone ?? "pcb", {
    shadow: true,
  });

  // Mounting screw rings on PCB top
  for (const [sx, sy] of [
    [ox + 3.5, oy + 3.5],
    [ox + w - 3.5, oy + 3.5],
    [ox + 3.5, oy + d - 3.5],
    [ox + w - 3.5, oy + d - 3.5],
  ] as const) {
    drawOnZ(page, cam, circleRing(sx, sy, 1.5, 10), topZ + 0.05, {
      fill: "#FEF3C7",
      stroke: "#475569",
      lineWidth: 0.4,
      closed: true,
    });
  }

  // 3. 40-pin GPIO header along back edge (y = oy + 2.5 .. oy + 8.1)
  // Physical pins: row 1 (inner, y larger) = odd pins 1, 3, ..., 39
  //                row 0 (outer, y smaller) = even pins 2, 4, ..., 40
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
    activePins: activeSet,
    pin1Square: opts.pin1Square ?? true,
  });

  // 4. Broadcom SoC metal heatspreader & RAM chip (middle of board)
  drawSlab(page, cam, { x: ox + 19, y: oy + 17, w: 12, d: 12, r: 0.8 }, topZ, 1.6, "metal");
  drawSlab(page, cam, { x: ox + 34, y: oy + 19, w: 7, d: 8.5, r: 0.5 }, topZ, 1.2, "dark");

  // 5. Right-side USB & RJ45 metal housings (sorted strictly by increasing Y!)
  drawSlab(page, cam, { x: ox + 52, y: oy + 11, w: 13, d: 8.5, r: 0.6 }, topZ, 8.2, "metal");
  drawSlab(page, cam, { x: ox + 52, y: oy + 21.5, w: 13, d: 8.5, r: 0.6 }, topZ, 8.2, "metal");
  drawSlab(page, cam, { x: ox + 50, y: oy + 32, w: 15, d: 10, r: 0.6 }, topZ, 9.4, "metal");

  // 6. Front-edge USB-C power & micro-HDMI receptacles (y = oy + 38.5)
  drawSlab(page, cam, { x: ox + 8, y: oy + 38.5, w: 7.5, d: 6, r: 0.8 }, topZ, 2.8, "metal");
  drawSlab(page, cam, { x: ox + 19, y: oy + 39, w: 5.8, d: 5.5, r: 0.5 }, topZ, 2.4, "metal");
  drawSlab(page, cam, { x: ox + 27, y: oy + 39, w: 5.8, d: 5.5, r: 0.5 }, topZ, 2.4, "metal");

  if (opts.unpluggedPower) {
    // Unplugged USB-C plug pulled back in +Y with dashed guide & OFF warning
    drawSlab(
      page,
      cam,
      { x: ox + 8.6, y: oy + 51, w: 6.3, d: 9, r: 1.2 },
      topZ - 0.5,
      3.4,
      "dark"
    );
    drawWire3d(
      page,
      cam,
      [
        [ox + 11.8, oy + 60, topZ + 1.2],
        [ox + 11.8, oy + 68, topZ + 1.2],
      ],
      "#334155",
      { width: 2.1, startDot: false, endDot: false }
    );
    drawMotionArrow3d(
      page,
      cam,
      [ox + 11.8, oy + 46, topZ + 1.5],
      [ox + 11.8, oy + 50.5, topZ + 1.5],
      { color: "#BE123C", badge: "5V OFF" }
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
    headerCenter3d: [hx + 10 * pitch, hy + pitch, topZ + 5],
  };
}

/**
 * Draws an I²C breakout / expander module (`ADS1115`, `MCP4728`, `MCP23017`) in 3D.
 */
export function drawBreakoutBoard3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: {
    w?: number;
    d?: number;
    tone?: IsoTone;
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
  drawSlab(page, cam, { x: ox, y: oy, w, d, r: 1.8 }, oz, 2.0, opts.tone ?? "active", {
    shadow: true,
  });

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
  });

  // IC package in centre
  drawSlab(
    page,
    cam,
    { x: ox + w * 0.26, y: oy + d * 0.36, w: w * 0.48, d: d * 0.28, r: 0.5 },
    topZ,
    1.6,
    "dark"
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
    tone: "blue",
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

/**
 * Draws an 8-channel opto-isolated relay board in 3D.
 */
export function drawRelayBoard3d(
  page: PdfPage,
  cam: IsoCamera,
  ox: number,
  oy: number,
  oz: number,
  opts: { active?: boolean; channels?: number } = {}
): {
  inPin3d: (idx: number) => Pt3;
  contact3d: (idx: number) => Pt3;
} {
  const n = Math.max(4, Math.min(8, opts.channels ?? 4));
  const cubePitch = 6.2;
  const w = n * cubePitch + 6;
  const d = 24;
  const topZ = oz + 2.0;
  drawSlab(
    page,
    cam,
    { x: ox, y: oy, w, d, r: 2.0 },
    oz,
    2.0,
    opts.active ? "active" : "part",
    { shadow: true }
  );

  // Back input header
  const inPitch = 2.2;
  drawPinHeader3d(page, cam, {
    x: ox + 3,
    y: oy + 2,
    z: topZ,
    cols: n + 2,
    rows: 1,
    pitch: inPitch,
    pinH: 3.8,
  });

  // Row of relay cubes (sorted by increasing X)
  for (let i = 0; i < n; i++) {
    drawSlab(
      page,
      cam,
      { x: ox + 3 + i * cubePitch, y: oy + 6.8, w: cubePitch - 1.1, d: 8.5, r: 0.5 },
      topZ,
      6.4,
      "blue"
    );
  }

  // Front screw terminal blocks (NO/COM/NC)
  drawScrewTerminalBlock3d(page, cam, {
    x: ox + 2.5,
    y: oy + 17,
    z: topZ,
    poles: n * 2,
    along: "x",
    pitch: cubePitch / 2,
    depth: 5.0,
    height: 4.8,
    tone: "blue",
    activePoles: new Set([0, 1]),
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

/**
 * Draws a KUNBUS RevPi 35 mm DIN-rail assembly with the user's exact modules!
 */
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
    explodePiBridge?: boolean;
    showPsu?: boolean;
  }
): {
  basePower3d: Pt3;
  psuOut3d: Pt3;
  piBridge3d: Pt3;
  moduleFrontTop3d: (modIdx: number) => Pt3;
  moduleFrontBot3d: (modIdx: number) => Pt3;
  modulePower3d: (modIdx: number) => Pt3;
} {
  const ioMods = opts.modules.filter((m) => m.type.startsWith("revpi_"));
  const psuW = opts.showPsu ? 20 : 0;
  const psuGap = opts.showPsu ? 6 : 0;
  const baseX = ox + psuW + psuGap;
  const baseW = opts.platform === "revpi_compact" ? 30 : 26;
  const modW = 15;
  const modGap = 1.6;
  const totalSpan =
    psuW + psuGap + baseW + ioMods.length * (modW + modGap) + 18;

  // 1. 35 mm Top-Hat DIN Rail along X (furthest back at y = oy .. oy + 4)
  drawSlab(
    page,
    cam,
    { x: ox - 8, y: oy, w: totalSpan, d: 3.4, r: 0.4 },
    oz + 11,
    15,
    "metal"
  );
  // Top & bottom DIN rail flanges
  drawSlab(
    page,
    cam,
    { x: ox - 8, y: oy - 0.6, w: totalSpan, d: 4.4, r: 0.3 },
    oz + 25.5,
    1.4,
    "metal"
  );
  drawSlab(
    page,
    cam,
    { x: ox - 8, y: oy - 0.6, w: totalSpan, d: 4.4, r: 0.3 },
    oz + 10,
    1.4,
    "metal"
  );

  // 2. Optional 24 V DIN-Rail Power Supply on far left (smallest X -> painted before RevPi!)
  let psuOut3d: Pt3 = [ox + 6, oy + 20, oz + 36];
  if (opts.showPsu) {
    drawSlab(
      page,
      cam,
      { x: ox, y: oy + 3.4, w: psuW, d: 21, r: 1.2 },
      oz,
      36,
      "active",
      { shadow: true }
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
      tone: "dark",
      activePoles: new Set([0, 1]),
    });
    psuOut3d = [ox + 6.5, oy + 20.4, oz + 39.2];
  }

  // 3. KUNBUS RevPi Base Housing (Connect / Core / Compact)
  const baseTone: IsoTone = opts.focusBase ? "active" : "part";
  drawSlab(
    page,
    cam,
    { x: baseX, y: oy + 3.4, w: baseW, d: 22, r: 1.3 },
    oz,
    38,
    baseTone,
    { shadow: true }
  );
  // Dark front faceplate inset + RJ45 Ethernet ports + bottom X4 power connector
  drawSlab(
    page,
    cam,
    { x: baseX + 3, y: oy + 24.5, w: baseW - 6, d: 1.8, r: 0.4 },
    oz + 24,
    10,
    "dark"
  );
  drawSlab(
    page,
    cam,
    { x: baseX + 4, y: oy + 24.5, w: 7.5, d: 2.4, r: 0.3 },
    oz + 9,
    8,
    "metal"
  );
  drawSlab(
    page,
    cam,
    { x: baseX + 14, y: oy + 24.5, w: 7.5, d: 2.4, r: 0.3 },
    oz + 9,
    8,
    "metal"
  );
  // Bottom X4 4-pole power plug
  drawSlab(
    page,
    cam,
    { x: baseX + 5, y: oy + 16, w: 12, d: 7, r: 0.5 },
    oz - 1.5,
    2.5,
    opts.focusBase ? "active" : "dark"
  );

  // Compact has built-in front MIO terminals too
  if (opts.platform === "revpi_compact") {
    drawSlab(
      page,
      cam,
      { x: baseX + 18, y: oy + 25.2, w: 9, d: 2.8, r: 0.4 },
      oz + 10,
      23,
      "blue"
    );
  }

  // 4. Neighbouring RevPi I/O Modules (sorted left-to-right = increasing X = strict painter's order!)
  const frontTopPts: Pt3[] = [];
  const frontBotPts: Pt3[] = [];
  const modPwrPts: Pt3[] = [];
  let firstBridgePt: Pt3 = [baseX + baseW, oy + 12, oz + 40];

  ioMods.forEach((mod, i) => {
    const mx = baseX + baseW + modGap + i * (modW + modGap);
    const focused = opts.focusModuleTypes?.has(mod.type) ?? false;
    const tone: IsoTone = focused ? "active" : mod.extra ? "amber" : "part";

    drawSlab(
      page,
      cam,
      { x: mx, y: oy + 3.4, w: modW, d: 22, r: 1.1 },
      oz,
      38,
      tone,
      { shadow: true, dashed: mod.extra }
    );

    // Upper & lower 14-pin front signal terminal strips
    drawSlab(
      page,
      cam,
      { x: mx + 2.6, y: oy + 25.2, w: modW - 5.2, d: 3.2, r: 0.4 },
      oz + 21,
      13,
      focused ? "blue" : "dark"
    );
    drawSlab(
      page,
      cam,
      { x: mx + 2.6, y: oy + 25.2, w: modW - 5.2, d: 3.2, r: 0.4 },
      oz + 5,
      13,
      focused ? "blue" : "dark"
    );

    frontTopPts.push([mx + modW / 2, oy + 28.4, oz + 28]);
    frontBotPts.push([mx + modW / 2, oy + 28.4, oz + 11]);
    modPwrPts.push([mx + modW / 2, oy + 19, oz]);

    // Top PiBridge U-connector straddling left neighbour and this module
    const bx = mx - modGap - 4.5;
    const bw = modGap + 9;
    const bridgeZ = opts.explodePiBridge ? oz + 46 : oz + 38.2;
    drawSlab(
      page,
      cam,
      { x: bx, y: oy + 8, w: bw, d: 9, r: 0.8 },
      bridgeZ,
      3.8,
      opts.explodePiBridge ? "active" : "dark"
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
        {
          color: "#0F766E",
          badge: i === 0 ? "CLICK!" : undefined,
          dashedTrail: [bx + bw / 2, oy + 12.5, oz + 38.2],
        }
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
    modulePower3d: (idx: number) => modPwrPts[idx] ?? [baseX + 11, oy + 21, oz],
  };
}

// ---------------------------------------------------------------------------
// 4. Hero Overview Drawings (Page 1 Cover Assembly)
// ---------------------------------------------------------------------------

export function drawHeroAssembly3d(page: PdfPage, plan: WiringPlan, box: Box2d): void {
  if (plan.platform === "raspberry_pi") {
    const i2cMods = plan.modules.filter((m) =>
      ["mcp23017", "ads1115", "mcp4728"].includes(m.type)
    );
    const hasRelay = plan.counts.do > 0 || plan.counts.di > 0;
    const hasOw = plan.modules.some((m) => m.type === "onewire");

    const cam = fitIsoBounds(
      { x: [-6, 134], y: [-6, 86], z: [-3, 24] },
      box,
      { pad: 8, azimuth: 41, elevation: 30 }
    );

    // Subtle mounting baseplate
    drawSlab(page, cam, { x: -4, y: -4, w: 134, d: 88, r: 4 }, -2.2, 2.2, "base");

    const activePins: number[] = [];
    if (i2cMods.length > 0) activePins.push(1, 3, 5, 6);
    if (hasOw) activePins.push(7, 9, 17);
    if (plan.counts.do > 0) activePins.push(11, 13, 15);
    if (plan.counts.ao > 0) activePins.push(12, 33);

    const pi = drawRaspberryPi3d(page, cam, 4, 6, 0, { activeHeaderPins: activePins });

    // Up to 3 representative I²C boards along the right bench column (increasing Y!)
    const shownI2c = i2cMods.slice(0, 3);
    const i2cBadges: { pt: Pt2; text: string }[] = [];
    shownI2c.forEach((mod, idx) => {
      const brk = drawBreakoutBoard3d(page, cam, 82, 4 + idx * 25, 0, {
        w: 28,
        d: 20,
        tone: "active",
      });
      if (idx === 0) {
        drawWire3d(
          page,
          cam,
          [
            pi.pin3d(3),
            [pi.pin3d(3)[0], 2, 13],
            [80, 2, 13],
            brk.busPin3d(2),
          ],
          "#0D9488"
        );
        drawWire3d(
          page,
          cam,
          [
            pi.pin3d(5),
            [pi.pin3d(5)[0], 0, 14.5],
            [83, 0, 14.5],
            brk.busPin3d(3),
          ],
          "#0891B2"
        );
      } else {
        drawWire3d(
          page,
          cam,
          [
            [86, 4 + (idx - 1) * 25 + 3, 7.5],
            [78, 4 + (idx - 1) * 25 + 14, 11],
            [78, 4 + idx * 25 + 3, 11],
            brk.busPin3d(2),
          ],
          "#0D9488"
        );
      }
      i2cBadges.push({
        pt: iso(brk.centerTop, cam),
        text: mod.address ? `${mod.type.toUpperCase()} ${mod.address}` : mod.label,
      });
    });

    // Front-left relay board if DO/DI exist
    if (hasRelay) {
      const rel = drawRelayBoard3d(page, cam, 6, 56, 0, {
        active: true,
        channels: Math.min(6, Math.max(4, plan.counts.do)),
      });
      drawWire3d(
        page,
        cam,
        [
          pi.pin3d(11),
          [pi.pin3d(11)[0], 1, 15],
          [0, 1, 15],
          [0, 58, 12],
          rel.inPin3d(1),
        ],
        "#1D1D1F"
      );
    }

    // Front-right 1-Wire probe if present
    if (hasOw) {
      drawCylinder(page, cam, 118, 68, 2.8, 1, 15, "metal", 16);
      drawWire3d(
        page,
        cam,
        [
          pi.pin3d(7),
          [pi.pin3d(7)[0], -2, 16],
          [122, -2, 16],
          [122, 68, 16],
          [118, 68, 16],
        ],
        "#D97706"
      );
    }

    // Paint all callout badges LAST so no wire or solid crosses over a label
    const piPt = iso([34, 24, 6], cam);
    drawCalloutBadge(page, piPt, [piPt[0] - 32, piPt[1] - 24], "Raspberry Pi · 40-pin", {
      pill: true,
    });
    i2cBadges.forEach(({ pt, text }, idx) => {
      drawCalloutBadge(
        page,
        pt,
        [pt[0] + 30, pt[1] - (idx === 0 ? 14 : 10)],
        text,
        { pill: true, accent: true }
      );
    });
    return;
  }

  // KUNBUS RevPi DIN-Rail Hero (all 8 bounding corners!)
  const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
  const spanX = 58 + ioCount * 17;
  const cam = fitIsoBounds(
    { x: [-10, spanX], y: [-2, 36], z: [-2, 50] },
    box,
    { pad: 10, azimuth: 39, elevation: 28 }
  );

  const stack = drawRevPiDinStack3d(page, cam, 0, 4, 2, {
    platform: plan.platform,
    modules: plan.modules,
    showPsu: true,
    focusBase: true,
  });

  // 24 V bus from PSU to RevPi Base X4
  drawWire3d(
    page,
    cam,
    [
      stack.psuOut3d,
      [stack.psuOut3d[0], 28, 43],
      [stack.basePower3d[0], 30, 43],
      [stack.basePower3d[0], 30, 1],
      stack.basePower3d,
    ],
    "#DC2626"
  );

  const psuBadgePt = iso([10, 14, 38], cam);
  drawCalloutBadge(page, psuBadgePt, [psuBadgePt[0] - 22, psuBadgePt[1] - 16], "24 V DC", {
    pill: true,
  });
  const baseBadgePt = iso([39, 14, 40], cam);
  drawCalloutBadge(
    page,
    baseBadgePt,
    [baseBadgePt[0] + 6, baseBadgePt[1] - 18],
    plan.platform.replace("revpi_", "RevPi ").toUpperCase(),
    { pill: true, accent: true }
  );
}

// ---------------------------------------------------------------------------
// 5. Step-by-Step 3D Scenes + Circular 2D Magnifier Close-Ups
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
  | "loop_check";

export function drawStepIllustration(
  page: PdfPage,
  kind: ManualSceneKind,
  plan: WiringPlan,
  box: Box2d
): void {
  // Left 66% of illustration box is the 3D isometric stage; right overlaps with 2D magnifier
  const stageBox: Box2d = {
    x: box.x,
    y: box.y,
    w: box.w * 0.68,
    h: box.h,
  };
  const magR = Math.min(49, box.h * 0.42);
  const magCx = box.x + box.w - magR - 8;
  const magCy = box.y + box.h * 0.5;

  switch (kind) {
    case "pi_mount": {
      const cam = fitIsoBounds(
        { x: [2, 70], y: [2, 68], z: [0, 18] },
        stageBox,
        { pad: 6 }
      );
      const pi = drawRaspberryPi3d(page, cam, 4, 4, 0, {
        activeHeaderPins: [1, 2],
        pin1Square: true,
        unpluggedPower: true,
      });
      const pin1Screen = iso(pi.pin3d(1), cam);
      drawMagnifier2d(page, {
        target: pin1Screen,
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "PIN 1 = 3V3 (SD EDGE)",
        drawInside: drawZoomPiHeaderPin1,
      });
      break;
    }

    case "pi_i2c": {
      const i2cMods = plan.modules.filter((m) =>
        ["mcp23017", "ads1115", "mcp4728"].includes(m.type)
      );
      const cam = fitIsoBounds(
        { x: [0, 112], y: [-6, 54], z: [0, 18] },
        stageBox,
        { pad: 6 }
      );
      const pi = drawRaspberryPi3d(page, cam, 2, 6, 0, {
        tone: "part",
        activeHeaderPins: [1, 3, 5, 6],
      });
      const count = Math.max(1, Math.min(2, i2cMods.length));
      let focusPt: Pt2 = iso(pi.pin3d(3), cam);
      for (let i = 0; i < count; i++) {
        const brk = drawBreakoutBoard3d(page, cam, 76, 4 + i * 26, 0, {
          w: 32,
          d: 21,
          tone: "active",
        });
        if (i === 0) {
          drawWire3d(
            page,
            cam,
            [pi.pin3d(1), [pi.pin3d(1)[0], 1, 13], [74, 1, 13], brk.busPin3d(0)],
            "#F97316"
          );
          drawWire3d(
            page,
            cam,
            [pi.pin3d(6), [pi.pin3d(6)[0], -1, 14], [77, -1, 14], brk.busPin3d(1)],
            "#475569"
          );
          drawWire3d(
            page,
            cam,
            [pi.pin3d(3), [pi.pin3d(3)[0], -3, 15], [80, -3, 15], brk.busPin3d(2)],
            "#0D9488"
          );
          drawWire3d(
            page,
            cam,
            [pi.pin3d(5), [pi.pin3d(5)[0], -5, 16], [83, -5, 16], brk.busPin3d(3)],
            "#0891B2"
          );
          focusPt = iso(brk.busPin3d(4), cam);
        } else {
          drawWire3d(
            page,
            cam,
            [[82, 9, 8], [72, 18, 12], [72, 32, 12], brk.busPin3d(2)],
            "#0D9488"
          );
        }
      }
      drawMagnifier2d(page, {
        target: focusPt,
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "I²C BUS + ADDR",
        drawInside: (p, x, y, r) => drawZoomPiI2cAddr(p, x, y, r, i2cMods),
      });
      break;
    }

    case "pi_onewire": {
      const cam = fitIsoBounds(
        { x: [0, 108], y: [-5, 52], z: [0, 23] },
        stageBox,
        { pad: 6 }
      );
      const pi = drawRaspberryPi3d(page, cam, 2, 6, 0, {
        tone: "part",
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
        tone: "active",
        activePoles: new Set([0, 1, 2]),
      });
      drawSlab(page, cam, { x: 76, y: 3, w: 8, d: 4.5, r: 1.8 }, 5.5, 3.2, "amber");

      drawWire3d(
        page,
        cam,
        [pi.pin3d(17), [pi.pin3d(17)[0], 0, 14], [77, 0, 14], [77, 13.5, 6.6]],
        "#DC2626"
      );
      drawWire3d(
        page,
        cam,
        [pi.pin3d(7), [pi.pin3d(7)[0], -2, 15.2], [82, -2, 15.2], [82, 13.5, 6.6]],
        "#D97706"
      );
      drawWire3d(
        page,
        cam,
        [pi.pin3d(9), [pi.pin3d(9)[0], -4, 16.4], [87, -4, 16.4], [87, 13.5, 6.6]],
        "#334155"
      );

      drawCylinder(page, cam, 98, 39, 3.2, 0, 18, "metal", 18);
      drawCylinder(page, cam, 98, 39, 3.9, 18, 4, "dark", 16);
      drawWire3d(
        page,
        cam,
        [
          [82, 17, 4],
          [82, 32, 4],
          [98, 39, 22],
        ],
        "#1D1D1F",
        { width: 2.0 }
      );

      drawMagnifier2d(page, {
        target: iso([80, 7, 7], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "4.7 kΩ PULL-UP",
        drawInside: drawZoomOneWirePullup,
      });
      break;
    }

    case "pi_ai_shunt": {
      const cam = fitIsoBounds(
        { x: [2, 100], y: [2, 52], z: [0, 23] },
        stageBox,
        { pad: 6 }
      );
      drawSlab(page, cam, { x: 4, y: 6, w: 22, d: 18, r: 1.5 }, 0, 18, "part", {
        shadow: true,
      });
      const adc = drawBreakoutBoard3d(page, cam, 36, 10, 0, {
        w: 32,
        d: 22,
        tone: "active",
      });
      drawSlab(page, cam, { x: 39, y: 34, w: 10, d: 4.5, r: 1.8 }, 2, 3.5, "amber");
      drawCylinder(page, cam, 88, 32, 4.2, 0, 9, "metal", 16);
      drawCylinder(page, cam, 88, 32, 7.5, 9, 11, "active", 18);

      drawWire3d(
        page,
        cam,
        [
          [18, 22, 18],
          [18, 4, 21],
          [88, 4, 21],
          [88, 27, 20],
        ],
        "#DC2626"
      );
      drawWire3d(
        page,
        cam,
        [
          [88, 37, 20],
          [88, 48, 12],
          [41, 48, 9],
          adc.term3d(0),
        ],
        "#0D9488"
      );
      drawWire3d(
        page,
        cam,
        [
          [11, 22, 18],
          [11, 42, 8],
          [52, 42, 8],
          adc.term3d(3),
        ],
        "#475569"
      );

      drawMagnifier2d(page, {
        target: iso([44, 34, 4], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "150 Ω SHUNT (4–20 mA)",
        drawInside: drawZoom420mAShunt,
      });
      break;
    }

    case "pi_relay_do": {
      const cam = fitIsoBounds(
        { x: [0, 114], y: [0, 60], z: [0, 20] },
        stageBox,
        { pad: 6 }
      );
      const pi = drawRaspberryPi3d(page, cam, 2, 4, 0, {
        tone: "part",
        activeHeaderPins: [11, 13, 15, 4, 6],
      });
      const rel = drawRelayBoard3d(page, cam, 48, 30, 0, { active: true, channels: 4 });
      drawCylinder(page, cam, 102, 44, 7.5, 2, 13, "part", 18);
      drawCylinder(page, cam, 102, 44, 2.5, 15, 4, "metal", 12);

      drawWire3d(
        page,
        cam,
        [pi.pin3d(11), [pi.pin3d(11)[0], 1, 14], [52, 1, 14], rel.inPin3d(1)],
        "#0D9488"
      );
      drawWire3d(
        page,
        cam,
        [rel.contact3d(1), [56, 58, 7], [102, 58, 7], [102, 50, 12]],
        "#DC2626"
      );

      drawMagnifier2d(page, {
        target: iso(rel.contact3d(1), cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "COM / NO ISOLATION",
        drawInside: drawZoomRelayContact,
      });
      break;
    }

    case "pi_ao_010v": {
      const cam = fitIsoBounds(
        { x: [0, 108], y: [0, 54], z: [0, 19] },
        stageBox,
        { pad: 6 }
      );
      const pi = drawRaspberryPi3d(page, cam, 2, 6, 0, {
        tone: "part",
        activeHeaderPins: [12, 33, 6],
      });
      const dac = drawBreakoutBoard3d(page, cam, 72, 10, 0, {
        w: 28,
        d: 19,
        tone: "active",
      });
      drawCylinder(page, cam, 94, 42, 7.2, 1, 13, "part", 18);
      drawWire3d(
        page,
        cam,
        [pi.pin3d(12), [pi.pin3d(12)[0], 1, 14], [76, 1, 14], dac.busPin3d(1)],
        "#0D9488"
      );
      drawWire3d(
        page,
        cam,
        [dac.term3d(0), [78, 35, 7], [94, 35, 12]],
        "#0F766E"
      );

      drawMagnifier2d(page, {
        target: iso(dac.term3d(0), cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "0–10 V CONTROL",
        drawInside: drawZoom010V,
      });
      break;
    }

    case "revpi_rail": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const spanX = 38 + ioCount * 17;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [-2, 34], z: [-2, 66] },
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
        caption: "DIN RAIL + PIBRIDGE",
        drawInside: (p, x, y, r) => drawZoomRevPiBridge(p, x, y, r, plan),
      });
      break;
    }

    case "revpi_power": {
      const ioCount = plan.modules.filter((m) => m.type.startsWith("revpi_")).length;
      const spanX = 62 + ioCount * 17;
      const cam = fitIsoBounds(
        { x: [-10, spanX], y: [-2, 36], z: [-3, 46] },
        stageBox,
        { pad: 7, azimuth: 39, elevation: 28 }
      );
      const stack = drawRevPiDinStack3d(page, cam, 0, 4, 2, {
        platform: plan.platform,
        modules: plan.modules,
        showPsu: true,
        focusBase: true,
      });
      drawWire3d(
        page,
        cam,
        [
          stack.psuOut3d,
          [stack.psuOut3d[0], 31, 42],
          [stack.basePower3d[0] - 2, 31, 42],
          [stack.basePower3d[0] - 2, 31, 0],
          stack.basePower3d,
        ],
        "#DC2626"
      );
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
        "#334155"
      );
      drawMagnifier2d(page, {
        target: iso(stack.basePower3d, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "X4 · 24 V DC + FE",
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
      drawSlab(page, cam, { x: rx, y: 18, w: 8, d: 18, r: 0.8 }, 2, 24, "active", {
        shadow: true,
      });
      drawCylinder(page, cam, rx + 14, 38, 6.5, 2, 14, "part", 16);

      const outPt = stack.moduleFrontBot3d(dioIdx);
      drawWire3d(
        page,
        cam,
        [outPt, [outPt[0], 40, 13], [rx + 4, 40, 26], [rx + 4, 28, 26]],
        "#0D9488"
      );
      drawWire3d(
        page,
        cam,
        [[rx + 4, 36, 14], [rx + 14, 46, 14], [rx + 14, 41, 16]],
        "#DC2626"
      );

      drawMagnifier2d(page, {
        target: iso([rx + 4, 27, 22], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "24 V DO → RELAY COIL",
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
      drawCylinder(page, cam, sx, 36, 4.2, 2, 8, "metal", 14);
      drawCylinder(page, cam, sx, 36, 7.2, 10, 11, "active", 18);

      const aiPt = stack.moduleFrontTop3d(aioIdx);
      drawWire3d(
        page,
        cam,
        [aiPt, [aiPt[0], 42, 30], [sx, 42, 21]],
        "#0D9488"
      );

      drawMagnifier2d(page, {
        target: iso(aiPt, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "4–20 mA / 0–10 V",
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
      drawCylinder(page, cam, px, 38, 3.0, 2, 18, "metal", 16);
      drawCylinder(page, cam, px, 38, 3.8, 20, 4, "dark", 14);
      const rtdPt = stack.moduleFrontBot3d(aioIdx);
      drawWire3d(page, cam, [rtdPt, [rtdPt[0], 42, 13], [px, 38, 24]], "#D97706");

      drawMagnifier2d(page, {
        target: iso(rtdPt, cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "3-WIRE PT100 RTD",
        drawInside: drawZoomRevPiPt100,
      });
      break;
    }

    case "loop_check": {
      const cam = fitIsoBounds(
        { x: [2, 88], y: [6, 50], z: [0, 26] },
        stageBox,
        { pad: 6 }
      );
      // Handheld multimeter + controller/laptop Loop Check verification rig
      drawSlab(page, cam, { x: 6, y: 10, w: 30, d: 28, r: 2.5 }, 0, 6, "part", {
        shadow: true,
      });
      drawSlab(page, cam, { x: 10, y: 14, w: 22, d: 10, r: 1.0 }, 6, 0.8, "active");
      drawCylinder(page, cam, 21, 30, 5, 6, 1.4, "dark", 16);

      // Laptop / Bioversee Loop Check terminal stand
      drawSlab(page, cam, { x: 46, y: 14, w: 38, d: 26, r: 2.0 }, 0, 2.5, "part", {
        shadow: true,
      });
      drawSlab(page, cam, { x: 46, y: 10, w: 38, d: 3.2, r: 1.2 }, 2.5, 22, "dark");
      drawSlab(page, cam, { x: 48.5, y: 13.3, w: 33, d: 0.6, r: 0.4 }, 5, 17, "active");

      drawWire3d(
        page,
        cam,
        [
          [16, 38, 4],
          [16, 46, 4],
          [46, 46, 4],
          [46, 32, 2.5],
        ],
        "#DC2626"
      );

      drawMagnifier2d(page, {
        target: iso([65, 13.5, 14], cam),
        cx: magCx,
        cy: magCy,
        r: magR,
        caption: "LOOP CHECK · 5s TEST",
        drawInside: drawZoomLoopCheck,
      });
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// 6. Clipped 2D Technical Magnifier Close-Up Renderers
// ---------------------------------------------------------------------------

function drawZoomPiHeaderPin1(page: PdfPage, cx: number, cy: number, r: number): void {
  // Top-down view of Raspberry Pi left corner (SD edge on left, pins 1..10)
  const bw = r * 1.56;
  const bh = r * 1.08;
  const bx = cx - bw / 2;
  const by = cy - bh / 2 - 2;

  page.roundRect(bx, by, bw, bh, 5, {
    fill: "#ECFDF5",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  const shroudY = cy - 13;
  const shroudH = 22;
  page.rect(bx + 6, shroudY, bw - 12, shroudH, {
    fill: "#1E293B",
    stroke: "#0F172A",
    lineWidth: 0.8,
  });

  const cols = 5;
  const pitch = (bw - 18) / cols;
  const yEven = shroudY + 5.8; // outer row: 2, 4, 6, 8, 10
  const yOdd = shroudY + shroudH - 5.8; // inner row: 1, 3, 5, 7, 9
  const evenNames = ["5V", "5V", "GND", "TX", "RX"];
  const oddNames = ["3V3", "SDA", "SCL", "1-W", "GND"];

  for (let c = 0; c < cols; c++) {
    const px = bx + 9 + (c + 0.5) * pitch;
    const pEven = c * 2 + 2;
    const pOdd = c * 2 + 1;

    // Even pin labels above shroud
    page.text(`${pEven}`, px, shroudY - 8.5, {
      size: 5.5,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
    page.text(evenNames[c]!, px, shroudY - 2.2, {
      size: 4.5,
      font: "mono",
      color: "#475569",
      align: "center",
    });
    page.circle(px, yEven, 2.9, {
      fill: pEven === 6 ? "#CBD5E1" : "#FDE68A",
      stroke: "#0F172A",
      lineWidth: 0.6,
    });

    // Odd pin (bottom row — Pin 1 gets a square teal pad!)
    if (pOdd === 1) {
      page.rect(px - 3.6, yOdd - 3.6, 7.2, 7.2, {
        fill: "#2DD4BF",
        stroke: "#FFFFFF",
        lineWidth: 0.7,
      });
    } else {
      page.circle(px, yOdd, 2.9, {
        fill: "#FDE68A",
        stroke: "#0F172A",
        lineWidth: 0.6,
      });
    }
    // Odd pin labels below shroud
    page.text(oddNames[c]!, px, shroudY + shroudH + 6.5, {
      size: 4.5,
      font: "mono",
      color: pOdd === 1 ? "#0F766E" : "#475569",
      align: "center",
    });
    page.text(`${pOdd}`, px, shroudY + shroudH + 13, {
      size: 5.6,
      font: "bold",
      color: pOdd === 1 ? "#0F766E" : "#1D1D1F",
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
  const left = cx - r * 0.74;
  const top = cy - r * 0.74;
  // All 4 horizontal bus lines cleanly visible above the ADDR box
  const rails: [string, string, string][] = [
    ["Pin 1", "3V3", "#F97316"],
    ["Pin 6", "GND", "#475569"],
    ["Pin 3", "SDA", "#0D9488"],
    ["Pin 5", "SCL", "#0891B2"],
  ];
  rails.forEach(([pin, name, col], i) => {
    const y = top + 9 + i * 7.6;
    page.text(pin, left + 2, y + 2, { size: 5.2, font: "mono", color: "#475569" });
    page.line(left + 22, y, cx + r * 0.34, y, { stroke: col, lineWidth: 1.35 });
    page.circle(cx + r * 0.34, y, 1.7, { fill: col });
    page.text(name, cx + r * 0.4, y + 2, { size: 5.5, font: "bold", color: "#1D1D1F" });
  });

  // Bottom box: exact ADDR strapping for user's modules
  const boxY = cy + 2;
  page.roundRect(cx - r * 0.76, boxY, r * 1.52, r * 0.56, 4, {
    fill: "#F8FAFC",
    stroke: "#CBD5E1",
    lineWidth: 0.7,
  });
  const addrTargets = ["GND", "VDD", "SDA", "SCL"];
  const shown = i2cMods.slice(0, 3);
  shown.forEach((m, idx) => {
    const short = m.type.toUpperCase().slice(0, 7);
    const num = Number(m.key.split("#")[1] ?? 1);
    const strap =
      m.type === "ads1115"
        ? `ADDR→${addrTargets[(num - 1) % 4]!}`
        : m.type === "mcp23017"
          ? `A2..A0=${((num - 1) & 7).toString(2).padStart(3, "0")}`
          : `${m.address ?? "0x60"}`;
    page.text(
      `${short}#${num} (${m.address ?? ""}): ${strap}`,
      cx,
      boxY + 8.5 + idx * 7.8,
      { size: 5.2, font: "mono", color: "#0F766E", align: "center" }
    );
  });
}

function drawZoomOneWirePullup(page: PdfPage, cx: number, cy: number, r: number): void {
  const xL = cx - r * 0.74;
  const xWire = xL + 33;
  const xR = cx + r * 0.66;
  const y3v = cy - 25;
  const yDq = cy - 6;
  const yGnd = cy + 12;

  // 3 bus rails with generous label gutter on left
  page.line(xWire, y3v, xR, y3v, { stroke: "#DC2626", lineWidth: 1.5 });
  page.line(xWire, yDq, xR, yDq, { stroke: "#D97706", lineWidth: 1.5 });
  page.line(xWire, yGnd, xR, yGnd, { stroke: "#1D1D1F", lineWidth: 1.5 });

  page.text("3V3 (17)", xWire - 3, y3v + 2, {
    size: 5.1,
    font: "bold",
    color: "#DC2626",
    align: "right",
  });
  page.text("GPIO4 (7)", xWire - 3, yDq + 2, {
    size: 5.1,
    font: "bold",
    color: "#B45309",
    align: "right",
  });
  page.text("GND (9)", xWire - 3, yGnd + 2, {
    size: 5.1,
    font: "bold",
    color: "#1D1D1F",
    align: "right",
  });

  // Vertical 4.7 kOhm pull-up resistor between 3V3 and GPIO4
  const rx = cx + 3;
  page.line(rx, y3v, rx, yDq, { stroke: "#334155", lineWidth: 1.1 });
  page.circle(rx, y3v, 1.9, { fill: "#DC2626" });
  page.circle(rx, yDq, 1.9, { fill: "#D97706" });
  page.roundRect(rx - 4.0, y3v + 3.5, 8.0, 12, 2.2, {
    fill: "#FDE68A",
    stroke: "#78350F",
    lineWidth: 0.8,
  });
  page.line(rx - 3.4, y3v + 6.5, rx + 3.4, y3v + 6.5, { stroke: "#EAB308", lineWidth: 1.1 });
  page.line(rx - 3.4, y3v + 9.5, rx + 3.4, y3v + 9.5, { stroke: "#7C3AED", lineWidth: 1.1 });
  page.line(rx - 3.4, y3v + 12.5, rx + 3.4, y3v + 12.5, { stroke: "#DC2626", lineWidth: 1.1 });
  page.text("4.7 kΩ", rx + 6, y3v + 11.5, { size: 5.8, font: "bold", color: "#78350F" });

  // Probe drop leads on right
  const px = cx + 25;
  page.line(px - 3.5, y3v, px - 3.5, cy + 21, { stroke: "#DC2626", lineWidth: 1.05 });
  page.line(px, yDq, px, cy + 21, { stroke: "#D97706", lineWidth: 1.05 });
  page.line(px + 3.5, yGnd, px + 3.5, cy + 21, { stroke: "#1D1D1F", lineWidth: 1.05 });
  page.roundRect(px - 6, cy + 20, 12, 8, 2, {
    fill: "#E2E8F0",
    stroke: "#1D1D1F",
    lineWidth: 0.8,
  });
}

function drawZoom420mAShunt(page: PdfPage, cx: number, cy: number, r: number): void {
  // Left: 24V loop + Sensor circle; Right: ADS1115 input block (Ax & GND) + 150 Ohm resistor across Ax..GND
  const adcX = cx + 12;
  const yAx = cy - 12;
  const yGnd = cy + 14;

  // ADS1115 PCB block on right
  page.roundRect(adcX, cy - 26, r * 0.66, 52, 4, {
    fill: "#CCFBF1",
    stroke: "#0F766E",
    lineWidth: 1.0,
  });
  page.text("ADS1115", adcX + 4, cy - 18, { size: 5.6, font: "bold", color: "#0F766E" });
  page.circle(adcX + 6, yAx, 2.5, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.8 });
  page.text("Ax", adcX + 11, yAx + 2, { size: 6.0, font: "mono", color: "#1D1D1F" });
  page.circle(adcX + 6, yGnd, 2.5, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.8 });
  page.text("GND", adcX + 11, yGnd + 2, { size: 6.0, font: "mono", color: "#1D1D1F" });

  // 150 Ohm shunt resistor vertically between Ax and GND
  const sx = cx - 2;
  page.line(sx, yAx, adcX + 6, yAx, { stroke: "#0D9488", lineWidth: 1.3 });
  page.line(sx, yGnd, adcX + 6, yGnd, { stroke: "#475569", lineWidth: 1.3 });
  page.line(sx, yAx, sx, yGnd, { stroke: "#1D1D1F", lineWidth: 1.1 });
  page.roundRect(sx - 4.5, cy - 7, 9, 16, 2.4, {
    fill: "#FDE68A",
    stroke: "#78350F",
    lineWidth: 0.85,
  });
  page.text("150 Ω", sx - 25, cy + 3, { size: 6.2, font: "bold", color: "#78350F" });

  // 24V+ -> Sensor (4-20 mA) -> Ax, and 24V- -> GND
  const lx = cx - r * 0.72;
  page.text("+24V", lx, cy - 20, { size: 5.6, font: "bold", color: "#DC2626" });
  page.polyline(
    [
      [lx + 18, cy - 22],
      [cx - 18, cy - 22],
      [cx - 18, cy - 18],
    ],
    { stroke: "#DC2626", lineWidth: 1.2 }
  );
  page.circle(cx - 18, cy - 12, 6.2, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  page.text("mA", cx - 18, cy - 10, {
    size: 5.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.polyline(
    [
      [cx - 12, cy - 12],
      [sx, cy - 12],
    ],
    { stroke: "#0D9488", lineWidth: 1.3 }
  );
  page.text("0V", lx + 4, yGnd + 2, { size: 5.6, font: "bold", color: "#475569" });
  page.line(lx + 16, yGnd, sx, yGnd, { stroke: "#475569", lineWidth: 1.2 });
}

function drawZoomRelayContact(page: PdfPage, cx: number, cy: number, r: number): void {
  // Top: 3-screw relay block [ NC | COM | NO ], Bottom: +24V/Supply -> COM, NO -> Pump/Valve -> 0V
  const bw = r * 1.32;
  const bx = cx - bw / 2;
  const by = cy - 26;
  page.roundRect(bx, by, bw, 20, 3, {
    fill: "#DBEAFE",
    stroke: "#1E3A8A",
    lineWidth: 1.0,
  });
  const labels = ["NC", "COM", "NO"];
  const xs = [bx + bw * 0.18, bx + bw * 0.5, bx + bw * 0.82];
  xs.forEach((x, i) => {
    page.circle(x, by + 7.5, 3.3, {
      fill: i === 0 ? "#F1F5F9" : "#FFFFFF",
      stroke: "#1D1D1F",
      lineWidth: 0.8,
    });
    page.line(x - 2, by + 6.5, x + 2, by + 8.5, { stroke: "#334155", lineWidth: 0.7 });
    page.text(labels[i]!, x, by + 17.5, {
      size: 5.8,
      font: "bold",
      color: "#1E3A8A",
      align: "center",
    });
  });

  // Load circuit wires from COM and NO
  page.polyline(
    [
      [cx - r * 0.68, cy + 12],
      [xs[1]!, cy + 12],
      [xs[1]!, by + 20],
    ],
    { stroke: "#DC2626", lineWidth: 1.4 }
  );
  page.text("+24V / L", cx - r * 0.7, cy + 9, { size: 5.6, font: "bold", color: "#DC2626" });

  page.polyline(
    [
      [xs[2]!, by + 20],
      [xs[2]!, cy + 16],
      [cx + 6, cy + 16],
    ],
    { stroke: "#0D9488", lineWidth: 1.4 }
  );
  page.circle(cx - 2, cy + 20, 7.5, {
    fill: "#F0FDFA",
    stroke: "#0F766E",
    lineWidth: 1.0,
  });
  page.text("M", cx - 2, cy + 22.5, {
    size: 6.8,
    font: "bold",
    color: "#0F766E",
    align: "center",
  });
  page.line(cx - 9.5, cy + 20, cx - r * 0.68, cy + 20, {
    stroke: "#475569",
    lineWidth: 1.3,
  });
  page.text("0V / N", cx - r * 0.7, cy + 27, { size: 5.5, font: "bold", color: "#475569" });
}

function drawZoom010V(page: PdfPage, cx: number, cy: number, r: number): void {
  const bw = 25;
  const lx = cx - r * 0.78;
  const rx = cx + r * 0.78 - bw;
  page.roundRect(lx, cy - 17, bw, 34, 3, {
    fill: "#CCFBF1",
    stroke: "#0F766E",
    lineWidth: 0.9,
  });
  page.text("DAC", lx + bw / 2, cy - 6, {
    size: 5.4,
    font: "bold",
    color: "#0F766E",
    align: "center",
  });
  page.roundRect(rx, cy - 17, bw, 34, 3, {
    fill: "#F8FAFC",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  page.text("DRIVE", rx + bw / 2, cy - 6, {
    size: 5.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });

  page.line(lx + bw, cy + 1, rx, cy + 1, { stroke: "#0D9488", lineWidth: 1.4 });
  page.text("0–10V+", cx, cy - 2, {
    size: 5.2,
    font: "bold",
    color: "#0F766E",
    align: "center",
  });
  page.line(lx + bw, cy + 12, rx, cy + 12, { stroke: "#475569", lineWidth: 1.3 });
  page.text("AGND", cx, cy + 19, {
    size: 5.2,
    font: "bold",
    color: "#475569",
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
  const slotW = Math.min(22, (r * 1.52) / mods.length);
  const startX = cx - (mods.length * slotW) / 2;

  // DIN rail bar behind
  page.rect(cx - r * 0.78, cy + 2, r * 1.56, 8, {
    fill: "#E2E8F0",
    stroke: "#64748B",
    lineWidth: 0.7,
  });

  mods.forEach((name, idx) => {
    const x = startX + idx * slotW;
    page.roundRect(x + 1, cy - 14, slotW - 2, 34, 2, {
      fill: idx === 0 ? "#FFFFFF" : "#CCFBF1",
      stroke: "#1D1D1F",
      lineWidth: 0.85,
    });
    page.text(name, x + slotW / 2, cy + 7, {
      size: 5.0,
      font: "bold",
      color: "#1D1D1F",
      align: "center",
    });
    if (idx > 0) {
      // Top PiBridge U-plug bridging idx-1 and idx
      page.roundRect(x - 4.5, cy - 22, 9, 7, 1.5, {
        fill: "#1E293B",
        stroke: "#0F172A",
        lineWidth: 0.7,
      });
      page.line(x, cy - 30, x, cy - 23.5, { stroke: "#0D9488", lineWidth: 1.2 });
    }
  });
}

function drawZoomRevPiPowerX4(page: PdfPage, cx: number, cy: number, r: number): void {
  // 4-pole KUNBUS X4 bottom power connector: [ +24V | 0V | NC | FE ]
  const bw = r * 1.44;
  const bx = cx - bw / 2;
  const by = cy - 22;
  const pw = bw / 4;

  page.roundRect(bx, by, bw, 22, 3, {
    fill: "#1E293B",
    stroke: "#0F172A",
    lineWidth: 1.0,
  });
  const cols = ["#DC2626", "#475569", "#94A3B8", "#16A34A"];
  const names = ["+24V", "0V", "—", "FE"];
  names.forEach((n, i) => {
    const px = bx + (i + 0.5) * pw;
    page.circle(px, by + 8, 3.4, {
      fill: "#E2E8F0",
      stroke: "#0F172A",
      lineWidth: 0.7,
    });
    page.text(n, px, by + 18.5, {
      size: 5.4,
      font: "bold",
      color: "#FFFFFF",
      align: "center",
    });
    if (i !== 2) {
      page.line(px, by + 22, px, cy + 20, { stroke: cols[i]!, lineWidth: 1.5 });
    }
  });
  page.text("24 V DC PSU", cx - 12, cy + 28, {
    size: 5.6,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("PE", bx + 3.5 * pw, cy + 28, {
    size: 5.6,
    font: "bold",
    color: "#15803D",
    align: "center",
  });
}

function drawZoomRevPiRelay(page: PdfPage, cx: number, cy: number, r: number): void {
  const lx = cx - r * 0.7;
  // Left: RevPi DO O_n (24V), Middle: Relay coil A1/A2 + Contact 11/14, Right: Load M
  page.roundRect(lx, cy - 20, 26, 40, 2.5, {
    fill: "#CCFBF1",
    stroke: "#0F766E",
    lineWidth: 0.9,
  });
  page.text("DIO", lx + 13, cy - 9, {
    size: 5.5,
    font: "bold",
    color: "#0F766E",
    align: "center",
  });
  page.text("O_n", lx + 13, cy + 2, {
    size: 5.8,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("0V", lx + 13, cy + 14, {
    size: 5.4,
    font: "mono",
    color: "#475569",
    align: "center",
  });

  // Relay slice box in centre
  page.roundRect(cx - 8, cy - 20, 22, 40, 2.5, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  page.line(lx + 26, cy, cx - 8, cy, { stroke: "#0D9488", lineWidth: 1.4 });
  page.line(lx + 26, cy + 12, cx - 8, cy + 12, { stroke: "#475569", lineWidth: 1.2 });
  page.text("A1", cx + 3, cy + 2, {
    size: 5.4,
    font: "bold",
    color: "#0F766E",
    align: "center",
  });
  page.text("11/14", cx + 3, cy - 9, {
    size: 5.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });

  // Load motor M on right
  const mx = cx + 27;
  page.line(cx + 14, cy - 10, mx, cy - 10, { stroke: "#DC2626", lineWidth: 1.4 });
  page.circle(mx, cy + 4, 7.2, {
    fill: "#F8FAFC",
    stroke: "#1D1D1F",
    lineWidth: 0.95,
  });
  page.text("M", mx, cy + 6.5, {
    size: 6.5,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(mx, cy - 10, mx, cy - 3.2, { stroke: "#DC2626", lineWidth: 1.4 });
}

function drawZoomRevPiAnalog(page: PdfPage, cx: number, cy: number, r: number): void {
  const rx = cx + 4;
  page.roundRect(rx, cy - 24, r * 0.68, 48, 3, {
    fill: "#CCFBF1",
    stroke: "#0F766E",
    lineWidth: 0.95,
  });
  page.text("AIO / MIO", rx + 16, cy - 15, {
    size: 5.2,
    font: "bold",
    color: "#0F766E",
    align: "center",
  });
  page.text("AI_n+", rx + 16, cy - 4, {
    size: 5.6,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("AI_n-", rx + 16, cy + 8, {
    size: 5.6,
    font: "mono",
    color: "#1D1D1F",
    align: "center",
  });
  page.text("AO_n", rx + 16, cy + 19, {
    size: 5.6,
    font: "mono",
    color: "#0F766E",
    align: "center",
  });

  // 2-wire 4-20 mA transmitter loop on left
  const sx = cx - 22;
  page.text("+24V", sx - 12, cy - 15, { size: 5.4, font: "bold", color: "#DC2626" });
  page.line(sx + 6, cy - 17, sx + 6, cy - 11, { stroke: "#DC2626", lineWidth: 1.3 });
  page.circle(sx + 6, cy - 4, 6.8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 0.9,
  });
  page.text("mA", sx + 6, cy - 2, {
    size: 5.2,
    font: "bold",
    color: "#1D1D1F",
    align: "center",
  });
  page.line(sx + 13, cy - 4, rx, cy - 4, { stroke: "#0D9488", lineWidth: 1.4 });
  page.text("0V", sx - 8, cy + 10, { size: 5.4, font: "bold", color: "#475569" });
  page.line(sx + 4, cy + 8, rx, cy + 8, { stroke: "#475569", lineWidth: 1.3 });
}

function drawZoomRevPiPt100(page: PdfPage, cx: number, cy: number, r: number): void {
  // Left: Pt100 RTD resistor symbol with 3 wires (2 red, 1 white) -> Right: AIO RTD+, sense, RTD-
  const rx = cx + 8;
  page.roundRect(rx, cy - 22, r * 0.64, 44, 3, {
    fill: "#CCFBF1",
    stroke: "#0F766E",
    lineWidth: 0.95,
  });
  const ys = [cy - 12, cy, cy + 12];
  const tNames = ["RTD+", "SENSE", "RTD-"];
  ys.forEach((y, i) => {
    page.circle(rx + 6, y, 2.2, { fill: "#FFFFFF", stroke: "#1D1D1F", lineWidth: 0.7 });
    page.text(tNames[i]!, rx + 11, y + 2, { size: 5.2, font: "mono", color: "#1D1D1F" });
  });

  // Pt100 probe element on left
  const px = cx - 26;
  page.roundRect(px - 6, cy - 10, 12, 20, 3, {
    fill: "#FEF3C7",
    stroke: "#78350F",
    lineWidth: 0.9,
  });
  page.text("Pt", px, cy + 2, {
    size: 5.8,
    font: "bold",
    color: "#78350F",
    align: "center",
  });

  // Two compensation leads from top of Pt100 -> RTD+ and SENSE; one return lead -> RTD-
  page.polyline(
    [
      [px, cy - 10],
      [px, ys[0]!],
      [rx + 6, ys[0]!],
    ],
    { stroke: "#DC2626", lineWidth: 1.3 }
  );
  page.polyline(
    [
      [px, cy - 6],
      [px + 10, ys[1]!],
      [rx + 6, ys[1]!],
    ],
    { stroke: "#DC2626", lineWidth: 1.1, dash: [2.5, 1.5] }
  );
  page.polyline(
    [
      [px, cy + 10],
      [px, ys[2]!],
      [rx + 6, ys[2]!],
    ],
    { stroke: "#334155", lineWidth: 1.3 }
  );
}

function drawZoomLoopCheck(page: PdfPage, cx: number, cy: number, r: number): void {
  const bx = cx - r * 0.74;
  const bw = r * 1.48;
  page.roundRect(bx, cy - 22, bw, 44, 4, {
    fill: "#F8FAFC",
    stroke: "#CBD5E1",
    lineWidth: 0.85,
  });
  page.text("BIOVERSEE · LOOP CHECK", cx, cy - 12, {
    size: 5.4,
    font: "bold",
    color: "#0F766E",
    align: "center",
  });
  // Simulated live value row + "Test (5 s)" button pill
  page.roundRect(bx + 6, cy - 5, bw - 12, 12, 2.5, {
    fill: "#FFFFFF",
    stroke: "#E2E8F0",
    lineWidth: 0.7,
  });
  page.checkmark(bx + 12, cy + 1, 3.5, "#0D9488", 1.2);
  page.text("pH · 7.02", bx + 19, cy + 3, { size: 5.6, font: "mono", color: "#1D1D1F" });

  page.roundRect(bx + 6, cy + 9, bw - 12, 10, 5, {
    fill: "#0D9488",
  });
  page.text("TEST OUTPUT · 5 s", cx, cy + 16, {
    size: 5.4,
    font: "bold",
    color: "#FFFFFF",
    align: "center",
  });
}
