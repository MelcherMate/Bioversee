import {
  defaultFluid,
  isPipeDirection,
  parseBioreactorFluid,
  type BioreactorFluid,
  type PipeDirection,
  type VolumeUnit,
} from "./bioreactorGeometry";

export type ProcessVesselKind = "storage_tank" | "clarifier";

export type StorageTankVariant = "buffer_capsule" | "harvest_silo";
export type ClarifierVariant = "circular_clarifier" | "lamella_clarifier";

export type StorageTankEquipment = {
  agitator: boolean;
  cip_spray: boolean;
  sight_glass: boolean;
  sensor_level: boolean;
  sensor_temperature: boolean;
};

export type ClarifierEquipment = {
  scraper_drive: boolean;
  surface_skimmer: boolean;
  sludge_blowdown: boolean;
  sensor_turbidity: boolean;
  sensor_sludge_blanket: boolean;
};

export type ProcessVesselPiping = {
  inlet: PipeDirection;
  outlet: PipeDirection;
  /** Clarifier bottom cone underflow direction. */
  sludge: PipeDirection;
};

export type ProcessVesselConfig = {
  kind: ProcessVesselKind;
  storage_variant: StorageTankVariant;
  clarifier_variant: ClarifierVariant;
  volume_m3: number | null;
  volume_unit: VolumeUnit;
  fluid: BioreactorFluid;
  storage_equipment: StorageTankEquipment;
  clarifier_equipment: ClarifierEquipment;
  piping: ProcessVesselPiping;
  open: boolean;
};

export const STORAGE_TANK_VARIANTS: readonly StorageTankVariant[] = [
  "buffer_capsule",
  "harvest_silo",
];

export const CLARIFIER_VARIANTS: readonly ClarifierVariant[] = [
  "circular_clarifier",
  "lamella_clarifier",
];

export const STORAGE_VARIANT_META: Record<
  StorageTankVariant,
  { labelKey: string; hintKey: string; radius: number; innerRadius: number }
> = {
  buffer_capsule: {
    labelKey: "processVessel.bufferCapsule",
    hintKey: "processVessel.bufferCapsuleHint",
    radius: 158,
    innerRadius: 138,
  },
  harvest_silo: {
    labelKey: "processVessel.harvestSilo",
    hintKey: "processVessel.harvestSiloHint",
    radius: 38,
    innerRadius: 20,
  },
};

export const CLARIFIER_VARIANT_META: Record<
  ClarifierVariant,
  { labelKey: string; hintKey: string; hasLamella: boolean }
> = {
  circular_clarifier: {
    labelKey: "processVessel.circularClarifier",
    hintKey: "processVessel.circularClarifierHint",
    hasLamella: false,
  },
  lamella_clarifier: {
    labelKey: "processVessel.lamellaClarifier",
    hintKey: "processVessel.lamellaClarifierHint",
    hasLamella: true,
  },
};

export function isProcessVesselKind(value: unknown): value is ProcessVesselKind {
  return value === "storage_tank" || value === "clarifier";
}

export function isStorageTankVariant(value: unknown): value is StorageTankVariant {
  return value === "buffer_capsule" || value === "harvest_silo";
}

export function isClarifierVariant(value: unknown): value is ClarifierVariant {
  return value === "circular_clarifier" || value === "lamella_clarifier";
}

export function processVesselKindOf(
  device: { type: string; config?: Record<string, unknown> | null } | null | undefined
): ProcessVesselKind | null {
  if (!device || device.type !== "pipe_fitting") return null;
  const k = device.config?.kind;
  return isProcessVesselKind(k) ? k : null;
}

export function isProcessVesselDevice(
  device: { type: string; config?: Record<string, unknown> | null } | null | undefined
): boolean {
  return processVesselKindOf(device) !== null;
}

/** Any volumetric tank on the blueprint (Bioreactor, MBR, Storage Tank, Clarifier). */
export function isVolumetricVesselDevice(
  device: { type: string; config?: Record<string, unknown> | null } | null | undefined
): boolean {
  if (!device) return false;
  return (
    device.type === "bioreactor" ||
    device.type === "membrane_bioreactor" ||
    isProcessVesselDevice(device)
  );
}

export function defaultProcessVesselConfig(
  kind: ProcessVesselKind,
  variant?: StorageTankVariant | ClarifierVariant
): ProcessVesselConfig {
  const storageVariant: StorageTankVariant = isStorageTankVariant(variant)
    ? variant
    : "buffer_capsule";
  const clarifierVariant: ClarifierVariant = isClarifierVariant(variant)
    ? variant
    : "circular_clarifier";
  return {
    kind,
    storage_variant: storageVariant,
    clarifier_variant: clarifierVariant,
    volume_m3: kind === "clarifier" ? 1.5 : 1.0,
    volume_unit: "L",
    fluid: defaultFluid(),
    storage_equipment: {
      agitator: storageVariant === "buffer_capsule",
      cip_spray: true,
      sight_glass: true,
      sensor_level: true,
      sensor_temperature: true,
    },
    clarifier_equipment: {
      scraper_drive: true,
      surface_skimmer: true,
      sludge_blowdown: true,
      sensor_turbidity: true,
      sensor_sludge_blanket: true,
    },
    piping: {
      inlet: "left",
      outlet: "right",
      sludge: "right",
    },
    open: true,
  };
}

