import {
  FILL_PIPE_OD,
  OUTFLOW_PIPE_OD,
} from "../components/Canvas/bioreactorLayout";

/**
 * `fork2` / `fork3`: one stem and two or three branches. A fork has no fixed
 * direction: water arriving on the stem splits into the branches, water
 * arriving on a branch joins into the stem (see lib/pipeNetwork.ts).
 */
export type PipeFittingKind = "cross" | "fork2" | "fork3" | "reducer";

export type PipeBore = "wide" | "thin";

export type PipeFittingRotation = 0 | 90 | 180 | 270;

export type PipeFittingConfig = {
  kind: PipeFittingKind;
  /** Bore for the cross. Forks are wide stem / thin branches; reducer spans both. */
  bore?: PipeBore;
  rotation: PipeFittingRotation;
  /**
   * Fork drawn mirrored top↔bottom before rotation. Only set on forks that
   * were placed as the old "merger" (stem at the bottom, left arm top-left),
   * so their saved pipes keep meeting the same ports.
   */
  flip?: boolean;
};

/** Kinds shown as tiles in the device library. */
export type PipeFittingTileKind = PipeFittingKind;

export type PipeFittingCatalogItem = {
  kind: PipeFittingTileKind;
  /** When false, the tile ignores the Wide/Thin sublist. */
  usesBore: boolean;
  labelKey: string;
  hintKey: string;
  nameKey: string;
};

export const PIPE_FITTING_TILES: PipeFittingCatalogItem[] = [
  {
    kind: "cross",
    usesBore: true,
    labelKey: "piping.cross",
    hintKey: "piping.crossHint",
    nameKey: "piping.nameCross",
  },
  {
    kind: "fork2",
    usesBore: false,
    labelKey: "piping.fork2",
    hintKey: "piping.fork2Hint",
    nameKey: "piping.nameFork2",
  },
  {
    kind: "fork3",
    usesBore: false,
    labelKey: "piping.fork3",
    hintKey: "piping.fork3Hint",
    nameKey: "piping.nameFork3",
  },
  {
    kind: "reducer",
    usesBore: false,
    labelKey: "piping.reducer",
    hintKey: "piping.reducerHint",
    nameKey: "piping.nameReducer",
  },
];

export function isForkKind(kind: PipeFittingKind): kind is "fork2" | "fork3" {
  return kind === "fork2" || kind === "fork3";
}

export function isPipeFittingKind(value: unknown): value is PipeFittingKind {
  return (
    value === "cross" ||
    value === "fork2" ||
    value === "fork3" ||
    value === "reducer"
  );
}

export function defaultPipeFittingConfig(
  kind: PipeFittingTileKind,
  bore: PipeBore
): PipeFittingConfig {
  if (kind === "cross") return { kind, bore, rotation: 0 };
  return { kind, rotation: 0 };
}

export function parsePipeFittingConfig(
  raw: Record<string, unknown> | null | undefined
): PipeFittingConfig {
  const rawKind = raw?.kind;
  // Splitter / merger were one fork in two orientations before forks became
  // direction-free. The merger is the same U mirrored top↔bottom.
  const legacyMerge = rawKind === "wye_merge";
  const kind: PipeFittingKind =
    rawKind === "wye_split" || legacyMerge
      ? "fork2"
      : isPipeFittingKind(rawKind)
        ? rawKind
        : "cross";
  const bore = raw?.bore === "wide" || raw?.bore === "thin" ? raw.bore : "thin";
  const rotationRaw = Number(raw?.rotation);
  const rotation: PipeFittingRotation =
    rotationRaw === 90 || rotationRaw === 180 || rotationRaw === 270
      ? rotationRaw
      : 0;
  const flip = isForkKind(kind) && (legacyMerge || raw?.flip === true);
  return {
    kind,
    ...(kind === "cross" ? { bore } : {}),
    rotation,
    ...(flip ? { flip: true } : {}),
  };
}

