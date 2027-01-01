/**
 * Plant-pipe media families. Water process lines stay brushed-metal + blue
 * liquid; air matches the vessel sparger supply; dosing is a narrow chem tube.
 */
import type { AccessibleDevice } from "./devices";
import type { PipeFittingKind } from "./pipeFittings";

export type PipeMedia =
  | "water"
  | "permeate"
  | "sludge"
  | "air"
  | "dose_acid"
  | "dose_base"
  | "dose_coagulant"
  | "dose_polymer"
  | "dose_idle"
  | "thermal_hot"
  | "thermal_cold"
  | "thermal_idle";

/** Media family used for connection compatibility (acid/base share dosing). */
export type PipeMediaFamily = "water" | "air" | "dose" | "thermal";

/** Same bore as the vessel aerator supply (`Math.round(PIPE_OD * 0.75)`). */
export const AIR_PIPE_OD = 12;
/** Same bore as the vessel acid/base supply tube (`DOSE_TUBE_OD`). */
export const DOSE_PIPE_OD = 4;
/** Same bore as the vessel thermal jacket run (`PIPE_OD = 16`). */
export const THERMAL_PIPE_OD = 16;

/** Exact inner fluid/air stroke widths from `BioreactorCard.tsx` (pre-scale px). */
export const AIR_FLOW_WIDTH = 7;
export const DOSE_FLOW_WIDTH = 2.5;
export const THERMAL_FLOW_WIDTH = 10;

/**
 * White velocity dashes for the jacket loop — shared by plant pipes, TCU
 * stubs, and the vessel U so the pattern reads as one continuous stream.
 */
export const THERMAL_FLOW_DASH = 28;
export const THERMAL_FLOW_GAP = 72;
export const THERMAL_FLOW_CYCLE = THERMAL_FLOW_DASH + THERMAL_FLOW_GAP;
export const THERMAL_FLOW_CYCLE_SECONDS = 0.7;
export const THERMAL_FLOW_DASH_WIDTH = 2.5;
export const THERMAL_FLOW_DASH_COLOR = "rgba(255, 255, 255, 0.55)";
/** How far vessel liquid / plant tips tuck past the jacket ports (drawing px). */
export const THERMAL_TIP_OVERLAP = 20;

/** Rich earthy brown thickened-sludge palette shared by clarifier underflow, pipes, and drain sinks. */
export const SLUDGE_LIQUID_COLOR = "#7c5a3f";
export const SLUDGE_LIQUID_DEEP = "#573e2b";
export const SLUDGE_CREST_COLOR = "#a88263";
export const SLUDGE_FLOC_DARK_COLOR = "rgba(56, 36, 22, 0.56)";
export const SLUDGE_FLOW_DASH = 14;
export const SLUDGE_FLOW_GAP = 34;
export const SLUDGE_FLOW_CYCLE = SLUDGE_FLOW_DASH + SLUDGE_FLOW_GAP;
export const SLUDGE_FLOW_CYCLE_SECONDS = 0.85;

/**
 * Negative CSS animation-delay so every thermal dash overlay sits on the same
 * wall-clock phase (plant pipes + vessel U + TCU stubs).
 */
export function thermalFlowDashDelayMs(nowMs = performance.now()): number {
  return -(nowMs % (THERMAL_FLOW_CYCLE_SECONDS * 1000));
}

/**
 * Dose slug kinematics — keep plant dose edges / skid stages at the same
 * absolute travel speed (dash cycle 32px / 0.9s).
 */
export const DOSE_FLOW_DASH = 10;
export const DOSE_FLOW_GAP = 22;
export const DOSE_FLOW_CYCLE = DOSE_FLOW_DASH + DOSE_FLOW_GAP;
export const DOSE_FLOW_CYCLE_SECONDS = 0.9;
/** Absolute authoring units / second along a dose path. */
export const DOSE_PIPE_SPEED =
  (DOSE_FLOW_CYCLE / DOSE_FLOW_CYCLE_SECONDS) * 2;
/** Vessel dose path length used to normalize 0→1 plant edge fills. */
export const DOSE_VESSEL_PATH_LENGTH = 300;
export const DOSE_SLUG_NORM_SPEED = DOSE_PIPE_SPEED / DOSE_VESSEL_PATH_LENGTH;

