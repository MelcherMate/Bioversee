/**
 * 3D drawings of the plant devices on the wiring cards. Every device has a
 * cable gland on top; `drawDevice` returns where its cable leaves.
 */
import type { PlanRow } from "../plcWiringPlan";
import type { Box, P2 } from "./guideKit";
import { drawActuatorMotor3d, drawProcessTransmitter3d, drawStainlessProbe3d } from "./hardwareDrawings";
import {
  circleRing,
  depthOf,
  drawCylinder,
  drawHexPrism,
  drawOnFaceX,
  drawOnFaceY,
  drawOnZ,
  drawSlab,
  fitIsoBounds,
  iso,
  TONES,
  type IsoCamera,
  type IsoTone,
  type Pt2,
  type Pt3,
} from "./isoEngine";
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
// Horizontal cylinder along +x (its near end faces the reader)
// ---------------------------------------------------------------------------

function drawBarrel(
  page: PdfPage,
  cam: IsoCamera,
  x0: number,
  x1: number,
  cy: number,
  cz: number,
  r: number,
  tone: IsoTone = "focus",
  opts: { fins?: number } = {}
): void {
  const steps = 28;
  const pal = TONES[tone];
  const ring: Pt2[] = Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return [cy + r * Math.cos(a), cz + r * Math.sin(a)];
  });
  const far = ring.map(([y, z]) => iso([x0, y, z], cam));
  const near = ring.map(([y, z]) => iso([x1, y, z], cam));
  // A facet faces the reader when a point moved along its normal gets nearer.
  const facing = ring.map((_, i) => {
    const a = ((i + 0.5) / steps) * Math.PI * 2;
    return depthOf([0, Math.cos(a), Math.sin(a)], cam) > 1e-6;
  });
  for (let i = 0; i < steps; i++) {
    if (!facing[i]) continue;
    const j = (i + 1) % steps;
    const nz = Math.sin(((i + 0.5) / steps) * Math.PI * 2);
    const fill = nz > 0.72 ? pal.top : pal.shades[Math.min(3, Math.max(0, Math.floor((nz + 1) * 2))) as 0 | 1 | 2 | 3];
    page.polygon([far[i]!, near[i]!, near[j]!, far[j]!], { fill, stroke: fill, lineWidth: 0.3 });
  }
  const edge = { stroke: pal.outline, lineWidth: pal.outlineW };
  for (let i = 0; i < steps; i++) {
    const j = (i + 1) % steps;
    if (facing[i]) page.line(far[i]![0], far[i]![1], far[j]![0], far[j]![1], edge);
    if (facing[(i + steps - 1) % steps] !== facing[i]) {
      page.line(far[i]![0], far[i]![1], near[i]![0], near[i]![1], edge);
    }
  }
  for (let f = 1; f <= (opts.fins ?? 0); f++) {
    const x = x0 + ((x1 - x0) * f) / ((opts.fins ?? 0) + 1);
    const pts = ring.map(([y, z]) => iso([x, y, z], cam));
    for (let i = 0; i < steps; i++) {
      if (!facing[i]) continue;
      const j = (i + 1) % steps;
      page.line(pts[i]![0], pts[i]![1], pts[j]![0], pts[j]![1], { stroke: pal.crease, lineWidth: 0.55 });
    }
  }
  page.polygon(near, { fill: pal.shades[1], ...edge });
}

/** Circle on the near end of a barrel. */
function drawOnBarrelEnd(
  page: PdfPage,
  cam: IsoCamera,
  x: number,
  cy: number,
  cz: number,
  r: number,
  style: { fill?: string; stroke?: string; lineWidth?: number }
): void {
  const pts = circleRing(cy, cz, r, 24).map(([y, z]) => iso([x, y, z], cam));
  page.polygon(pts, style);
}