/** Device config patch that stores `config` (merged into the saved JSON). */
export function pipeFittingConfigPatch(
  config: PipeFittingConfig
): Record<string, unknown> {
  return {
    kind: config.kind,
    ...(config.kind === "cross" && config.bore ? { bore: config.bore } : {}),
    rotation: config.rotation,
    ...(isForkKind(config.kind) ? { flip: Boolean(config.flip) } : {}),
  };
}

/** Branch handle ids of a fork, left to right before rotation. */
export function forkBranchIds(config: PipeFittingConfig): string[] {
  if (config.kind === "fork2") return ["left", "right"];
  if (config.kind === "fork3") return ["left", "center", "right"];
  return [];
}

/** Every handle of a fitting kind. */
export function fittingPortIds(config: PipeFittingConfig): string[] {
  switch (config.kind) {
    case "cross":
      return ["n", "s", "e", "w"];
    case "reducer":
      return ["wide", "thin"];
    case "fork2":
    case "fork3":
      return ["stem", ...forkBranchIds(config)];
  }
}

export function boreOd(bore: PipeBore | undefined): number {
  return bore === "wide" ? OUTFLOW_PIPE_OD : FILL_PIPE_OD;
}

/** Outside diameter for a fitting handle, drawing px (pre-scale). */
export function fittingHandleOd(
  config: PipeFittingConfig,
  handleId: string | null | undefined
): number {
  if (config.kind === "reducer") {
    if (handleId === "thin") return FILL_PIPE_OD;
    return OUTFLOW_PIPE_OD;
  }
  // Forks: wide stem, thin branches, whichever way the water runs.
  if (isForkKind(config.kind)) {
    return handleId === "stem" ? OUTFLOW_PIPE_OD : FILL_PIPE_OD;
  }
  return boreOd(config.bore);
}

export function nextFittingRotation(
  current: PipeFittingRotation
): PipeFittingRotation {
  return ((current + 90) % 360) as PipeFittingRotation;
}

/** Authoring size of a fitting drawing (matches PipeFittingNode). */
export const FITTING_DRAW_SIZE = 160;
/**
 * Fitting drawing px → canvas units. Matches REACTOR_SCALE / FITTING_SCALE
 * in the blueprint so pipe-flow lengths agree with what is drawn.
 */
export const FITTING_CANVAS_SCALE = 0.3;
const FITTING_CX = FITTING_DRAW_SIZE / 2;
const FITTING_CY = FITTING_DRAW_SIZE / 2;
const FITTING_ARM = FITTING_DRAW_SIZE / 2;

/**
 * Shared fork geometry in authoring coords, unflipped and unrotated: stem
 * enters at the top, a crossbar at `barY` feeds square elbows down to the
 * outer branches; a 1→3 fork's center branch drops straight from the tee.
 */
export function forkGeometry(config: PipeFittingConfig) {
  const leg = FITTING_ARM * (config.kind === "fork3" ? 0.75 : 0.55);
  const barY = FITTING_CY + FITTING_ARM * 0.05;
  const bend = Math.min(
    leg * 0.5,
    (FITTING_CY + FITTING_ARM - barY) * 0.4,
    Math.max(14, OUTFLOW_PIPE_OD * 0.95)
  );
  const branches = forkBranchIds(config).map((id) => ({
    id,
    x:
      id === "left"
        ? FITTING_CX - leg
        : id === "right"
          ? FITTING_CX + leg
          : FITTING_CX,
  }));
  return {
    cx: FITTING_CX,
    stemTopY: FITTING_CY - FITTING_ARM,
    portY: FITTING_CY + FITTING_ARM,
    leg,
    barY,
    bend,
    branches,
  };
}

type FittingPortPoint = { id: string; x: number; y: number };

