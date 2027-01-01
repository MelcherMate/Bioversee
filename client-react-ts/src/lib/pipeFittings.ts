import {
  FILL_PIPE_OD,
  OUTFLOW_PIPE_OD,
} from "../components/Canvas/bioreactorLayout";
import {
  AIR_COMPRESSOR_OUTLET_DX,
  DOSE_OUTLET_DX,
  EQUIPMENT_DRAW_SIZE,
  HEAT_EXCHANGER_INLET_DX,
  HEAT_EXCHANGER_OUTLET_DX,
  PUMP_DISCHARGE_DX,
  WATER_SINK_INLET_DX,
  WATER_SOURCE_OUTLET_DX,
} from "../components/process-equipment/geometry";
import {
  AIR_PIPE_OD,
  DOSE_PIPE_OD,
  THERMAL_PIPE_OD,
} from "./pipeMedia";
import {
  isPortSensorKind,
  PORT_ITEM_BY_KIND,
  type PortSensorKind,
} from "./reactorPorts";
import {
  defaultReducerSpec,
  findPipeSize,
  isPipeStandardId,
  isReducerType,
  pipeSizeDrawOd,
  type PipeStandardId,
  type ReducerType,
} from "./pipeStandards";

/**
 * `fork2` / `fork3`: one stem and two or three branches.
 * Inline process / utility equipment is stored under `pipe_fitting`
 * (and backwards-compatible with legacy rows).
 */
export type PipeFittingKind =
  | "cross"
  | "fork2"
  | "fork3"
  | "reducer"
  | "valve"
  | "pump"
  | "water_source"
  | "water_sink"
  | "air_compressor"
  | "jacket_utility"
  /** @deprecated Prefer `jacket_utility` (tank + HX). */
  | "hot_water_source"
  /** @deprecated Prefer `jacket_utility` (tank + HX). */
  | "cold_water_source"
  | "dose_utility"
  | "coagulant_utility"
  /** @deprecated Prefer `dose_utility` (dual tank + metering head). */
  | "acid_source"
  /** @deprecated Prefer `dose_utility` (dual tank + metering head). */
  | "base_source"
  | "membrane_cell"
  | "storage_tank"
  | "uv_reactor"
  | "clarifier"
  | "sensor";

export type ProcessEquipmentKind =
  | "valve"
  | "pump"
  | "water_source"
  | "water_sink"
  | "air_compressor"
  | "jacket_utility"
  | "hot_water_source"
  | "cold_water_source"
  | "dose_utility"
  | "coagulant_utility"
  | "acid_source"
  | "base_source"
  | "membrane_cell"
  | "storage_tank"
  | "uv_reactor"
  | "clarifier";

export type PipeJunctionKind = "cross" | "fork2" | "fork3" | "reducer";

export type PipeBore = "wide" | "thin";

export type PipeFittingRotation = 0 | 90 | 180 | 270;

export type PipeSensorLineMedia =
  | "water"
  | "permeate"
  | "sludge"
  | "air"
  | "dose"
  | "thermal";

export function isPipeSensorLineMedia(
  value: unknown
): value is PipeSensorLineMedia {
  return (
    value === "water" ||
    value === "permeate" ||
    value === "sludge" ||
    value === "air" ||
    value === "dose" ||
    value === "thermal"
  );
}

