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
  STIRRER_SHAFT_ABOVE_LID,
  type BioreactorLayout,
  type PipePort,
  type VesselPipeRun,
} from "../Canvas/bioreactorLayout";

export const PMR_CARD_WIDTH = 800;
export const PMR_CARD_HEIGHT = 768;

/**
 * Membrane bioreactor drawing in card coordinates. Shell wall thickness,
 * corner radii, probes, overhead stirrer drive, inlet/drain/permeate pipes,
 * jacket, air supply and dose valve share the bioreactor's geometry and
 * visual language.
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
    lidY: number;
    sleeveTop: number;
    sleeveHeight: number;
  };
  /** External UV LED module on the left wall, kept above the jacket entry. */
  uvArray: {
    left: number;
    top: number;
    width: number;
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
  /** Overhead stirrer + Rushton impeller geometry (bioreactor `.agitator` vars). */
  agitator: {
    centerX: number;
    left: number;
    top: number;
    width: number;
    height: number;
    shaftHeight: number;
    lidOffsetPx: number;
    stages: 1 | 2;
    stageWidth: number;
    stageHeight: number;
    upperTop: number;
    lowerTop: number;
    cavitationWidth: number;
    lowerFromBottom: number;
    upperFromBottom: number;
  };
  /** Bioreactor-style dark anodized lid probe positions. */
  probes: {
    temperatureX: number;
    phX: number;
    top: number;
    width: number;
    tempHeight: number;
    phHeight: number;
  };
  /** Bubble plume over the sparger (percent of the bubble canvas). */
  bubbles: {
    spawnLeftRange: [number, number];
  };
  fillInlet: BioreactorLayout["fillInlet"];
  outflow: BioreactorLayout["outflow"];
  /** Permeate suction line: header → up through the lid → right to its port. */
  permeate: VesselPipeRun;
  /** Backwash solenoid valve tee on the permeate run, in permeate SVG coords. */
  backwashValve: { x: number; y: number };
  /** TMP transmitter seat on the permeate run, in the permeate SVG's coords. */
  tmpGauge: { x: number; y: number };
  /** Side-wall optical ports (UV irradiance on left, turbidity on right). */
  wallSensors: {
    leftX: number;
    rightX: number;
    y: number;
    wallThickness: number;
  };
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
  // Match Bioreactor wall thickness (20 px) and capsule / slender corner radii.
  const border = 20;
  const chamberWidth = isSlurryOnly ? 402 : 436;
  const chamberLeft = Math.round((PMR_CARD_WIDTH - chamberWidth) / 2);
  const chamberTop = 156;
  const chamberHeight = 464;
  const radius = isSlurryOnly ? 169 : 40;

  const innerLeft = chamberLeft + border;
  const innerTop = chamberTop + border;
  const innerWidth = chamberWidth - border * 2;
  const innerHeight = chamberHeight - border * 2;
  const innerRadius = isSlurryOnly ? 149 : 22;

  const chamberRight = chamberLeft + chamberWidth;
  const chamberBottom = chamberTop + chamberHeight;
  const chamberCenterX = chamberLeft + chamberWidth / 2;
  const innerRight = innerLeft + innerWidth;
  const innerBottom = innerTop + innerHeight;

  const outerBox = {
    left: chamberLeft,
    top: chamberTop,
    width: chamberWidth,
    radius,
  };
  const innerBox = {
    left: innerLeft,
    top: innerTop,
    width: innerWidth,
    radius: innerRadius,
  };
  const lidOuterY = (x: number) => roundedTopY(outerBox, x);
  const lidInnerY = (x: number) => roundedTopY(innerBox, x);

  // UV reaction zone | baffle | membrane zone | lid probes (right wall).
  const baffleX = innerLeft + 150;
  const baffleWidth = 10;
  const baffleTop = innerTop;
  const baffleHeight = innerHeight - 56;

  const memLeft = baffleX + baffleWidth + 16;
  const memRight = innerRight - 50;
  const moduleCount = 3;
  const moduleWidth = architecture === "submerged_flat_sheet" ? 38 : 42;
  const moduleHeight = 250;
  const memTop = innerTop + 76;
  const headerY = memTop - 22;
  const usableW = memRight - memLeft - moduleWidth;
  const centersX = Array.from({ length: moduleCount }, (_, i) =>
    Math.round(memLeft + moduleWidth / 2 + (usableW / (moduleCount - 1)) * i)
  );

  // Immersed UV quartz well sits in the reaction zone, clear of the stirrer.
  const uvCx = isSlurryOnly ? chamberCenterX - 66 : innerLeft + 54;
  const uvLidY = lidOuterY(uvCx);
  const uvSleeveTop = lidInnerY(uvCx);
  const uvSleeveHeight = innerHeight - (isSlurryOnly ? 108 : 84);

  // Overhead electric stirrer: vessel centerline on slurry reactor (dual stage),
  // or reaction-zone mixer on submerged membrane reactors (single stage).
  const stirrerCenterX = isSlurryOnly ? chamberCenterX : innerLeft + 102;
  const stirrerLidY = lidOuterY(stirrerCenterX);
  const stirrerStages: 1 | 2 = isSlurryOnly ? 2 : 1;
  const agitatorWidth = isSlurryOnly ? 110 : 68;
  const stageWidth = isSlurryOnly ? 104 : 62;
  const stageHeight = isSlurryOnly ? 52 : 46;
  const lowerFromBottom = Math.round(
    innerHeight * (isSlurryOnly ? 0.195 : 0.24)
  );
  const upperFromBottom = Math.round(
    innerHeight * (isSlurryOnly ? 0.35 : 0.24)
  );
  const agitatorTop = stirrerLidY - STIRRER_SHAFT_ABOVE_LID;
  const lowerDiscAbsY = innerBottom - lowerFromBottom;
  const upperDiscAbsY = innerBottom - upperFromBottom;
  const lowerTop = lowerDiscAbsY - agitatorTop - stageHeight / 2;
  const upperTop = upperDiscAbsY - agitatorTop - stageHeight / 2;
  const shaftHeight = lowerDiscAbsY - agitatorTop + stageHeight * 0.35;
  const agitatorHeight = Math.max(
    shaftHeight + 40,
    innerBottom - agitatorTop + 20
  );

  // Bioreactor-style lid probes on the right side of the lid.
  const probesX = isSlurryOnly
    ? { temperatureX: chamberCenterX + 124, phX: chamberCenterX + 146 }
    : { temperatureX: innerRight - 36, phX: innerRight - 16 };
  const probeTop = chamberTop - 40;
  const probeWidth = 16;

  // Lid fill nozzle: clear of the overhead stirrer motor housing.
  const fillPipeOd = pipeSizeDrawOd(
    piping.standard,
    piping.inletSize,
    FILL_PIPE_OD
  );
  const fillCenterX = isSlurryOnly ? chamberCenterX + 39 : baffleX - 12;
  const fill = buildLidFillInlet({
    centerX: fillCenterX,
    lidY: lidOuterY(fillCenterX),
    tipY: lidInnerY(fillCenterX) + 2,
    elbowY: chamberTop - FILL_RISER_ABOVE_LID,
    direction: piping.inlet,
    pipeOd: fillPipeOd,
    columnHeight: innerHeight,
  });

  // Dose valve beside the fill nozzle, matching the bioreactor lid.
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
  const permeateFromY = headerY - 8;
  const permeateElbowY = chamberTop - 70;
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
  const permeateMeterX = permeateX + permeateRun * 0.36;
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
  const backwashValve = permeateLocal(
    permeateX + permeateRun * 0.56,
    permeateElbowY
  );
  const tmpGauge = permeateLocal(
    permeateX + permeateRun * 0.76,
    permeateElbowY
  );

  // Thermal jacket U around the shell, ports out on both sides (bioreactor).
  const vessel = {
    left: chamberLeft,
    right: chamberRight,
    top: chamberTop,
    bottom: chamberBottom,
    radius,
  };
  const jacketPipeY = chamberTop + (isSlurryOnly ? 248 : 276);
  const jacketPadX = 130;
  const jacketSvgLeft = chamberLeft - jacketPadX;
  const jacketSvgTop = chamberTop - 20;
  const jacketSvgW = chamberWidth + jacketPadX * 2 + 40;
  const jacketSvgH = chamberHeight + 190;
  const jacketPathEndX = chamberRight + jacketPadX - 20;
  const uvArrayTop = chamberTop + 56;
  const uvArrayWidth = 28;
  const wallSensorY = chamberTop + 200;

  // Air: in from the left above the lid, down the reaction-zone wall, then
  // along the floor into the sparger under the modules (bioreactor riser).
  const spargerLeft = isSlurryOnly ? chamberCenterX - 88 : memLeft - 2;
  const spargerWidth = isSlurryOnly ? 176 : memRight - memLeft + 4;
  const spargerY = innerBottom - (isSlurryOnly ? 40 : 28);
  const dropX = isSlurryOnly ? innerLeft + 54 : innerLeft + 16;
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
      lidY: uvLidY,
      sleeveTop: uvSleeveTop,
      sleeveHeight: uvSleeveHeight,
    },
    uvArray: {
      left: chamberLeft - uvArrayWidth + 2,
      top: uvArrayTop,
      width: uvArrayWidth,
      height: Math.min(112, Math.max(96, jacketPipeY - 58 - uvArrayTop)),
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
    agitator: {
      centerX: stirrerCenterX,
      left: stirrerCenterX - agitatorWidth / 2,
      top: agitatorTop,
      width: agitatorWidth,
      height: agitatorHeight,
      shaftHeight,
      lidOffsetPx: STIRRER_SHAFT_ABOVE_LID,
      stages: stirrerStages,
      stageWidth,
      stageHeight,
      upperTop,
      lowerTop,
      cavitationWidth: stageWidth + 20,
      lowerFromBottom,
      upperFromBottom,
    },
    probes: {
      ...probesX,
      top: probeTop,
      width: probeWidth,
      tempHeight: isSlurryOnly ? 278 : 302,
      phHeight: isSlurryOnly ? 268 : 316,
    },
    bubbles: {
      spawnLeftRange: [
        bubblePct(spargerLeft + 8),
        bubblePct(spargerLeft + spargerWidth - 8),
      ],
    },
    fillInlet: fill.fillInlet,
    outflow: drain.outflow,
    permeate,
    backwashValve,
    tmpGauge,
    wallSensors: {
      leftX: chamberLeft,
      rightX: chamberRight,
      y: wallSensorY,
      wallThickness: border,
    },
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
