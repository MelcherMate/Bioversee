/**
 * Realistic monochrome isometric 3D drawings of all 15 industrial plant devices
 * used across the wiring guide (cover, module overviews, and device cards).
 *
 * Every device has an industrial cable gland or strain-relief boot on top;
 * `drawDevice` returns the exact 2D point where the cable leaves upward.
 */
import type { PlanRow } from "../plcWiringPlan";
import {
  drawAxialFinsX,
  drawAxialFinsZ,
  drawBoltCircleX,
  drawBoltCircleZ,
  drawBox,
  drawCableGland,
  drawDialGaugeY,
  drawGroundOval,
  drawGroundRect,
  drawHexNutZ,
  drawLatheX,
  drawLatheZ,
  drawLouversX,
  drawRecessedPanelY,
  drawScrewHeadY,
  drawScrewHeadZ,
  drawTube3d,
  lw,
  type DevTone,
  type LatheStation,
} from "./devicePrimitives";
import type { Box, P2 } from "./guideKit";
import { circleRing, depthOf, fitIsoBounds, iso, type IsoCamera, type Pt2, type Pt3 } from "./isoEngine";
import { INK, PAPER } from "./manualStyle";
import type { PdfPage } from "./pdfWriter";

export type DeviceKind =
  | "sensor"
  | "pressure"
  | "ultrasonic"
  | "probe"
  | "stirrer"
  | "pump"
  | "dosingPump"
  | "blower"
  | "valve"
  | "heater"
  | "cooler"
  | "lamp"
  | "float"
  | "contact"
  | "motor";

/** Which drawing stands for the device behind a plan row. */
export function deviceKind(row: PlanRow): DeviceKind {
  if (row.cls === "rtd") return "probe";
  const key = row.signal.key.replace(/_p?\d+$/, "");
  if (row.cls === "di") return key === "floatLevel" ? "float" : "contact";
  switch (row.signal.agentName) {
    case "pumpRun":
    case "jacketCirculation":
    case "permeatePump":
      return "pump";
    case "doseAcid":
    case "doseBase":
      return "dosingPump";
    case "compressorRun":
    case "aerator":
      return "blower";
    case "open":
    case "backwashValve":
    case "valvePosition":
    case "valvePositionFeedback":
      return "valve";
    case "jacketHeating":
      return "heater";
    case "jacketCooling":
      return "cooler";
    case "uvLamp":
    case "uvIntensity":
      return "lamp";
    case "rotor":
      return "stirrer";
  }
  if (key === "pressure" || key === "tmp" || key === "levelHydrostatic") return "pressure";
  if (key === "level") return "ultrasonic";
  return row.cls === "ai" ? "sensor" : "motor";
}

// ---------------------------------------------------------------------------
// Shared reusable device builders (also used by Parts page in hardwareDrawings)
// ---------------------------------------------------------------------------

/** Machined 316L stainless-steel RTD / DS18B20 temperature probe. */
export function drawProbeDevice(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  oz: number,
  ghost = false
): Pt3 {
  const t = (tone: DevTone): DevTone => (ghost ? "ghost" : tone);
  if (!ghost) drawGroundOval(page, cam, cx, cy, 3.6, 3.6, oz);

  // Turned thermowell sheath: rounded tip -> reduced sensing bulb -> main stem -> G1/2" threads
  const stem: LatheStation[] = [
    { s: oz + 0.1, r: 0.9, tone: t("shade") },
    { s: oz + 0.6, r: 1.85, tone: t("shade") },
    { s: oz + 1.4, r: 2.2, tone: t("focus") },
    { s: oz + 4.4, r: 2.2, sharp: true, tone: t("focus") },
    { s: oz + 5.0, r: 2.75, sharp: true, tone: t("focus") },
    { s: oz + 14.4, r: 2.75, sharp: true, tone: t("shade") },
    { s: oz + 14.4, r: 3.25, tone: t("shade") },
    { s: oz + 14.9, r: 3.25, sharp: true, tone: t("shade") },
    { s: oz + 15.4, r: 3.25, sharp: true, tone: t("shade") },
    { s: oz + 15.9, r: 3.25, sharp: true, tone: t("shade") },
    { s: oz + 16.4, r: 3.25, sharp: true, tone: t("shade") },
  ];
  drawLatheZ(page, cam, cx, cy, stem, t("focus"), { steps: 26, noEndCap: true });

  // Machined hex compression wrench nut
  drawHexNutZ(page, cam, cx, cy, 4.75, oz + 16.4, 2.8, t("shade"), { chamfer: !ghost });

  // Knurled compression union + tapered ribbed flex strain-relief boot
  const upper: LatheStation[] = [
    { s: oz + 19.2, r: 3.45, sharp: true, tone: t("focus"), knurl: ghost ? 0 : 20 },
    { s: oz + 21.1, r: 3.45, sharp: true, tone: t("shade") },
    { s: oz + 21.1, r: 2.55, tone: t("ink") },
    { s: oz + 22.1, r: 2.3, sharp: true, tone: t("ink") },
    { s: oz + 22.9, r: 1.95, sharp: true, tone: t("ink") },
    { s: oz + 23.7, r: 1.6, sharp: true, tone: t("ink") },
    { s: oz + 24.5, r: 1.3, sharp: true, tone: t("ink") },
    { s: oz + 25.3, r: 1.1, tone: t("ink") },
  ];
  drawLatheZ(page, cam, cx, cy, upper, t("ink"), { steps: 22 });
  return [cx, cy, oz + 25.3];
}

/** Industrial PG13.5 / M12 4-20 mA immersion process transmitter (pH / DO / EC / ORP). */
export function drawTransmitterDevice(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  oz: number,
  ghost = false
): { exit: Pt3; plus3d: Pt3; minus3d: Pt3 } {
  const t = (tone: DevTone): DevTone => (ghost ? "ghost" : tone);
  if (!ghost) drawGroundOval(page, cam, cx, cy, 4.8, 4.8, oz);

  // Slotted stainless protective sensor guard + immersion shaft with dual O-ring grooves
  const lower: LatheStation[] = [
    { s: oz + 0.1, r: 1.5, tone: t("shade") },
    { s: oz + 0.7, r: 2.75, tone: t("shade") },
    { s: oz + 3.9, r: 2.9, sharp: true, tone: t("shade") },
    { s: oz + 3.9, r: 3.15, tone: t("focus") },
    { s: oz + 5.5, r: 3.15, sharp: true, tone: t("ink") },
    { s: oz + 5.9, r: 3.05, sharp: true, tone: t("focus") },
    { s: oz + 7.4, r: 3.15, sharp: true, tone: t("ink") },
    { s: oz + 7.8, r: 3.05, sharp: true, tone: t("focus") },
    { s: oz + 9.4, r: 3.15, sharp: true, tone: t("shade") },
    { s: oz + 9.4, r: 3.65, tone: t("shade") },
    { s: oz + 10.0, r: 3.65, sharp: true, tone: t("shade") },
    { s: oz + 10.6, r: 3.65, sharp: true, tone: t("shade") },
    { s: oz + 11.2, r: 3.65, sharp: true, tone: t("shade") },
  ];
  drawLatheZ(page, cam, cx, cy, lower, t("shade"), { steps: 26, noEndCap: true });

  // Vertical measurement windows cut into the sensor guard tip (visible front side)
  if (!ghost) {
    for (const deg of [18, 56, 94]) {
      const a0 = ((deg - 10) * Math.PI) / 180;
      const a1 = ((deg + 10) * Math.PI) / 180;
      const r = 2.86;
      const slot: Pt2[] = [
        iso([cx + r * Math.cos(a0), cy + r * Math.sin(a0), oz + 1.1], cam),
        iso([cx + r * Math.cos(a1), cy + r * Math.sin(a1), oz + 1.1], cam),
        iso([cx + r * Math.cos(a1), cy + r * Math.sin(a1), oz + 3.4], cam),
        iso([cx + r * Math.cos(a0), cy + r * Math.sin(a0), oz + 3.4], cam),
      ];
      page.polygon(slot, { fill: "#383840", stroke: INK, lineWidth: lw(cam, 0.4) });
    }
  }

  // PG13.5 hex mounting nut
  drawHexNutZ(page, cam, cx, cy, 5.5, oz + 11.2, 2.7, t("shade"), { chamfer: !ghost });

  // Stepped cylindrical transmitter electronics head + knurled screw-off cap
  const head: LatheStation[] = [
    { s: oz + 13.9, r: 4.5, sharp: true, tone: t("shade") },
    { s: oz + 15.1, r: 6.3, sharp: true, tone: t("focus") },
    { s: oz + 20.8, r: 6.3, sharp: true, tone: t("shade") },
    { s: oz + 20.8, r: 6.65, tone: t("shade"), knurl: ghost ? 0 : 28 },
    { s: oz + 22.8, r: 6.65, sharp: true, tone: t("focus") },
    { s: oz + 23.5, r: 5.9, tone: t("focus") },
  ];
  drawLatheZ(page, cam, cx, cy, head, t("focus"), { steps: 30 });

  // Curved front diagnostic window & digital readout ticks on transmitter barrel
  if (!ghost) {
    const winPts: Pt2[] = [];
    for (let i = 0; i <= 8; i++) {
      const a = ((15 + (68 * i) / 8) * Math.PI) / 180;
      winPts.push(iso([cx + 6.34 * Math.cos(a), cy + 6.34 * Math.sin(a), oz + 16.4], cam));
    }
    for (let i = 8; i >= 0; i--) {
      const a = ((15 + (68 * i) / 8) * Math.PI) / 180;
      winPts.push(iso([cx + 6.34 * Math.cos(a), cy + 6.34 * Math.sin(a), oz + 19.6], cam));
    }
    page.polygon(winPts, { fill: "#28282E", stroke: INK, lineWidth: lw(cam, 0.55) });
    // Crisp white bar-graph readout segments inside the curved display
    for (let s = 0; s < 4; s++) {
      const a = ((26 + s * 13) * Math.PI) / 180;
      const p0 = iso([cx + 6.38 * Math.cos(a), cy + 6.38 * Math.sin(a), oz + 17.2], cam);
      const p1 = iso([cx + 6.38 * Math.cos(a), cy + 6.38 * Math.sin(a), oz + 17.7 + s * 0.3], cam);
      page.line(p0[0], p0[1], p1[0], p1[1], { stroke: PAPER, lineWidth: lw(cam, 0.7), lineCap: "round" });
    }
  }

  const exit = ghost
    ? ([cx, cy, oz + 26.6] as Pt3)
    : drawCableGland(page, cam, cx, cy, oz + 23.5, 0.96);
  return {
    exit,
    plus3d: [cx - 1.1, cy, exit[2]],
    minus3d: [cx + 1.1, cy, exit[2]],
  };
}