/** Approximate skid path lengths (authoring units) for staged fill/drain. */
export const DOSE_SKID_TUBE_LEN = 110;
export const DOSE_SKID_ROTOR_LEN = Math.PI * 11;
/**
 * Time for bottles→tubes→rotor to fill (or flush) before the plant edge at the
 * ferrule starts moving. No stick-out outlet stage — plant joins the ferrule.
 */
export const DOSE_SKID_LEAD_MS =
  ((DOSE_SKID_TUBE_LEN + DOSE_SKID_ROTOR_LEN) / DOSE_PIPE_SPEED) * 1000;
/** @deprecated Alias — same as DOSE_SKID_LEAD_MS (plant starts at the ferrule). */
export const DOSE_SKID_TO_OUTLET_MS = DOSE_SKID_LEAD_MS;
/**
 * Time for one plant dose edge to fill 0→1 at vessel-matched speed.
 * Lid injection waits skid lead + this before drips start (liquid at the port).
 */
export const DOSE_PLANT_EDGE_MS = (1 / DOSE_SLUG_NORM_SPEED) * 1000;
/**
 * Skid (tubes→rotor) + one plant edge — liquid arrives at the lid nozzle, and
 * on shut-off the plant has finished flushing into it. Nozzle then flushes last.
 */
export const DOSE_VESSEL_ARRIVAL_MS = DOSE_SKID_LEAD_MS + DOSE_PLANT_EDGE_MS;
/** Inlet nipple + neck path length (authoring units) for the lid injection valve. */
export const DOSE_NOZZLE_PATH_LENGTH = 90;
/** Time for the lid nozzle slug to flush out the tip after the plant clears. */
export const DOSE_NOZZLE_FLUSH_MS =
  (DOSE_NOZZLE_PATH_LENGTH / DOSE_PIPE_SPEED) * 1000;
/**
 * Acid↔base swap: idle until skid → plant → lid nozzle have all flushed
 * forward into the vessel (dosing pipe, then plant pipe, then inlet nozzle).
 * Small pad so the nozzle empties a frame before the new reagent arms.
 */
export const DOSE_FULL_SHUTOFF_MS =
  DOSE_VESSEL_ARRIVAL_MS + DOSE_NOZZLE_FLUSH_MS + 120;

export const PIPE_MEDIA_PAINT = {
  water: {
    // Same blue as the vessel's outlet water (APPLE_DEPTH_COLORS.blue), so a
    // drain reads as one liquid from the tank through every plant pipe.
    liquid: "#279ED5",
    liquidDeep: "#1F84B4",
    /** Brushed stainless barrel. */
    barrel: null as string | null,
    wall: null as string | null,
  },
  /** Clean filtered permeate effluent from a membrane module. */
  permeate: {
    liquid: "#38bdf8",
    liquidDeep: "#0284c7",
    barrel: null as string | null,
    wall: null as string | null,
  },
  /** Thickened brown underflow sludge discharged from a clarifier cone. */
  sludge: {
    liquid: SLUDGE_LIQUID_COLOR,
    liquidDeep: SLUDGE_LIQUID_DEEP,
    barrel: null as string | null,
    wall: null as string | null,
  },
  /** Vessel sparger look: stainless barrel, bright white compressed air slug. */
  air: {
    liquid: "#f8fafc",
    liquidDeep: "rgba(186, 230, 253, 0.9)",
    barrel: null as string | null,
    wall: null as string | null,
  },
  /** Vessel dose tube: narrow translucent plastic hose, colored reagent core. */
  dose_acid: {
    liquid: "#e11d48",
    liquidDeep: "#be123c",
    barrel: "#e2e8f0",
    wall: "#94a3b8",
  },
  dose_base: {
    liquid: "#2563eb",
    liquidDeep: "#1e40af",
    barrel: "#e2e8f0",
    wall: "#94a3b8",
  },
  dose_coagulant: {
    liquid: "#d97706",
    liquidDeep: "#b45309",
    barrel: "#e2e8f0",
    wall: "#94a3b8",
  },
  dose_polymer: {
    liquid: "#0ea5e9",
    liquidDeep: "#0284c7",
    barrel: "#e2e8f0",
    wall: "#94a3b8",
  },
  dose_idle: {
    liquid: "#94a3b8",
    liquidDeep: "#64748b",
    barrel: "#e2e8f0",
    wall: "#94a3b8",
  },
  /** Match vessel ThermalJacket warm water (`#e11d48`). */
  thermal_hot: {
    liquid: "#e11d48",
    liquidDeep: "#be123c",
    barrel: null as string | null,
    wall: null as string | null,
  },
  /** Match vessel ThermalJacket cold water (APPLE cyan). */
  thermal_cold: {
    liquid: "#41E0E0",
    liquidDeep: "#2bb8b8",
    barrel: null as string | null,
    wall: null as string | null,
  },
  thermal_idle: {
    liquid: "#94a3b8",
    liquidDeep: "#64748b",
    barrel: null as string | null,
    wall: null as string | null,
  },
} as const;

