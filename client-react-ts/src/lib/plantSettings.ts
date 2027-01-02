import {
  fluidFromPreset,
  type BioreactorConfig,
  type FluidPresetId,
  type VolumeUnit,
} from "./bioreactorGeometry";
import type { MembraneReactorConfig } from "./membraneReactorConfig";
import {
  isPipeStandardId,
  type PipeStandardId,
  type ReducerType,
} from "./pipeStandards";
import { cleanTagToken } from "./plantTags";
import type { ProcessVesselConfig } from "./processVesselConfig";

export type PlantScaleTier = "lab" | "pilot" | "industrial";

export type PlantFluidPresetId = Exclude<FluidPresetId, "custom">;

export type PlantSettings = {
  /** Physical plant scale tier establishing the 1.0x vessel reference volume on the canvas. */
  scale: PlantScaleTier;
  /** Default piping & nozzle standard for vessels and inline reducers in this plant. */
  pipingStandard: PipeStandardId;
  /** Preferred display & input volume unit across new vessels in this plant. */
  volumeUnit: VolumeUnit;
  /** Default liquid media preset applied to newly added process vessels. */
  defaultFluid: PlantFluidPresetId;
  /** Optional ISA-5.1 plant area prefix (e.g. "100" -> "100-BR-101"). */
  areaCode: string;
};

export type ScaleNozzleTriplet = {
  /** Small feed / permeate / dosing nozzle nominal size. */
  small: string;
  /** Intermediate feed / underflow nozzle nominal size. */
  medium: string;
  /** Main drain / effluent / transfer header nominal size. */
  large: string;
};

export type PlantScaleTierMeta = {
  id: PlantScaleTier;
  labelKey: string;
  shortLabelKey: string;
  subtitleKey: string;
  rangeLabel: string;
  /** Canvas 1.0x reference reactor volume in liters (used as baseline anchor for dynamic sizing). */
  referenceVolumeL: number;
  referenceLabel: string;
  recommendedStandard: PipeStandardId;
  recommendedVolumeUnit: VolumeUnit;
  defaultVolumesM3: {
    bioreactor: number;
    membrane_bioreactor: number;
    storage_tank: number;
    clarifier: number;
  };
  nozzleSizes: Record<PipeStandardId, ScaleNozzleTriplet>;
};

export const PLANT_SCALE_TIERS: Record<PlantScaleTier, PlantScaleTierMeta> = {
  lab: {
    id: "lab",
    labelKey: "plantSetup.scale.lab.label",
    shortLabelKey: "plantSetup.scale.lab.short",
    subtitleKey: "plantSetup.scale.lab.subtitle",
    rangeLabel: "1 – 250 L",
    referenceVolumeL: 25,
    referenceLabel: "25 L",
    recommendedStandard: "LAB",
    recommendedVolumeUnit: "L",
    defaultVolumesM3: {
      bioreactor: 0.025,
      membrane_bioreactor: 0.005,
      storage_tank: 0.05,
      clarifier: 0.12,
    },
    nozzleSizes: {
      LAB: { small: "6 mm", medium: "10 mm", large: "16 mm" },
      DIN: { small: "DN10", medium: "DN15", large: "DN20" },
      ASME: { small: '3/8"', medium: '1/2"', large: '3/4"' },
    },
  },
  pilot: {
    id: "pilot",
    labelKey: "plantSetup.scale.pilot.label",
    shortLabelKey: "plantSetup.scale.pilot.short",
    subtitleKey: "plantSetup.scale.pilot.subtitle",
    rangeLabel: "250 – 5,000 L",
    referenceVolumeL: 1000,
    referenceLabel: "1,000 L",
    recommendedStandard: "DIN",
    recommendedVolumeUnit: "L",
    defaultVolumesM3: {
      bioreactor: 1.0,
      membrane_bioreactor: 0.25,
      storage_tank: 1.0,
      clarifier: 2.5,
    },
    nozzleSizes: {
      DIN: { small: "DN15", medium: "DN25", large: "DN50" },
      ASME: { small: '1/2"', medium: '1"', large: '2"' },
      LAB: { small: "10 mm", medium: "16 mm", large: "25 mm" },
    },
  },
  industrial: {
    id: "industrial",
    labelKey: "plantSetup.scale.industrial.label",
    shortLabelKey: "plantSetup.scale.industrial.short",
    subtitleKey: "plantSetup.scale.industrial.subtitle",
    rangeLabel: "5 – 5,000+ m³",
    referenceVolumeL: 25_000,
    referenceLabel: "25 m³",
    recommendedStandard: "DIN",
    recommendedVolumeUnit: "m3",
    defaultVolumesM3: {
      bioreactor: 25,
      membrane_bioreactor: 10,
      storage_tank: 50,
      clarifier: 250,
    },
    nozzleSizes: {
      DIN: { small: "DN50", medium: "DN80", large: "DN125" },
      ASME: { small: '2"', medium: '3"', large: '5"' },
      LAB: { small: "16 mm", medium: "20 mm", large: "25 mm" },
    },
  },
};