export type PipeFittingConfig = {
  kind: PipeFittingKind;
  /** Bore for cross and inline equipment; forks use wide stem / thin branches. */
  bore?: PipeBore;
  rotation: PipeFittingRotation;
  /**
   * Fork drawn mirrored top↔bottom before rotation (legacy merger);
   * pump / jacket utility / inline sensor mirrored left↔right before rotation.
   */
  flip?: boolean;
  /**
   * Open/closed state (default true = open). For the control valve this is
   * derived from `position` (open while position > 0).
   */
  open?: boolean;
  /** Control valve opening, 0 (closed) to 100 % (fully open). */
  position?: number;
  /** Centrifugal pump running/stopped state (default true = on). */
  running?: boolean;
  /** AutoCAD Plant 3D-style reducer specification. */
  standard?: PipeStandardId;
  largeSize?: string;
  smallSize?: string;
  reducerType?: ReducerType;
  /** Inline pipe sensor measurement kind (same catalog as reactor lid sensors). */
  sensorKind?: PortSensorKind;
  /** Host pipe outside diameter in drawing px when spliced onto an existing line. */
  lineOd?: number;
  /** Host pipe media family when spliced onto a process or utility line. */
  lineMedia?: PipeSensorLineMedia;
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

export const PROCESS_EQUIPMENT_TILES: PipeFittingCatalogItem[] = [
  {
    kind: "valve",
    usesBore: true,
    labelKey: "piping.valve",
    hintKey: "piping.valveHint",
    nameKey: "piping.nameValve",
  },
  {
    kind: "pump",
    usesBore: true,
    labelKey: "piping.pump",
    hintKey: "piping.pumpHint",
    nameKey: "piping.namePump",
  },
  {
    kind: "water_source",
    usesBore: true,
    labelKey: "piping.waterSource",
    hintKey: "piping.waterSourceHint",
    nameKey: "piping.nameWaterSource",
  },
  {
    kind: "water_sink",
    usesBore: true,
    labelKey: "piping.waterSink",
    hintKey: "piping.waterSinkHint",
    nameKey: "piping.nameWaterSink",
  },
  {
    kind: "air_compressor",
    usesBore: false,
    labelKey: "piping.airCompressor",
    hintKey: "piping.airCompressorHint",
    nameKey: "piping.nameAirCompressor",
  },
  {
    kind: "jacket_utility",
    usesBore: false,
    labelKey: "piping.jacketUtility",
    hintKey: "piping.jacketUtilityHint",
    nameKey: "piping.nameJacketUtility",
  },
  {
    kind: "dose_utility",
    usesBore: false,
    labelKey: "piping.doseUtility",
    hintKey: "piping.doseUtilityHint",
    nameKey: "piping.nameDoseUtility",
  },
  {
    kind: "coagulant_utility",
    usesBore: false,
    labelKey: "piping.coagulantUtility",
    hintKey: "piping.coagulantUtilityHint",
    nameKey: "piping.nameCoagulantUtility",
  },
  {
    kind: "membrane_cell",
    usesBore: true,
    labelKey: "piping.membraneCell",
    hintKey: "piping.membraneCellHint",
    nameKey: "piping.nameMembraneCell",
  },
  {
    kind: "uv_reactor",
    usesBore: true,
    labelKey: "piping.uvReactor",
    hintKey: "piping.uvReactorHint",
    nameKey: "piping.nameUvReactor",
  },
];

export function isForkKind(kind: PipeFittingKind): kind is "fork2" | "fork3" {
  return kind === "fork2" || kind === "fork3";
}

export function isEquipmentKind(
  kind: PipeFittingKind
): kind is ProcessEquipmentKind {
  return (
    kind === "valve" ||
    kind === "pump" ||
    kind === "water_source" ||
    kind === "water_sink" ||
    kind === "air_compressor" ||
    kind === "jacket_utility" ||
    kind === "hot_water_source" ||
    kind === "cold_water_source" ||
    kind === "dose_utility" ||
    kind === "coagulant_utility" ||
    kind === "acid_source" ||
    kind === "base_source" ||
    kind === "membrane_cell" ||
    kind === "storage_tank" ||
    kind === "uv_reactor" ||
    kind === "clarifier"
  );
}

/** Valve / pump / process water ends still pick Wide/Thin; utility media fix OD. */
export function equipmentUsesSelectableBore(kind: PipeFittingKind): boolean {
  return (
    kind === "valve" ||
    kind === "pump" ||
    kind === "water_source" ||
    kind === "water_sink" ||
    kind === "membrane_cell" ||
    kind === "storage_tank" ||
    kind === "uv_reactor" ||
    kind === "clarifier"
  );
}

/** Whether a fitting kind supports left↔right (or top↔bottom for forks) flipping. */
export function fittingCanFlip(kind: PipeFittingKind): boolean {
  return (
    isForkKind(kind) ||
    kind === "pump" ||
    kind === "water_source" ||
    kind === "water_sink" ||
    kind === "air_compressor" ||
    isJacketUtilityKind(kind) ||
    isDoseUtilityKind(kind) ||
    kind === "membrane_cell" ||
    kind === "storage_tank" ||
    kind === "uv_reactor" ||
    kind === "clarifier" ||
    kind === "sensor"
  );
}

export function isJacketUtilityKind(kind: PipeFittingKind): boolean {
  return (
    kind === "jacket_utility" ||
    kind === "hot_water_source" ||
    kind === "cold_water_source"
  );
}

export function isCoagulantUtilityKind(kind: PipeFittingKind): boolean {
  return kind === "coagulant_utility";
}

export function isDoseUtilityKind(kind: PipeFittingKind): boolean {
  return (
    kind === "dose_utility" ||
    kind === "coagulant_utility" ||
    kind === "acid_source" ||
    kind === "base_source"
  );
}

export function isUtilitySourceKind(
  kind: PipeFittingKind
): kind is
  | "air_compressor"
  | "jacket_utility"
  | "hot_water_source"
  | "cold_water_source"
  | "dose_utility"
  | "coagulant_utility"
  | "acid_source"
  | "base_source" {
  return (
    kind === "air_compressor" ||
    isJacketUtilityKind(kind) ||
    isDoseUtilityKind(kind)
  );
}

export function isSourceOnlyKind(kind: PipeFittingKind): boolean {
  return (
    kind === "water_source" ||
    kind === "air_compressor" ||
    isDoseUtilityKind(kind)
  );
}

export function isPipeFittingKind(value: unknown): value is PipeFittingKind {
  return (
    value === "cross" ||
    value === "fork2" ||
    value === "fork3" ||
    value === "reducer" ||
    value === "valve" ||
    value === "pump" ||
    value === "water_source" ||
    value === "water_sink" ||
    value === "air_compressor" ||
    value === "jacket_utility" ||
    value === "hot_water_source" ||
    value === "cold_water_source" ||
    value === "dose_utility" ||
    value === "coagulant_utility" ||
    value === "acid_source" ||
    value === "base_source" ||
    value === "membrane_cell" ||
    value === "storage_tank" ||
    value === "uv_reactor" ||
    value === "clarifier" ||
    value === "sensor"
  );
}

export function isSensorFittingKind(
  kind: PipeFittingKind
): kind is "sensor" {
  return kind === "sensor";
}

export function isInlineSensorDevice(
  device: InlineDeviceLike | null | undefined
): boolean {
  if (!device || !isInlineFittingDevice(device)) return false;
  return parsePipeFittingConfig(device.config, device).kind === "sensor";
}

function normalizeKindAlias(raw: unknown): PipeFittingKind | null {
  if (raw === "hot_water_source" || raw === "cold_water_source") {
    return "jacket_utility";
  }
  if (raw === "acid_source" || raw === "base_source") {
    return "dose_utility";
  }
  if (isPipeFittingKind(raw)) return raw;
  if (raw === "wye_split" || raw === "wye_merge") return "fork2";
  if (raw === "control_valve") return "valve";
  if (raw === "water_pump" || raw === "centrifugal_pump") return "pump";
  if (raw === "source") return "water_source";
  if (raw === "sink" || raw === "drain") return "water_sink";
  if (raw === "thermal_utility" || raw === "jacket_hx") return "jacket_utility";
  if (
    raw === "coagulant_dosing" ||
    raw === "coagulant_skid" ||
    raw === "polymer_dosing"
  ) {
    return "coagulant_utility";
  }
  if (
    raw === "dosing_skid" ||
    raw === "dose_skid" ||
    raw === "acid_base_dosing"
  ) {
    return "dose_utility";
  }
  return null;
}

export type InlineDeviceLike = {
  type: string;
  name?: string;
  config?: Record<string, unknown> | null;
};

/**
 * Legacy rows created before inline equipment lived under `pipe_fitting`
 * used `water_purifier` with a config kind or descriptive name.
 */
export function inferLegacyInlineKind(
  device: InlineDeviceLike | null | undefined
): ProcessEquipmentKind | null {
  if (!device) return null;
  const cfg = device.config ?? {};
  for (const key of ["kind", "unitKind", "equipmentKind", "unit", "role"]) {
    const mapped = normalizeKindAlias(cfg[key]);
    if (mapped && isEquipmentKind(mapped)) return mapped;
  }
  if (device.type === "water_purifier" && typeof device.name === "string") {
    const n = device.name.trim().toLowerCase();
    if (n.includes("valve") || n.includes("szelep") || n.includes("ventil")) {
      return "valve";
    }
    if (n.includes("pump") || n.includes("szivatty") || n.includes("pumpe")) {
      return "pump";
    }
    if (n.includes("source") || n.includes("forrás") || n.includes("quelle")) {
      return "water_source";
    }
    if (n.includes("sink") || n.includes("elvezet") || n.includes("ablauf")) {
      return "water_sink";
    }
  }
  return null;
}

export function isInlineFittingDevice(
  device: InlineDeviceLike | null | undefined
): boolean {
  if (!device) return false;
  if (device.type === "pipe_fitting") return true;
  return inferLegacyInlineKind(device) !== null;
}

export function defaultPipeFittingConfig(
  kind: PipeFittingTileKind,
  bore: PipeBore
): PipeFittingConfig {
  if (kind === "cross") return { kind, bore, rotation: 0 };
  if (kind === "valve") {
    return { kind, bore, rotation: 0, open: true, position: 100 };
  }
  if (kind === "pump") return { kind, bore, rotation: 0, running: true };
  if (kind === "water_source") return { kind, bore, rotation: 0, open: true };
  if (kind === "water_sink") {
    return { kind, bore, rotation: 0 };
  }
  if (kind === "membrane_cell") {
    return { kind, bore, rotation: 0, open: true };
  }
  if (kind === "storage_tank") {
    return { kind, bore, rotation: 0, open: true };
  }
  if (kind === "uv_reactor") {
    return { kind, bore, rotation: 0, running: true };
  }
  if (kind === "clarifier") {
    return { kind, bore, rotation: 0, open: true };
  }
  if (kind === "air_compressor") {
    return { kind, rotation: 0, running: true };
  }
  if (isJacketUtilityKind(kind) || isDoseUtilityKind(kind)) {
    return { kind, rotation: 0, open: true };
  }
  if (kind === "reducer") {
    return { kind, rotation: 0, ...defaultReducerSpec("DIN") };
  }
  if (kind === "sensor") {
    return { kind, bore, rotation: 0, sensorKind: "temperature" };
  }
  return { kind, rotation: 0 };
}

export function defaultPipeSensorConfig(
  sensorKind: PortSensorKind,
  options?: {
    bore?: PipeBore;
    rotation?: PipeFittingRotation;
    flip?: boolean;
    lineOd?: number;
    lineMedia?: PipeSensorLineMedia;
  }
): PipeFittingConfig {
  return {
    kind: "sensor",
    sensorKind,
    bore: options?.bore ?? "wide",
    rotation: options?.rotation ?? 0,
    ...(options?.flip ? { flip: true } : {}),
    ...(options?.lineOd && Number.isFinite(options.lineOd) && options.lineOd > 0
      ? { lineOd: options.lineOd }
      : {}),
    ...(options?.lineMedia ? { lineMedia: options.lineMedia } : {}),
  };
}

export function parsePipeFittingConfig(
  raw: Record<string, unknown> | null | undefined,
  deviceHint?: InlineDeviceLike | null
): PipeFittingConfig {
  const rawKind = raw?.kind;
  const legacyMerge = rawKind === "wye_merge";
  const fromConfig = normalizeKindAlias(rawKind);
  const fromLegacy = inferLegacyInlineKind(deviceHint);
  const kind: PipeFittingKind = fromConfig ?? fromLegacy ?? "cross";

  const defaultBore: PipeBore = "wide";
  const bore: PipeBore =
    raw?.bore === "wide" || raw?.bore === "thin" ? raw.bore : defaultBore;

  const rotationRaw = Number(raw?.rotation);
  const rotation: PipeFittingRotation =
    rotationRaw === 90 || rotationRaw === 180 || rotationRaw === 270
      ? rotationRaw
      : 0;

  const canFlip = fittingCanFlip(kind);
  const flip = canFlip && (legacyMerge || raw?.flip === true);
  const openKinds =
    kind === "valve" ||
    kind === "water_source" ||
    kind === "membrane_cell" ||
    kind === "storage_tank" ||
    kind === "clarifier" ||
    isJacketUtilityKind(kind) ||
    isDoseUtilityKind(kind);
  const open = openKinds
    ? typeof raw?.open === "boolean"
      ? raw.open
      : raw?.closed === true
        ? false
        : true
    : undefined;
  const running =
    kind === "pump" || kind === "air_compressor" || kind === "uv_reactor"
      ? typeof raw?.running === "boolean"
        ? raw.running
        : typeof raw?.on === "boolean"
          ? raw.on
          : true
      : undefined;

  const usesBore =
    kind === "cross" || kind === "sensor" || equipmentUsesSelectableBore(kind);

  const sensorSpec = (() => {
    if (kind !== "sensor") return {};
    const sensorKind: PortSensorKind = isPortSensorKind(raw?.sensorKind)
      ? raw.sensorKind
      : "temperature";
    const rawOd = Number(raw?.lineOd);
    const lineOd =
      Number.isFinite(rawOd) && rawOd >= 2 && rawOd <= 80 ? rawOd : undefined;
    const lineMedia = isPipeSensorLineMedia(raw?.lineMedia)
      ? raw.lineMedia
      : undefined;
    return {
      sensorKind,
      ...(lineOd !== undefined ? { lineOd } : {}),
      ...(lineMedia !== undefined ? { lineMedia } : {}),
    };
  })();

  const reducerSpec = (() => {
    if (kind !== "reducer") return {};
    const def = defaultReducerSpec("DIN");
    const standard: PipeStandardId = isPipeStandardId(raw?.standard)
      ? raw.standard
      : def.standard;
    const largeRaw = typeof raw?.largeSize === "string" ? raw.largeSize : undefined;
    const smallRaw = typeof raw?.smallSize === "string" ? raw.smallSize : undefined;
    const largeSize = findPipeSize(standard, largeRaw)
      ? largeRaw!
      : defaultReducerSpec(standard).largeSize;
    const smallSize = findPipeSize(standard, smallRaw)
      ? smallRaw!
      : defaultReducerSpec(standard).smallSize;
    const reducerType: ReducerType = isReducerType(raw?.reducerType)
      ? raw.reducerType
      : def.reducerType;
    return { standard, largeSize, smallSize, reducerType };
  })();

  // Modulating control valve: older plants only stored open/closed.
  const position =
    kind === "valve"
      ? clampValvePosition(
          Number.isFinite(Number(raw?.position))
            ? Number(raw?.position)
            : open === false
              ? 0
              : 100
        )
      : undefined;

  return {
    kind,
    ...(usesBore ? { bore } : {}),
    rotation,
    ...(flip ? { flip: true } : {}),
    ...(position !== undefined
      ? { open: position > 0, position }
      : open !== undefined
        ? { open }
        : {}),
    ...(running !== undefined ? { running } : {}),
    ...reducerSpec,
    ...sensorSpec,
  };
}

/** Valve opening in % (0–100), rounded to whole percent. */
export function clampValvePosition(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.round(Math.min(100, Math.max(0, value)));
}

/** Control valve opening as a 0–1 fraction (1 for every other kind). */
export function valveOpening01(config: PipeFittingConfig): number {
  if (config.kind !== "valve") return 1;
  return clampValvePosition(config.position ?? (config.open === false ? 0 : 100)) / 100;
}

/**
 * Apply a patch to a fitting config. For the control valve, `position` wins;
 * an `open` toggle alone moves the valve fully open or closed.
 */
export function mergeFittingPatch(
  previous: PipeFittingConfig,
  patch: Partial<PipeFittingConfig>
): PipeFittingConfig {
  const next: PipeFittingConfig = { ...previous, ...patch };
  if (next.kind !== "valve") return next;
  const position =
    patch.position !== undefined
      ? clampValvePosition(patch.position)
      : patch.open !== undefined
        ? patch.open
          ? 100
          : 0
        : clampValvePosition(previous.position ?? (previous.open === false ? 0 : 100));
  return { ...next, position, open: position > 0 };
}

/** Device config patch that stores `config` (merged into the saved JSON). */
export function pipeFittingConfigPatch(
  config: PipeFittingConfig
): Record<string, unknown> {
  const usesBore =
    config.kind === "cross" ||
    config.kind === "sensor" ||
    equipmentUsesSelectableBore(config.kind);
  const canFlip = fittingCanFlip(config.kind);
  const openKinds =
    config.kind === "valve" ||
    config.kind === "water_source" ||
    config.kind === "membrane_cell" ||
    config.kind === "storage_tank" ||
    config.kind === "clarifier" ||
    isJacketUtilityKind(config.kind) ||
    isDoseUtilityKind(config.kind);
  return {
    kind: config.kind,
    ...(usesBore && config.bore ? { bore: config.bore } : {}),
    rotation: config.rotation,
    ...(canFlip ? { flip: Boolean(config.flip) } : {}),
    ...(config.kind === "valve"
      ? (() => {
          const position = clampValvePosition(
            config.position ?? (config.open === false ? 0 : 100)
          );
          return { open: position > 0, position };
        })()
      : openKinds
        ? { open: config.open !== false }
        : {}),
    ...(config.kind === "pump" || config.kind === "air_compressor" || config.kind === "uv_reactor"
      ? { running: config.running !== false }
      : {}),
    ...(config.kind === "reducer"
      ? {
          standard: config.standard ?? "DIN",
          largeSize: config.largeSize ?? defaultReducerSpec("DIN").largeSize,
          smallSize: config.smallSize ?? defaultReducerSpec("DIN").smallSize,
          reducerType: config.reducerType ?? "concentric",
        }
      : {}),
    ...(config.kind === "sensor"
      ? {
          sensorKind: config.sensorKind ?? "temperature",
          lineOd:
            config.lineOd && Number.isFinite(config.lineOd) && config.lineOd > 0
              ? config.lineOd
              : null,
          lineMedia: config.lineMedia ?? null,
        }
      : {}),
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
    case "valve":
    case "pump":
    case "sensor":
    case "storage_tank":
    case "uv_reactor":
    case "jacket_utility":
    case "hot_water_source":
    case "cold_water_source":
      return ["inlet", "outlet"];
    case "water_source":
    case "air_compressor":
    case "dose_utility":
    case "coagulant_utility":
    case "acid_source":
    case "base_source":
      return ["outlet"];
    case "water_sink":
      return ["inlet"];
    case "membrane_cell":
      return ["inlet", "outlet", "retentate"];
    case "clarifier":
      return ["inlet", "outlet", "sludge"];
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
    if (handleId === "thin") {
      return pipeSizeDrawOd(config.standard, config.smallSize, FILL_PIPE_OD);
    }
    return pipeSizeDrawOd(config.standard, config.largeSize, OUTFLOW_PIPE_OD);
  }
  if (isForkKind(config.kind)) {
    return handleId === "stem" ? OUTFLOW_PIPE_OD : FILL_PIPE_OD;
  }
  if (config.kind === "sensor") {
    if (
      typeof config.lineOd === "number" &&
      Number.isFinite(config.lineOd) &&
      config.lineOd > 0
    ) {
      return config.lineOd;
    }
    if (config.lineMedia === "air") return AIR_PIPE_OD;
    if (config.lineMedia === "dose") return DOSE_PIPE_OD;
    if (config.lineMedia === "thermal") return THERMAL_PIPE_OD;
    return boreOd(config.bore ?? "wide");
  }
  if (config.kind === "air_compressor") return AIR_PIPE_OD;
  if (isDoseUtilityKind(config.kind)) return DOSE_PIPE_OD;
  if (isJacketUtilityKind(config.kind)) {
    return THERMAL_PIPE_OD;
  }
  if (isEquipmentKind(config.kind)) {
    return boreOd(config.bore ?? "wide");
  }
  return boreOd(config.bore);
}

export function nextFittingRotation(
  current: PipeFittingRotation
): PipeFittingRotation {
  return ((current + 90) % 360) as PipeFittingRotation;
}

/** Authoring size of a standard pipe junction drawing (cross / fork / reducer). */
export const FITTING_DRAW_SIZE = 160;
/**
 * Compact authoring box for an inline pipe sensor (120 × 0.6 = 72 px = 4 × 18 px
 * grid units). Ports meet right under the vertical sensor stem (`cx ± 0.5`) so
 * connected plant pipes run continuously without a separate pipe stub on the sensor.
 */
export const SENSOR_FITTING_DRAW_SIZE = 120;
export const SENSOR_PORT_HALF_DX = 0.5;

export function fittingDrawSize(config: { kind: PipeFittingKind }): number {
  if (config.kind === "sensor") return SENSOR_FITTING_DRAW_SIZE;
  return isEquipmentKind(config.kind) ? EQUIPMENT_DRAW_SIZE : FITTING_DRAW_SIZE;
}

/**
 * Fitting drawing px → canvas units. Matches REACTOR_SCALE / FITTING_SCALE
 * (2× reactor scale = 0.6) so pipe-flow lengths agree with what is drawn.
 */
export const FITTING_CANVAS_SCALE = 0.6;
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

export function rotateBoxPoint(
  x: number,
  y: number,
  size: number,
  rotation: PipeFittingRotation
): { x: number; y: number } {
  const cx = size / 2;
  const cy = size / 2;
  const dx = x - cx;
  const dy = y - cy;
  switch (rotation) {
    case 90:
      return { x: cx - dy, y: cy + dx };
    case 180:
      return { x: cx - dx, y: cy - dy };
    case 270:
      return { x: cx + dy, y: cy - dx };
    default:
      return { x, y };
  }
}

/** Handle seats for a fitting kind in drawing px, flipped but not rotated. */
export function fittingPortSeats(config: PipeFittingConfig): FittingPortPoint[] {
  const size = fittingDrawSize(config);
  const cx = size / 2;
  const cy = size / 2;

  switch (config.kind) {
    case "cross":
      return [
        { id: "n", x: cx, y: 0 },
        { id: "s", x: cx, y: size },
        { id: "e", x: size, y: cy },
        { id: "w", x: 0, y: cy },
      ];
    case "fork2":
    case "fork3": {
      const g = forkGeometry(config);
      const flipY = (y: number) => (config.flip ? 2 * cy - y : y);
      return [
        { id: "stem", x: g.cx, y: flipY(g.stemTopY) },
        ...g.branches.map((b) => ({ id: b.id, x: b.x, y: flipY(g.portY) })),
      ];
    }
    case "reducer":
      return [
        { id: "wide", x: 0, y: cy },
        { id: "thin", x: size, y: cy },
      ];
    case "valve":
      return [
        { id: "inlet", x: 0, y: cy },
        { id: "outlet", x: size, y: cy },
      ];
    case "sensor": {
      // Ports meet under the sensor stem so the plant pipe runs unbroken (no pipe stub).
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [
        { id: "inlet", x: flipX(cx - SENSOR_PORT_HALF_DX), y: cy },
        { id: "outlet", x: flipX(cx + SENSOR_PORT_HALF_DX), y: cy },
      ];
    }
    case "jacket_utility":
    case "hot_water_source":
    case "cold_water_source": {
      // Ports sit on the heat exchanger's flange faces. Flip swaps
      // return/supply sides so the loop can be wired without crossing (glyph
      // mirrors with the same flip flag).
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [
        { id: "inlet", x: flipX(cx + HEAT_EXCHANGER_INLET_DX), y: cy },
        { id: "outlet", x: flipX(cx + HEAT_EXCHANGER_OUTLET_DX), y: cy },
      ];
    }
    case "pump": {
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [
        { id: "inlet", x: flipX(0), y: cy },
        { id: "outlet", x: flipX(cx + PUMP_DISCHARGE_DX), y: 0 },
      ];
    }
    case "water_source": {
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [{ id: "outlet", x: flipX(cx + WATER_SOURCE_OUTLET_DX), y: cy }];
    }
    case "air_compressor": {
      // Seat on the discharge collar face; the plant air pipe joins there.
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [{ id: "outlet", x: flipX(cx + AIR_COMPRESSOR_OUTLET_DX), y: cy }];
    }
    case "dose_utility":
    case "coagulant_utility":
    case "acid_source":
    case "base_source": {
      // Seat at the cabinet ferrule tip — plant pipe joins there (no stick-out stub).
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [{ id: "outlet", x: flipX(cx + DOSE_OUTLET_DX), y: cy }];
    }
    case "water_sink": {
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [{ id: "inlet", x: flipX(cx + WATER_SINK_INLET_DX), y: cy }];
    }
    case "membrane_cell": {
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [
        { id: "inlet", x: flipX(0), y: cy },
        { id: "outlet", x: flipX(size), y: cy },
        { id: "retentate", x: cx, y: 0 },
      ];
    }
    case "storage_tank":
    case "uv_reactor": {
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [
        { id: "inlet", x: flipX(0), y: cy },
        { id: "outlet", x: flipX(size), y: cy },
      ];
    }
    case "clarifier": {
      const flipX = (x: number) => (config.flip ? size - x : x);
      return [
        { id: "inlet", x: flipX(0), y: cy },
        { id: "outlet", x: flipX(size), y: cy },
        { id: "sludge", x: cx, y: size },
      ];
    }
  }
}

/** Handle seat in drawing px after rotation (node-local before FITTING_SCALE). */
export function fittingHandlePoint(
  config: PipeFittingConfig,
  handleId: string
): { x: number; y: number } | null {
  const seat = fittingPortSeats(config).find((p) => p.id === handleId);
  if (!seat) return null;
  return rotateBoxPoint(seat.x, seat.y, fittingDrawSize(config), config.rotation);
}

/** Unit outward leave-direction from a fitting handle (after rotation). */
export function fittingHandleOutward(
  config: PipeFittingConfig,
  handleId: string
): { dx: number; dy: number } {
  const size = fittingDrawSize(config);
  const point = fittingHandlePoint(config, handleId);
  if (!point) return { dx: 0, dy: 1 };
  const eps = 1;
  if (point.x <= eps) return { dx: -1, dy: 0 };
  if (point.x >= size - eps) return { dx: 1, dy: 0 };
  if (point.y <= eps) return { dx: 0, dy: -1 };
  if (point.y >= size - eps) return { dx: 0, dy: 1 };
  const dx = point.x - size / 2;
  const dy = point.y - size / 2;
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
  if (config.kind === "pump") {
    return EQUIPMENT_DRAW_SIZE * 0.85;
  }
  if (config.kind === "sensor") {
    return SENSOR_PORT_HALF_DX * 2;
  }
  return fittingDrawSize(config);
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
    case "valve":
      return "piping.nameValve";
    case "pump":
      return "piping.namePump";
    case "water_source":
      return "piping.nameWaterSource";
    case "water_sink":
      return "piping.nameWaterSink";
    case "air_compressor":
      return "piping.nameAirCompressor";
    case "jacket_utility":
    case "hot_water_source":
    case "cold_water_source":
      return "piping.nameJacketUtility";
    case "dose_utility":
    case "acid_source":
    case "base_source":
      return "piping.nameDoseUtility";
    case "coagulant_utility":
      return "piping.nameCoagulantUtility";
    case "membrane_cell":
      return "piping.nameMembraneCell";
    case "storage_tank":
      return "piping.nameStorageTank";
    case "uv_reactor":
      return "piping.nameUvReactor";
    case "clarifier":
      return "piping.nameClarifier";
    case "sensor":
      return PORT_ITEM_BY_KIND[config.sensorKind ?? "temperature"].labelKey;
  }
}