function isDoseMedia(media: PipeMedia): boolean {
  return (
    media === "dose_acid" ||
    media === "dose_base" ||
    media === "dose_coagulant" ||
    media === "dose_polymer" ||
    media === "dose_idle"
  );
}

export function mediaFamily(media: PipeMedia): PipeMediaFamily {
  if (media === "air") return "air";
  if (isDoseMedia(media)) {
    return "dose";
  }
  if (
    media === "thermal_hot" ||
    media === "thermal_cold" ||
    media === "thermal_idle"
  ) {
    return "thermal";
  }
  return "water";
}

export function mediaOd(media: PipeMedia, fallbackOd: number): number {
  if (media === "air") return AIR_PIPE_OD;
  if (isDoseMedia(media)) {
    return DOSE_PIPE_OD;
  }
  if (
    media === "thermal_hot" ||
    media === "thermal_cold" ||
    media === "thermal_idle"
  ) {
    return THERMAL_PIPE_OD;
  }
  return fallbackOd;
}

/** Paint jacket loop pipes from the linked reactor's heat/cool duty. */
export function mediaFromJacketMode(
  mode: "idle" | "warm" | "cold" | null | undefined
): PipeMedia {
  if (mode === "warm") return "thermal_hot";
  if (mode === "cold") return "thermal_cold";
  return "thermal_idle";
}

/** Paint dose lines from the linked vessel's acid/base/coagulant/polymer duty. */
export function mediaFromDoseMode(
  mode: "idle" | "acid" | "base" | "coagulant" | "polymer" | null | undefined
): PipeMedia {
  if (mode === "acid") return "dose_acid";
  if (mode === "base") return "dose_base";
  if (mode === "coagulant") return "dose_coagulant";
  if (mode === "polymer") return "dose_polymer";
  return "dose_idle";
}

/** Plant air matches the vessel aerator (solid stainless, no dash). */
export function mediaUsesDashedWall(media: PipeMedia): boolean {
  void media;
  return false;
}

/** Vessel dose hose is a plain plastic tube — no dotted outline / tracer. */
export function mediaUsesDottedWall(media: PipeMedia): boolean {
  void media;
  return false;
}

/**
 * Vessel jacket, aerator, and dose runs are pure stroke + barrel without a
 * coaxial specular band down the center; only process water pipes use it.
 */
export function mediaUsesCoreHighlight(media: PipeMedia): boolean {
  return media === "water" || media === "permeate" || media === "sludge";
}

/** Vessel utility runs (jacket, air, dose) have no elbow weld collars. */
export function mediaUsesWeldCollars(media: PipeMedia): boolean {
  return media === "water" || media === "permeate" || media === "sludge";
}

export function mediaBarrelFill(media: PipeMedia, fallback: string): string {
  return PIPE_MEDIA_PAINT[media].barrel ?? fallback;
}

export function mediaWallStroke(media: PipeMedia, fallback: string): string {
  return PIPE_MEDIA_PAINT[media].wall ?? fallback;
}

/** Fixed bore for utility lines so they join the vessel ports seamlessly. */
export function fixedMediaOd(media: PipeMedia): number | null {
  if (media === "air") return AIR_PIPE_OD;
  if (isDoseMedia(media)) {
    return DOSE_PIPE_OD;
  }
  if (
    media === "thermal_hot" ||
    media === "thermal_cold" ||
    media === "thermal_idle"
  ) {
    return THERMAL_PIPE_OD;
  }
  return null;
}

