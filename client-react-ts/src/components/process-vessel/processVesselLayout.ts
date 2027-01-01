import {
  CLARIFIER_VARIANT_META,
  STORAGE_VARIANT_META,
  type ProcessVesselConfig,
} from "../../lib/processVesselConfig";
import {
  buildBottomOutflow,
  buildLidFillInlet,
  FILL_PIPE_OD,
  FILL_RISER_ABOVE_LID,
  OUTFLOW_PIPE_OD,
  STIRRER_SHAFT_ABOVE_LID,
  type BioreactorLayout,
  type PipePort,
  type VesselPipeRun,
} from "../Canvas/bioreactorLayout";

export const PV_CARD_WIDTH = 800;
export const PV_CARD_HEIGHT = 768;

export type ProcessVesselLayout = {
  cardWidth: number;
  cardHeight: number;
  chamber: {
    left: number;
    top: number;
    width: number;
    height: number;
    border: number;
    radius: number;
    coneSplitY?: number;
    coneApexHalfW?: number;
  };
  inner: {
    left: number;
    top: number;
    width: number;
    height: number;
    radius: number;
  };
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
  fillInlet: BioreactorLayout["fillInlet"];
  outflow: BioreactorLayout["outflow"];
  /** Clarifier side clarified-effluent launder discharge pipe. */
  effluentLaunder?: VesselPipeRun;
  hasLamella: boolean;
  ports: {
    inlet: PipePort;
    outlet: PipePort;
    sludge?: PipePort;
  };
};

function buildSideEffluentPipe({
  wallX,
  y,
  direction,
  pipeOd,
}: {
  wallX: number;
  y: number;
  direction: "left" | "right";
  pipeOd: number;
}): { run: VesselPipeRun; port: PipePort } {
  const sign = direction === "left" ? -1 : 1;
  const runLen = 88;
  const pad = Math.max(24, Math.ceil(pipeOd / 2 + 12));
  const endX = wallX + sign * runLen;
  const svgLeft = Math.min(wallX, endX) - pad;
  const svgTop = y - pad;
  const svgWidth = runLen + pad * 2;
  const svgHeight = pad * 2;
  const x0 = wallX - svgLeft;
  const x1 = endX - svgLeft;
  const localY = pad;
  return {
    run: {
      svgLeft,
      svgTop,
      svgWidth,
      svgHeight,
      pipeOd,
      points: [
        { x: x0, y: localY },
        { x: x1, y: localY },
      ],
      pipePathLength: runLen,
      joint: { x: x0, y: localY },
      meter: {
        x: Math.round((x0 + x1) / 2),
        y: localY,
        rotate: 0,
        distance: runLen * 0.5,
      },
    },
    port: {
      x: endX,
      y,
      side: direction,
      pipeOd,
    },
  };
}

