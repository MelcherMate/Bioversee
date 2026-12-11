import type { BioreactorPiping } from "../../lib/bioreactorGeometry";
import type { MembraneArchitecture } from "../../lib/membraneReactorConfig";
import { AIR_PIPE_OD, THERMAL_PIPE_OD } from "../../lib/pipeMedia";
import { pipeSizeDrawOd } from "../../lib/pipeStandards";
import {
  buildBottomOutflow,
  buildLidDoseValve,
  buildLidFillInlet,
  doseTipXBesideFill,
  FILL_PIPE_OD,
  FILL_RISER_ABOVE_LID,
  JACKET_THICK,
  OUTFLOW_PIPE_OD,
  type BioreactorLayout,
  type PipePort,
  type VesselPipeRun,
} from "../Canvas/bioreactorLayout";

export const PMR_CARD_WIDTH = 800;
export const PMR_CARD_HEIGHT = 720;

/**
 * Membrane bioreactor drawing in card coordinates. Inlet, drain, permeate
 * line, jacket, air supply and dose valve use the bioreactor's geometry types
 * so `BioreactorCard`'s fitting components draw them.
 */
export type MembraneReactorLayout = {
  cardWidth: number;
  cardHeight: number;
  chamber: {
    left: number;
    top: number;
    width: number;
    height: number;
    border: number;
    radius: number;
  };
  inner: {
    left: number;
    top: number;
    width: number;
    height: number;
    radius: number;
  };
  uvZone: {
    cx: number;
    top: number;
    height: number;
  };
  /** External UV LED bar on the left wall, kept above the jacket entry. */
  uvArray: {
    left: number;
    top: number;
    height: number;
  };
  baffle: {
    x: number;
    top: number;
    height: number;
    width: number;
  };
  membraneZone: {
    left: number;
    right: number;
    top: number;
    height: number;
    headerY: number;
    moduleCount: number;
    moduleWidth: number;
    moduleHeight: number;
    centersX: number[];
  };
  /** Lid probe centerlines; `top` is the probe head Y. */
  probes: {
    temperatureX: number;
    phX: number;
    top: number;
  };
  /** Bubble plume over the sparger (percent of the bubble canvas). */
  bubbles: {
    spawnLeftRange: [number, number];
  };
  fillInlet: BioreactorLayout["fillInlet"];
  outflow: BioreactorLayout["outflow"];
  /** Permeate suction line: header → up through the lid → right to its port. */
  permeate: VesselPipeRun;
  /** TMP transmitter seat on the permeate run, in the permeate SVG's coords. */
  tmpGauge: { x: number; y: number };
  dose: BioreactorLayout["dose"];
  aerator: BioreactorLayout["aerator"];
  vessel: BioreactorLayout["vessel"];
  jacketThick: number;
  jacketPipeY: number;
  jacketSvg: BioreactorLayout["jacketSvg"];
  ports: {
    inlet: PipePort;
    outlet: PipePort;
    permeate: PipePort;
    air: PipePort;
    dose: PipePort;
    jacket_in: PipePort;
    jacket_out: PipePort;
  };
};

type RoundedBox = {
  left: number;
  top: number;
  width: number;
  radius: number;
};

/** Y of a rounded box's top edge at `x`, following the corner arcs. */
function roundedTopY(box: RoundedBox, x: number): number {
  const r = box.radius;
  const right = box.left + box.width;
  const cx = Math.min(Math.max(x, box.left + r), right - r);
  const dx = x - cx;
  return box.top + r - Math.sqrt(Math.max(0, r * r - dx * dx));
}