export function mediaFromFittingKind(kind: PipeFittingKind): PipeMedia | null {
  switch (kind) {
    case "air_compressor":
      return "air";
    case "dose_utility":
    case "coagulant_utility":
    case "acid_source":
    case "base_source":
      return "dose_idle";
    case "jacket_utility":
    case "hot_water_source":
    case "cold_water_source":
      return "thermal_idle";
    case "water_source":
    case "water_sink":
    case "pump":
      return "water";
    case "valve":
    default:
      return null;
  }
}

export function mediaFromReactorHandle(
  handleId: string | null | undefined
): PipeMedia | null {
  if (handleId === "air") return "air";
  if (handleId === "dose") return "dose_idle";
  if (handleId === "jacket_in" || handleId === "jacket_out") {
    return "thermal_idle";
  }
  if (handleId === "permeate") return "permeate";
  if (handleId === "inlet" || handleId === "outlet" || handleId === "retentate") {
    return "water";
  }
  return null;
}

function kindFromDeviceConfig(
  config: Record<string, unknown> | null | undefined
): PipeFittingKind | null {
  const kind = config?.kind;
  if (typeof kind !== "string") return null;
  if (kind === "hot_water_source" || kind === "cold_water_source") {
    return "jacket_utility";
  }
  if (kind === "acid_source" || kind === "base_source") {
    return "dose_utility";
  }
  return kind as PipeFittingKind;
}

export function mediaFromEndpoint(
  device: AccessibleDevice | null | undefined,
  handleId: string | null | undefined
): PipeMedia | null {
  if (!device) return null;
  if (device.type === "bioreactor" || device.type === "membrane_bioreactor") {
    return mediaFromReactorHandle(handleId);
  }
  const kind = kindFromDeviceConfig(device.config);
  if (!kind) return null;
  if (kind === "membrane_cell") {
    return handleId === "outlet" || handleId === "permeate"
      ? "permeate"
      : "water";
  }
  if (kind === "storage_tank") {
    if (handleId === "dose") return "dose_idle";
    if (handleId === "jacket_in" || handleId === "jacket_out") return "thermal_idle";
    return "water";
  }
  if (kind === "clarifier") {
    if (handleId === "dose") return "dose_idle";
    if (handleId === "jacket_in" || handleId === "jacket_out") return "thermal_idle";
    if (handleId === "sludge") return "sludge";
    return handleId === "outlet" ? "permeate" : "water";
  }
  if (kind === "sensor") {
    const lineMedia = device.config?.lineMedia;
    if (lineMedia === "air") return "air";
    if (lineMedia === "dose") return "dose_idle";
    if (lineMedia === "thermal") return "thermal_idle";
    if (lineMedia === "sludge") return "sludge";
    if (lineMedia === "permeate") return "permeate";
    return null;
  }
  return mediaFromFittingKind(kind);
}

/**
 * Resolve the pipe media for an edge from its two endpoints.
 * Prefer the more specific utility media when one end is a reactor port.
 */
export function resolvePipeMedia(
  sourceDevice: AccessibleDevice | null | undefined,
  sourceHandle: string | null | undefined,
  targetDevice: AccessibleDevice | null | undefined,
  targetHandle: string | null | undefined
): PipeMedia {
  const a = mediaFromEndpoint(sourceDevice, sourceHandle);
  const b = mediaFromEndpoint(targetDevice, targetHandle);

  if (a && b) {
    if (mediaFamily(a) !== mediaFamily(b)) return "water";
    if (a === "sludge" || b === "sludge") return "sludge";
    if (a === "permeate" || b === "permeate") return "permeate";
    if (mediaFamily(a) === "dose") {
      if (
        a === "dose_acid" ||
        a === "dose_base" ||
        a === "dose_coagulant" ||
        a === "dose_polymer"
      ) {
        return a;
      }
      if (
        b === "dose_acid" ||
        b === "dose_base" ||
        b === "dose_coagulant" ||
        b === "dose_polymer"
      ) {
        return b;
      }
      return a === "dose_idle" ? b : a;
    }
    if (mediaFamily(a) === "thermal") {
      if (a === "thermal_hot" || a === "thermal_cold") return a;
      if (b === "thermal_hot" || b === "thermal_cold") return b;
      return a === "thermal_idle" ? b : a;
    }
    return a;
  }
  return a ?? b ?? "water";
}

export function mediaFamiliesCompatible(a: PipeMedia, b: PipeMedia): boolean {
  return mediaFamily(a) === mediaFamily(b);
}
