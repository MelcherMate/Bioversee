import type {
  BioreactorPiping,
  PipeDirection,
} from "../../lib/bioreactorGeometry";
import type { MembraneArchitecture } from "../../lib/membraneReactorConfig";
import {
  FILL_PIPE_OD,
  OUTFLOW_PIPE_OD,
  type PipePort,
} from "../Canvas/bioreactorLayout";
import {
  AIR_PIPE_OD,
  DOSE_PIPE_OD,
  THERMAL_PIPE_OD,
} from "../../lib/pipeMedia";
import { pipeSizeDrawOd } from "../../lib/pipeStandards";

export const PMR_CARD_WIDTH = 800;
export const PMR_CARD_HEIGHT = 720;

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
  diffuser: {
    left: number;
    width: number;
    bottom: number;
    height: number;
  };
  inletPath: string;
  outletPath: string;
  permeatePath: string;
  airPath: string;
  dosePath: string;
  jacketLeftPath: string;
  jacketRightPath: string;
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

function buildInletElbow(
  inletX: number,
  chamberTop: number,
  dir: PipeDirection,
  pipeOd: number
): { path: string; port: PipePort } {
  const elbowY = chamberTop - 56;
  if (dir === "left") {
    const portX = 84;
    return {
      path: `M ${portX} ${elbowY} H ${inletX - 18} Q ${inletX} ${elbowY} ${inletX} ${elbowY + 18} V ${chamberTop + 14}`,
      port: { x: portX, y: elbowY, side: "left", pipeOd },
    };
  }
  if (dir === "right") {
    const portX = PMR_CARD_WIDTH - 84;
    return {
      path: `M ${portX} ${elbowY} H ${inletX + 18} Q ${inletX} ${elbowY} ${inletX} ${elbowY + 18} V ${chamberTop + 14}`,
      port: { x: portX, y: elbowY, side: "right", pipeOd },
    };
  }
  const portY = 24;
  return {
    path: `M ${inletX} ${portY} V ${chamberTop + 14}`,
    port: { x: inletX, y: portY, side: "top", pipeOd },
  };
}

function buildOutletElbow(
  outletX: number,
  chamberBottom: number,
  dir: PipeDirection,
  pipeOd: number
): { path: string; port: PipePort } {
  const dropY = chamberBottom + 56;
  if (dir === "left") {
    const portX = 96;
    return {
      path: `M ${outletX} ${chamberBottom - 6} V ${dropY - 18} Q ${outletX} ${dropY} ${outletX - 18} ${dropY} H ${portX}`,
      port: { x: portX, y: dropY, side: "left", pipeOd },
    };
  }
  if (dir === "right") {
    const portX = PMR_CARD_WIDTH - 96;
    return {
      path: `M ${outletX} ${chamberBottom - 6} V ${dropY - 18} Q ${outletX} ${dropY} ${outletX + 18} ${dropY} H ${portX}`,
      port: { x: portX, y: dropY, side: "right", pipeOd },
    };
  }
  const portY = PMR_CARD_HEIGHT - 28;
  return {
    path: `M ${outletX} ${chamberBottom - 6} V ${portY}`,
    port: { x: portXFallback(outletX), y: portY, side: "bottom", pipeOd },
  };
}

function portXFallback(x: number): number {
  return x;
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
  const innerRight = innerLeft + innerWidth;
  const innerBottom = innerTop + innerHeight;

  const baffleX = innerLeft + 132;
  const baffleWidth = 10;
  const baffleTop = innerTop + 12;
  const baffleHeight = innerHeight - 62;

  const memLeft = baffleX + baffleWidth + 16;
  const memRight = innerRight - 16;
  const moduleCount = 3;
  const moduleWidth = architecture === "submerged_flat_sheet" ? 36 : 44;
  const moduleHeight = 236;
  const memTop = innerTop + 66;
  const headerY = memTop - 16;
  const usableW = memRight - memLeft - moduleWidth;
  const centersX = Array.from({ length: moduleCount }, (_, i) =>
    Math.round(memLeft + moduleWidth / 2 + (usableW / (moduleCount - 1)) * i)
  );

  const uvCx = isSlurryOnly
    ? chamberLeft + chamberWidth / 2
    : innerLeft + 66;

  const inletOd = pipeSizeDrawOd(piping.standard, piping.inletSize, FILL_PIPE_OD);
  const outletOd = pipeSizeDrawOd(piping.standard, piping.outletSize, OUTFLOW_PIPE_OD);
  const permeateOd = pipeSizeDrawOd(
    piping.standard,
    piping.permeateSize,
    FILL_PIPE_OD
  );

  const inletX = isSlurryOnly ? chamberLeft + 106 : innerLeft + 44;
  const outletX = isSlurryOnly ? chamberLeft + chamberWidth / 2 : innerLeft + 88;
  const inlet = buildInletElbow(inletX, chamberTop, piping.inlet, inletOd);
  const outlet = buildOutletElbow(outletX, chamberBottom, piping.outlet, outletOd);

  const permeatePortX = PMR_CARD_WIDTH - 56;
  const permeatePipeY = chamberTop + 58;
  const headerCenterX = centersX[Math.floor(centersX.length / 2)] ?? memLeft + 80;
  const permeatePath = `M ${headerCenterX} ${headerY} V ${permeatePipeY} H ${permeatePortX}`;

  const airY = innerBottom - 36;
  const airPortX = PMR_CARD_WIDTH - 68;
  const airPath = `M ${airPortX} ${airY} H ${isSlurryOnly ? innerRight - 72 : memLeft + 10}`;

  const doseX = isSlurryOnly ? chamberLeft + chamberWidth - 96 : innerLeft + 96;
  const doseTopY = chamberTop - 52;
  const dosePath = `M ${doseX} ${doseTopY} V ${chamberTop + 12}`;

  const jacketY = chamberTop + chamberHeight * 0.56;
  const jacketInX = 96;
  const jacketOutX = PMR_CARD_WIDTH - 96;
  const jacketLeftPath = `M ${jacketInX} ${jacketY} H ${chamberLeft}`;
  const jacketRightPath = `M ${chamberRight} ${jacketY} H ${jacketOutX}`;

  const diffuserLeft = isSlurryOnly ? innerLeft + 64 : baffleX + baffleWidth + 14;
  const diffuserWidth = isSlurryOnly
    ? innerWidth - 128
    : innerRight - diffuserLeft - 14;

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
    diffuser: {
      left: diffuserLeft,
      width: diffuserWidth,
      bottom: 24,
      height: 10,
    },
    inletPath: inlet.path,
    outletPath: outlet.path,
    permeatePath,
    airPath,
    dosePath,
    jacketLeftPath,
    jacketRightPath,
    ports: {
      inlet: inlet.port,
      outlet: outlet.port,
      permeate: {
        x: permeatePortX,
        y: permeatePipeY,
        side: "right",
        pipeOd: permeateOd,
      },
      air: {
        x: airPortX,
        y: airY,
        side: "right",
        pipeOd: AIR_PIPE_OD,
      },
      dose: {
        x: doseX,
        y: doseTopY,
        side: "top",
        pipeOd: DOSE_PIPE_OD,
      },
      jacket_in: {
        x: jacketInX,
        y: jacketY,
        side: "left",
        pipeOd: THERMAL_PIPE_OD,
      },
      jacket_out: {
        x: jacketOutX,
        y: jacketY,
        side: "right",
        pipeOd: THERMAL_PIPE_OD,
      },
    },
  };
}
