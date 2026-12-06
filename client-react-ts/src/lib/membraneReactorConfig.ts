import {
  defaultFluid,
  parseBioreactorFluid,
  parseBioreactorPiping,
  type BioreactorFluid,
  type BioreactorPiping,
  type VolumeUnit,
} from "./bioreactorGeometry";

export type MembraneArchitecture =
  | "submerged_hollow_fiber"
  | "submerged_flat_sheet"
  | "slurry_photoreactor";

export type CatalystMode = "none" | "slurry" | "immobilized_membrane";

export type UvSourcePlacement = "none" | "immersed_quartz" | "external_array";

export type UvWavelengthNm = 254 | 365;

export type MembraneArchitecturePreset = {
  id: MembraneArchitecture;
  labelKey: string;
  hintKey: string;
  hasInternalMembrane: boolean;
  defaultCatalyst: CatalystMode;
  defaultUvPlacement: UvSourcePlacement;
};

export const MEMBRANE_ARCHITECTURE_PRESETS: Record<
  MembraneArchitecture,
  MembraneArchitecturePreset
> = {
  submerged_hollow_fiber: {
    id: "submerged_hollow_fiber",
    labelKey: "pmr.archHollowFiber",
    hintKey: "pmr.archHollowFiberHint",
    hasInternalMembrane: true,
    defaultCatalyst: "slurry",
    defaultUvPlacement: "immersed_quartz",
  },
  submerged_flat_sheet: {
    id: "submerged_flat_sheet",
    labelKey: "pmr.archFlatSheet",
    hintKey: "pmr.archFlatSheetHint",
    hasInternalMembrane: true,
    defaultCatalyst: "immobilized_membrane",
    defaultUvPlacement: "external_array",
  },
  slurry_photoreactor: {
    id: "slurry_photoreactor",
    labelKey: "pmr.archSlurryReactor",
    hintKey: "pmr.archSlurryReactorHint",
    hasInternalMembrane: false,
    defaultCatalyst: "slurry",
    defaultUvPlacement: "immersed_quartz",
  },
};

export const MEMBRANE_ARCHITECTURE_OPTIONS: MembraneArchitecture[] = [
  "submerged_hollow_fiber",
  "submerged_flat_sheet",
  "slurry_photoreactor",
];

export const CATALYST_MODE_OPTIONS: {
  id: CatalystMode;
  labelKey: string;
  hintKey: string;
}[] = [
  {
    id: "slurry",
    labelKey: "pmr.catalystSlurry",
    hintKey: "pmr.catalystSlurryHint",
  },
  {
    id: "immobilized_membrane",
    labelKey: "pmr.catalystImmobilized",
    hintKey: "pmr.catalystImmobilizedHint",
  },
  {
    id: "none",
    labelKey: "pmr.catalystNone",
    hintKey: "pmr.catalystNoneHint",
  },
];

export const UV_PLACEMENT_OPTIONS: {
  id: UvSourcePlacement;
  labelKey: string;
}[] = [
  { id: "immersed_quartz", labelKey: "pmr.uvImmersed" },
  { id: "external_array", labelKey: "pmr.uvExternal" },
  { id: "none", labelKey: "pmr.uvNone" },
];

export type MembraneReactorEquipment = {
  uv_lamp: boolean;
  uv_shield_baffle: boolean;
  aerator: boolean;
  stirrer: boolean;
  dosing: boolean;
  thermal_jacket: boolean;
  outflow: boolean;
  permeate_pump: boolean;
  backwash_valve: boolean;
  sensor_temperature: boolean;
  sensor_ph: boolean;
  sensor_tmp: boolean;
  sensor_uv_irradiance: boolean;
  sensor_turbidity: boolean;
};