/** IEC B3 foot-mounted TEFC industrial electric motor / actuator. */
export function drawMotorDevice(
  page: PdfPage,
  cam: IsoCamera,
  cx: number,
  cy: number,
  oz: number,
  ghost = false
): Pt3 {
  const t = (tone: DevTone): DevTone => (ghost ? "ghost" : tone);
  const ox = cx - 10.6;
  const cz = oz + 7.8;

  if (!ghost) {
    drawGroundRect(page, cam, { x: ox + 3.4, y: cy - 5.6, w: 12.2, d: 11.2, r: 1.0 }, oz);
  }

  // Far mounting foot (-Y)
  drawBox(page, cam, { x: ox + 3.8, y: cy - 5.4, w: 11.0, d: 2.9, r: 0.5 }, oz, 1.8, t("shade"));
  // Near mounting foot (+Y)
  drawBox(page, cam, { x: ox + 3.8, y: cy + 2.5, w: 11.0, d: 2.9, r: 0.5 }, oz, 1.8, t("shade"));
  if (!ghost) {
    drawScrewHeadZ(page, cam, ox + 5.4, cy + 4.1, oz + 1.84, 0.48);
    drawScrewHeadZ(page, cam, ox + 13.2, cy + 4.1, oz + 1.84, 0.48);
  }

  // Domed rear fan cowl (-X)
  drawLatheX(
    page,
    cam,
    cy,
    cz,
    [
      { s: ox + 0.8, r: 2.3, tone: t("dark") },
      { s: ox + 1.4, r: 3.8, tone: t("dark") },
      { s: ox + 2.3, r: 4.8, tone: t("dark") },
      { s: ox + 3.8, r: 4.95, sharp: true, tone: t("dark") },
    ],
    t("dark"),
    { steps: 26, noEndCap: true }
  );

  // Finned TEFC motor stator barrel
  drawLatheX(
    page,
    cam,
    cy,
    cz,
    [
      { s: ox + 3.8, r: 4.95, sharp: true, tone: t("focus") },
      { s: ox + 15.0, r: 4.95, sharp: true, tone: t("focus") },
    ],
    t("focus"),
    { steps: 26, noEndCap: true }
  );
  if (!ghost) {
    drawAxialFinsX(page, cam, ox + 4.4, ox + 14.4, cy, cz, 4.9, 0.68, 16, "focus");
  }

  // Top cast terminal junction box + cable gland
  drawBox(
    page,
    cam,
    { x: ox + 6.5, y: cy - 2.9, w: 6.2, d: 5.8, r: 0.65 },
    oz + 12.6,
    4.1,
    t("shade"),
    { seamZ: oz + 15.6, bevel: 0.35 }
  );
  if (!ghost) {
    for (const [sx, sy] of [
      [ox + 7.4, cy - 2.0],
      [ox + 11.8, cy - 2.0],
      [ox + 7.4, cy + 2.0],
      [ox + 11.8, cy + 2.0],
    ] as const) {
      drawScrewHeadZ(page, cam, sx, sy, oz + 16.74, 0.38);
    }
  }
  const exit = ghost
    ? ([ox + 9.6, cy, oz + 19.8] as Pt3)
    : drawCableGland(page, cam, ox + 9.6, cy, oz + 16.7, 0.9);

  // Cast drive-end shield + stepped keyed output shaft (+X)
  drawLatheX(
    page,
    cam,
    cy,
    cz,
    [
      { s: ox + 15.0, r: 5.15, sharp: true, tone: t("shade") },
      { s: ox + 16.6, r: 5.0, sharp: true, tone: t("shade") },
      { s: ox + 17.5, r: 4.1, sharp: true, tone: t("shade") },
      { s: ox + 17.5, r: 2.35, tone: t("shade") },
      { s: ox + 18.4, r: 2.35, sharp: true, tone: t("focus") },
      { s: ox + 18.4, r: 1.55, tone: t("focus") },
      { s: ox + 21.8, r: 1.55, sharp: true, tone: t("focus") },
      { s: ox + 22.1, r: 1.3, tone: t("focus") },
    ],
    t("shade"),
    { steps: 26 }
  );
  if (!ghost) {
    drawBoltCircleX(page, cam, ox + 17.1, cy, cz, 3.85, 4, 0.45, 0.78);
    // Crisp dark machined keyway groove along the top of the output shaft
    const kw: Pt2[] = [
      iso([ox + 18.8, cy - 0.35, cz + 1.52], cam),
      iso([ox + 21.4, cy - 0.35, cz + 1.52], cam),
      iso([ox + 21.4, cy + 0.35, cz + 1.52], cam),
      iso([ox + 18.8, cy + 0.35, cz + 1.52], cam),
    ];
    page.polygon(kw, { fill: "#383840", stroke: INK, lineWidth: lw(cam, 0.32) });
  }

  return exit;
}

// ---------------------------------------------------------------------------
// All 15 industrial devices
// ---------------------------------------------------------------------------

interface DeviceArt {
  bounds: { x: [number, number]; y: [number, number]; z: [number, number] };
  draw: (page: PdfPage, cam: IsoCamera) => Pt3;
}