/** Cable gland on a flat top; returns the point the cable leaves from. */
function gland(page: PdfPage, cam: IsoCamera, x: number, y: number, z: number): Pt3 {
  drawHexPrism(page, cam, x, y, 2.1, z, 1.6, "ink");
  drawCylinder(page, cam, x, y, 1.5, z + 1.6, 1.2, "shade", 14);
  return [x, y, z + 2.8];
}

// ---------------------------------------------------------------------------
// The devices
// ---------------------------------------------------------------------------

interface DeviceArt {
  bounds: { x: [number, number]; y: [number, number]; z: [number, number] };
  draw: (page: PdfPage, cam: IsoCamera) => Pt3;
}

const DEVICES: Record<DeviceKind, DeviceArt> = {
  sensor: {
    bounds: { x: [3, 19], y: [3, 19], z: [0, 27] },
    draw: (page, cam) => {
      drawProcessTransmitter3d(page, cam, 11, 11, 0);
      return [11, 11, 26.6];
    },
  },
  probe: {
    bounds: { x: [5, 17], y: [5, 17], z: [0, 24] },
    draw: (page, cam) => drawStainlessProbe3d(page, cam, 11, 11, 0),
  },
  motor: {
    bounds: { x: [2, 20], y: [2, 20], z: [0, 21] },
    draw: (page, cam) => drawActuatorMotor3d(page, cam, 11, 11, 0),
  },
  pressure: {
    bounds: { x: [4, 16], y: [4, 16], z: [0, 26] },
    draw: (page, cam) => {
      drawCylinder(page, cam, 10, 10, 2.3, 0, 4.2, "shade", 18);
      for (const z of [1, 2, 3]) drawOnZ(page, cam, circleRing(10, 10, 2.3, 18), z, { stroke: INK, lineWidth: 0.4, closed: true });
      drawHexPrism(page, cam, 10, 10, 5.2, 4.2, 3.4, "shade");
      drawCylinder(page, cam, 10, 10, 4.4, 7.6, 11.4, "focus", 24);
      drawCylinder(page, cam, 10, 10, 4.7, 19, 1.4, "shade", 24);
      drawSlab(page, cam, { x: 7.4, y: 7.4, w: 5.2, d: 5.2, r: 0.7 }, 20.4, 3, "ink");
      return gland(page, cam, 10, 10, 23.4);
    },
  },
  ultrasonic: {
    bounds: { x: [2.5, 17.5], y: [2.5, 17.5], z: [0, 24] },
    draw: (page, cam) => {
      drawCylinder(page, cam, 10, 10, 4.6, 0, 3, "ink", 24);
      drawCylinder(page, cam, 10, 10, 3.7, 3, 4, "shade", 20);
      drawHexPrism(page, cam, 10, 10, 7, 7, 2.6, "shade");
      drawCylinder(page, cam, 10, 10, 6, 9.6, 10, "focus", 26);
      drawCylinder(page, cam, 10, 10, 6.3, 19.6, 1.6, "shade", 26);
      return gland(page, cam, 10, 10, 21.2);
    },
  },
  stirrer: {
    bounds: { x: [2, 20], y: [2, 18], z: [0, 30] },
    draw: (page, cam) => {
      drawSlab(page, cam, { x: 3.2, y: 8.8, w: 13.6, d: 2.4, r: 0.6 }, 0.6, 1.5, "shade");
      drawSlab(page, cam, { x: 8.8, y: 3.2, w: 2.4, d: 13.6, r: 0.6 }, 1.2, 1.5, "shade");
      drawCylinder(page, cam, 10, 10, 1.1, 2.6, 9, "shade", 12);
      drawCylinder(page, cam, 10, 10, 6.4, 11.6, 1.7, "shade", 26);
      drawCylinder(page, cam, 10, 10, 4.3, 13.3, 2.6, "focus", 22);
      drawCylinder(page, cam, 10, 10, 5.4, 15.9, 10.4, "focus", 26);
      for (const z of [18, 20.1, 22.2, 24.3]) {
        drawOnZ(page, cam, circleRing(10, 10, 5.4, 30).filter(([x, y]) => x + y > 20), z, { stroke: "#86868B", lineWidth: 0.55 });
      }
      drawCylinder(page, cam, 10, 10, 5.7, 26.3, 1.8, "ink", 26);
      drawSlab(page, cam, { x: 14.2, y: 7.4, w: 4.6, d: 5.2, r: 0.6 }, 18.4, 5.4, "shade");
      return gland(page, cam, 16.6, 10, 23.8);
    },
  },
  pump: {
    bounds: { x: [0, 27], y: [2, 14], z: [0, 22] },
    draw: (page, cam) => {
      drawSlab(page, cam, { x: 1, y: 2.6, w: 24, d: 10.8, r: 0.8 }, 0, 1.5, "shade");
      drawCylinder(page, cam, 5.6, 8, 2.5, 13, 5, "focus", 18);
      drawBarrel(page, cam, 2.4, 8.6, 8, 8.6, 6.9, "focus");
      drawOnBarrelEnd(page, cam, 8.62, 8, 8.6, 5, { stroke: "#86868B", lineWidth: 0.6 });
      drawCylinder(page, cam, 5.6, 8, 3.7, 18, 1.5, "shade", 20);
      drawBarrel(page, cam, 8.8, 10.4, 8, 8.6, 3.2, "shade");
      drawBarrel(page, cam, 10.4, 23, 8, 8.6, 5.3, "focus", { fins: 7 });
      drawBarrel(page, cam, 23, 25.4, 8, 8.6, 4.9, "shade");
      for (const r of [1.6, 3.1]) drawOnBarrelEnd(page, cam, 25.42, 8, 8.6, r, { stroke: INK, lineWidth: 0.7 });
      drawSlab(page, cam, { x: 13.4, y: 5.2, w: 6.4, d: 5.6, r: 0.6 }, 13.2, 4.2, "shade");
      return gland(page, cam, 16.6, 8, 17.4);
    },
  },
  dosingPump: {
    bounds: { x: [0, 24], y: [0, 16], z: [0, 22] },
    draw: (page, cam) => {
      drawSlab(page, cam, { x: 1.5, y: 1.5, w: 15, d: 13, r: 1.6 }, 0, 16, "focus");
      drawOnFaceY(page, cam, 14.55, 4, 5.4, 9, 7, { fill: PAPER, stroke: INK, lineWidth: 0.8 });
      drawOnFaceY(page, cam, 14.6, 5.2, 8.6, 6.6, 2.4, { fill: "#C8C8D0" });
      drawOnFaceY(page, cam, 14.6, 5.2, 6.4, 1.6, 1.2, { fill: INK });
      drawOnFaceY(page, cam, 14.6, 7.7, 6.4, 1.6, 1.2, { fill: INK });
      drawCylinder(page, cam, 19.2, 8, 1.5, 0.6, 3.4, "shade", 14);
      drawBarrel(page, cam, 16.5, 20.6, 8, 8, 5, "shade");
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        drawOnBarrelEnd(page, cam, 20.62, 8 + 3.7 * Math.cos(a), 8 + 3.7 * Math.sin(a), 0.7, { fill: INK });
      }
      drawCylinder(page, cam, 18.6, 8, 1.5, 12.8, 3.8, "shade", 14);
      drawCylinder(page, cam, 11.2, 9.6, 2.7, 16, 1.9, "ink", 20);
      return gland(page, cam, 5.6, 5, 16);
    },
  },
  blower: {
    bounds: { x: [0, 27], y: [2, 15], z: [0, 25] },
    draw: (page, cam) => {
      drawSlab(page, cam, { x: 4, y: 3.4, w: 2.4, d: 10, r: 0.4 }, 0, 3, "shade");
      drawSlab(page, cam, { x: 18.6, y: 3.4, w: 2.4, d: 10, r: 0.4 }, 0, 3, "shade");
      drawBarrel(page, cam, 1.4, 24.6, 8.4, 7.4, 5.6, "focus");
      drawOnBarrelEnd(page, cam, 24.62, 8.4, 7.4, 3.9, { stroke: "#86868B", lineWidth: 0.6 });
      drawSlab(page, cam, { x: 3.6, y: 5, w: 6, d: 6.8, r: 0.6 }, 12.6, 8.6, "shade");
      for (const z of [14.6, 16.4, 18.2]) {
        drawOnFaceY(page, cam, 11.84, 4, z, 5.2, 0.7, { fill: "#71717A" });
        drawOnFaceX(page, cam, 9.64, 5.4, z, 6, 0.7, { fill: "#71717A" });
      }
      drawBarrel(page, cam, 10, 20.4, 8.4, 16.6, 3.9, "focus", { fins: 5 });
      drawBarrel(page, cam, 20.4, 21.8, 8.4, 16.6, 3.5, "shade");
      drawSlab(page, cam, { x: 12.6, y: 6.2, w: 4.6, d: 4.4, r: 0.5 }, 20, 2.4, "shade");
      return gland(page, cam, 14.9, 8.4, 22.4);
    },
  },
  valve: {
    bounds: { x: [0, 25], y: [1, 17], z: [0, 26] },
    draw: (page, cam) => {
      drawBarrel(page, cam, 0.6, 5.4, 9, 5.4, 3, "shade");
      drawBarrel(page, cam, 5.4, 7, 9, 5.4, 5.2, "focus");
      drawBarrel(page, cam, 7, 17, 9, 5.4, 4, "focus");
      drawBarrel(page, cam, 17, 18.6, 9, 5.4, 5.2, "focus");
      drawBarrel(page, cam, 18.6, 24.4, 9, 5.4, 3, "shade");
      drawOnBarrelEnd(page, cam, 24.42, 9, 5.4, 2.1, { fill: "#52525B", stroke: INK, lineWidth: 0.6 });
      drawCylinder(page, cam, 12, 9, 1.9, 9, 3.6, "shade", 16);
      drawSlab(page, cam, { x: 5.6, y: 3.6, w: 12.8, d: 10.8, r: 1.4 }, 12.6, 8.4, "focus");
      drawOnFaceY(page, cam, 14.44, 8.2, 14.6, 7.6, 3.6, { fill: PAPER, stroke: INK, lineWidth: 0.7 });
      drawOnFaceY(page, cam, 14.48, 9.4, 15.6, 3.2, 1.6, { fill: INK });
      drawCylinder(page, cam, 13.8, 9.4, 2.6, 21, 1.7, "ink", 20);
      return gland(page, cam, 8.6, 6.4, 21);
    },
  },
  heater: {
    bounds: { x: [2, 18], y: [2, 18], z: [0, 29] },
    draw: (page, cam) => {
      for (const [x, y] of [
        [8, 8],
        [12, 8],
        [8, 12],
        [12, 12],
      ] as const) {
        drawCylinder(page, cam, x, y, 1.1, 0, 13.6, "shade", 12);
      }
      drawCylinder(page, cam, 10, 10, 7.2, 13.6, 2, "focus", 28);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.2;
        drawOnZ(page, cam, circleRing(10 + 6 * Math.cos(a), 10 + 6 * Math.sin(a), 0.7, 10), 15.64, { fill: INK, closed: true });
      }
      drawCylinder(page, cam, 10, 10, 4.8, 15.6, 8, "focus", 24);
      drawCylinder(page, cam, 10, 10, 5.1, 23.6, 1.7, "ink", 24);
      return gland(page, cam, 10, 10, 25.3);
    },
  },
  cooler: {
    bounds: { x: [1, 20], y: [1, 16], z: [0, 22] },
    draw: (page, cam) => {
      drawSlab(page, cam, { x: 2, y: 2, w: 17, d: 13, r: 1 }, 0, 18.4, "focus");
      const fan = (r: number, style: { fill?: string; stroke?: string; lineWidth?: number }) =>
        page.polygon(
          circleRing(10.5, 9.6, r, 28).map(([x, z]) => iso([x, 15.04, z], cam)),
          style
        );
      fan(6.4, { fill: "#D6D6DC", stroke: INK, lineWidth: 0.9 });
      fan(4.4, { stroke: INK, lineWidth: 0.6 });
      fan(2.4, { stroke: INK, lineWidth: 0.6 });
      fan(1.1, { fill: INK });
      for (let i = 0; i < 6; i++) drawOnFaceX(page, cam, 19.04, 4, 3 + i * 2.4, 9, 0.9, { fill: "#86868B" });
      return gland(page, cam, 6, 6, 18.4);
    },
  },
  lamp: {
    bounds: { x: [0, 30], y: [3, 13], z: [0, 14] },
    draw: (page, cam) => {
      drawSlab(page, cam, { x: 2.4, y: 5.4, w: 2.4, d: 5.2, r: 0.3 }, 0, 3, "shade");
      drawSlab(page, cam, { x: 25, y: 5.4, w: 2.4, d: 5.2, r: 0.3 }, 0, 3, "shade");
      drawBarrel(page, cam, 1, 5.6, 8, 6, 3.7, "ink");
      drawBarrel(page, cam, 5.6, 24, 8, 6, 2.9, "focus");
      const [ax, ay] = iso([7, 8, 6.4], cam);
      const [bx, by] = iso([23.4, 8, 6.4], cam);
      page.line(ax, ay, bx, by, { stroke: INK, lineWidth: 2.6, lineCap: "round" });
      page.line(ax, ay, bx, by, { stroke: PAPER, lineWidth: 1.3, lineCap: "round" });
      drawBarrel(page, cam, 24, 28.6, 8, 6, 3.7, "ink");
      return gland(page, cam, 3.4, 8, 9.6);
    },
  },
  float: {
    bounds: { x: [3, 17], y: [3, 17], z: [0, 24] },
    draw: (page, cam) => {
      const rings: [number, number][] = [
        [0, 3.4],
        [1.6, 5],
        [4, 6],
        [9, 6],
        [11.6, 5],
        [13.6, 3.6],
        [15.4, 2.2],
      ];
      for (let i = 0; i < rings.length - 1; i++) {
        const [z, r] = rings[i]!;
        drawCylinder(page, cam, 10, 10, r, z, rings[i + 1]![0] - z, i === 3 ? "shade" : "focus", 26);
      }
      drawCylinder(page, cam, 10, 10, 2.2, 15.4, 4.4, "ink", 18);
      return [10, 10, 19.8];
    },
  },
  contact: {
    bounds: { x: [2, 18], y: [2, 14], z: [0, 22] },
    draw: (page, cam) => {
      drawSlab(page, cam, { x: 3, y: 3, w: 14, d: 10, r: 0.8 }, 0, 15.4, "focus");
      drawOnFaceY(page, cam, 13.04, 5, 3, 10, 8.4, { fill: PAPER, stroke: INK, lineWidth: 0.8 });
      const at = (x: number, z: number) => iso([x, 13.1, z], cam);
      const seg = (a: P2, b: P2, lineWidth: number) => page.line(a[0], a[1], b[0], b[1], { stroke: INK, lineWidth });
      seg(at(6, 7.2), at(8.2, 7.2), 1.2);
      seg(at(8.2, 7.2), at(12, 9.4), 1.6);
      seg(at(12, 7.2), at(14, 7.2), 1.2);
      for (let i = 0; i < 5; i++) drawOnFaceX(page, cam, 17.04, 4.4, 2.6 + i * 2.4, 7.2, 0.9, { fill: "#86868B" });
      return gland(page, cam, 10, 8, 15.4);
    },
  },
};

/** Draws the device in `box`; returns where the cable leaves (it goes up). */
export function drawDevice(page: PdfPage, kind: DeviceKind, box: Box): P2 {
  const art = DEVICES[kind];
  const cam = fitIsoBounds(art.bounds, box, { pad: 1, azimuth: 44, elevation: 27 });
  return iso(art.draw(page, cam), cam);
}