export const PLANT_SCALE_TIER_LIST: readonly PlantScaleTierMeta[] = [
  PLANT_SCALE_TIERS.lab,
  PLANT_SCALE_TIERS.pilot,
  PLANT_SCALE_TIERS.industrial,
];

export const PLANT_FLUID_PRESETS: readonly PlantFluidPresetId[] = [
  "water",
  "buffer",
  "culture_broth",
  "viscous",
];

export const DEFAULT_PLANT_SETTINGS: PlantSettings = {
  scale: "pilot",
  pipingStandard: "DIN",
  volumeUnit: "L",
  defaultFluid: "water",
  areaCode: "",
};

export function isPlantScaleTier(value: unknown): value is PlantScaleTier {
  return value === "lab" || value === "pilot" || value === "industrial";
}

export function isPlantFluidPresetId(
  value: unknown,
): value is PlantFluidPresetId {
  return (
    value === "water" ||
    value === "buffer" ||
    value === "culture_broth" ||
    value === "viscous"
  );
}

export function hasExplicitPlantSettings(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const o = raw as Record<string, unknown>;
  return (
    isPlantScaleTier(o.scale) ||
    isPipeStandardId(o.pipingStandard) ||
    o.volumeUnit === "L" ||
    o.volumeUnit === "m3"
  );
}

export function parsePlantSettings(
  raw: unknown,
  fallback: Partial<PlantSettings> = {},
): PlantSettings {
  const base: PlantSettings = { ...DEFAULT_PLANT_SETTINGS, ...fallback };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ...base,
      areaCode: cleanTagToken(base.areaCode, 6),
    };
  }
  const o = raw as Record<string, unknown>;
  const scale: PlantScaleTier = isPlantScaleTier(o.scale) ? o.scale : base.scale;
  const tier = PLANT_SCALE_TIERS[scale];
  const pipingStandard: PipeStandardId = isPipeStandardId(o.pipingStandard)
    ? o.pipingStandard
    : isPlantScaleTier(o.scale)
      ? tier.recommendedStandard
      : base.pipingStandard;
  const volumeUnit: VolumeUnit =
    o.volumeUnit === "L" || o.volumeUnit === "m3"
      ? o.volumeUnit
      : isPlantScaleTier(o.scale)
        ? tier.recommendedVolumeUnit
        : base.volumeUnit;
  const defaultFluid: PlantFluidPresetId = isPlantFluidPresetId(o.defaultFluid)
    ? o.defaultFluid
    : base.defaultFluid;
  const areaCode =
    typeof o.areaCode === "string"
      ? cleanTagToken(o.areaCode, 6)
      : cleanTagToken(base.areaCode, 6);

  return {
    scale,
    pipingStandard,
    volumeUnit,
    defaultFluid,
    areaCode,
  };
}

/** Build recommended plant settings when selecting a scale tier. */
export function settingsForScaleTier(
  scale: PlantScaleTier,
  current?: Partial<PlantSettings>,
): PlantSettings {
  const tier = PLANT_SCALE_TIERS[scale];
  return {
    scale,
    pipingStandard: tier.recommendedStandard,
    volumeUnit: tier.recommendedVolumeUnit,
    defaultFluid: current?.defaultFluid ?? DEFAULT_PLANT_SETTINGS.defaultFluid,
    areaCode: cleanTagToken(current?.areaCode ?? "", 6),
  };
}