function rotateFittingPoint(
  x: number,
  y: number,
  rotation: PipeFittingRotation
): { x: number; y: number } {
  const dx = x - FITTING_CX;
  const dy = y - FITTING_CY;
  switch (rotation) {
    case 90:
      return { x: FITTING_CX - dy, y: FITTING_CY + dx };
    case 180:
      return { x: FITTING_CX - dx, y: FITTING_CY - dy };
    case 270:
      return { x: FITTING_CX + dy, y: FITTING_CY - dx };
    default:
      return { x, y };
  }
}

/** Handle seats for a fitting kind in drawing px, flipped but not rotated. */
export function fittingPortSeats(config: PipeFittingConfig): FittingPortPoint[] {
  switch (config.kind) {
    case "cross":
      return [
        { id: "n", x: FITTING_CX, y: FITTING_CY - FITTING_ARM },
        { id: "s", x: FITTING_CX, y: FITTING_CY + FITTING_ARM },
        { id: "e", x: FITTING_CX + FITTING_ARM, y: FITTING_CY },
        { id: "w", x: FITTING_CX - FITTING_ARM, y: FITTING_CY },
      ];
    case "fork2":
    case "fork3": {
      const g = forkGeometry(config);
      const flipY = (y: number) => (config.flip ? 2 * FITTING_CY - y : y);
      return [
        { id: "stem", x: g.cx, y: flipY(g.stemTopY) },
        ...g.branches.map((b) => ({ id: b.id, x: b.x, y: flipY(g.portY) })),
      ];
    }
    case "reducer":
      return [
        { id: "wide", x: FITTING_CX - FITTING_ARM, y: FITTING_CY },
        { id: "thin", x: FITTING_CX + FITTING_ARM, y: FITTING_CY },
      ];
  }
}

/** Handle seat in drawing px after rotation (node-local before FITTING_SCALE). */
export function fittingHandlePoint(
  config: PipeFittingConfig,
  handleId: string
): { x: number; y: number } | null {
  const seat = fittingPortSeats(config).find((p) => p.id === handleId);
  if (!seat) return null;
  return rotateFittingPoint(seat.x, seat.y, config.rotation);
}

/** Unit outward leave-direction from a fitting handle (after rotation). */
export function fittingHandleOutward(
  config: PipeFittingConfig,
  handleId: string
): { dx: number; dy: number } {
  const point = fittingHandlePoint(config, handleId);
  if (!point) return { dx: 0, dy: 1 };
  const dx = point.x - FITTING_CX;
  const dy = point.y - FITTING_CY;
  const len = Math.hypot(dx, dy) || 1;
  return { dx: dx / len, dy: dy / len };
}

/**
 * Length of the water run inside a fork between a port and the tee
 * (drawing px). The outer branches go round a square elbow.
 */
export function forkRunLength(config: PipeFittingConfig, handleId: string): number {
  const g = forkGeometry(config);
  if (handleId === "stem") return g.barY - g.stemTopY;
  const branch = g.branches.find((b) => b.id === handleId);
  if (!branch) return 0;
  if (branch.x === g.cx) return g.portY - g.barY;
  return g.portY - (g.barY + g.bend) + (Math.PI / 2) * g.bend + (g.leg - g.bend);
}

/** Water path length through a fitting from one port to another (drawing px). */
export function fittingPassageLength(
  config: PipeFittingConfig,
  from: string,
  to: string
): number {
  if (isForkKind(config.kind)) {
    return forkRunLength(config, from) + forkRunLength(config, to);
  }
  // Cross axes and the reducer run straight across the drawing.
  return FITTING_DRAW_SIZE;
}

export function isPipeFittingDeviceType(
  type: string
): type is "pipe_fitting" {
  return type === "pipe_fitting";
}

export function fittingDisplayNameKey(config: PipeFittingConfig): string {
  switch (config.kind) {
    case "cross":
      return "piping.nameCross";
    case "fork2":
      return "piping.nameFork2";
    case "fork3":
      return "piping.nameFork3";
    case "reducer":
      return "piping.nameReducer";
  }
}
