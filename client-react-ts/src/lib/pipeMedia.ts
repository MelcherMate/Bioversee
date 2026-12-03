/**
 * Plant-pipe media families. Water process lines stay brushed-metal + blue
 * liquid; air matches the vessel sparger supply; dosing is a narrow chem tube.
 */
import type { AccessibleDevice } from "./devices";
import type { PipeFittingKind } from "./pipeFittings";

export type PipeMedia =
  | "water"
  | "air"
  | "dose_acid"
  | "dose_base"
  | "thermal_hot"
  | "thermal_cold";

/** Media family used for connection compatibility (acid/base share dosing). */
export type PipeMediaFamily = "water" | "air" | "dose" | "thermal";

/** Same bore as the vessel aerator supply (`Math.round(PIPE_OD * 0.75)`). */
export const AIR_PIPE_OD = 12;
/** Same bore as the vessel acid/base supply tube (`DOSE_TUBE_OD`). */
export const DOSE_PIPE_OD = 4;
export const THERMAL_PIPE_OD = 14;

export const PIPE_MEDIA_PAINT = {
  water: {
    liquid: "#2563eb",
    liquidDeep: "#1d4ed8",
    /** Brushed stainless barrel. */
    barrel: null as string | null,
    wall: null as string | null,
  },
  /** Vessel sparger look: stainless barrel, near-white air slug. */
  air: {
    liquid: "#f8fafc",
    liquidDeep: "rgba(255, 255, 255, 0.92)",
    barrel: null as string | null,
    wall: null as string | null,
  },
  /** Vessel dose tube: narrow plastic hose, colored liquid only. */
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
  thermal_hot: {
    liquid: "#ea580c",
    liquidDeep: "#c2410c",
    barrel: null as string | null,
    wall: null as string | null,
  },
  thermal_cold: {
    liquid: "#0ea5e9",
    liquidDeep: "#0284c7",
    barrel: null as string | null,
    wall: null as string | null,
  },
} as const;

export function mediaFamily(media: PipeMedia): PipeMediaFamily {
  if (media === "air") return "air";
  if (media === "dose_acid" || media === "dose_base") return "dose";
  if (media === "thermal_hot" || media === "thermal_cold") return "thermal";
  return "water";
}

export function mediaOd(media: PipeMedia, fallbackOd: number): number {
  if (media === "air") return AIR_PIPE_OD;
  if (media === "dose_acid" || media === "dose_base") return DOSE_PIPE_OD;
  if (media === "thermal_hot" || media === "thermal_cold") {
    return THERMAL_PIPE_OD;
  }
  return fallbackOd;
}

/** Plant air matches the vessel aerator (solid stainless, no dash). */
export function mediaUsesDashedWall(_media: PipeMedia): boolean {
  return false;
}

/** Vessel dose hose is a plain plastic tube — no dotted outline / tracer. */
export function mediaUsesDottedWall(_media: PipeMedia): boolean {
  return false;
}

/**
 * Vessel aerator / dose tubes are stroke + barrel only — no coaxial
 * specular band down the center.
 */
export function mediaUsesCoreHighlight(media: PipeMedia): boolean {
  return media !== "air" && media !== "dose_acid" && media !== "dose_base";
}

/** Vessel utility runs have no elbow weld collars. */
export function mediaUsesWeldCollars(media: PipeMedia): boolean {
  return media !== "air" && media !== "dose_acid" && media !== "dose_base";
}

export function mediaBarrelFill(media: PipeMedia, fallback: string): string {
  return PIPE_MEDIA_PAINT[media].barrel ?? fallback;
}

export function mediaWallStroke(media: PipeMedia, fallback: string): string {
  return PIPE_MEDIA_PAINT[media].wall ?? fallback;
}

/** Fixed bore for air / dose (ignores endpoint Wide/Thin). */
export function fixedMediaOd(media: PipeMedia): number | null {
  if (media === "air") return AIR_PIPE_OD;
  if (media === "dose_acid" || media === "dose_base") return DOSE_PIPE_OD;
  return null;
}

export function mediaFromFittingKind(kind: PipeFittingKind): PipeMedia | null {
  switch (kind) {
    case "air_compressor":
      return "air";
    case "acid_source":
      return "dose_acid";
    case "base_source":
      return "dose_base";
    case "hot_water_source":
      return "thermal_hot";
    case "cold_water_source":
      return "thermal_cold";
    case "water_source":
    case "water_sink":
    case "valve":
    case "pump":
      return "water";
    default:
      return null;
  }
}

export function mediaFromReactorHandle(
  handleId: string | null | undefined
): PipeMedia | null {
  if (handleId === "air") return "air";
  if (handleId === "dose") return "dose_acid";
  if (handleId === "jacket_in" || handleId === "jacket_out") {
    return "thermal_hot";
  }
  if (handleId === "inlet" || handleId === "outlet") return "water";
  return null;
}

function kindFromDeviceConfig(
  config: Record<string, unknown> | null | undefined
): PipeFittingKind | null {
  const kind = config?.kind;
  if (typeof kind !== "string") return null;
  return kind as PipeFittingKind;
}

export function mediaFromEndpoint(
  device: AccessibleDevice | null | undefined,
  handleId: string | null | undefined
): PipeMedia | null {
  if (!device) return null;
  if (device.type === "bioreactor") {
    return mediaFromReactorHandle(handleId);
  }
  const kind = kindFromDeviceConfig(device.config);
  if (!kind) return null;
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
    if (mediaFamily(a) === "dose") {
      if (a === "dose_acid" || a === "dose_base") return a;
      if (b === "dose_acid" || b === "dose_base") return b;
    }
    if (mediaFamily(a) === "thermal") {
      if (a === "thermal_hot" || a === "thermal_cold") return a;
      if (b === "thermal_hot" || b === "thermal_cold") return b;
    }
    return a;
  }
  return a ?? b ?? "water";
}

export function mediaFamiliesCompatible(a: PipeMedia, b: PipeMedia): boolean {
  return mediaFamily(a) === mediaFamily(b);
}