export const MEMBRANE_EQUIPMENT_OPTIONS: {
  key: keyof MembraneReactorEquipment;
  labelKey: string;
  hintKey: string;
}[] = [
  { key: "uv_lamp", labelKey: "pmr.eqUvLamp", hintKey: "pmr.eqUvLampHint" },
  {
    key: "uv_shield_baffle",
    labelKey: "pmr.eqShieldBaffle",
    hintKey: "pmr.eqShieldBaffleHint",
  },
  { key: "aerator", labelKey: "pmr.eqAirScour", hintKey: "pmr.eqAirScourHint" },
  { key: "stirrer", labelKey: "equipment.stirrer", hintKey: "equipment.stirrerHint" },
  { key: "permeate_pump", labelKey: "pmr.eqPermeate", hintKey: "pmr.eqPermeateHint" },
  { key: "backwash_valve", labelKey: "pmr.eqBackwash", hintKey: "pmr.eqBackwashHint" },
  { key: "dosing", labelKey: "pmr.eqDosing", hintKey: "pmr.eqDosingHint" },
  {
    key: "thermal_jacket",
    labelKey: "equipment.thermalJacket",
    hintKey: "equipment.thermalJacketHint",
  },
  { key: "outflow", labelKey: "pmr.eqRetentate", hintKey: "pmr.eqRetentateHint" },
  {
    key: "sensor_tmp",
    labelKey: "pmr.eqSensorTmp",
    hintKey: "pmr.eqSensorTmpHint",
  },
  {
    key: "sensor_uv_irradiance",
    labelKey: "pmr.eqSensorUv",
    hintKey: "pmr.eqSensorUvHint",
  },
  {
    key: "sensor_turbidity",
    labelKey: "pmr.eqSensorTurbidity",
    hintKey: "pmr.eqSensorTurbidityHint",
  },
  {
    key: "sensor_temperature",
    labelKey: "equipment.sensorTemperature",
    hintKey: "equipment.sensorTemperatureHint",
  },
  {
    key: "sensor_ph",
    labelKey: "equipment.sensorPh",
    hintKey: "equipment.sensorPhHint",
  },
];

export type MembraneReactorConfig = {
  volume_m3: number | null;
  volume_unit: VolumeUnit;
  architecture: MembraneArchitecture;
  catalyst_mode: CatalystMode;
  uv_placement: UvSourcePlacement;
  uv_wavelength_nm: UvWavelengthNm;
  equipment: MembraneReactorEquipment;
  fluid: BioreactorFluid;
  piping: BioreactorPiping;
};

export function isMembraneArchitecture(
  value: unknown
): value is MembraneArchitecture {
  return (
    value === "submerged_hollow_fiber" ||
    value === "submerged_flat_sheet" ||
    value === "slurry_photoreactor"
  );
}

export function isCatalystMode(value: unknown): value is CatalystMode {
  return (
    value === "none" ||
    value === "slurry" ||
    value === "immobilized_membrane"
  );
}

export function isUvPlacement(value: unknown): value is UvSourcePlacement {
  return (
    value === "none" ||
    value === "immersed_quartz" ||
    value === "external_array"
  );
}

export function defaultMembraneEquipment(
  architecture: MembraneArchitecture = "submerged_hollow_fiber"
): MembraneReactorEquipment {
  const internalMembrane = architecture !== "slurry_photoreactor";
  return {
    uv_lamp: true,
    uv_shield_baffle: internalMembrane,
    aerator: true,
    stirrer: architecture === "slurry_photoreactor",
    dosing: true,
    thermal_jacket: false,
    outflow: true,
    permeate_pump: internalMembrane,
    backwash_valve: internalMembrane,
    sensor_temperature: true,
    sensor_ph: true,
    sensor_tmp: internalMembrane,
    sensor_uv_irradiance: true,
    sensor_turbidity: true,
  };
}

export function defaultMembranePiping(
  architecture: MembraneArchitecture = "submerged_hollow_fiber"
): BioreactorPiping {
  return {
    inlet: "right",
    outlet: "right",
    standard: "LAB",
    inletSize: "8 mm",
    outletSize: "12 mm",
    ...(architecture !== "slurry_photoreactor" ? { permeateSize: "6 mm" } : {}),
  };
}

