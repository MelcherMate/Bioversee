import {
  CLARIFIER_VARIANT_META,
  STORAGE_VARIANT_META,
  type ClarifierFeedwellStyle,
  type ProcessVesselConfig,
} from "../../lib/processVesselConfig";
import { DOSE_PIPE_OD, THERMAL_PIPE_OD } from "../../lib/pipeMedia";
import { pipeSizeDrawOd } from "../../lib/pipeStandards";
import type { PortItemKind } from "../../lib/reactorPorts";
import {
  buildBottomOutflow,
  buildLidFillInlet,
  FILL_PIPE_OD,
  FILL_RISER_ABOVE_LID,
  JACKET_THICK,
  lidPortFlangeY,
  OUTFLOW_PIPE_OD,
  roundedBoxBottomY,
  roundedBoxTopY,
  STIRRER_SHAFT_ABOVE_LID,
  type BioreactorLayout,
  type LidPort,
  type PipePort,
  type RoundedChamberBox,
  type VesselPipeRun,
} from "../Canvas/bioreactorLayout";

/** A lid (storage tank) or bridge (clarifier) nozzle, with how far its probe reaches down. */
export type ProcessVesselPort = LidPort & { stemLen: number };

/**
 * The dose valve on a nozzle: body on the flange, side ferrule to the right. The plant
 * dose pipe joins the ferrule's open end, `PV_DOSE_FERRULE_END` px right of the nozzle
 * centre and `PV_DOSE_FERRULE_Y` px above the flange top. The card draws the same shape.
 */
export const PV_DOSE_FERRULE_START = 6;
export const PV_DOSE_FERRULE_END = 26;
export const PV_DOSE_FERRULE_Y = -10;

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
  lidPorts: ProcessVesselPort[];
  fillInlet: BioreactorLayout["fillInlet"];
  outflow: BioreactorLayout["outflow"];
  effluentLaunder?: VesselPipeRun;
  /** Part of the shell the jacket wraps (the cylinder; for a clarifier above the cone). */
  vessel: BioreactorLayout["vessel"];
  jacketThick: number;
  jacketPipeY: number;
  /** Box the jacket and its two side stubs take. */
  jacketSvg: { left: number; top: number; width: number; height: number };
  feedwellWidth: number;
  feedwell: {
    topWidth: number;
    bottomWidth: number;
    height: number;
    style: ClarifierFeedwellStyle;
  };
  launderSide: "left" | "right";
  ports: {
    inlet: PipePort;
    outlet: PipePort;
    sludge?: PipePort;
    dose: PipePort;
    jacket_in: PipePort;
    jacket_out: PipePort;
  };
};