/** Infer an appropriate plant scale tier from a list of requested vessel volumes in liters (e.g. Opi builds). */
export function inferPlantSettingsFromVolumesL(
  volumesL: readonly number[],
): PlantSettings {
  const valid = volumesL.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length === 0) return { ...DEFAULT_PLANT_SETTINGS };
  const sorted = [...valid].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  if (median <= 250) {
    return settingsForScaleTier("lab");
  }
  if (median >= 5000) {
    return settingsForScaleTier("industrial");
  }
  return settingsForScaleTier("pilot");
}

export function nozzlesForPlantSettings(
  settings?: PlantSettings | null,
): ScaleNozzleTriplet {
  const resolved = settings ?? DEFAULT_PLANT_SETTINGS;
  return PLANT_SCALE_TIERS[resolved.scale].nozzleSizes[resolved.pipingStandard];
}

export function applyPlantSettingsToBioreactor(
  cfg: BioreactorConfig,
  settings?: PlantSettings | null,
): BioreactorConfig {
  const resolved = settings ?? DEFAULT_PLANT_SETTINGS;
  const tier = PLANT_SCALE_TIERS[resolved.scale];
  const nozzles = nozzlesForPlantSettings(resolved);
  return {
    ...cfg,
    volume_m3: tier.defaultVolumesM3.bioreactor,
    volume_unit: resolved.volumeUnit,
    fluid: fluidFromPreset(resolved.defaultFluid),
    piping: {
      ...cfg.piping,
      standard: resolved.pipingStandard,
      inletSize: nozzles.small,
      outletSize: nozzles.large,
    },
  };
}

export function applyPlantSettingsToMembraneReactor(
  cfg: MembraneReactorConfig,
  settings?: PlantSettings | null,
): MembraneReactorConfig {
  const resolved = settings ?? DEFAULT_PLANT_SETTINGS;
  const tier = PLANT_SCALE_TIERS[resolved.scale];
  const nozzles = nozzlesForPlantSettings(resolved);
  return {
    ...cfg,
    volume_m3: tier.defaultVolumesM3.membrane_bioreactor,
    volume_unit: resolved.volumeUnit,
    fluid: fluidFromPreset(resolved.defaultFluid),
    piping: {
      ...cfg.piping,
      standard: resolved.pipingStandard,
      inletSize: nozzles.small,
      outletSize: nozzles.medium,
      permeateSize: nozzles.small,
    },
  };
}

export function applyPlantSettingsToProcessVessel(
  cfg: ProcessVesselConfig,
  settings?: PlantSettings | null,
): ProcessVesselConfig {
  const resolved = settings ?? DEFAULT_PLANT_SETTINGS;
  const tier = PLANT_SCALE_TIERS[resolved.scale];
  const nozzles = nozzlesForPlantSettings(resolved);
  const volume_m3 =
    cfg.kind === "clarifier"
      ? tier.defaultVolumesM3.clarifier
      : tier.defaultVolumesM3.storage_tank;
  return {
    ...cfg,
    volume_m3,
    volume_unit: resolved.volumeUnit,
    fluid: fluidFromPreset(resolved.defaultFluid),
    piping: {
      ...cfg.piping,
      standard: resolved.pipingStandard,
      inletSize: cfg.kind === "clarifier" ? nozzles.medium : nozzles.small,
      outletSize: nozzles.large,
      ...(cfg.kind === "clarifier" ? { permeateSize: nozzles.large } : {}),
    },
  };
}

export function defaultReducerSpecForPlant(settings?: PlantSettings | null): {
  standard: PipeStandardId;
  largeSize: string;
  smallSize: string;
  reducerType: ReducerType;
} {
  const resolved = settings ?? DEFAULT_PLANT_SETTINGS;
  const nozzles = nozzlesForPlantSettings(resolved);
  return {
    standard: resolved.pipingStandard,
    largeSize: nozzles.large,
    smallSize: nozzles.small,
    reducerType: "concentric",
  };
}

/** Pick a clean sequential plant name ("Plant 1", "Plant 2", ...) that doesn't collide with existing plants. */
export function suggestNextPlantName(
  plants: readonly { name: string }[],
  defaultBaseName: string,
): string {
  const base = defaultBaseName.replace(/\s+\d+$/, "").trim() || "Plant";
  const taken = new Set(plants.map((p) => p.name.trim().toLowerCase()));
  for (let i = 1; i <= plants.length + 20; i++) {
    const candidate = `${base} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} ${plants.length + 1}`;
}