export function defaultMembraneReactorConfig(
  architecture: MembraneArchitecture = "submerged_hollow_fiber"
): MembraneReactorConfig {
  const preset = MEMBRANE_ARCHITECTURE_PRESETS[architecture];
  return {
    volume_m3: 0.0025, // 2.5 L lab-scale default
    volume_unit: "L",
    architecture,
    catalyst_mode: preset.defaultCatalyst,
    uv_placement: preset.defaultUvPlacement,
    uv_wavelength_nm: 254,
    equipment: defaultMembraneEquipment(architecture),
    fluid: defaultFluid(),
    piping: defaultMembranePiping(architecture),
  };
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function parseMembraneReactorConfig(
  raw: unknown
): MembraneReactorConfig {
  if (!raw || typeof raw !== "object") {
    return defaultMembraneReactorConfig();
  }
  const o = raw as Record<string, unknown>;
  const nested =
    o.membrane_reactor && typeof o.membrane_reactor === "object"
      ? (o.membrane_reactor as Record<string, unknown>)
      : o;

  const architecture: MembraneArchitecture = isMembraneArchitecture(
    nested.architecture
  )
    ? nested.architecture
    : "submerged_hollow_fiber";

  const base = defaultMembraneReactorConfig(architecture);

  const volume_unit: VolumeUnit =
    nested.volume_unit === "m3" || nested.volume_unit === "L"
      ? nested.volume_unit
      : base.volume_unit;

  let volume_m3: number | null = base.volume_m3;
  if (nested.volume_m3 === null) {
    volume_m3 = null;
  } else if (
    typeof nested.volume_m3 === "number" &&
    Number.isFinite(nested.volume_m3)
  ) {
    volume_m3 = Math.max(0, nested.volume_m3);
  }

  const catalyst_mode: CatalystMode = isCatalystMode(nested.catalyst_mode)
    ? nested.catalyst_mode
    : base.catalyst_mode;

  const uv_placement: UvSourcePlacement = isUvPlacement(nested.uv_placement)
    ? nested.uv_placement
    : base.uv_placement;

  const uv_wavelength_nm: UvWavelengthNm =
    nested.uv_wavelength_nm === 365 ? 365 : 254;

  const eqRaw =
    nested.equipment && typeof nested.equipment === "object"
      ? (nested.equipment as Record<string, unknown>)
      : {};

  const eqBase = base.equipment;
  const equipment: MembraneReactorEquipment = {
    uv_lamp: asBool(eqRaw.uv_lamp, eqBase.uv_lamp),
    uv_shield_baffle: asBool(eqRaw.uv_shield_baffle, eqBase.uv_shield_baffle),
    aerator: asBool(eqRaw.aerator, eqBase.aerator),
    stirrer: asBool(eqRaw.stirrer, eqBase.stirrer),
    dosing: asBool(eqRaw.dosing, eqBase.dosing),
    thermal_jacket: asBool(eqRaw.thermal_jacket, eqBase.thermal_jacket),
    outflow: asBool(eqRaw.outflow, eqBase.outflow),
    permeate_pump: asBool(eqRaw.permeate_pump, eqBase.permeate_pump),
    backwash_valve: asBool(eqRaw.backwash_valve, eqBase.backwash_valve),
    sensor_temperature: asBool(
      eqRaw.sensor_temperature,
      eqBase.sensor_temperature
    ),
    sensor_ph: asBool(eqRaw.sensor_ph, eqBase.sensor_ph),
    sensor_tmp: asBool(eqRaw.sensor_tmp, eqBase.sensor_tmp),
    sensor_uv_irradiance: asBool(
      eqRaw.sensor_uv_irradiance,
      eqBase.sensor_uv_irradiance
    ),
    sensor_turbidity: asBool(eqRaw.sensor_turbidity, eqBase.sensor_turbidity),
  };

  const fluid = parseBioreactorFluid(nested.fluid);
  const piping = parseBioreactorPiping(nested.piping, base.piping);

  return {
    volume_m3,
    volume_unit,
    architecture,
    catalyst_mode,
    uv_placement,
    uv_wavelength_nm,
    equipment,
    fluid,
    piping,
  };
}

export function toMembraneReactorConfigPatch(
  config: MembraneReactorConfig
): { membrane_reactor: MembraneReactorConfig } {
  return { membrane_reactor: config };
}