export function layoutProcessVessel(
  config: ProcessVesselConfig
): ProcessVesselLayout {
  const border = 20;
  const isClarifier = config.kind === "clarifier";
  const chamberWidth = isClarifier ? 444 : 402;
  const chamberHeight = isClarifier ? 472 : 504;
  const chamberLeft = Math.round((PV_CARD_WIDTH - chamberWidth) / 2);
  const chamberTop = isClarifier ? 158 : 140;
  const chamberBottom = chamberTop + chamberHeight;
  const centerX = chamberLeft + Math.round(chamberWidth / 2);

  const stPreset = STORAGE_VARIANT_META[config.storage_variant];
  const radius = isClarifier ? 18 : stPreset.radius;
  const innerRadius = isClarifier ? 10 : stPreset.innerRadius;

  const innerLeft = chamberLeft + border;
  const innerTop = chamberTop + border;
  const innerWidth = chamberWidth - border * 2;
  const innerHeight = chamberHeight - border * 2;

  const stages: 1 | 2 = config.storage_variant === "harvest_silo" ? 2 : 1;
  const stageWidth = 112;
  const stageHeight = 28;
  const shaftHeight = Math.round(innerHeight * 0.76) + STIRRER_SHAFT_ABOVE_LID;
  const agitatorTop = innerTop - STIRRER_SHAFT_ABOVE_LID;
  const lowerTop = shaftHeight - stageHeight - 16;
  const upperTop = Math.round(shaftHeight * 0.52);

  const inletCenterX = isClarifier ? centerX - 46 : centerX - 66;
  const fillBuilt = buildLidFillInlet({
    centerX: inletCenterX,
    lidY: chamberTop,
    tipY: innerTop + (isClarifier ? 108 : 6),
    elbowY: chamberTop - FILL_RISER_ABOVE_LID,
    direction: config.piping.inlet,
    pipeOd: FILL_PIPE_OD,
    columnHeight: innerHeight,
  });

  if (!isClarifier) {
    const outflowBuilt = buildBottomOutflow({
      centerX,
      vesselBottom: chamberBottom,
      direction: config.piping.outlet,
      pipeOd: OUTFLOW_PIPE_OD,
      columnHeight: innerHeight,
    });

    return {
      cardWidth: PV_CARD_WIDTH,
      cardHeight: PV_CARD_HEIGHT,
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
      agitator: {
        centerX,
        left: centerX - Math.round(stageWidth / 2),
        top: agitatorTop,
        width: stageWidth,
        height: shaftHeight,
        shaftHeight,
        lidOffsetPx: STIRRER_SHAFT_ABOVE_LID + border,
        stages,
        stageWidth,
        stageHeight,
        upperTop,
        lowerTop,
        cavitationWidth: stageWidth + 32,
        lowerFromBottom: innerHeight - (lowerTop - STIRRER_SHAFT_ABOVE_LID),
        upperFromBottom: innerHeight - (upperTop - STIRRER_SHAFT_ABOVE_LID),
      },
      fillInlet: fillBuilt.fillInlet,
      outflow: outflowBuilt.outflow,
      hasLamella: false,
      ports: {
        inlet: fillBuilt.port,
        outlet: outflowBuilt.port,
      },
    };
  }

  // Clarifier: upper cylindrical zone + 60° conical bottom hopper.
  // `outlet` leaves horizontally from the clarified overflow launder near the top;
  // `sludge` leaves from the bottom cone apex via `buildBottomOutflow`.
  const launderSide: "left" | "right" =
    config.piping.outlet === "left" ? "left" : "right";
  const wallX =
    launderSide === "left" ? chamberLeft : chamberLeft + chamberWidth;
  const launderY = chamberTop + 66;
  const effluentBuilt = buildSideEffluentPipe({
    wallX,
    y: launderY,
    direction: launderSide,
    pipeOd: OUTFLOW_PIPE_OD,
  });

  const sludgeBuilt = buildBottomOutflow({
    centerX,
    vesselBottom: chamberBottom,
    direction: config.piping.sludge,
    pipeOd: FILL_PIPE_OD,
    columnHeight: innerHeight,
  });

  return {
    cardWidth: PV_CARD_WIDTH,
    cardHeight: PV_CARD_HEIGHT,
    chamber: {
      left: chamberLeft,
      top: chamberTop,
      width: chamberWidth,
      height: chamberHeight,
      border,
      radius,
      coneSplitY: 238,
      coneApexHalfW: 44,
    },
    inner: {
      left: innerLeft,
      top: innerTop,
      width: innerWidth,
      height: innerHeight,
      radius: innerRadius,
    },
    agitator: {
      centerX,
      left: centerX - Math.round(stageWidth / 2),
      top: agitatorTop,
      width: stageWidth,
      height: shaftHeight,
      shaftHeight,
      lidOffsetPx: STIRRER_SHAFT_ABOVE_LID + border,
      stages: 1,
      stageWidth,
      stageHeight,
      upperTop,
      lowerTop,
      cavitationWidth: stageWidth + 32,
      lowerFromBottom: 80,
      upperFromBottom: 160,
    },
    fillInlet: fillBuilt.fillInlet,
    outflow: sludgeBuilt.outflow,
    effluentLaunder: effluentBuilt.run,
    hasLamella: CLARIFIER_VARIANT_META[config.clarifier_variant].hasLamella,
    ports: {
      inlet: fillBuilt.port,
      outlet: effluentBuilt.port,
      sludge: sludgeBuilt.port,
    },
  };
}