const DEVICES: Record<DeviceKind, DeviceArt> = {
  sensor: {
    bounds: { x: [3.2, 18.8], y: [3.2, 18.8], z: [0, 27.6] },
    draw: (page, cam) => drawTransmitterDevice(page, cam, 11, 11, 0).exit,
  },

  probe: {
    bounds: { x: [5.0, 17.0], y: [5.0, 17.0], z: [0, 25.8] },
    draw: (page, cam) => drawProbeDevice(page, cam, 11, 11, 0),
  },

  motor: {
    bounds: { x: [0.4, 22.8], y: [3.0, 15.2], z: [0, 20.6] },
    draw: (page, cam) => drawMotorDevice(page, cam, 10.6, 9.0, 0),
  },

  pressure: {
    bounds: { x: [4.0, 16.0], y: [4.0, 16.0], z: [0, 27.6] },
    draw: (page, cam) => {
      drawGroundOval(page, cam, 10, 10, 3.8, 3.8, 0);
      // Machined G1/2" threaded process port + elastomer O-ring undercut
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 0.1, r: 1.85, tone: "shade" },
          { s: 0.5, r: 2.35, sharp: true, tone: "shade" },
          { s: 1.15, r: 2.35, sharp: true, tone: "shade" },
          { s: 1.8, r: 2.35, sharp: true, tone: "shade" },
          { s: 2.45, r: 2.35, sharp: true, tone: "shade" },
          { s: 3.1, r: 2.35, sharp: true, tone: "shade" },
          { s: 3.7, r: 2.35, sharp: true, tone: "shade" },
          { s: 3.7, r: 2.0, tone: "ink" },
          { s: 4.3, r: 2.15, sharp: true, tone: "shade" },
          { s: 4.8, r: 2.8, sharp: true, tone: "shade" },
        ],
        "shade",
        { steps: 24, noEndCap: true }
      );
      // Heavy machined stainless hex wrench flats
      drawHexNutZ(page, cam, 10, 10, 5.15, 4.8, 3.4, "shade", { chamfer: true });
      // Brushed stainless electronics barrel + laser-etched collar + knurled upper ring
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 8.2, r: 4.2, sharp: true, tone: "shade" },
          { s: 9.0, r: 4.48, sharp: true, tone: "focus" },
          { s: 11.4, r: 4.48, sharp: true, tone: "focus" },
          { s: 16.8, r: 4.48, sharp: true, tone: "focus" },
          { s: 18.6, r: 4.48, sharp: true, tone: "shade" },
          { s: 18.6, r: 4.75, tone: "shade", knurl: 24 },
          { s: 20.1, r: 4.75, sharp: true, tone: "shade" },
          { s: 20.4, r: 4.2, tone: "shade" },
        ],
        "focus",
        { steps: 28 }
      );
      // Subtle etched nameplate bars on front-left of stainless barrel
      for (const [z, span] of [
        [15.4, 34],
        [14.2, 26],
        [13.0, 18],
      ] as const) {
        const pts: Pt2[] = [];
        for (let i = 0; i <= 5; i++) {
          const a = ((32 + (span * i) / 5) * Math.PI) / 180;
          pts.push(iso([10 + 4.52 * Math.cos(a), 10 + 4.52 * Math.sin(a), z], cam));
        }
        page.polyline(pts, { stroke: "#6E6E73", lineWidth: lw(cam, 0.45) });
      }
      // DIN 43650 Form A industrial connector block + recessed mounting screw
      drawBox(page, cam, { x: 7.2, y: 7.2, w: 5.6, d: 5.6, r: 0.65 }, 20.4, 3.6, "ink", {
        seamZ: 21.1,
        bevel: 0.3,
      });
      drawScrewHeadY(page, cam, 10.0, 12.84, 22.3, 0.56);
      return drawCableGland(page, cam, 10, 10, 24.0, 0.92);
    },
  },

  ultrasonic: {
    bounds: { x: [2.2, 17.8], y: [2.2, 17.8], z: [0, 26.2] },
    draw: (page, cam) => {
      drawGroundOval(page, cam, 10, 10, 5.2, 5.2, 0);
      // Flared dark PVDF acoustic transducer horn + threaded G2" mounting stem
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 0.1, r: 4.5, tone: "ink" },
          { s: 0.6, r: 4.9, sharp: true, tone: "ink" },
          { s: 1.8, r: 4.6, tone: "ink" },
          { s: 3.1, r: 3.9, tone: "ink" },
          { s: 4.5, r: 3.45, sharp: true, tone: "shade" },
          { s: 4.5, r: 3.9, tone: "shade" },
          { s: 5.3, r: 3.9, sharp: true, tone: "shade" },
          { s: 6.1, r: 3.9, sharp: true, tone: "shade" },
          { s: 6.9, r: 3.9, sharp: true, tone: "shade" },
          { s: 7.7, r: 3.9, sharp: true, tone: "shade" },
          { s: 8.6, r: 3.9, sharp: true, tone: "shade" },
        ],
        "ink",
        { steps: 28, noEndCap: true }
      );
      // Large hex mounting locknut
      drawHexNutZ(page, cam, 10, 10, 6.9, 8.6, 2.7, "shade", { chamfer: true });
      // Stepped electronics housing + knurled twist-off lid
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 11.3, r: 4.9, sharp: true, tone: "shade" },
          { s: 12.6, r: 6.15, sharp: true, tone: "focus" },
          { s: 19.6, r: 6.15, sharp: true, tone: "shade" },
          { s: 19.6, r: 6.5, tone: "shade", knurl: 28 },
          { s: 21.6, r: 6.5, sharp: true, tone: "focus" },
          { s: 22.5, r: 5.4, tone: "focus" },
        ],
        "focus",
        { steps: 30 }
      );
      // Curved status readout bezel on front-left of housing
      const winPts: Pt2[] = [];
      for (let i = 0; i <= 7; i++) {
        const a = ((18 + (60 * i) / 7) * Math.PI) / 180;
        winPts.push(iso([10 + 6.2 * Math.cos(a), 10 + 6.2 * Math.sin(a), 14.5], cam));
      }
      for (let i = 7; i >= 0; i--) {
        const a = ((18 + (60 * i) / 7) * Math.PI) / 180;
        winPts.push(iso([10 + 6.2 * Math.cos(a), 10 + 6.2 * Math.sin(a), 17.6], cam));
      }
      page.polygon(winPts, { fill: "#2B2B30", stroke: INK, lineWidth: lw(cam, 0.55) });
      // Mini ultrasonic level wave bars inside display
      for (let i = 0; i < 3; i++) {
        const a0 = ((32 + i * 3) * Math.PI) / 180;
        const a1 = ((64 - i * 3) * Math.PI) / 180;
        const z = 16.8 - i * 0.72;
        const p0 = iso([10 + 6.24 * Math.cos(a0), 10 + 6.24 * Math.sin(a0), z], cam);
        const p1 = iso([10 + 6.24 * Math.cos(a1), 10 + 6.24 * Math.sin(a1), z], cam);
        page.line(p0[0], p0[1], p1[0], p1[1], { stroke: PAPER, lineWidth: lw(cam, 0.55), lineCap: "round" });
      }
      return drawCableGland(page, cam, 10, 10, 22.5, 0.96);
    },
  },

  stirrer: {
    bounds: { x: [1.4, 20.4], y: [1.8, 18.4], z: [0, 31.2] },
    draw: (page, cam) => {
      drawGroundOval(page, cam, 10, 10, 6.4, 6.4, 0);

      // 4-blade pitched turbine: each blade is a thin solid, so it keeps a visible
      // thickness and a metal edge when the sheet shrinks the stirrer on the cover.
      const drawBlade = (deg: number) => {
        const a = (deg * Math.PI) / 180;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const tx = -sa;
        const ty = ca;
        const r0 = 1.55;
        const r1 = 6.9;
        const w0 = 1.05;
        const w1 = 1.7;
        const thick = 0.38;
        const zRoot = 1.15;
        const zTip = 2.85;
        const corner = (r: number, w: number, side: number, z: number): Pt3 => [
          10 + r * ca + tx * w * side,
          10 + r * sa + ty * w * side,
          z,
        ];
        const face = (dz: number) =>
          [
            corner(r0, w0, -1, zRoot + dz),
            corner(r1, w1, -1, zTip + dz),
            corner(r1, w1, 1, zTip + dz),
            corner(r0, w0, 1, zRoot + dz),
          ].map((p) => iso(p, cam));
        const near = deg === 20 || deg === 110;
        const edge = deg === 20 || deg === 200 ? -1 : 1;
        const side: P2[] = [
          iso(corner(r0, w0, edge, zRoot), cam),
          iso(corner(r1, w1, edge, zTip), cam),
          iso(corner(r1, w1, edge, zTip + thick), cam),
          iso(corner(r0, w0, edge, zRoot + thick), cam),
        ];
        const tip: P2[] = [
          iso(corner(r1, w1, -1, zTip), cam),
          iso(corner(r1, w1, 1, zTip), cam),
          iso(corner(r1, w1, 1, zTip + thick), cam),
          iso(corner(r1, w1, -1, zTip + thick), cam),
        ];
        page.polygon(face(0), { fill: near ? "#D0D0D8" : "#C4C4CC", stroke: INK, lineWidth: lw(cam, 0.62) });
        page.polygon(side, { fill: "#A8A8B2", stroke: INK, lineWidth: lw(cam, 0.55) });
        page.polygon(tip, { fill: "#9A9AA4", stroke: INK, lineWidth: lw(cam, 0.55) });
        page.polygon(face(thick), { fill: near ? "#F2F2F6" : "#DEDEE6", stroke: INK, lineWidth: lw(cam, 0.72) });
      };
      // Far blades -> turned impeller hub -> near blades
      drawBlade(200);
      drawBlade(290);
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 0.5, r: 1.4, tone: "shade" },
          { s: 0.9, r: 2.0, sharp: true, tone: "shade" },
          { s: 3.1, r: 2.0, sharp: true, tone: "shade" },
          { s: 3.6, r: 1.35, sharp: true, tone: "shade" },
        ],
        "shade",
        { steps: 20 }
      );
      drawBlade(110);
      drawBlade(20);

      // Stainless vertical drive shaft with machined split shaft coupling
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 3.5, r: 0.98, tone: "shade" },
          { s: 7.0, r: 0.98, sharp: true, tone: "shade" },
          { s: 7.0, r: 1.85, tone: "dark" },
          { s: 9.2, r: 1.85, sharp: true, tone: "dark" },
          { s: 9.2, r: 0.98, tone: "shade" },
          { s: 11.6, r: 0.98, tone: "shade" },
        ],
        "shade",
        { steps: 18, noEndCap: true }
      );

      // Bolted bioreactor headplate mounting flange (8 hex bolts) + seal lantern
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 11.5, r: 6.7, sharp: true, tone: "shade" },
          { s: 13.1, r: 6.7, sharp: true, tone: "shade" },
          { s: 13.4, r: 6.3, tone: "shade" },
        ],
        "shade",
        { steps: 30 }
      );
      drawBoltCircleZ(page, cam, 10, 10, 13.4, 5.4, 8, 0.52, 0.2);

      // Mechanical seal lantern neck + lower motor end-bell + stator barrel
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 13.4, r: 3.9, sharp: true, tone: "focus" },
          { s: 16.0, r: 4.1, sharp: true, tone: "shade" },
          { s: 16.0, r: 5.2, tone: "shade" },
          { s: 17.5, r: 5.2, sharp: true, tone: "focus" },
          { s: 17.5, r: 4.95, tone: "focus" },
          { s: 25.8, r: 4.95, sharp: true, tone: "focus" },
        ],
        "focus",
        { steps: 28, noEndCap: true }
      );
      // Dark inspection windows on mechanical seal lantern
      for (const deg of [22, 68]) {
        const a0 = ((deg - 10) * Math.PI) / 180;
        const a1 = ((deg + 10) * Math.PI) / 180;
        const w: Pt2[] = [
          iso([10 + 4.02 * Math.cos(a0), 10 + 4.02 * Math.sin(a0), 14.0], cam),
          iso([10 + 4.02 * Math.cos(a1), 10 + 4.02 * Math.sin(a1), 14.0], cam),
          iso([10 + 4.02 * Math.cos(a1), 10 + 4.02 * Math.sin(a1), 15.5], cam),
          iso([10 + 4.02 * Math.cos(a0), 10 + 4.02 * Math.sin(a0), 15.5], cam),
        ];
        page.polygon(w, { fill: "#34343B", stroke: INK, lineWidth: lw(cam, 0.38) });
      }
      // Real 3D vertical cooling fins around motor stator
      drawAxialFinsZ(page, cam, 10, 10, 18.0, 25.3, 4.9, 0.65, 16, "focus");

      // Domed dark top fan cowl + concentric intake grille rings
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 25.8, r: 5.45, sharp: true, tone: "ink" },
          { s: 27.6, r: 5.4, tone: "ink" },
          { s: 28.5, r: 4.85, tone: "ink" },
          { s: 29.2, r: 3.6, tone: "ink" },
          { s: 29.5, r: 2.2, tone: "ink" },
        ],
        "ink",
        { steps: 28 }
      );
      for (const r of [1.4, 2.6, 3.6]) {
        const ring = circleRing(10, 10, r, 22).map(([x, y]) => iso([x, y, 29.45 - r * 0.14], cam));
        page.polygon(ring, { stroke: "#8A8A94", lineWidth: lw(cam, 0.38) });
      }

      // Side cast terminal junction box with lid screws + unobstructed cable gland. It
      // sits on the back of the motor's side, so the cable rises clear of the fan cowl.
      drawBox(page, cam, { x: 14.6, y: 3.4, w: 5.8, d: 5.8, r: 0.6 }, 18.6, 5.6, "shade", {
        seamZ: 23.0,
        bevel: 0.35,
      });
      for (const [sx, sy] of [
        [15.5, 4.3],
        [19.5, 4.3],
        [15.5, 8.3],
        [19.5, 8.3],
      ] as const) {
        drawScrewHeadZ(page, cam, sx, sy, 24.24, 0.36);
      }
      return drawCableGland(page, cam, 17.5, 6.3, 24.2, 0.9);
    },
  },

  pump: {
    bounds: { x: [0.2, 26.8], y: [1.8, 14.4], z: [0, 21.8] },
    draw: (page, cam) => {
      const cy = 8.0;
      const cz = 8.4;
      drawGroundRect(page, cam, { x: 0.8, y: 2.2, w: 24.0, d: 11.6, r: 0.9 }, 0);
      // Cast-iron slotted baseplate + 4 anchor bolts
      drawBox(page, cam, { x: 0.8, y: 2.4, w: 24.0, d: 11.2, r: 0.8 }, 0, 1.6, "shade");
      for (const [bx, by] of [
        [2.2, 12.2],
        [23.2, 12.2],
        [23.2, 3.8],
      ] as const) {
        drawScrewHeadZ(page, cam, bx, by, 1.64, 0.5);
      }
      // Cast motor mounting pads
      drawBox(page, cam, { x: 3.6, y: 4.2, w: 9.8, d: 7.6, r: 0.5 }, 1.6, 2.5, "shade");

      // Domed rear fan cowl (-X)
      drawLatheX(
        page,
        cam,
        cy,
        cz,
        [
          { s: 0.7, r: 2.2, tone: "dark" },
          { s: 1.3, r: 3.8, tone: "dark" },
          { s: 2.2, r: 4.8, tone: "dark" },
          { s: 3.6, r: 4.95, sharp: true, tone: "dark" },
        ],
        "dark",
        { steps: 26, noEndCap: true }
      );

      // Finned TEFC motor stator barrel
      drawLatheX(
        page,
        cam,
        cy,
        cz,
        [
          { s: 3.6, r: 4.95, sharp: true, tone: "focus" },
          { s: 14.2, r: 4.95, sharp: true, tone: "focus" },
        ],
        "focus",
        { steps: 26, noEndCap: true }
      );
      drawAxialFinsX(page, cam, 4.2, 13.6, cy, cz, 4.9, 0.65, 16, "focus");

      // Top motor terminal box + screws + unobstructed cable gland
      drawBox(page, cam, { x: 5.8, y: 5.2, w: 6.0, d: 5.6, r: 0.6 }, 13.0, 4.2, "shade", {
        seamZ: 16.0,
        bevel: 0.35,
      });
      for (const [sx, sy] of [
        [6.7, 6.1],
        [10.9, 6.1],
        [6.7, 9.9],
        [10.9, 9.9],
      ] as const) {
        drawScrewHeadZ(page, cam, sx, sy, 17.24, 0.36);
      }
      const exit = drawCableGland(page, cam, 8.8, 8.0, 17.2, 0.9);

      // Drive-end shield + slotted coupling lantern pedestal
      drawLatheX(
        page,
        cam,
        cy,
        cz,
        [
          { s: 14.2, r: 5.1, sharp: true, tone: "shade" },
          { s: 15.2, r: 4.8, sharp: true, tone: "shade" },
          { s: 15.6, r: 3.2, sharp: true, tone: "dark" },
          { s: 17.6, r: 3.2, sharp: true, tone: "shade" },
          { s: 18.0, r: 4.4, sharp: true, tone: "shade" },
        ],
        "shade",
        { steps: 24, noEndCap: true }
      );

      // Vertical tangential discharge nozzle + bolted top flange (behind near suction)
      drawLatheZ(
        page,
        cam,
        20.6,
        cy,
        [
          { s: 13.4, r: 2.45, sharp: true, tone: "focus" },
          { s: 17.2, r: 2.35, sharp: true, tone: "shade" },
          { s: 17.2, r: 4.15, tone: "shade" },
          { s: 18.7, r: 4.15, sharp: true, tone: "shade" },
          { s: 18.9, r: 3.9, tone: "shade" },
        ],
        "shade",
        { steps: 24, openEnd: { innerR: 1.65 } }
      );
      drawBoltCircleZ(page, cam, 20.6, cy, 18.9, 3.15, 6, 0.42, 0.25);

      // Cast spiral volute casing + front raised-face bolted suction flange with dark open bore
      drawLatheX(
        page,
        cam,
        cy,
        cz,
        [
          { s: 18.0, r: 5.6, sharp: true, tone: "focus" },
          { s: 18.7, r: 6.75, sharp: true, tone: "focus" },
          { s: 22.3, r: 6.75, sharp: true, tone: "focus" },
          { s: 23.0, r: 6.1, sharp: true, tone: "focus" },
          { s: 23.0, r: 3.05, tone: "shade" },
          { s: 24.5, r: 3.05, sharp: true, tone: "shade" },
          { s: 24.5, r: 4.65, tone: "focus" },
          { s: 25.8, r: 4.65, sharp: true, tone: "focus" },
          { s: 25.8, r: 3.4, tone: "shade" },
          { s: 26.2, r: 3.3, tone: "shade" },
        ],
        "focus",
        { steps: 30, openEnd: { innerR: 2.15 } }
      );
      // Volute casing perimeter bolts + suction flange bolts
      drawBoltCircleX(page, cam, 23.0, cy, cz, 5.15, 8, 0.46, 0.3);
      drawBoltCircleX(page, cam, 25.8, cy, cz, 3.9, 6, 0.42, 0.2);
      return exit;
    },
  },

  dosingPump: {
    bounds: { x: [0.6, 23.4], y: [1.0, 15.6], z: [0, 20.6] },
    draw: (page, cam) => {
      drawGroundRect(page, cam, { x: 0.8, y: 1.4, w: 15.6, d: 13.4, r: 1.1 }, 0);
      // Molded mounting foot with bolt slots
      drawBox(page, cam, { x: 0.8, y: 1.4, w: 15.4, d: 13.2, r: 1.1 }, 0, 1.7, "shade");
      drawScrewHeadZ(page, cam, 2.2, 13.4, 1.74, 0.48);
      drawScrewHeadZ(page, cam, 14.8, 13.4, 1.74, 0.48);

      // Main beveled chemical metering pump housing
      drawBox(page, cam, { x: 1.6, y: 2.0, w: 14.2, d: 11.8, r: 1.3 }, 1.7, 14.1, "focus", {
        seamZ: 13.6,
        bevel: 0.55,
      });

      // Front-left (+Y = 13.8) recessed control faceplate
      drawRecessedPanelY(page, cam, 13.82, 2.9, 3.4, 11.4, 9.2, { fill: "#EFEFF3", depth: 0.42 });
      // Recessed LCD display screen + crisp readout bar graphics
      drawRecessedPanelY(page, cam, 13.84, 3.7, 8.6, 9.8, 3.3, { fill: "#FFFFFF", depth: 0.4 });
      for (const [bx, bz, bw, bh, fill] of [
        [4.5, 10.6, 4.4, 0.8, "#2B2B30"],
        [4.5, 9.3, 6.2, 0.65, "#9898A2"],
        [9.8, 10.5, 2.6, 0.9, "#6E6E73"],
      ] as const) {
        const quad: Pt2[] = [
          iso([bx, 13.86, bz], cam),
          iso([bx + bw, 13.86, bz], cam),
          iso([bx + bw, 13.86, bz + bh], cam),
          iso([bx, 13.86, bz + bh], cam),
        ];
        page.polygon(quad, { fill });
      }
      // 3 tactile keypad buttons + 2 LED status dots on lower-left
      for (let i = 0; i < 3; i++) {
        const bx = 3.9 + i * 1.9;
        const btn: Pt2[] = [
          iso([bx, 13.86, 4.6], cam),
          iso([bx + 1.35, 13.86, 4.6], cam),
          iso([bx + 1.35, 13.86, 6.1], cam),
          iso([bx, 13.86, 6.1], cam),
        ];
        page.polygon(btn, { fill: i === 0 ? "#2B2B30" : "#D4D4DC", stroke: INK, lineWidth: lw(cam, 0.45) });
      }
      for (let i = 0; i < 2; i++) {
        const led = iso([4.6 + i * 1.8, 13.86, 7.35], cam);
        page.circle(led[0], led[1], lw(cam, 0.85), {
          fill: i === 0 ? "#1D1D1F" : "#FFFFFF",
          stroke: INK,
          lineWidth: lw(cam, 0.4),
        });
      }
      // Protruding stroke-length rotary dial knob on lower-right of control face
      drawDialGaugeY(page, cam, 11.7, 13.82, 6.0, 1.65, 52);

      // M16 cable gland rear-left, then the low breather/bleed cap front-right: the cap is
      // nearer, so it is drawn last, and the two stand apart on the lid.
      const exit = drawCableGland(page, cam, 5.2, 5.6, 15.8, 0.92);
      drawLatheZ(
        page,
        cam,
        12.2,
        10.4,
        [
          { s: 15.8, r: 2.05, sharp: true, tone: "ink", knurl: 18 },
          { s: 16.8, r: 2.05, sharp: true, tone: "ink" },
          { s: 17.05, r: 1.7, tone: "ink" },
        ],
        "ink",
        { steps: 22 }
      );

      // Bottom suction check-valve fitting + hex union nut + ribbed hose barb
      drawLatheZ(
        page,
        cam,
        19.6,
        8.0,
        [
          { s: 0.4, r: 1.0, tone: "shade" },
          { s: 1.2, r: 1.2, sharp: true, tone: "shade" },
          { s: 1.9, r: 1.1, sharp: true, tone: "shade" },
          { s: 2.6, r: 1.35, sharp: true, tone: "shade" },
          { s: 4.5, r: 1.6, tone: "shade" },
        ],
        "shade",
        { steps: 16, noEndCap: true }
      );
      drawHexNutZ(page, cam, 19.6, 8.0, 2.25, 2.7, 1.5, "shade", { chamfer: true });

      // Right-side (+X) bolted PVDF diaphragm dosing head + 6 hex cap bolts
      drawLatheX(
        page,
        cam,
        8.0,
        8.4,
        [
          { s: 15.8, r: 4.7, sharp: true, tone: "dark" },
          { s: 17.5, r: 3.7, sharp: true, tone: "dark" },
          { s: 17.5, r: 4.9, tone: "shade" },
          { s: 18.2, r: 5.25, sharp: true, tone: "shade" },
          { s: 21.1, r: 5.25, sharp: true, tone: "shade" },
          { s: 21.6, r: 4.7, tone: "focus" },
        ],
        "shade",
        { steps: 28 }
      );
      // Recessed central diaphragm window ring on front of dosing head
      const dRing = circleRing(8.0, 8.4, 2.45, 22).map(([y, z]) => iso([21.62, y, z], cam));
      page.polygon(dRing, { fill: "#E4E4EA", stroke: INK, lineWidth: lw(cam, 0.55) });
      const dInner = circleRing(8.0, 8.4, 1.35, 18).map(([y, z]) => iso([21.64, y, z], cam));
      page.polygon(dInner, { fill: "#C6C6CE", stroke: "#6E6E73", lineWidth: lw(cam, 0.4) });
      drawBoltCircleX(page, cam, 21.55, 8.0, 8.4, 3.85, 6, 0.5, 0.28);

      // Top discharge check-valve cartridge + hex union nut + stepped hose barb
      drawLatheZ(
        page,
        cam,
        19.6,
        8.0,
        [
          { s: 12.6, r: 1.65, sharp: true, tone: "shade" },
          { s: 14.3, r: 1.65, sharp: true, tone: "shade" },
        ],
        "shade",
        { steps: 16, noEndCap: true }
      );
      drawHexNutZ(page, cam, 19.6, 8.0, 2.25, 14.0, 1.5, "shade", { chamfer: true });
      drawLatheZ(
        page,
        cam,
        19.6,
        8.0,
        [
          { s: 15.5, r: 1.35, sharp: true, tone: "focus" },
          { s: 16.2, r: 1.1, sharp: true, tone: "focus" },
          { s: 16.8, r: 1.25, sharp: true, tone: "focus" },
          { s: 17.5, r: 1.0, tone: "focus" },
        ],
        "focus",
        { steps: 16, openEnd: { innerR: 0.55 } }
      );
      return exit;
    },
  },

  blower: {
    bounds: { x: [0.4, 26.0], y: [2.0, 15.6], z: [0, 26.4] },
    draw: (page, cam) => {
      const cy = 8.6;
      drawGroundOval(page, cam, 5.4, cy, 3.2, 5.6, 0);
      drawGroundOval(page, cam, 19.8, cy, 3.2, 5.6, 0);

      // Welded steel tank saddle legs on rubber vibration pads
      for (const sx of [4.0, 18.4]) {
        drawBox(page, cam, { x: sx, y: 3.4, w: 2.6, d: 10.4, r: 0.4 }, 0, 0.85, "ink");
        drawBox(page, cam, { x: sx + 0.25, y: 4.0, w: 2.1, d: 9.2, r: 0.35 }, 0.85, 2.8, "shade");
      }

      // Horizontal pressure receiver tank with true dished elliptical end caps
      drawLatheX(
        page,
        cam,
        cy,
        7.5,
        [
          { s: 1.0, r: 1.2, tone: "focus" },
          { s: 1.6, r: 3.1, tone: "focus" },
          { s: 2.4, r: 4.6, tone: "focus" },
          { s: 3.5, r: 5.4, sharp: true, tone: "focus" },
          { s: 22.5, r: 5.4, sharp: true, tone: "focus" },
          { s: 23.6, r: 4.6, tone: "focus" },
          { s: 24.4, r: 3.1, tone: "focus" },
          { s: 25.0, r: 1.4, tone: "shade" },
        ],
        "focus",
        { steps: 30 }
      );
      // Center inspection weld plug on near dished tank head
      const boss = circleRing(cy, 7.5, 1.35, 18).map(([y, z]) => iso([25.04, y, z], cam));
      page.polygon(boss, { fill: "#D4D4DC", stroke: INK, lineWidth: lw(cam, 0.5) });

      // Side-mounted tank pressure dial gauge on front-left
      drawDialGaugeY(page, cam, 13.4, 13.55, 8.2, 1.95, 58);

      // Welded steel mounting saddle deck atop receiver tank
      drawBox(page, cam, { x: 3.2, y: 5.2, w: 18.6, d: 6.8, r: 0.5 }, 12.6, 1.1, "shade");

      // Finned reciprocating compressor cylinder head (5 real stacked cooling fins!)
      drawBox(page, cam, { x: 3.8, y: 5.4, w: 5.6, d: 6.4, r: 0.55 }, 13.7, 1.8, "shade");
      for (let f = 0; f < 5; f++) {
        const zf = 15.5 + f * 0.98;
        drawBox(page, cam, { x: 4.3, y: 5.9, w: 4.6, d: 5.4, r: 0.4 }, zf, 0.42, "dark");
        drawBox(page, cam, { x: 3.6, y: 5.2, w: 6.0, d: 6.8, r: 0.5 }, zf + 0.42, 0.56, "focus");
      }
      // Bolted cylinder valve head + 4 corner socket bolts
      drawBox(page, cam, { x: 3.8, y: 5.4, w: 5.6, d: 6.4, r: 0.55 }, 20.4, 1.4, "shade", { bevel: 0.25 });
      for (const [bx, by] of [
        [4.6, 6.2],
        [8.6, 6.2],
        [4.6, 11.0],
        [8.6, 11.0],
      ] as const) {
        drawScrewHeadZ(page, cam, bx, by, 21.84, 0.38);
      }

      // Side cylindrical air-intake filter canister on front-left of compressor head
      drawLatheZ(
        page,
        cam,
        5.0,
        13.0,
        [
          { s: 17.6, r: 1.75, sharp: true, tone: "ink" },
          { s: 18.2, r: 1.85, sharp: true, tone: "shade", knurl: 18 },
          { s: 20.4, r: 1.85, sharp: true, tone: "ink" },
          { s: 21.2, r: 1.75, tone: "ink" },
        ],
        "ink",
        { steps: 20 }
      );

      // Finned TEFC drive motor barrel + domed fan cowl
      drawLatheX(
        page,
        cam,
        cy,
        17.0,
        [
          { s: 10.6, r: 3.7, sharp: true, tone: "focus" },
          { s: 20.4, r: 3.7, sharp: true, tone: "focus" },
        ],
        "focus",
        { steps: 26, noEndCap: true }
      );
      drawAxialFinsX(page, cam, 11.2, 19.8, cy, 17.0, 3.65, 0.52, 14, "focus");
      drawLatheX(
        page,
        cam,
        cy,
        17.0,
        [
          { s: 20.4, r: 3.75, sharp: true, tone: "dark" },
          { s: 21.6, r: 3.5, tone: "dark" },
          { s: 22.4, r: 2.6, tone: "dark" },
          { s: 22.8, r: 1.4, tone: "dark" },
        ],
        "dark",
        { steps: 24 }
      );

      // Top cast pressure-switch / terminal box + cable gland
      drawBox(page, cam, { x: 12.6, y: 6.0, w: 5.4, d: 5.2, r: 0.55 }, 20.5, 2.7, "shade", {
        seamZ: 22.3,
        bevel: 0.3,
      });
      // Discharge pipe painted last so the motor does not cover it: head, bend, then into the tank crown.
      drawTube3d(
        page,
        cam,
        [
          [8.5, 11.7, 20.5],
          [9.8, 12.9, 20.3],
          [10.5, 13.2, 17.4],
          [10.6, 12.9, 13.4],
          [10.5, 12.2, 12.6],
        ],
        0.7,
        "dark"
      );
      return drawCableGland(page, cam, 15.3, cy, 23.2, 0.88);
    },
  },

  valve: {
    bounds: { x: [0.2, 25.4], y: [1.4, 17.0], z: [0, 26.0] },
    draw: (page, cam) => {
      const cy = 9.0;
      const cz = 5.6;
      drawGroundOval(page, cam, 12.4, cy, 9.2, 5.2, 0);

      // Flanged cast industrial globe/ball valve body along +X
      drawLatheX(
        page,
        cam,
        cy,
        cz,
        [
          { s: 0.6, r: 2.9, sharp: true, tone: "shade" },
          { s: 4.5, r: 2.9, sharp: true, tone: "focus" },
          { s: 4.5, r: 5.4, tone: "focus" },
          { s: 6.1, r: 5.4, sharp: true, tone: "focus" },
          { s: 6.1, r: 3.55, tone: "focus" },
          { s: 7.4, r: 4.0, tone: "focus" },
          { s: 9.2, r: 4.7, tone: "focus" },
          { s: 11.4, r: 4.9, sharp: true, tone: "focus" },
          { s: 12.6, r: 4.9, sharp: true, tone: "focus" },
          { s: 14.8, r: 4.7, tone: "focus" },
          { s: 16.6, r: 4.0, tone: "focus" },
          { s: 17.9, r: 3.55, sharp: true, tone: "focus" },
          { s: 17.9, r: 5.4, tone: "focus" },
          { s: 19.5, r: 5.4, sharp: true, tone: "focus" },
          { s: 19.5, r: 3.0, tone: "shade" },
          { s: 24.6, r: 3.0, sharp: true, tone: "shade" },
        ],
        "focus",
        { steps: 30, openEnd: { innerR: 2.15 } }
      );
      // 6 hex flange bolts on the near raised-face pipe flange
      drawBoltCircleX(page, cam, 19.5, cy, cz, 4.35, 6, 0.5, 0.25);

      // Machined valve bonnet neck + hex packing nut + ISO-5211 mounting plate
      drawLatheZ(
        page,
        cam,
        12.0,
        cy,
        [
          { s: 9.7, r: 2.75, sharp: true, tone: "shade" },
          { s: 11.3, r: 2.2, sharp: true, tone: "shade" },
        ],
        "shade",
        { steps: 20, noEndCap: true }
      );
      drawHexNutZ(page, cam, 12.0, cy, 2.55, 11.2, 1.3, "shade", { chamfer: true });
      drawBox(page, cam, { x: 8.6, y: 6.0, w: 6.8, d: 6.0, r: 0.6 }, 12.4, 1.1, "shade");

      // Electric quarter-turn rotary actuator housing
      drawBox(page, cam, { x: 5.2, y: 3.6, w: 13.6, d: 10.8, r: 1.3 }, 13.5, 7.8, "focus", {
        seamZ: 19.4,
        bevel: 0.55,
      });
      for (const [sx, sy] of [
        [6.6, 5.0],
        [17.4, 5.0],
        [6.6, 13.0],
        [17.4, 13.0],
      ] as const) {
        drawScrewHeadZ(page, cam, sx, sy, 21.34, 0.44);
      }

      // Front-left (+Y = 14.4) recessed 0-100% position scale window
      drawRecessedPanelY(page, cam, 14.42, 7.4, 14.8, 9.2, 3.6, { fill: "#FFFFFF", depth: 0.4 });
      // Scale track + graduation ticks + dark position slider
      const track0 = iso([8.3, 14.46, 16.4], cam);
      const track1 = iso([15.7, 14.46, 16.4], cam);
      page.line(track0[0], track0[1], track1[0], track1[1], { stroke: "#86868B", lineWidth: lw(cam, 0.7) });
      for (let i = 0; i <= 4; i++) {
        const tx = 8.4 + (7.2 * i) / 4;
        const a = iso([tx, 14.46, 16.9], cam);
        const b = iso([tx, 14.46, 17.6], cam);
        page.line(a[0], a[1], b[0], b[1], { stroke: INK, lineWidth: lw(cam, 0.45) });
      }
      const ptr: Pt2[] = [
        iso([10.8, 14.48, 15.6], cam),
        iso([12.8, 14.48, 15.6], cam),
        iso([12.8, 14.48, 16.9], cam),
        iso([10.8, 14.48, 16.9], cam),
      ];
      page.polygon(ptr, { fill: INK });

      // Right-side (+X = 18.8) manual override knurled handwheel knob
      drawLatheX(
        page,
        cam,
        cy,
        17.3,
        [
          { s: 18.8, r: 0.95, sharp: true, tone: "shade" },
          { s: 19.7, r: 0.95, sharp: true, tone: "dark" },
          { s: 19.7, r: 2.35, tone: "dark", knurl: 18 },
          { s: 21.1, r: 2.35, sharp: true, tone: "dark" },
          { s: 21.4, r: 1.95, tone: "shade" },
        ],
        "dark",
        { steps: 22 }
      );

      // Cable gland on the left half of the lid, then the nearer open/shut position
      // indicator dome with its high-contrast bar on the right half.
      const exit = drawCableGland(page, cam, 8.4, cy, 21.3, 0.92);
      drawLatheZ(
        page,
        cam,
        15.4,
        cy,
        [
          { s: 21.3, r: 2.4, sharp: true, tone: "ink" },
          { s: 22.5, r: 2.3, tone: "ink" },
          { s: 23.05, r: 1.75, tone: "ink" },
        ],
        "ink",
        { steps: 22 }
      );
      const bar: Pt2[] = [
        iso([13.9, cy - 0.35, 23.1], cam),
        iso([16.9, cy - 0.35, 23.1], cam),
        iso([16.9, cy + 0.35, 23.1], cam),
        iso([13.9, cy + 0.35, 23.1], cam),
      ];
      page.polygon(bar, { fill: PAPER, stroke: INK, lineWidth: lw(cam, 0.35) });
      return exit;
    },
  },

  heater: {
    bounds: { x: [2.0, 18.0], y: [2.0, 18.0], z: [0, 29.8] },
    draw: (page, cam) => {
      drawGroundOval(page, cam, 10, 10, 5.0, 5.0, 0);

      // 3 U-bend hairpin tubular heating elements sorted back-to-front
      const hairpins: { a: Pt2; b: Pt2; d: number }[] = [
        { a: [7.6, 8.0], b: [11.6, 7.2], d: 0 },
        { a: [7.2, 11.4], b: [12.4, 8.8], d: 0 },
        { a: [8.6, 12.6], b: [12.6, 11.8], d: 0 },
      ];
      for (const h of hairpins) {
        h.d = depthOf([(h.a[0] + h.b[0]) / 2, (h.a[1] + h.b[1]) / 2, 6], cam);
      }
      hairpins.sort((u, v) => u.d - v.d);

      const drawHairpin = (a: Pt2, b: Pt2) => {
        const pts: Pt3[] = [[a[0], a[1], 13.8]];
        const segs = 10;
        for (let i = 0; i <= segs; i++) {
          const t = i / segs;
          const ang = Math.PI * (1 - t); // pi -> 0
          const x = (a[0] + b[0]) / 2 + ((b[0] - a[0]) / 2) * Math.cos(ang);
          const y = (a[1] + b[1]) / 2 + ((b[1] - a[1]) / 2) * Math.cos(ang);
          const z = 2.6 - 1.8 * Math.sin(ang);
          pts.push([x, y, z]);
        }
        pts.push([b[0], b[1], 13.8]);
        drawTube3d(page, cam, pts, 0.72, "shade");
      };

      // Back hairpin -> lower spacer disc -> middle hairpin -> upper spacer disc -> front hairpin
      drawHairpin(hairpins[0]!.a, hairpins[0]!.b);
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 4.6, r: 4.35, sharp: true, tone: "shade" },
          { s: 5.2, r: 4.35, sharp: true, tone: "shade" },
        ],
        "shade",
        { steps: 24 }
      );
      drawHairpin(hairpins[1]!.a, hairpins[1]!.b);
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 9.2, r: 4.35, sharp: true, tone: "shade" },
          { s: 9.8, r: 4.35, sharp: true, tone: "shade" },
        ],
        "shade",
        { steps: 24 }
      );
      drawHairpin(hairpins[2]!.a, hairpins[2]!.b);

      // Heavy circular ASME/DIN bolted mounting flange + 8 hex flange bolts
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 13.6, r: 7.35, sharp: true, tone: "focus" },
          { s: 15.5, r: 7.35, sharp: true, tone: "focus" },
          { s: 15.8, r: 7.0, tone: "focus" },
        ],
        "focus",
        { steps: 30 }
      );
      drawBoltCircleZ(page, cam, 10, 10, 15.8, 6.05, 8, 0.54, 0.2);

      // Thermal standoff cooling neck + weatherproof cast terminal enclosure + knurled lid
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 15.8, r: 3.7, sharp: true, tone: "shade" },
          { s: 16.5, r: 4.15, sharp: true, tone: "shade" },
          { s: 17.1, r: 3.7, sharp: true, tone: "shade" },
          { s: 17.8, r: 3.7, sharp: true, tone: "focus" },
          { s: 17.8, r: 4.95, tone: "focus" },
          { s: 24.0, r: 4.95, sharp: true, tone: "ink" },
          { s: 24.0, r: 5.35, tone: "ink", knurl: 24 },
          { s: 25.6, r: 5.35, sharp: true, tone: "ink" },
          { s: 26.1, r: 4.6, tone: "ink" },
        ],
        "focus",
        { steps: 28 }
      );
      return drawCableGland(page, cam, 10, 10, 26.1, 0.94);
    },
  },

  cooler: {
    bounds: { x: [1.0, 21.4], y: [1.2, 16.0], z: [0, 22.8] },
    draw: (page, cam) => {
      drawGroundRect(page, cam, { x: 1.8, y: 1.8, w: 17.8, d: 13.4, r: 1.0 }, 0);
      // 4 dark rubber leveling feet
      for (const [fx, fy] of [
        [3.4, 3.4],
        [17.6, 3.4],
        [3.4, 13.4],
        [17.6, 13.4],
      ] as const) {
        drawLatheZ(
          page,
          cam,
          fx,
          fy,
          [
            { s: 0, r: 1.05, tone: "ink" },
            { s: 1.0, r: 1.05, tone: "ink" },
          ],
          "ink",
          { steps: 14, noEndCap: true }
        );
      }
      // Recessed dark sheet-metal plinth base
      drawBox(page, cam, { x: 2.3, y: 2.3, w: 16.4, d: 12.2, r: 0.45 }, 1.0, 1.5, "dark");
      // Main beveled industrial chiller cabinet
      drawBox(page, cam, { x: 1.8, y: 1.8, w: 17.4, d: 13.2, r: 0.9 }, 2.5, 16.3, "focus", {
        seamZ: 17.4,
        bevel: 0.45,
      });
      for (const [sx, sy] of [
        [3.0, 3.0],
        [18.0, 3.0],
        [3.0, 13.8],
        [18.0, 13.8],
      ] as const) {
        drawScrewHeadZ(page, cam, sx, sy, 18.84, 0.36);
      }

      // Top front digital controller fascia strip on +Y = 15.0
      drawRecessedPanelY(page, cam, 15.02, 3.3, 14.9, 14.4, 2.3, { fill: "#28282E", depth: 0.35 });
      const disp: Pt2[] = [
        iso([4.3, 15.05, 15.4], cam),
        iso([9.6, 15.05, 15.4], cam),
        iso([9.6, 15.05, 16.7], cam),
        iso([4.3, 15.05, 16.7], cam),
      ];
      page.polygon(disp, { fill: "#EFEFF3", stroke: "#86868B", lineWidth: lw(cam, 0.35) });
      for (let i = 0; i < 3; i++) {
        const pt = iso([11.8 + i * 1.8, 15.05, 16.05], cam);
        page.circle(pt[0], pt[1], lw(cam, 0.8), { fill: i === 0 ? "#FFFFFF" : "#9898A2" });
      }

      // Recessed circular condenser fan grille with 5 curved blades + wire finger-guard
      const fcx = 10.5;
      const fcz = 8.4;
      const fanRing = (r: number, style: { fill?: string; stroke?: string; lineWidth?: number }) =>
        page.polygon(
          circleRing(fcx, fcz, r, 30).map(([x, z]) => iso([x, 15.04, z], cam)),
          style
        );
      fanRing(5.55, { fill: "#D4D4DC", stroke: INK, lineWidth: lw(cam, 0.78) });
      fanRing(4.95, { fill: "#383840", stroke: INK, lineWidth: lw(cam, 0.55) });
      // 5 curved impeller blades radiating from hub
      for (let b = 0; b < 5; b++) {
        const a0 = (b / 5) * Math.PI * 2 + 0.15;
        const a1 = a0 + 0.62;
        const am = a0 + 0.38;
        const blade: Pt2[] = [
          iso([fcx + 1.15 * Math.cos(a0), 15.06, fcz + 1.15 * Math.sin(a0)], cam),
          iso([fcx + 4.45 * Math.cos(a0 - 0.12), 15.06, fcz + 4.45 * Math.sin(a0 - 0.12)], cam),
          iso([fcx + 4.65 * Math.cos(am), 15.06, fcz + 4.65 * Math.sin(am)], cam),
          iso([fcx + 4.3 * Math.cos(a1), 15.06, fcz + 4.3 * Math.sin(a1)], cam),
          iso([fcx + 1.15 * Math.cos(a1 - 0.1), 15.06, fcz + 1.15 * Math.sin(a1 - 0.1)], cam),
        ];
        page.polygon(blade, { fill: "#C8C8D2", stroke: INK, lineWidth: lw(cam, 0.42) });
      }
      // Hub + concentric protective wire guard rings + 4 radial struts
      fanRing(1.35, { fill: "#1D1D1F", stroke: "#86868B", lineWidth: lw(cam, 0.4) });
      for (const r of [2.45, 3.65, 4.7]) {
        fanRing(r, { stroke: "#1D1D1F", lineWidth: lw(cam, 0.48) });
      }
      for (let s = 0; s < 4; s++) {
        const a = (s / 4) * Math.PI * 2 + Math.PI / 4;
        const p0 = iso([fcx + 1.3 * Math.cos(a), 15.08, fcz + 1.3 * Math.sin(a)], cam);
        const p1 = iso([fcx + 5.25 * Math.cos(a), 15.08, fcz + 5.25 * Math.sin(a)], cam);
        page.line(p0[0], p0[1], p1[0], p1[1], { stroke: INK, lineWidth: lw(cam, 0.48) });
      }

      // Right-side (+X = 19.2) louvered exhaust grille + dual process water ports
      drawLouversX(page, cam, 19.22, 3.3, 6.8, 10.0, 9.6, 7);
      for (const py of [5.8, 10.6]) {
        drawLatheX(
          page,
          cam,
          py,
          4.3,
          [
            { s: 19.2, r: 1.35, sharp: true, tone: "shade" },
            { s: 20.1, r: 1.35, sharp: true, tone: "shade" },
            { s: 20.1, r: 1.0, tone: "focus" },
            { s: 21.1, r: 1.0, tone: "focus" },
          ],
          "shade",
          { steps: 16, openEnd: { innerR: 0.62 } }
        );
      }
      return drawCableGland(page, cam, 6.2, 6.0, 18.8, 0.94);
    },
  },

  lamp: {
    bounds: { x: [0.4, 32.0], y: [2.8, 13.4], z: [0, 14.4] },
    draw: (page, cam) => {
      const cy = 8.0;
      const cz = 6.6;
      /** Everything right of the power boot. */
      const dx = 1.8;
      drawGroundOval(page, cam, 6.4 + dx, cy, 2.4, 4.0, 0);
      drawGroundOval(page, cam, 22.6 + dx, cy, 2.4, 4.0, 0);

      // 2 bolted stainless U-saddle mounting cradles
      for (const sx of [5.2 + dx, 21.4 + dx]) {
        drawBox(page, cam, { x: sx, y: 4.4, w: 2.4, d: 7.2, r: 0.35 }, 0, 1.0, "shade");
        drawScrewHeadZ(page, cam, sx + 1.2, 10.7, 1.04, 0.36);
        drawBox(page, cam, { x: sx + 0.35, y: 5.4, w: 1.7, d: 5.2, r: 0.3 }, 1.0, 3.2, "shade");
      }

      // Far waterproof lamp power boot (-X) + flat pad + top vertical cable gland
      drawLatheX(
        page,
        cam,
        cy,
        cz,
        [
          { s: 0.8, r: 1.9, tone: "ink" },
          { s: 1.5, r: 3.3, tone: "ink" },
          { s: 2.4, r: 3.85, sharp: true, tone: "ink" },
          { s: 4.8 + dx, r: 3.85, sharp: true, tone: "ink" },
        ],
        "ink",
        { steps: 26, noEndCap: true }
      );
      drawLatheZ(
        page,
        cam,
        4.5,
        cy,
        [
          { s: cz + 3.15, r: 2.1, sharp: true, tone: "ink" },
          { s: cz + 4.05, r: 2.1, sharp: true, tone: "ink" },
        ],
        "ink",
        { steps: 22 }
      );
      const exit = drawCableGland(page, cam, 4.5, cy, cz + 4.05, 0.88);

      // 316L stainless tubular UV reactor chamber with welded end collars
      drawLatheX(
        page,
        cam,
        cy,
        cz,
        [
          { s: 4.8 + dx, r: 3.95, sharp: true, tone: "shade" },
          { s: 5.8 + dx, r: 3.95, sharp: true, tone: "focus" },
          { s: 5.8 + dx, r: 3.35, tone: "focus" },
          { s: 24.4 + dx, r: 3.35, sharp: true, tone: "shade" },
          { s: 24.4 + dx, r: 3.95, tone: "shade" },
          { s: 25.4 + dx, r: 3.95, sharp: true, tone: "shade" },
        ],
        "focus",
        { steps: 28, noEndCap: true }
      );

      // 2 vertical sanitary inlet/outlet tri-clamp process ports
      for (const px of [9.0 + dx, 20.6 + dx]) {
        drawLatheZ(
          page,
          cam,
          px,
          cy,
          [
            { s: 9.4, r: 1.55, sharp: true, tone: "shade" },
            { s: 12.1, r: 1.55, sharp: true, tone: "focus" },
            { s: 12.1, r: 2.25, tone: "focus" },
            { s: 12.9, r: 2.25, sharp: true, tone: "focus" },
          ],
          "focus",
          { steps: 20, openEnd: { innerR: 1.1 } }
        );
      }

      // Front-left quartz UV intensity sensor sight-glass boss
      drawDialGaugeY(page, cam, 14.8 + dx, 10.65, 6.8, 1.35, 35);

      // Near knurled quartz-sleeve compression nut + domed quartz sleeve end + inner UV filament
      drawLatheX(
        page,
        cam,
        cy,
        cz,
        [
          { s: 25.4 + dx, r: 4.05, sharp: true, tone: "shade", knurl: 24 },
          { s: 27.6 + dx, r: 4.05, sharp: true, tone: "shade" },
          { s: 27.6 + dx, r: 2.45, tone: "focus" },
          { s: 28.8 + dx, r: 2.3, tone: "focus" },
          { s: 29.5 + dx, r: 1.65, tone: "focus" },
          { s: 29.9 + dx, r: 0.9, tone: "focus" },
        ],
        "shade",
        { steps: 26 }
      );
      const bulb = circleRing(cy, cz, 0.85, 16).map(([y, z]) => iso([29.94 + dx, y, z], cam));
      page.polygon(bulb, { fill: PAPER, stroke: INK, lineWidth: lw(cam, 0.5) });
      return exit;
    },
  },

  float: {
    bounds: { x: [3.2, 16.8], y: [3.2, 16.8], z: [0, 23.6] },
    draw: (page, cam) => {
      drawGroundOval(page, cam, 10, 10, 4.4, 4.4, 0);
      // Smooth contoured polypropylene double-taper float with molded equatorial weld rib
      drawLatheZ(
        page,
        cam,
        10,
        10,
        [
          { s: 0.6, r: 1.5, tone: "focus" },
          { s: 1.2, r: 3.1, tone: "focus" },
          { s: 2.2, r: 4.5, tone: "focus" },
          { s: 3.6, r: 5.55, tone: "focus" },
          { s: 5.4, r: 6.1, tone: "focus" },
          { s: 7.2, r: 6.2, sharp: true, tone: "shade" },
          { s: 7.2, r: 6.55, tone: "shade" },
          { s: 8.1, r: 6.55, sharp: true, tone: "focus" },
          { s: 8.1, r: 6.15, tone: "focus" },
          { s: 10.0, r: 5.75, tone: "focus" },
          { s: 12.0, r: 4.95, tone: "focus" },
          { s: 13.9, r: 3.85, tone: "focus" },
          { s: 15.6, r: 2.75, sharp: true, tone: "dark" },
          // Weighted dark counterweight collar
          { s: 15.6, r: 2.95, tone: "dark", knurl: 18 },
          { s: 17.8, r: 2.95, sharp: true, tone: "ink" },
          { s: 17.8, r: 2.35, tone: "ink" },
          // Tapered ribbed rubber strain-relief flex boot
          { s: 19.0, r: 2.1, sharp: true, tone: "ink" },
          { s: 20.0, r: 1.8, sharp: true, tone: "ink" },
          { s: 21.0, r: 1.5, sharp: true, tone: "ink" },
          { s: 22.0, r: 1.25, sharp: true, tone: "ink" },
          { s: 22.9, r: 1.1, tone: "ink" },
        ],
        "focus",
        { steps: 32 }
      );
      return [10, 10, 22.9];
    },
  },

  contact: {
    bounds: { x: [1.4, 21.0], y: [1.8, 15.4], z: [0, 21.4] },
    draw: (page, cam) => {
      drawGroundRect(page, cam, { x: 1.8, y: 2.6, w: 16.6, d: 10.8, r: 0.9 }, 0);
      // Cast mounting ears left & right with mounting bolts
      drawBox(page, cam, { x: 1.6, y: 5.4, w: 16.8, d: 5.2, r: 0.7 }, 0, 1.5, "shade");
      drawScrewHeadZ(page, cam, 2.35, 8.0, 1.54, 0.42);
      drawScrewHeadZ(page, cam, 17.65, 8.0, 1.54, 0.42);

      // Heavy die-cast aluminum field switch enclosure with beveled screw-down cover
      drawBox(page, cam, { x: 3.0, y: 2.8, w: 14.0, d: 10.4, r: 1.0 }, 1.0, 15.2, "focus", {
        seamZ: 14.0,
        bevel: 0.45,
      });
      for (const [sx, sy] of [
        [4.2, 4.0],
        [15.8, 4.0],
        [4.2, 12.0],
        [15.8, 12.0],
      ] as const) {
        drawScrewHeadZ(page, cam, sx, sy, 16.24, 0.42);
      }

      // Front-left (+Y = 13.2) recessed nameplate & dry-contact schematic window
      drawRecessedPanelY(page, cam, 13.22, 4.6, 3.2, 10.8, 9.2, { fill: "#FFFFFF", depth: 0.4 });
      for (const [rx, rz] of [
        [5.3, 3.9],
        [14.7, 3.9],
        [5.3, 11.7],
        [14.7, 11.7],
      ] as const) {
        const pt = iso([rx, 13.26, rz], cam);
        page.circle(pt[0], pt[1], lw(cam, 0.55), { fill: "#9898A2" });
      }
      // Crisp NO/NC mechanical switch schematic symbol inside window
      const at = (x: number, z: number) => iso([x, 13.26, z], cam);
      const seg = (a: P2, b: P2, w: number) => page.line(a[0], a[1], b[0], b[1], { stroke: INK, lineWidth: lw(cam, w), lineCap: "round" });
      seg(at(5.8, 7.6), at(8.1, 7.6), 1.15);
      seg(at(8.1, 7.6), at(12.2, 10.0), 1.45);
      seg(at(12.0, 7.6), at(14.2, 7.6), 1.15);
      const dotA = at(8.1, 7.6);
      const dotB = at(12.0, 7.6);
      page.circle(dotA[0], dotA[1], lw(cam, 1.05), { fill: PAPER, stroke: INK, lineWidth: lw(cam, 0.7) });
      page.circle(dotB[0], dotB[1], lw(cam, 1.05), { fill: PAPER, stroke: INK, lineWidth: lw(cam, 0.7) });

      // Right-side (+X) rotary limit-switch head, with the lever swung toward the
      // front so the roller wheel stays visible instead of hiding behind the box.
      drawLouversX(page, cam, 17.02, 4.4, 2.4, 7.2, 5.2, 4);
      drawLatheX(
        page,
        cam,
        8.6,
        11.2,
        [
          { s: 17.0, r: 2.15, sharp: true, tone: "shade" },
          { s: 18.4, r: 2.15, sharp: true, tone: "shade" },
          { s: 18.4, r: 1.3, tone: "dark" },
          { s: 19.3, r: 1.3, sharp: true, tone: "dark" },
        ],
        "shade",
        { steps: 20 }
      );
      drawTube3d(
        page,
        cam,
        [
          [18.8, 8.6, 11.2],
          [19.6, 11.4, 13.0],
          [19.8, 13.4, 15.2],
        ],
        0.52,
        "shade"
      );
      drawLatheX(
        page,
        cam,
        13.4,
        15.2,
        [
          { s: 18.6, r: 1.55, sharp: true, tone: "ink" },
          { s: 20.4, r: 1.55, sharp: true, tone: "ink" },
        ],
        "ink",
        { steps: 18 }
      );

      return drawCableGland(page, cam, 9.6, 8.0, 16.2, 0.94);
    },
  },
};

/** Draws the device in `box`; returns where the cable leaves (it goes up). */
export function drawDevice(page: PdfPage, kind: DeviceKind, box: Box): P2 {
  const art = DEVICES[kind];
  const cam = fitIsoBounds(art.bounds, box, { pad: 1, azimuth: 44, elevation: 27 });
  return iso(art.draw(page, cam), cam);
}
