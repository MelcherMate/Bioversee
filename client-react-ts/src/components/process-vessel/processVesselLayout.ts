import {
  CLARIFIER_VARIANT_META,
  STORAGE_PORT_MAX,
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
  type BioreactorLayout,
  type LidPort,
  type PipePort,
  type RoundedChamberBox,
  type VesselPipeRun,
} from "../Canvas/bioreactorLayout";

/** A lid (storage tank) or bridge (clarifier) nozzle, with how far its probe reaches down. */
export type ProcessVesselPort = LidPort & { stemLen: number };

/**
 * The dose valve on a storage tank lid: body on the flange, side ferrule to the right.
 */
export const PV_DOSE_FERRULE_START = 6;
export const PV_DOSE_FERRULE_END = 26;
export const PV_DOSE_FERRULE_Y = -10;

export const PV_CARD_WIDTH = 800;
export const PV_CARD_HEIGHT = 768;

/** ~3x larger sedimentation basin authoring canvas for Clarifiers. */
export const CLARIFIER_CARD_WIDTH = 1620;
export const CLARIFIER_CARD_HEIGHT = 1240;

/** Width of the outboard stationary clarified-water & sensor stilling bay on each side. */
export const CLARIFIER_SENSOR_BAY_WIDTH = 240;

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
  lidPorts: ProcessVesselPort[];
  /** Dedicated lid dosing valve mount on a storage tank (independent of its 0–4 sensor slots). */
  storageDosePort?: ProcessVesselPort;
  /** Bridge-end coagulant dosing check-valve & central feedwell flash-mix injection geometry. */
  clarifierDoseHeader?: {
    valveX: number;
    valveY: number;
    ferruleX: number;
    dropX: number;
    spargerY: number;
  };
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

const STORAGE_SENSOR_OFFSETS: Record<number, readonly number[]> = {
  0: [],
  1: [0],
  2: [-24, 24],
  3: [-44, 0, 44],
  4: [-57, -19, 19, 57],
};