function buildBridgeOrLidPorts({
  slots,
  count,
  chamberLeft,
  chamberTop,
  chamberWidth,
  chamberHeight,
  border,
  radius,
  innerRadius,
  innerHeight,
  centerX,
  inletCenterX,
  flatBridge,
}: {
  slots: (PortItemKind | null)[];
  count: number;
  chamberLeft: number;
  chamberTop: number;
  chamberWidth: number;
  chamberHeight: number;
  border: number;
  radius: number;
  innerRadius: number;
  innerHeight: number;
  centerX: number;
  inletCenterX: number;
  flatBridge: boolean;
}): ProcessVesselPort[] {
  const n = Math.min(8, Math.max(4, count));
  const margin = flatBridge ? 42 : 58;
  const x0 = chamberLeft + margin;
  const x1 = chamberLeft + chamberWidth - margin;
  // The storage tank's domed lid, or the clarifier's flat walkway bridge deck.
  const outerBox: RoundedChamberBox = flatBridge
    ? { left: chamberLeft - 14, top: chamberTop - 10, width: chamberWidth + 28, height: 14, radius: 0 }
    : { left: chamberLeft, top: chamberTop, width: chamberWidth, height: chamberHeight, radius };
  const innerBox: RoundedChamberBox = {
    left: chamberLeft + border,
    top: chamberTop + border,
    width: chamberWidth - border * 2,
    height: chamberHeight - border * 2,
    radius: innerRadius,
  };
  const candidates: number[] = [];
  for (let i = 0; i < n + 4; i++) {
    const t = (i + 0.5) / (n + 4);
    const x = Math.round(x0 + t * (x1 - x0));
    // Clear of the drive and the feed riser, with room for a dose valve's ferrule,
    // which reaches PV_DOSE_FERRULE_END px to the right of its nozzle.
    if (x > centerX - 26 - PV_DOSE_FERRULE_END && x < centerX + 30) continue;
    if (x > inletCenterX - 26 - PV_DOSE_FERRULE_END && x < inletCenterX + 30) continue;
    candidates.push(x);
  }
  while (candidates.length < n) {
    candidates.push(Math.round(x0 + (candidates.length / Math.max(1, n - 1)) * (x1 - x0)));
  }
  const picked = Array.from({ length: n }, (_, idx) => {
    const srcIdx = Math.min(
      candidates.length - 1,
      Math.round((idx / Math.max(1, n - 1)) * (candidates.length - 1))
    );
    return candidates[srcIdx]!;
  });

  return picked.map((x, index) => {
    const lidY = roundedBoxTopY(outerBox, x);
    const { flangeBottomY, flangeTopY, yLow } = lidPortFlangeY(outerBox, x);
    return {
      index,
      item: slots[index] ?? null,
      x,
      lidY,
      innerLidY: flatBridge ? chamberTop + border : roundedBoxTopY(innerBox, x),
      flangeBottomY,
      flangeTopY,
      sleeveMaxOuterY: yLow,
      floorY: roundedBoxBottomY(innerBox, x),
      stemLen: Math.round(innerHeight * 0.56),
    };
  });
}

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
  const stPreset = STORAGE_VARIANT_META[config.storage_variant];
  const clMeta = CLARIFIER_VARIANT_META[config.clarifier_variant];
  const coneSplitOffset = clMeta.coneSplitY;

  const chamberWidth = isClarifier ? clMeta.chamberWidth : 402;
  const chamberHeight = isClarifier ? clMeta.chamberHeight : 504;
  const chamberLeft = Math.round((PV_CARD_WIDTH - chamberWidth) / 2);
  const chamberTop = isClarifier ? 158 : 140;
  const chamberRight = chamberLeft + chamberWidth;
  const chamberBottom = chamberTop + chamberHeight;
  const centerX = chamberLeft + Math.round(chamberWidth / 2);

  const radius = isClarifier ? 18 : stPreset.radius;
  const innerRadius = isClarifier ? 10 : stPreset.innerRadius;

  const innerLeft = chamberLeft + border;
  const innerTop = chamberTop + border;
  const innerWidth = chamberWidth - border * 2;
  const innerHeight = chamberHeight - border * 2;

  const inletOd = pipeSizeDrawOd(
    config.piping.standard,
    config.piping.inletSize,
    FILL_PIPE_OD
  );
  const outletOd = pipeSizeDrawOd(
    config.piping.standard,
    config.piping.outletSize,
    OUTFLOW_PIPE_OD
  );
  const permeateOd = pipeSizeDrawOd(
    config.piping.standard,
    config.piping.permeateSize,
    OUTFLOW_PIPE_OD
  );

  const stages: 1 | 2 = config.storage_variant === "harvest_silo" ? 2 : 1;
  const stageWidth = 112;
  const stageHeight = 28;
  const shaftHeight = Math.round(innerHeight * 0.76) + STIRRER_SHAFT_ABOVE_LID;
  const agitatorTop = innerTop - STIRRER_SHAFT_ABOVE_LID;
  const lowerTop = shaftHeight - stageHeight - 16;
  const upperTop = Math.round(shaftHeight * 0.52);

  const inletCenterX = isClarifier ? centerX - 32 : centerX - 66;
  const fillBuilt = buildLidFillInlet({
    centerX: inletCenterX,
    lidY: chamberTop,
    tipY: innerTop + (isClarifier ? 86 : 6),
    elbowY: chamberTop - FILL_RISER_ABOVE_LID,
    direction: config.piping.inlet,
    pipeOd: inletOd,
    columnHeight: innerHeight,
  });

  const lidPorts = buildBridgeOrLidPorts({
    slots: config.ports.slots,
    count: config.ports.count,
    chamberLeft,
    chamberTop,
    chamberWidth,
    chamberHeight,
    border,
    radius,
    innerRadius,
    innerHeight,
    centerX,
    inletCenterX,
    flatBridge: isClarifier,
  });

  // The dose valve sits on the nozzle that holds "dose"; its ferrule is the pipe join.
  const doseSlotPort = lidPorts.find((p) => p.item === "dose");
  const dosePort: PipePort = doseSlotPort
    ? {
        x: doseSlotPort.x + PV_DOSE_FERRULE_END,
        y: doseSlotPort.flangeTopY + PV_DOSE_FERRULE_Y,
        side: "right",
        pipeOd: DOSE_PIPE_OD,
      }
    : { x: chamberRight - 40, y: chamberTop - 30, side: "right", pipeOd: DOSE_PIPE_OD };

  // Thermal jacket shell & side stubs (available on both storage tanks and heated clarifiers).
  const jacketMarginTop = isClarifier ? 60 : Math.max(46, Math.round(radius * 0.62));
  const jacketBottom = isClarifier
    ? chamberTop + (coneSplitOffset - 12)
    : chamberBottom - Math.max(46, Math.round(radius * 0.62));
  const jacketTop = chamberTop + jacketMarginTop;
  const jacketPipeY = Math.round((jacketTop + jacketBottom) / 2);
  const jacketStub = 46;
  const jacketSvgLeft = chamberLeft - JACKET_THICK - jacketStub;
  const jacketSvgRight = chamberRight + JACKET_THICK + jacketStub;

  const vessel: BioreactorLayout["vessel"] = {
    left: chamberLeft,
    top: chamberTop,
    right: chamberRight,
    bottom: isClarifier ? chamberTop + coneSplitOffset : chamberBottom,
    radius: isClarifier ? 18 : radius,
  };
  const jacketSvg: ProcessVesselLayout["jacketSvg"] = {
    left: jacketSvgLeft,
    top: chamberTop - 16,
    width: jacketSvgRight - jacketSvgLeft,
    height: (isClarifier ? coneSplitOffset + 22 : chamberHeight) + 32,
  };
  // Clarifier: supply left, return right. Storage tank: both on the left, supply low and
  // return high, because the sight glass runs down the right side.
  const jacketInPort: PipePort = {
    x: jacketSvgLeft,
    y: isClarifier ? jacketPipeY : jacketBottom - 44,
    side: "left",
    pipeOd: THERMAL_PIPE_OD,
  };
  const jacketOutPort: PipePort = isClarifier
    ? { x: jacketSvgRight, y: jacketPipeY, side: "right", pipeOd: THERMAL_PIPE_OD }
    : { x: jacketSvgLeft, y: jacketTop + 44, side: "left", pipeOd: THERMAL_PIPE_OD };

  if (!isClarifier) {
    const outflowBuilt = buildBottomOutflow({
      centerX,
      vesselBottom: chamberBottom,
      direction: config.piping.outlet,
      pipeOd: outletOd,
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
      lidPorts,
      fillInlet: fillBuilt.fillInlet,
      outflow: outflowBuilt.outflow,
      vessel,
      jacketThick: JACKET_THICK,
      jacketPipeY,
      jacketSvg,
      feedwellWidth: 0,
      feedwell: {
        topWidth: 0,
        bottomWidth: 0,
        height: 0,
        style: "cylindrical_edi",
      },
      launderSide: "right",
      ports: {
        inlet: fillBuilt.port,
        outlet: outflowBuilt.port,
        dose: dosePort,
        jacket_in: jacketInPort,
        jacket_out: jacketOutPort,
      },
    };
  }

  const launderSide: "left" | "right" =
    config.piping.outlet === "left" ? "left" : "right";
  const wallX = launderSide === "left" ? chamberLeft : chamberRight;
  const launderY = chamberTop + 66;
  const effluentBuilt = buildSideEffluentPipe({
    wallX,
    y: launderY,
    direction: launderSide,
    pipeOd: permeateOd,
  });

  const sludgeBuilt = buildBottomOutflow({
    centerX,
    vesselBottom: chamberBottom,
    direction: config.piping.sludge,
    pipeOd: outletOd,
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
      coneSplitY: coneSplitOffset,
      coneApexHalfW: clMeta.coneApexHalfW,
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
    lidPorts,
    fillInlet: fillBuilt.fillInlet,
    outflow: sludgeBuilt.outflow,
    effluentLaunder: effluentBuilt.run,
    vessel,
    jacketThick: JACKET_THICK,
    jacketPipeY,
    jacketSvg,
    feedwellWidth: clMeta.feedwellWidth,
    feedwell: {
      topWidth: clMeta.feedwellWidth,
      bottomWidth: clMeta.feedwellBottomWidth,
      height: clMeta.feedwellHeight,
      style: clMeta.feedwellStyle,
    },
    launderSide,
    ports: {
      inlet: fillBuilt.port,
      outlet: effluentBuilt.port,
      sludge: sludgeBuilt.port,
      dose: dosePort,
      jacket_in: jacketInPort,
      jacket_out: jacketOutPort,
    },
  };
}
