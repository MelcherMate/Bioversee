import {
  defaultFluid,
  defaultPiping,
  isPipeDirection,
  parseBioreactorFluid,
  parseBioreactorPiping,
  type BioreactorFluid,
  type BioreactorPiping,
  type PipeDirection,
  type VolumeUnit,
} from "./bioreactorGeometry";
import {
  parsePorts,
  PORT_ITEM_BY_KIND,
  PORT_SENSOR_BY_KIND,
  withCount,
  type PortItemKind,
  type PortSensorKind,
  type ReactorPorts,
} from "./reactorPorts";
import type { EquipmentChecklistOption } from "../components/EquipmentChecklist";

export type ProcessVesselKind = "storage_tank" | "clarifier";

export type StorageTankVariant = "buffer_capsule" | "harvest_silo";
export type ClarifierVariant =
  | "circular_clarifier"
  | "lamella_clarifier"
  | "flocculating_clarifier";

export type ClarifierCoagulantMode =
  | "none"
  | "ferric_alum"
  | "polyelectrolyte";

export type ClarifierWeirStyle =
  | "peripheral_v_notch"
  | "dual_radial_launder"
  | "submerged_baffle";

export type StorageTankEquipment = {
  cip_spray: boolean;
  sight_glass: boolean;
  thermal_jacket: boolean;
  dosing: boolean;
  outflow: boolean;
};

export const STORAGE_PORT_MIN = 0;
export const STORAGE_PORT_MAX = 4;
export const STORAGE_PORT_BOUNDS = {
  min: STORAGE_PORT_MIN,
  max: STORAGE_PORT_MAX,
  allowDose: false,
} as const;

export type ClarifierEquipment = {
  scraper_drive: boolean;
  surface_skimmer: boolean;
  floc_mixer: boolean;
  lamella_pack: boolean;
  effluent_launder: boolean;
  sludge_blowdown: boolean;
  coagulant_dosing: boolean;
  thermal_jacket: boolean;
};

export type ProcessVesselPiping = BioreactorPiping & {
  /** Clarifier bottom cone underflow direction. */
  sludge: PipeDirection;
};

export type ProcessVesselConfig = {
  kind: ProcessVesselKind;
  storage_variant: StorageTankVariant;
  clarifier_variant: ClarifierVariant;
  coagulant_mode: ClarifierCoagulantMode;
  weir_style: ClarifierWeirStyle;
  volume_m3: number | null;
  volume_unit: VolumeUnit;
  fluid: BioreactorFluid;
  /** Configurable 4–8 bridge (clarifier) or lid (storage tank) sensor & dosing nozzles. */
  ports: ReactorPorts;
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
  "flocculating_clarifier",
];

export const CLARIFIER_COAGULANT_OPTIONS: readonly {
  id: ClarifierCoagulantMode;
  labelKey: string;
  hintKey: string;
  color: string;
}[] = [
  {
    id: "none",
    labelKey: "processVessel.coagNone",
    hintKey: "processVessel.coagNoneHint",
    color: "#94a3b8",
  },
  {
    id: "ferric_alum",
    labelKey: "processVessel.coagFerric",
    hintKey: "processVessel.coagFerricHint",
    color: "#d97706",
  },
  {
    id: "polyelectrolyte",
    labelKey: "processVessel.coagPolymer",
    hintKey: "processVessel.coagPolymerHint",
    color: "#38bdf8",
  },
];