function makeLidMount(
  x: number,
  index: number,
  item: PortItemKind | null,
  outerBox: RoundedChamberBox,
  innerBox: RoundedChamberBox,
  flatBridge: boolean,
  chamberTop: number,
  border: number,
  maxFloorY: number,
  preferredStemLen: number
): ProcessVesselPort {
  const lidY = roundedBoxTopY(outerBox, x);
  const { flangeBottomY, flangeTopY, yLow } = lidPortFlangeY(outerBox, x);
  const innerLidY = flatBridge ? chamberTop + border : roundedBoxTopY(innerBox, x);
  const floorY = flatBridge ? maxFloorY : roundedBoxBottomY(innerBox, x);
  const maxSafeLen = Math.max(26, Math.floor(floorY - innerLidY - 28));
  return {
    index,
    item,
    x,
    lidY,
    innerLidY,
    flangeBottomY,
    flangeTopY,
    sleeveMaxOuterY: yLow,
    floorY,
    stemLen: Math.min(maxSafeLen, preferredStemLen),
  };
}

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
  flatBridge,
  coneSplitOffset,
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
  flatBridge: boolean;
  coneSplitOffset: number;
}): ProcessVesselPort[] {
  const outerBox: RoundedChamberBox = flatBridge
    ? {
        left: chamberLeft - 18,
        top: chamberTop - 12,
        width: chamberWidth + 36,
        height: 16,
        radius: 0,
      }
    : {
        left: chamberLeft,
        top: chamberTop,
        width: chamberWidth,
        height: chamberHeight,
        radius,
      };
  const innerBox: RoundedChamberBox = {
    left: chamberLeft + border,
    top: chamberTop + border,
    width: chamberWidth - border * 2,
    height: chamberHeight - border * 2,
    radius: innerRadius,
  };

  // Storage tank: 0–4 purely sensor slots symmetrically spaced across the central apex.
  if (!flatBridge) {
    const n = Math.min(STORAGE_PORT_MAX, Math.max(0, count));
    if (n === 0) return [];
    const offsets = STORAGE_SENSOR_OFFSETS[n] ?? STORAGE_SENSOR_OFFSETS[4]!;
    const preferredLen = Math.round(innerHeight * 0.56);
    return offsets.map((dx, index) => {
      const x = centerX + dx;
      const rawItem = slots[index] ?? null;
      const item = rawItem === "dose" ? null : rawItem;
      return makeLidMount(
        x,
        index,
        item,
        outerBox,
        innerBox,
        false,
        chamberTop,
        border,
        chamberTop + chamberHeight - border,
        preferredLen
      );
    });
  }

  // Clarifier IRL mounting: 4–8 pure sensor nozzles placed strictly inside the
  // Left & Right Outboard Stationary Clarified-Water Bays (outboard of the
  // rotating surface skimmer and outboard of the 60-deg lamella plate banks!).
  const n = Math.min(8, Math.max(4, count));
  const leftCount = Math.ceil(n / 2);
  const rightCount = n - leftCount;
  const bayStart = border + 50;
  const bayPitch = 44;

  const leftXs = Array.from(
    { length: leftCount },
    (_, i) => chamberLeft + bayStart + i * bayPitch
  );
  const rightXs = Array.from(
    { length: rightCount },
    (_, i) =>
      chamberLeft +
      chamberWidth -
      bayStart -
      (rightCount - 1 - i) * bayPitch
  );
  const picked = [...leftXs, ...rightXs];

  // Keep every probe tip safely inside the upper-middle cylindrical clarified zone,
  // well above the cylinder-to-cone transition and rotating bottom rake!
  const safeCylFloorY = chamberTop + coneSplitOffset - 22;
  const preferredClarifierStem = Math.min(
    220,
    Math.round((coneSplitOffset - border) * 0.56)
  );

  return picked.map((x, index) => {
    const rawItem = slots[index] ?? null;
    const item = rawItem === "dose" ? null : rawItem;
    return makeLidMount(
      x,
      index,
      item,
      outerBox,
      innerBox,
      true,
      chamberTop,
      border,
      safeCylFloorY,
      preferredClarifierStem
    );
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
  const runLen = 96;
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
  const cardWidth = isClarifier ? CLARIFIER_CARD_WIDTH : PV_CARD_WIDTH;
  const cardHeight = isClarifier ? CLARIFIER_CARD_HEIGHT : PV_CARD_HEIGHT;

  const stPreset = STORAGE_VARIANT_META[config.storage_variant];
  const clMeta = CLARIFIER_VARIANT_META[config.clarifier_variant];
  const coneSplitOffset = clMeta.coneSplitY;

  const chamberWidth = isClarifier ? clMeta.chamberWidth : 402;
  const chamberHeight = isClarifier ? clMeta.chamberHeight : 504;
  const chamberLeft = Math.round((cardWidth - chamberWidth) / 2);
  const chamberTop = isClarifier ? 188 : 140;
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

  const inletCenterX = isClarifier ? centerX - 58 : centerX - 88;
  // Clarifier feed (and the coagulant lance beside it) discharge just under the
  // water line of a full clarifier, high in the feedwell.
  const clarifierFeedTipY = innerTop + 70;
  const fillBuilt = buildLidFillInlet({
    centerX: inletCenterX,
    lidY: chamberTop,
    tipY: isClarifier ? clarifierFeedTipY : innerTop + 6,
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
    flatBridge: isClarifier,
    coneSplitOffset,
  });

  // Storage tank dedicated dosing valve sits on the right dome shoulder.
  const storageOuterBox: RoundedChamberBox = {
    left: chamberLeft,
    top: chamberTop,
    width: chamberWidth,
    height: chamberHeight,
    radius,
  };
  const storageInnerBox: RoundedChamberBox = {
    left: innerLeft,
    top: innerTop,
    width: innerWidth,
    height: innerHeight,
    radius: innerRadius,
  };
  const storageDosePort: ProcessVesselPort | undefined =
    !isClarifier && config.storage_equipment.dosing
      ? makeLidMount(
          centerX + 96,
          -1,
          "dose",
          storageOuterBox,
          storageInnerBox,
          false,
          chamberTop,
          border,
          chamberBottom - border,
          40
        )
      : undefined;

  // Clarifier coagulant dosing valve on the bridge, right of the drive (mirror of the
  // feed downcomer on the left); its lance drops into the feedwell next to the feed diffuser.
  const clarifierDoseHeader = isClarifier
    ? {
        valveX: centerX + 58,
        valveY: chamberTop - 46,
        ferruleX: centerX + 58 + 24,
        dropX: centerX + 58,
        spargerY: clarifierFeedTipY,
      }
    : undefined;

  const dosePort: PipePort = isClarifier
    ? {
        x: clarifierDoseHeader!.ferruleX,
        y: clarifierDoseHeader!.valveY,
        side: "right",
        pipeOd: DOSE_PIPE_OD,
      }
    : storageDosePort
      ? {
          x: storageDosePort.x + PV_DOSE_FERRULE_END,
          y: storageDosePort.flangeTopY + PV_DOSE_FERRULE_Y,
          side: "right",
          pipeOd: DOSE_PIPE_OD,
        }
      : {
          x: chamberRight - 40,
          y: chamberTop - 30,
          side: "right",
          pipeOd: DOSE_PIPE_OD,
        };

  // Thermal jacket shell & side stubs.
  const jacketMarginTop = isClarifier ? 96 : Math.max(46, Math.round(radius * 0.62));
  const jacketBottom = isClarifier
    ? chamberTop + (coneSplitOffset - 16)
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
      cardWidth,
      cardHeight,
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
      lidPorts,
      storageDosePort,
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
  const launderY = chamberTop + 74;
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
    cardWidth,
    cardHeight,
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
    lidPorts,
    clarifierDoseHeader,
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