export function parseProcessVesselConfig(
  raw: Record<string, unknown> | null | undefined,
  fallbackKind: ProcessVesselKind = "storage_tank"
): ProcessVesselConfig {
  const kind: ProcessVesselKind = isProcessVesselKind(raw?.kind)
    ? raw.kind
    : fallbackKind;
  const base = defaultProcessVesselConfig(kind);
  if (!raw) return base;

  const storage_variant: StorageTankVariant = isStorageTankVariant(raw.storage_variant)
    ? raw.storage_variant
    : raw.vessel_shape === "slender"
      ? "harvest_silo"
      : base.storage_variant;
  const clarifier_variant: ClarifierVariant = isClarifierVariant(raw.clarifier_variant)
    ? raw.clarifier_variant
    : base.clarifier_variant;

  const volRaw = Number(raw.volume_m3);
  const volume_m3 =
    Number.isFinite(volRaw) && volRaw > 0 ? volRaw : base.volume_m3;
  const volume_unit: VolumeUnit = raw.volume_unit === "m3" ? "m3" : "L";
  const fluid = parseBioreactorFluid(raw.fluid);

  const sEq =
    raw.storage_equipment && typeof raw.storage_equipment === "object"
      ? (raw.storage_equipment as Record<string, unknown>)
      : null;
  const cEq =
    raw.clarifier_equipment && typeof raw.clarifier_equipment === "object"
      ? (raw.clarifier_equipment as Record<string, unknown>)
      : null;
  const rawPiping =
    raw.piping && typeof raw.piping === "object"
      ? (raw.piping as Record<string, unknown>)
      : null;

  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

  return {
    kind,
    storage_variant,
    clarifier_variant,
    volume_m3,
    volume_unit,
    fluid,
    storage_equipment: {
      agitator: bool(sEq?.agitator, base.storage_equipment.agitator),
      cip_spray: bool(sEq?.cip_spray, base.storage_equipment.cip_spray),
      sight_glass: bool(sEq?.sight_glass, base.storage_equipment.sight_glass),
      sensor_level: bool(sEq?.sensor_level, base.storage_equipment.sensor_level),
      sensor_temperature: bool(sEq?.sensor_temperature, base.storage_equipment.sensor_temperature),
    },
    clarifier_equipment: {
      scraper_drive: bool(cEq?.scraper_drive, base.clarifier_equipment.scraper_drive),
      surface_skimmer: bool(cEq?.surface_skimmer, base.clarifier_equipment.surface_skimmer),
      sludge_blowdown: bool(cEq?.sludge_blowdown, base.clarifier_equipment.sludge_blowdown),
      sensor_turbidity: bool(cEq?.sensor_turbidity, base.clarifier_equipment.sensor_turbidity),
      sensor_sludge_blanket: bool(
        cEq?.sensor_sludge_blanket,
        base.clarifier_equipment.sensor_sludge_blanket
      ),
    },
    piping: {
      inlet: isPipeDirection(rawPiping?.inlet) ? rawPiping!.inlet : base.piping.inlet,
      outlet: isPipeDirection(rawPiping?.outlet) ? rawPiping!.outlet : base.piping.outlet,
      sludge: isPipeDirection(rawPiping?.sludge) ? rawPiping!.sludge : base.piping.sludge,
    },
    open: typeof raw.open === "boolean" ? raw.open : true,
  };
}

export function hasProcessVesselCharts(config: ProcessVesselConfig): boolean {
  if (config.kind === "storage_tank") {
    return (
      config.storage_equipment.sensor_level ||
      config.storage_equipment.sensor_temperature
    );
  }
  return (
    config.clarifier_equipment.sensor_turbidity ||
    config.clarifier_equipment.sensor_sludge_blanket
  );
}

export function toProcessVesselConfigPatch(
  config: ProcessVesselConfig
): Record<string, unknown> {
  return {
    kind: config.kind,
    bore: "wide",
    rotation: 0,
    storage_variant: config.storage_variant,
    clarifier_variant: config.clarifier_variant,
    volume_m3: config.volume_m3,
    volume_unit: config.volume_unit,
    fluid: config.fluid,
    storage_equipment: config.storage_equipment,
    clarifier_equipment: config.clarifier_equipment,
    piping: config.piping,
    open: config.open !== false,
  };
}