export const CLARIFIER_WEIR_OPTIONS: readonly {
  id: ClarifierWeirStyle;
  labelKey: string;
}[] = [
  { id: "peripheral_v_notch", labelKey: "processVessel.weirVNotch" },
  { id: "dual_radial_launder", labelKey: "processVessel.weirRadial" },
  { id: "submerged_baffle", labelKey: "processVessel.weirSubmerged" },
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

export type ClarifierFeedwellStyle =
  | "cylindrical_edi"
  | "underflow_plenum"
  | "reaction_bell";

export const CLARIFIER_VARIANT_META: Record<
  ClarifierVariant,
  {
    labelKey: string;
    hintKey: string;
    defaultLamella: boolean;
    defaultFlocMixer: boolean;
    defaultCoagulant: ClarifierCoagulantMode;
    defaultWeir: ClarifierWeirStyle;
    chamberWidth: number;
    chamberHeight: number;
    coneSplitY: number;
    coneApexHalfW: number;
    feedwellWidth: number;
    feedwellBottomWidth: number;
    feedwellHeight: number;
    feedwellStyle: ClarifierFeedwellStyle;
  }
> = {
  circular_clarifier: {
    labelKey: "processVessel.circularClarifier",
    hintKey: "processVessel.circularClarifierHint",
    defaultLamella: false,
    defaultFlocMixer: false,
    defaultCoagulant: "none",
    defaultWeir: "peripheral_v_notch",
    chamberWidth: 456,
    chamberHeight: 472,
    coneSplitY: 224,
    coneApexHalfW: 42,
    feedwellWidth: 114,
    feedwellBottomWidth: 114,
    feedwellHeight: 118,
    feedwellStyle: "cylindrical_edi",
  },
  lamella_clarifier: {
    labelKey: "processVessel.lamellaClarifier",
    hintKey: "processVessel.lamellaClarifierHint",
    defaultLamella: true,
    defaultFlocMixer: false,
    defaultCoagulant: "ferric_alum",
    defaultWeir: "submerged_baffle",
    chamberWidth: 444,
    chamberHeight: 478,
    coneSplitY: 266,
    coneApexHalfW: 40,
    feedwellWidth: 92,
    feedwellBottomWidth: 92,
    feedwellHeight: 174,
    feedwellStyle: "underflow_plenum",
  },
  flocculating_clarifier: {
    labelKey: "processVessel.flocculatingClarifier",
    hintKey: "processVessel.flocculatingClarifierHint",
    defaultLamella: false,
    defaultFlocMixer: true,
    defaultCoagulant: "polyelectrolyte",
    defaultWeir: "dual_radial_launder",
    chamberWidth: 464,
    chamberHeight: 472,
    coneSplitY: 238,
    coneApexHalfW: 44,
    feedwellWidth: 122,
    feedwellBottomWidth: 226,
    feedwellHeight: 172,
    feedwellStyle: "reaction_bell",
  },
};

export const STORAGE_EQUIPMENT_OPTIONS: EquipmentChecklistOption<
  keyof StorageTankEquipment
>[] = [
  {
    key: "cip_spray",
    labelKey: "processVessel.eqCipSpray",
    hintKey: "processVessel.eqCipSprayHint",
  },
  {
    key: "sight_glass",
    labelKey: "processVessel.eqSightGlass",
    hintKey: "processVessel.eqSightGlassHint",
  },
  {
    key: "thermal_jacket",
    labelKey: "equipment.thermalJacket",
    hintKey: "equipment.thermalJacketHint",
  },
  {
    key: "dosing",
    labelKey: "equipment.dosing",
    hintKey: "equipment.dosingHint",
  },
  {
    key: "outflow",
    labelKey: "equipment.outflow",
    hintKey: "equipment.outflowHint",
  },
];

export const CLARIFIER_EQUIPMENT_OPTIONS: EquipmentChecklistOption<
  keyof ClarifierEquipment
>[] = [
  {
    key: "scraper_drive",
    labelKey: "processVessel.scraperDrive",
    hintKey: "processVessel.scraperDriveHint",
  },
  {
    key: "surface_skimmer",
    labelKey: "processVessel.eqSkimmer",
    hintKey: "processVessel.eqSkimmerHint",
  },
  {
    key: "floc_mixer",
    labelKey: "processVessel.eqFlocMixer",
    hintKey: "processVessel.eqFlocMixerHint",
  },
  {
    key: "lamella_pack",
    labelKey: "processVessel.eqLamellaPack",
    hintKey: "processVessel.eqLamellaPackHint",
  },
  {
    key: "effluent_launder",
    labelKey: "processVessel.eqEffluentLaunder",
    hintKey: "processVessel.eqEffluentLaunderHint",
  },
  {
    key: "sludge_blowdown",
    labelKey: "processVessel.sludgeBlowdown",
    hintKey: "processVessel.sludgeBlowdownHint",
  },
  {
    key: "coagulant_dosing",
    labelKey: "processVessel.eqCoagulantDosing",
    hintKey: "processVessel.eqCoagulantDosingHint",
  },
  {
    key: "thermal_jacket",
    labelKey: "equipment.thermalJacket",
    hintKey: "equipment.thermalJacketHint",
  },
];

export function isProcessVesselKind(value: unknown): value is ProcessVesselKind {
  return value === "storage_tank" || value === "clarifier";
}

export function isStorageTankVariant(value: unknown): value is StorageTankVariant {
  return value === "buffer_capsule" || value === "harvest_silo";
}

export function isClarifierVariant(value: unknown): value is ClarifierVariant {
  return (
    value === "circular_clarifier" ||
    value === "lamella_clarifier" ||
    value === "flocculating_clarifier"
  );
}

export function isClarifierCoagulantMode(
  value: unknown
): value is ClarifierCoagulantMode {
  return (
    value === "none" ||
    value === "ferric_alum" ||
    value === "polyelectrolyte"
  );
}

export function isClarifierWeirStyle(
  value: unknown
): value is ClarifierWeirStyle {
  return (
    value === "peripheral_v_notch" ||
    value === "dual_radial_launder" ||
    value === "submerged_baffle"
  );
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

function hasStoredPorts(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  return typeof o.count === "number" && Array.isArray(o.slots);
}

/**
 * Vessels saved before the nozzles existed had fixed probe flags (level and
 * temperature on a tank, turbidity on a clarifier). Those probes move into the
 * first nozzles, so their data streams and wiring keep their names. (The old
 * clarifier "sludge blanket" was never a probe: its chart stays, see
 * processVesselCharts.)
 */
function migratedPorts(
  kind: ProcessVesselKind,
  sEq: Record<string, unknown> | undefined,
  cEq: Record<string, unknown> | undefined,
  fallback: ReactorPorts
): ReactorPorts {
  if (
    kind === "storage_tank" &&
    sEq &&
    (typeof sEq.sensor_level === "boolean" ||
      typeof sEq.sensor_temperature === "boolean")
  ) {
    const slots: PortItemKind[] = [
      ...(sEq.sensor_level === true ? (["level"] as const) : []),
      ...(sEq.sensor_temperature === true ? (["temperature"] as const) : []),
    ];
    return withCount({ count: slots.length, slots }, slots.length, STORAGE_PORT_BOUNDS);
  }
  if (kind === "clarifier" && cEq && typeof cEq.sensor_turbidity === "boolean") {
    return withCount({ count: 6, slots: cEq.sensor_turbidity ? ["turbidity"] : [] }, 6);
  }
  return fallback;
}

export function defaultProcessVesselPorts(
  kind: ProcessVesselKind,
  wantDose = false
): ReactorPorts {
  if (kind === "clarifier") {
    const slots: (PortItemKind | null)[] = [
      "turbidity",
      "levelHydrostatic",
      "ph",
      null,
      null,
      wantDose ? "dose" : null,
    ];
    return withCount({ count: 6, slots }, 6);
  }
  const slots: (PortItemKind | null)[] = ["level", "temperature"];
  return withCount({ count: 2, slots }, 2, STORAGE_PORT_BOUNDS);
}

export function syncDosePortInVesselPorts(
  ports: ReactorPorts,
  wantDose: boolean
): ReactorPorts {
  const hasDose = ports.slots.includes("dose");
  if (wantDose && !hasDose) {
    const next = [...ports.slots];
    const emptyIdx = next.lastIndexOf(null);
    if (emptyIdx >= 0) next[emptyIdx] = "dose";
    else if (next.length < 8) next.push("dose");
    else next[next.length - 1] = "dose";
    return withCount({ count: next.length, slots: next }, next.length);
  }
  if (!wantDose && hasDose) {
    const next = ports.slots.map((s) => (s === "dose" ? null : s));
    return { count: ports.count, slots: next };
  }
  return ports;
}

/**
 * A clarifier switched to another type takes that type's typical modules
 * (lamella pack, flocculation mixer, coagulant); everything else stays.
 */
export function applyClarifierVariant(
  config: ProcessVesselConfig,
  variant: ClarifierVariant
): ProcessVesselConfig {
  const meta = CLARIFIER_VARIANT_META[variant];
  const dosing = meta.defaultCoagulant !== "none";
  return {
    ...config,
    clarifier_variant: variant,
    coagulant_mode: meta.defaultCoagulant,
    weir_style: meta.defaultWeir,
    clarifier_equipment: {
      ...config.clarifier_equipment,
      lamella_pack: meta.defaultLamella,
      floc_mixer: meta.defaultFlocMixer,
      coagulant_dosing: dosing,
    },
    ports: syncDosePortInVesselPorts(config.ports, dosing),
  };
}

export type ProcessVesselSpec = {
  /** Storage tank: capsule = buffer tank, slender = harvest silo. */
  shape?: "capsule" | "slender";
  /** Clarifier type. */
  architecture?: string;
  /** Probes in the lid / bridge nozzles, in order. */
  measure?: string[];
  /** A nozzle with a dose valve (coagulant on a clarifier, dedicated lid mount on a storage tank). */
  dosing?: boolean;
  thermal_jacket?: boolean;
};

export function applyProcessVesselSpec(
  config: ProcessVesselConfig,
  spec: ProcessVesselSpec
): ProcessVesselConfig {
  let next: ProcessVesselConfig = { ...config };
  if (next.kind === "storage_tank") {
    if (spec.shape) {
      next.storage_variant =
        spec.shape === "slender" ? "harvest_silo" : "buffer_capsule";
    }
    next.storage_equipment = {
      ...next.storage_equipment,
      ...(typeof spec.thermal_jacket === "boolean"
        ? { thermal_jacket: spec.thermal_jacket }
        : {}),
    };
  } else {
    if (
      isClarifierVariant(spec.architecture) &&
      spec.architecture !== next.clarifier_variant
    ) {
      next = applyClarifierVariant(next, spec.architecture);
    }
    if (typeof spec.thermal_jacket === "boolean") {
      next.clarifier_equipment = {
        ...next.clarifier_equipment,
        thermal_jacket: spec.thermal_jacket,
      };
    }
  }
  const wantDose =
    typeof spec.dosing === "boolean"
      ? spec.dosing
      : next.kind === "clarifier"
        ? next.clarifier_equipment.coagulant_dosing
        : next.storage_equipment.dosing;
  if (Array.isArray(spec.measure)) {
    const maxSensors = next.kind === "storage_tank" ? STORAGE_PORT_MAX : 7;
    const probes = [
      ...new Set(
        spec.measure.filter((m): m is PortSensorKind =>
          Boolean(PORT_SENSOR_BY_KIND[m as PortSensorKind])
        )
      ),
    ].slice(0, maxSensors);
    if (next.kind === "storage_tank") {
      next.ports = withCount(
        { count: probes.length, slots: probes },
        probes.length,
        STORAGE_PORT_BOUNDS
      );
    } else {
      const slots: (PortItemKind | null)[] = [
        ...probes,
        ...(wantDose ? (["dose"] as const) : []),
      ];
      const count = Math.max(6, slots.length);
      next.ports = withCount({ count, slots }, count);
    }
  }
  if (next.kind === "clarifier") {
    next.ports = syncDosePortInVesselPorts(next.ports, wantDose);
    next.clarifier_equipment = {
      ...next.clarifier_equipment,
      coagulant_dosing: wantDose,
    };
    next.coagulant_mode = wantDose
      ? next.coagulant_mode === "none"
        ? CLARIFIER_VARIANT_META[next.clarifier_variant].defaultCoagulant === "none"
          ? "ferric_alum"
          : CLARIFIER_VARIANT_META[next.clarifier_variant].defaultCoagulant
        : next.coagulant_mode
      : "none";
  } else {
    next.storage_equipment = { ...next.storage_equipment, dosing: wantDose };
  }
  return next;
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
  const clMeta = CLARIFIER_VARIANT_META[clarifierVariant];
  const wantClarifierDose = clMeta.defaultCoagulant !== "none";
  const basePiping = defaultPiping();
  return {
    kind,
    storage_variant: storageVariant,
    clarifier_variant: clarifierVariant,
    coagulant_mode: clMeta.defaultCoagulant,
    weir_style: clMeta.defaultWeir,
    volume_m3: kind === "clarifier" ? 1.5 : 1.0,
    volume_unit: "L",
    fluid: defaultFluid(),
    ports: defaultProcessVesselPorts(
      kind,
      kind === "clarifier" ? wantClarifierDose : false
    ),
    storage_equipment: {
      cip_spray: true,
      sight_glass: true,
      thermal_jacket: false,
      dosing: false,
      outflow: true,
    },
    clarifier_equipment: {
      scraper_drive: true,
      surface_skimmer: true,
      floc_mixer: clMeta.defaultFlocMixer,
      lamella_pack: clMeta.defaultLamella,
      effluent_launder: true,
      sludge_blowdown: true,
      coagulant_dosing: wantClarifierDose,
      thermal_jacket: false,
    },
    piping: {
      ...basePiping,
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
  const storage_variant: StorageTankVariant = isStorageTankVariant(
    raw?.storage_variant
  )
    ? raw!.storage_variant
    : raw?.vessel_shape === "slender"
      ? "harvest_silo"
      : "buffer_capsule";
  const clarifier_variant: ClarifierVariant = isClarifierVariant(
    raw?.clarifier_variant
  )
    ? raw!.clarifier_variant
    : "circular_clarifier";
  const base = defaultProcessVesselConfig(
    kind,
    kind === "clarifier" ? clarifier_variant : storage_variant
  );
  if (!raw) return base;

  const coagulant_mode: ClarifierCoagulantMode = isClarifierCoagulantMode(
    raw.coagulant_mode
  )
    ? raw.coagulant_mode
    : base.coagulant_mode;
  const weir_style: ClarifierWeirStyle = isClarifierWeirStyle(raw.weir_style)
    ? raw.weir_style
    : base.weir_style;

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

  const parsedBioPiping = parseBioreactorPiping(raw.piping);
  const rawHadDoseSlot =
    hasStoredPorts(raw.ports) &&
    Array.isArray((raw.ports as Record<string, unknown>).slots) &&
    ((raw.ports as Record<string, unknown>).slots as unknown[]).includes("dose");

  const ports = hasStoredPorts(raw.ports)
    ? kind === "storage_tank"
      ? (() => {
          const rp = raw.ports as { count: number; slots: unknown[] };
          const cleaned = rp.slots
            .filter((s) => s !== "dose")
            .slice(0, STORAGE_PORT_MAX);
          const targetCount = Math.min(
            STORAGE_PORT_MAX,
            Math.max(
              STORAGE_PORT_MIN,
              rp.count > STORAGE_PORT_MAX
                ? Math.max(2, cleaned.filter(Boolean).length)
                : rp.count
            )
          );
          return parsePorts(
            { count: targetCount, slots: cleaned },
            {},
            STORAGE_PORT_BOUNDS
          );
        })()
      : parsePorts(raw.ports, {})
    : migratedPorts(kind, sEq ?? undefined, cEq ?? undefined, base.ports);
  const hasDoseInPorts = ports.slots.includes("dose");

  const storage_equipment: StorageTankEquipment = {
    cip_spray: bool(sEq?.cip_spray, base.storage_equipment.cip_spray),
    sight_glass: bool(sEq?.sight_glass, base.storage_equipment.sight_glass),
    thermal_jacket: bool(
      sEq?.thermal_jacket,
      base.storage_equipment.thermal_jacket
    ),
    dosing: bool(
      sEq?.dosing,
      rawHadDoseSlot || base.storage_equipment.dosing
    ),
    outflow: bool(sEq?.outflow, base.storage_equipment.outflow),
  };

  const clarifier_equipment: ClarifierEquipment = {
    scraper_drive: bool(
      cEq?.scraper_drive,
      base.clarifier_equipment.scraper_drive
    ),
    surface_skimmer: bool(
      cEq?.surface_skimmer,
      base.clarifier_equipment.surface_skimmer
    ),
    floc_mixer: bool(cEq?.floc_mixer, base.clarifier_equipment.floc_mixer),
    lamella_pack: bool(
      cEq?.lamella_pack,
      base.clarifier_equipment.lamella_pack
    ),
    effluent_launder: bool(
      cEq?.effluent_launder,
      base.clarifier_equipment.effluent_launder
    ),
    sludge_blowdown: bool(
      cEq?.sludge_blowdown,
      base.clarifier_equipment.sludge_blowdown
    ),
    coagulant_dosing:
      kind === "clarifier" && raw.ports !== undefined
        ? hasDoseInPorts
        : bool(
            cEq?.coagulant_dosing,
            base.clarifier_equipment.coagulant_dosing
          ),
    thermal_jacket: bool(
      cEq?.thermal_jacket,
      base.clarifier_equipment.thermal_jacket
    ),
  };

  const syncedPorts =
    kind === "clarifier"
      ? syncDosePortInVesselPorts(ports, clarifier_equipment.coagulant_dosing)
      : withCount(ports, ports.count, STORAGE_PORT_BOUNDS);

  return {
    kind,
    storage_variant,
    clarifier_variant,
    coagulant_mode,
    weir_style,
    volume_m3,
    volume_unit,
    fluid,
    ports: syncedPorts,
    storage_equipment,
    clarifier_equipment,
    piping: {
      ...parsedBioPiping,
      inlet: isPipeDirection(rawPiping?.inlet)
        ? rawPiping!.inlet
        : base.piping.inlet,
      outlet: isPipeDirection(rawPiping?.outlet)
        ? rawPiping!.outlet
        : base.piping.outlet,
      sludge: isPipeDirection(rawPiping?.sludge)
        ? rawPiping!.sludge
        : base.piping.sludge,
    },
    open: typeof raw.open === "boolean" ? raw.open : true,
  };
}

export type ProcessVesselPortId = "inlet" | "outlet" | "sludge" | "dose" | "jacket_in" | "jacket_out";

/** Pipe ports the vessel is built with (the canvas shows a handle for each). */
export function processVesselPortIds(config: ProcessVesselConfig): ProcessVesselPortId[] {
  const clarifier = config.kind === "clarifier";
  const eq = clarifier ? config.clarifier_equipment : config.storage_equipment;
  const hasOutlet = clarifier
    ? config.clarifier_equipment.effluent_launder
    : config.storage_equipment.outflow;
  const hasDose = clarifier
    ? config.ports.slots.includes("dose")
    : config.storage_equipment.dosing;
  return [
    "inlet",
    ...(hasOutlet ? (["outlet"] as const) : []),
    ...(clarifier && config.clarifier_equipment.sludge_blowdown ? (["sludge"] as const) : []),
    ...(hasDose ? (["dose"] as const) : []),
    ...(eq.thermal_jacket ? (["jacket_in", "jacket_out"] as const) : []),
  ];
}

export function processVesselSensorKinds(
  config: ProcessVesselConfig
): PortSensorKind[] {
  const out: PortSensorKind[] = [];
  for (const s of config.ports.slots) {
    if (s && s !== "dose" && !out.includes(s)) out.push(s);
  }
  return out;
}

const LEVEL_PORT_KINDS: readonly PortSensorKind[] = ["level", "levelHydrostatic", "floatLevel"];

/**
 * Charts of a vessel: every probe in its nozzles, by data stream (the names the
 * wiring gives the Pi). A level probe on a tank shows the tank level the website
 * keeps (water_level), and a clarifier always charts its sludge blanket, as
 * before the nozzles existed.
 */
export function processVesselCharts(
  config: ProcessVesselConfig
): { name: string; kind: PortSensorKind | "water_level" | "sludgeBlanket" }[] {
  const out: { name: string; kind: PortSensorKind | "water_level" | "sludgeBlanket" }[] = [];
  let level = false;
  for (const kind of processVesselSensorKinds(config)) {
    if (config.kind === "storage_tank" && LEVEL_PORT_KINDS.includes(kind)) {
      if (!level) out.push({ name: "water_level", kind: "water_level" });
      level = true;
      continue;
    }
    out.push({ name: PORT_ITEM_BY_KIND[kind].stream ?? kind, kind });
  }
  if (config.kind === "clarifier") out.push({ name: "sludgeBlanket", kind: "sludgeBlanket" });
  return out;
}

export function hasProcessVesselCharts(config: ProcessVesselConfig): boolean {
  return processVesselCharts(config).length > 0;
}

export function toProcessVesselConfigPatch(
  config: ProcessVesselConfig
): Record<string, unknown> {
  const ports =
    config.kind === "clarifier"
      ? syncDosePortInVesselPorts(
          config.ports,
          config.clarifier_equipment.coagulant_dosing
        )
      : withCount(config.ports, config.ports.count, STORAGE_PORT_BOUNDS);
  return {
    kind: config.kind,
    bore: "wide",
    rotation: 0,
    storage_variant: config.storage_variant,
    clarifier_variant: config.clarifier_variant,
    coagulant_mode: config.coagulant_mode,
    weir_style: config.weir_style,
    volume_m3: config.volume_m3,
    volume_unit: config.volume_unit,
    fluid: config.fluid,
    ports,
    storage_equipment: config.storage_equipment,
    clarifier_equipment:
      config.kind === "clarifier"
        ? {
            ...config.clarifier_equipment,
            coagulant_dosing: ports.slots.includes("dose"),
          }
        : config.clarifier_equipment,
    piping: config.piping,
    open: config.open !== false,
  };
}