export function layoutMembraneReactor(
  architecture: MembraneArchitecture,
  piping: BioreactorPiping
): MembraneReactorLayout {
  const isSlurryOnly = architecture === "slurry_photoreactor";
  const chamberLeft = isSlurryOnly ? 210 : 185;
  const chamberWidth = isSlurryOnly ? 380 : 430;
  const chamberTop = 138;
  const chamberHeight = 428;
  const border = 18;
  const radius = isSlurryOnly ? 160 : 28;

  const innerLeft = chamberLeft + border;
  const innerTop = chamberTop + border;
  const innerWidth = chamberWidth - border * 2;
  const innerHeight = chamberHeight - border * 2;
  const innerRadius = Math.max(8, radius - border);

  const chamberRight = chamberLeft + chamberWidth;
  const chamberBottom = chamberTop + chamberHeight;
  const chamberCenterX = chamberLeft + chamberWidth / 2;
  const innerRight = innerLeft + innerWidth;
  const innerBottom = innerTop + innerHeight;

  const outerBox = { left: chamberLeft, top: chamberTop, width: chamberWidth, radius };
  const innerBox = {
    left: innerLeft,
    top: innerTop,
    width: innerWidth,
    radius: innerRadius,
  };
  const lidOuterY = (x: number) => roundedTopY(outerBox, x);
  const lidInnerY = (x: number) => roundedTopY(innerBox, x);

  // UV reaction zone | baffle | membrane zone | lid probes (right wall).
  const baffleX = innerLeft + 132;
  const baffleWidth = 10;
  const baffleTop = innerTop + 12;
  const baffleHeight = innerHeight - 62;

  const memLeft = baffleX + baffleWidth + 16;
  const memRight = innerRight - 46;
  const moduleCount = 3;
  const moduleWidth = architecture === "submerged_flat_sheet" ? 36 : 44;
  const moduleHeight = 236;
  const memTop = innerTop + 66;
  const headerY = memTop - 16;
  const usableW = memRight - memLeft - moduleWidth;
  const centersX = Array.from({ length: moduleCount }, (_, i) =>
    Math.round(memLeft + moduleWidth / 2 + (usableW / (moduleCount - 1)) * i)
  );

  const uvCx = isSlurryOnly ? chamberCenterX : innerLeft + 66;

  // Probes: right of the modules, or left of the slurry tank's central lamp.
  const probes = isSlurryOnly
    ? { temperatureX: innerLeft + 102, phX: innerLeft + 122 }
    : { temperatureX: innerRight - 30, phX: innerRight - 13 };

  // Lid fill nozzle: reaction zone beside the baffle, or right of the slurry
  // lamp. Same riser, elbow and flowmeter as the bioreactor fill inlet.
  const fillPipeOd = pipeSizeDrawOd(
    piping.standard,
    piping.inletSize,
    FILL_PIPE_OD
  );
  const fillCenterX = isSlurryOnly ? chamberCenterX + 55 : baffleX - 23;
  const fill = buildLidFillInlet({
    centerX: fillCenterX,
    lidY: lidOuterY(fillCenterX),
    tipY: lidInnerY(fillCenterX) + 2,
    elbowY: chamberTop - FILL_RISER_ABOVE_LID,
    direction: piping.inlet,
    pipeOd: fillPipeOd,
    columnHeight: innerHeight,
  });

  // Dose valve beside the fill nozzle, exactly as on the bioreactor lid.
  const doseX = doseTipXBesideFill(fillCenterX, fillPipeOd);
  const doseValve = buildLidDoseValve({
    tipX: doseX,
    lidY: lidOuterY(doseX),
    tipAbsY: lidInnerY(doseX) + 8,
    dripTravel: innerHeight * 0.95,
  });

  // Bottom drain under the tank center.
  const drain = buildBottomOutflow({
    centerX: chamberCenterX,
    vesselBottom: chamberBottom,
    direction: piping.outlet,
    pipeOd: pipeSizeDrawOd(piping.standard, piping.outletSize, OUTFLOW_PIPE_OD),
    columnHeight: innerHeight,
  });

  // Permeate: up from the header manifold, through the lid, right to its port.
  const permeateOd = pipeSizeDrawOd(
    piping.standard,
    piping.permeateSize,
    FILL_PIPE_OD
  );
  const permeateX = centersX[Math.floor(centersX.length / 2)] ?? memLeft + 80;
  const permeateFromY = headerY - 10;
  const permeateElbowY = chamberTop - 64;
  const permeatePortX = PMR_CARD_WIDTH - 56;
  const permeatePad = Math.max(20, Math.ceil(permeateOd / 2 + 10));
  const permeateSvgLeft = permeateX - permeatePad;
  const permeateSvgTop = permeateElbowY - permeatePad;
  const permeateRise = permeateFromY - permeateElbowY;
  const permeateRun = permeatePortX - permeateX;
  const permeateLocal = (x: number, y: number) => ({
    x: x - permeateSvgLeft,
    y: y - permeateSvgTop,
  });
  const permeateMeterX = permeateX + permeateRun * 0.38;
  const permeate: VesselPipeRun = {
    pipeOd: permeateOd,
    pipePathLength: permeateRise + permeateRun,
    svgLeft: permeateSvgLeft,
    svgTop: permeateSvgTop,
    svgWidth: permeateRun + permeatePad * 2,
    svgHeight: permeateRise + permeatePad * 2,
    points: [
      permeateLocal(permeateX, permeateFromY),
      permeateLocal(permeateX, permeateElbowY),
      permeateLocal(permeatePortX, permeateElbowY),
    ],
    joint: permeateLocal(permeateX, chamberTop),
    meter: {
      ...permeateLocal(permeateMeterX, permeateElbowY),
      rotate: 0,
      distance: permeateRise + (permeateMeterX - permeateX),
    },
  };
  const tmpGauge = permeateLocal(
    permeateX + permeateRun * 0.76,
    permeateElbowY
  );

  // Thermal jacket U around the shell, ports out on both sides (bioreactor
  // geometry). The entry sits below the external UV bar on the left wall and
  // above the start of the bottom corner arcs.
  const vessel = {
    left: chamberLeft,
    right: chamberRight,
    top: chamberTop,
    bottom: chamberBottom,
    radius,
  };
  const jacketPipeY = chamberTop + (isSlurryOnly ? 242 : 265);
  const jacketPadX = 130;
  const jacketSvgLeft = chamberLeft - jacketPadX;
  const jacketSvgTop = chamberTop - 20;
  const jacketSvgW = chamberWidth + jacketPadX * 2 + 40;
  const jacketSvgH = chamberHeight + 190;
  const jacketPathEndX = chamberRight + jacketPadX - 20;
  const uvArrayTop = chamberTop + 64;

  // Air: in from the left above the lid, down the reaction-zone wall, then
  // along the floor into the sparger under the modules (bioreactor riser).
  const spargerLeft = isSlurryOnly ? chamberCenterX - 84 : memLeft - 2;
  const spargerWidth = isSlurryOnly ? 168 : memRight - memLeft + 4;
  const spargerY = innerBottom - (isSlurryOnly ? 36 : 29);
  const dropX = isSlurryOnly ? innerLeft + 70 : innerLeft + 18;
  const aeratorSvgLeft = jacketSvgLeft;
  const aeratorSvgTop = chamberTop - 48;
  const aeratorSvgW = spargerLeft + spargerWidth + 24 - aeratorSvgLeft;
  const aeratorSvgH = spargerY + 24 - aeratorSvgTop;
  const spawnBottomPctAtFull = ((innerBottom - spargerY) / innerHeight) * 100;
  // Bubble canvas overhangs the water clip by 20 px on each side.
  const bubblePct = (x: number) =>
    ((x - (innerLeft - 20)) / (innerWidth + 40)) * 100;

  return {
    cardWidth: PMR_CARD_WIDTH,
    cardHeight: PMR_CARD_HEIGHT,
    chamber: {
      left: chamberLeft,
      top: chamberTop,
      width: chamberWidth,
      height: chamberHeight,
      border,
      radius,
    },
    inner: {
      left: innerLeft,
      top: innerTop,
      width: innerWidth,
      height: innerHeight,
      radius: innerRadius,
    },
    uvZone: {
      cx: uvCx,
      top: innerTop + 6,
      height: innerHeight - 92,
    },
    uvArray: {
      left: chamberLeft - 20,
      top: uvArrayTop,
      height: jacketPipeY - 56 - uvArrayTop,
    },
    baffle: {
      x: baffleX,
      top: baffleTop,
      height: baffleHeight,
      width: baffleWidth,
    },
    membraneZone: {
      left: memLeft,
      right: memRight,
      top: memTop,
      height: moduleHeight,
      headerY,
      moduleCount,
      moduleWidth,
      moduleHeight,
      centersX,
    },
    probes: { ...probes, top: chamberTop - 16 },
    bubbles: {
      spawnLeftRange: [
        bubblePct(spargerLeft + 8),
        bubblePct(spargerLeft + spargerWidth - 8),
      ],
    },
    fillInlet: fill.fillInlet,
    outflow: drain.outflow,
    permeate,
    tmpGauge,
    dose: doseValve.dose,
    aerator: {
      spargerWidth,
      spargerY,
      spargerLeft,
      dropX,
      pipeEndX: spargerLeft + 10,
      topRunY: aeratorSvgTop + 14,
      viewBox: `${aeratorSvgLeft} ${aeratorSvgTop} ${aeratorSvgW} ${aeratorSvgH}`,
      svgLeft: aeratorSvgLeft,
      svgTop: aeratorSvgTop,
      svgWidth: aeratorSvgW,
      svgHeight: aeratorSvgH,
      spawnBottomPctAtFull,
      minFillPercent: Math.ceil(spawnBottomPctAtFull),
    },
    vessel,
    jacketThick: JACKET_THICK,
    jacketPipeY,
    jacketSvg: {
      left: jacketSvgLeft,
      top: jacketSvgTop,
      width: jacketSvgW,
      height: jacketSvgH,
      viewBox: `${jacketSvgLeft} ${jacketSvgTop} ${jacketSvgW} ${jacketSvgH}`,
      gradX0: jacketSvgLeft,
      gradX1: jacketPathEndX + 20,
      pathEndX: jacketPathEndX,
    },
    ports: {
      inlet: fill.port,
      outlet: drain.port,
      permeate: {
        x: permeatePortX,
        y: permeateElbowY,
        side: "right",
        pipeOd: permeateOd,
      },
      air: {
        x: aeratorSvgLeft + 10,
        y: aeratorSvgTop + 14,
        side: "left",
        pipeOd: AIR_PIPE_OD,
      },
      dose: doseValve.port,
      jacket_in: {
        x: jacketSvgLeft + 20,
        y: jacketPipeY,
        side: "left",
        pipeOd: THERMAL_PIPE_OD,
      },
      jacket_out: {
        x: jacketPathEndX,
        y: jacketPipeY,
        side: "right",
        pipeOd: THERMAL_PIPE_OD,
      },
    },
  };
}
