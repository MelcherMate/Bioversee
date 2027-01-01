import type {
  BulkSensorRow,
  BulkSliderRow,
  BulkSwitchRow,
} from "../../lib/actuators";
import { parseBioreactorConfig } from "../../lib/bioreactorGeometry";
import {
  canOperateDevice,
  type AccessibleDevice,
  type DeviceType,
} from "../../lib/devices";
import { parseMembraneReactorConfig } from "../../lib/membraneReactorConfig";
import {
  isInlineSensorDevice,
  parsePipeFittingConfig,
} from "../../lib/pipeFittings";
import { parsePlantTag } from "../../lib/plantTags";
import {
  portSensors,
  type PortSensorKind,
} from "../../lib/reactorPorts";

export type ChannelPreset = {
  name: string;
  label: string;
  unit: string;
  sample: number;
  min: number;
  max: number;
  step: number;
  decimals: number;
  installed: boolean;
};

export type SwitchPreset = {
  name: string;
  label: string;
  defaultOn: boolean;
  installed: boolean;
};

export type DeviceChannelCatalog = {
  sensors: ChannelPreset[];
  sliders: ChannelPreset[];
  switches: SwitchPreset[];
};

export type SeedProfile = "steady" | "ramp" | "alert";

type SensorSpec = Omit<ChannelPreset, "name" | "label" | "installed"> & {
  defaultLabel: string;
};

const PORT_SENSOR_SPECS: Record<PortSensorKind, SensorSpec> = {
  temperature: {
    defaultLabel: "Temperature",
    unit: "°C",
    sample: 36.8,
    min: 0,
    max: 80,
    step: 0.1,
    decimals: 2,
  },
  ph: {
    defaultLabel: "pH",
    unit: "pH",
    sample: 7.0,
    min: 0,
    max: 14,
    step: 0.01,
    decimals: 2,
  },
  dissolvedOxygen: {
    defaultLabel: "Dissolved oxygen",
    unit: "mg/L",
    sample: 6.8,
    min: 0,
    max: 20,
    step: 0.1,
    decimals: 2,
  },
  orp: {
    defaultLabel: "ORP / redox",
    unit: "mV",
    sample: 165,
    min: -500,
    max: 500,
    step: 1,
    decimals: 1,
  },
  flow: {
    defaultLabel: "Flow rate",
    unit: "L/min",
    sample: 18.5,
    min: 0,
    max: 250,
    step: 0.5,
    decimals: 1,
  },
  conductivity: {
    defaultLabel: "Conductivity",
    unit: "µS/cm",
    sample: 840,
    min: 0,
    max: 5000,
    step: 1,
    decimals: 1,
  },
  turbidity: {
    defaultLabel: "Turbidity",
    unit: "NTU",
    sample: 12.4,
    min: 0,
    max: 250,
    step: 0.1,
    decimals: 2,
  },
  ammonia: {
    defaultLabel: "Ammonia (NH4-N)",
    unit: "mg/L",
    sample: 2.2,
    min: 0,
    max: 100,
    step: 0.1,
    decimals: 2,
  },
  nitrate: {
    defaultLabel: "Nitrate (NO3-N)",
    unit: "mg/L",
    sample: 7.6,
    min: 0,
    max: 100,
    step: 0.1,
    decimals: 2,
  },
  chlorine: {
    defaultLabel: "Residual chlorine",
    unit: "mg/L",
    sample: 0.45,
    min: 0,
    max: 10,
    step: 0.05,
    decimals: 2,
  },
  cod: {
    defaultLabel: "COD / UV254",
    unit: "mg/L",
    sample: 48,
    min: 0,
    max: 600,
    step: 0.5,
    decimals: 1,
  },
  pressure: {
    defaultLabel: "Headspace pressure",
    unit: "psi",
    sample: 14.7,
    min: 0,
    max: 120,
    step: 0.1,
    decimals: 2,
  },
  level: {
    defaultLabel: "Level (ultrasonic)",
    unit: "%",
    sample: 78,
    min: 0,
    max: 100,
    step: 0.5,
    decimals: 1,
  },
  levelHydrostatic: {
    defaultLabel: "Level (hydrostatic)",
    unit: "%",
    sample: 78,
    min: 0,
    max: 100,
    step: 0.5,
    decimals: 1,
  },
  floatLevel: {
    defaultLabel: "Float level switch",
    unit: "",
    sample: 0,
    min: 0,
    max: 1,
    step: 1,
    decimals: 0,
  },
};

/** Main process vessels and inline pipe sensors belong in the bulk data uploader. */
export function isBulkTargetDevice(device: AccessibleDevice): boolean {
  if (device.type === "pipe_fitting") {
    return isInlineSensorDevice(device);
  }
  return true;
}

export function deviceTagString(device: AccessibleDevice): string | null {
  return parsePlantTag(device.config)?.full ?? null;
}

export function formatDeviceOptionLabel(device: AccessibleDevice): string {
  const tag = deviceTagString(device);
  const prefix = tag ? `[${tag}] ` : "";
  const typeLabel = device.type.replace(/_/g, " ");
  const accessSuffix = !canOperateDevice(device.role)
    ? " · view-only"
    : device.isOwner
      ? ""
      : ` · ${device.role}`;
  return `${prefix}${device.name} (${typeLabel}${accessSuffix})`;
}

/**
 * Inspects a device's live configuration (lid ports, installed equipment, type)
 * to return accurate sensor, slider, and switch presets with valid engineering bounds.
 */
export function getDeviceChannelCatalog(
  device: AccessibleDevice | null,
): DeviceChannelCatalog {
  if (!device) {
    return { sensors: [], sliders: [], switches: [] };
  }

  if (device.type === "bioreactor") {
    const cfg = parseBioreactorConfig(device.config);
    const eq = cfg.equipment;
    const lidSensors = portSensors(cfg.ports);
    const sensors: ChannelPreset[] = [];
    const seen = new Set<string>();

    for (const ps of lidSensors) {
      const spec = PORT_SENSOR_SPECS[ps.kind];
      const portSuffix = ps.repeated ? ` (Port N${ps.port})` : ` · N${ps.port}`;
      sensors.push({
        name: ps.key,
        label: `${spec.defaultLabel}${portSuffix}`,
        unit: spec.unit,
        sample: spec.sample,
        min: spec.min,
        max: spec.max,
        step: spec.step,
        decimals: spec.decimals,
        installed: true,
      });
      seen.add(ps.key);
    }

    // Tank level % is tracked on every bioreactor (Overview, SCADA, MultiUnitChart).
    sensors.push({
      name: "water_level",
      label: "Tank fill level",
      unit: "%",
      sample: 78,
      min: 0,
      max: 100,
      step: 0.5,
      decimals: 1,
      installed: true,
    });
    seen.add("water_level");

    // Offer remaining standard bioreactor channels as optional extras.
    const extraOrder: PortSensorKind[] = [
      "temperature",
      "ph",
      "pressure",
      "dissolvedOxygen",
      "orp",
      "conductivity",
      "turbidity",
      "ammonia",
      "nitrate",
      "cod",
    ];
    for (const kind of extraOrder) {
      if (seen.has(kind)) continue;
      const spec = PORT_SENSOR_SPECS[kind];
      sensors.push({
        name: kind,
        label: spec.defaultLabel,
        unit: spec.unit,
        sample: spec.sample,
        min: spec.min,
        max: spec.max,
        step: spec.step,
        decimals: spec.decimals,
        installed: false,
      });
    }

    const sliders: ChannelPreset[] = [
      {
        name: "rotor",
        label: "Mixer speed",
        unit: "rpm",
        sample: 150,
        min: 0,
        max: 300,
        step: 1,
        decimals: 0,
        installed: eq.stirrer,
      },
      {
        name: "aerator",
        label: "Aerator airflow",
        unit: "%",
        sample: 55,
        min: 0,
        max: 100,
        step: 1,
        decimals: 0,
        installed: eq.aerator,
      },
      {
        name: "water_level",
        label: "Tank fill level",
        unit: "%",
        sample: 78,
        min: 0,
        max: 100,
        step: 0.5,
        decimals: 1,
        installed: true,
      },
      {
        name: "temperature_setpoint",
        label: "Temperature setpoint",
        unit: "°C",
        sample: 37,
        min: 4,
        max: 65,
        step: 0.1,
        decimals: 1,
        installed: eq.thermal_jacket,
      },
      {
        name: "ph_setpoint",
        label: "pH setpoint",
        unit: "pH",
        sample: 7.0,
        min: 2,
        max: 12,
        step: 0.05,
        decimals: 2,
        installed: eq.dosing,
      },
    ];

    const switches: SwitchPreset[] = [
      {
        name: "switchJacketPump",
        label: "Thermal jacket circulation",
        defaultOn: true,
        installed: eq.thermal_jacket,
      },
      {
        name: "switchDoseControl",
        label: "Auto pH dose control",
        defaultOn: true,
        installed: eq.dosing,
      },
      {
        name: "switchAcidPump",
        label: "Acid pump",
        defaultOn: false,
        installed: eq.dosing,
      },
      {
        name: "switchBasePump",
        label: "Base pump",
        defaultOn: false,
        installed: eq.dosing,
      },
    ];

    return { sensors, sliders, switches };
  }

  if (device.type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(device.config);
    const eq = cfg.equipment;
    const hasUv = eq.uv_lamp && cfg.uv_placement !== "none";

    const sensors: ChannelPreset[] = [
      {
        name: "tmp",
        label: "Transmembrane pressure (TMP)",
        unit: "kPa",
        sample: 18.5,
        min: 0,
        max: 80,
        step: 0.1,
        decimals: 2,
        installed: eq.sensor_tmp,
      },
      {
        name: "uvIrradiance",
        label: "UV irradiance",
        unit: "mW/cm²",
        sample: 19.2,
        min: 0,
        max: 100,
        step: 0.1,
        decimals: 2,
        installed: eq.sensor_uv_irradiance,
      },
      {
        name: "turbidity",
        label: "Turbidity / TSS",
        unit: "NTU",
        sample: 11.5,
        min: 0,
        max: 250,
        step: 0.1,
        decimals: 2,
        installed: eq.sensor_turbidity,
      },
      {
        name: "temperature",
        label: "Temperature",
        unit: "°C",
        sample: 25.4,
        min: 0,
        max: 65,
        step: 0.1,
        decimals: 2,
        installed: eq.sensor_temperature,
      },
      {
        name: "ph",
        label: "pH",
        unit: "pH",
        sample: 7.05,
        min: 0,
        max: 14,
        step: 0.01,
        decimals: 2,
        installed: eq.sensor_ph,
      },
      {
        name: "water_level",
        label: "Tank fill level",
        unit: "%",
        sample: 85,
        min: 0,
        max: 100,
        step: 0.5,
        decimals: 1,
        installed: true,
      },
      {
        name: "mbrTankLevel",
        label: "Standalone MBR level (legacy)",
        unit: "%",
        sample: 85,
        min: 0,
        max: 100,
        step: 1,
        decimals: 0,
        installed: false,
      },
    ];

    const sliders: ChannelPreset[] = [
      {
        name: "uvIntensity",
        label: "UV lamp intensity",
        unit: "%",
        sample: 75,
        min: 0,
        max: 100,
        step: 1,
        decimals: 0,
        installed: hasUv,
      },
      {
        name: "aerator",
        label: "Air scour / aeration",
        unit: "%",
        sample: 55,
        min: 0,
        max: 100,
        step: 1,
        decimals: 0,
        installed: eq.aerator,
      },
      {
        name: "rotor",
        label: "Slurry mixer speed",
        unit: "rpm",
        sample: 95,
        min: 0,
        max: 300,
        step: 1,
        decimals: 0,
        installed: eq.stirrer,
      },
      {
        name: "water_level",
        label: "Tank fill level",
        unit: "%",
        sample: 85,
        min: 0,
        max: 100,
        step: 0.5,
        decimals: 1,
        installed: true,
      },
      {
        name: "mbrAerationLevel",
        label: "Standalone aeration level (legacy)",
        unit: "%",
        sample: 50,
        min: 0,
        max: 100,
        step: 25,
        decimals: 0,
        installed: false,
      },
    ];

    const switches: SwitchPreset[] = [
      {
        name: "uvLamp",
        label: "UV photoreactor lamp",
        defaultOn: true,
        installed: hasUv,
      },
      {
        name: "permeatePump",
        label: "Permeate suction pump",
        defaultOn: true,
        installed: eq.permeate_pump,
      },
      {
        name: "backwashValve",
        label: "Backwash pulse valve",
        defaultOn: false,
        installed: eq.backwash_valve,
      },
      {
        name: "switchJacketPump",
        label: "Thermal jacket circulation",
        defaultOn: false,
        installed: eq.thermal_jacket,
      },
      {
        name: "switchDoseControl",
        label: "Oxidant / pH dosing",
        defaultOn: false,
        installed: eq.dosing,
      },
      {
        name: "mbrFlow",
        label: "Standalone circulation (legacy)",
        defaultOn: true,
        installed: false,
      },
      {
        name: "mbrAeration",
        label: "Standalone aeration (legacy)",
        defaultOn: true,
        installed: false,
      },
    ];

    return { sensors, sliders, switches };
  }

  if (device.type === "pressure_vessel") {
    return {
      sensors: [
        {
          name: "vesselLevel",
          label: "Vessel water level",
          unit: "%",
          sample: 54,
          min: 0,
          max: 100,
          step: 0.5,
          decimals: 1,
          installed: true,
        },
        {
          name: "pressure",
          label: "Vessel pressure",
          unit: "psi",
          sample: 28.4,
          min: 0,
          max: 150,
          step: 0.1,
          decimals: 2,
          installed: false,
        },
      ],
      sliders: [
        {
          name: "vesselLevel",
          label: "Vessel water level",
          unit: "%",
          sample: 54,
          min: 0,
          max: 100,
          step: 1,
          decimals: 0,
          installed: true,
        },
      ],
      switches: [],
    };
  }

  if (device.type === "water_purifier") {
    return {
      sensors: [
        {
          name: "pufferwtlvl",
          label: "Puffer water level",
          unit: "%",
          sample: 64,
          min: 0,
          max: 100,
          step: 1,
          decimals: 0,
          installed: true,
        },
        {
          name: "turbidity",
          label: "Effluent turbidity",
          unit: "NTU",
          sample: 3.4,
          min: 0,
          max: 100,
          step: 0.1,
          decimals: 2,
          installed: false,
        },
      ],
      sliders: [
        {
          name: "agitator",
          label: "Active tank agitator",
          unit: "%",
          sample: 45,
          min: 0,
          max: 100,
          step: 1,
          decimals: 0,
          installed: true,
        },
      ],
      switches: [
        {
          name: "switchPump1",
          label: "Pump 1 (Puffer → Active)",
          defaultOn: true,
          installed: true,
        },
        {
          name: "switchPump2",
          label: "Pump 2 (Additive → Active)",
          defaultOn: false,
          installed: true,
        },
        {
          name: "switchPump3",
          label: "Pump 3 (Active → Clean)",
          defaultOn: false,
          installed: true,
        },
      ],
    };
  }

  if (device.type === "pipe_fitting" && isInlineSensorDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    const kind = cfg.sensorKind ?? "temperature";
    const spec = PORT_SENSOR_SPECS[kind];
    return {
      sensors: [
        {
          name: kind,
          label: spec.defaultLabel,
          unit: spec.unit,
          sample: spec.sample,
          min: spec.min,
          max: spec.max,
          step: spec.step,
          decimals: spec.decimals,
          installed: true,
        },
      ],
      sliders: [],
      switches: [],
    };
  }

  return { sensors: [], sliders: [], switches: [] };
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** Math.max(0, decimals);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function stripPortSuffix(channel: string): string {
  return channel.replace(/_p\d+$/, "");
}

function evaluateProfilePoint(
  preset: ChannelPreset,
  progress01: number,
  profile: SeedProfile,
  prevOffset: number,
): { value: number; nextOffset: number } {
  const baseName = stripPortSuffix(preset.name);
  const span = Math.max(1, preset.max - preset.min);

  // Correlated random-walk noise (Ornstein-Uhlenbeck style) for natural curves.
  const jitterScale =
    baseName === "ph"
      ? 0.05
      : baseName === "temperature"
        ? 0.25
        : baseName === "floatLevel"
          ? 0
          : Math.min(1.6, span * 0.015);
  const nextOffset =
    prevOffset * 0.72 + (Math.random() * 2 - 1) * jitterScale;

  let center = preset.sample;

  if (profile === "ramp") {
    const ease = 1 - Math.exp(-3.4 * progress01);
    if (baseName === "temperature") {
      center = 22.0 + (preset.sample - 22.0) * ease;
    } else if (baseName === "ph") {
      center = 7.35 - 0.42 * progress01 + 0.08 * Math.sin(progress01 * Math.PI * 3);
    } else if (baseName === "dissolvedOxygen") {
      center = 8.4 - 3.1 * ease;
    } else if (baseName === "turbidity") {
      center = 4.5 + 14.0 * progress01;
    } else if (baseName === "tmp") {
      // Gradual fouling build-up with a mid-run backwash dip.
      const cycle = progress01 < 0.62 ? progress01 / 0.62 : (progress01 - 0.62) / 0.38;
      center = 12.5 + 15.5 * cycle;
    } else if (
      baseName === "water_level" ||
      baseName === "vesselLevel" ||
      baseName === "pufferwtlvl"
    ) {
      center = preset.sample - 4 + 6 * progress01;
    } else {
      center = preset.sample * (0.86 + 0.18 * ease);
    }
  } else if (profile === "alert") {
    // Normal early run, then crosses warning/danger thresholds in final third.
    const kick = Math.max(0, (progress01 - 0.55) / 0.45);
    if (baseName === "temperature") {
      center = preset.sample + 6.8 * kick;
    } else if (baseName === "ph") {
      center = preset.sample - 1.25 * kick;
    } else if (baseName === "tmp") {
      center = 19.0 + 39.5 * kick; // crosses 55 kPa danger limit
    } else if (baseName === "turbidity") {
      center = 11.0 + 38.0 * kick;
    } else if (
      baseName === "water_level" ||
      baseName === "vesselLevel" ||
      baseName === "pufferwtlvl"
    ) {
      center = preset.sample - (preset.sample - 11) * kick;
    }
  }

  const raw = clamp(center + nextOffset, preset.min, preset.max);
  return {
    value: roundTo(raw, preset.decimals),
    nextOffset,
  };
}

export type SyntheticSeedOptions = {
  devices: AccessibleDevice[];
  userId: string;
  points: number;
  spanMinutes: number;
  profile: SeedProfile;
  includeActuators: boolean;
  includeOptionalSensors: boolean;
};

export type GeneratedBulkBundle = {
  sensors: BulkSensorRow[];
  sliders: BulkSliderRow[];
  switches: BulkSwitchRow[];
  deviceCount: number;
  channelCount: number;
};

export function generateSyntheticBulkBundle(
  opts: SyntheticSeedOptions,
): GeneratedBulkBundle {
  const writable = opts.devices.filter(
    (d) => isBulkTargetDevice(d) && canOperateDevice(d.role),
  );
  const points = Math.max(2, Math.min(500, Math.round(opts.points)));
  const spanMs = Math.max(30_000, opts.spanMinutes * 60_000);
  const stepMs = points > 1 ? spanMs / (points - 1) : 0;
  const now = Date.now();

  const sensors: BulkSensorRow[] = [];
  const sliders: BulkSliderRow[] = [];
  const switches: BulkSwitchRow[] = [];
  let totalChannels = 0;

  for (const device of writable) {
    const catalog = getDeviceChannelCatalog(device);
    let activeSensors = opts.includeOptionalSensors
      ? catalog.sensors
      : catalog.sensors.filter((s) => s.installed);
    if (activeSensors.length === 0) {
      activeSensors = catalog.sensors.slice(0, 3);
    }
    totalChannels += activeSensors.length;

    const offsets = new Map<string, number>();
    const latestByChannel = new Map<string, number>();

    for (let i = 0; i < points; i += 1) {
      const progress01 = points > 1 ? i / (points - 1) : 1;
      const ts = new Date(
        Math.round(now - spanMs + i * stepMs),
      ).toISOString();

      for (const preset of activeSensors) {
        const prev = offsets.get(preset.name) ?? 0;
        const { value, nextOffset } = evaluateProfilePoint(
          preset,
          progress01,
          opts.profile,
          prev,
        );
        offsets.set(preset.name, nextOffset);
        latestByChannel.set(preset.name, value);
        sensors.push({
          device_id: device.id,
          name: preset.name,
          value,
          user_id: opts.userId,
          created_at: ts,
          updated_at: ts,
        });
      }
    }

    if (opts.includeActuators) {
      const nowIso = new Date(now).toISOString();
      const activeSliders = opts.includeOptionalSensors
        ? catalog.sliders
        : catalog.sliders.filter((s) => s.installed);
      for (const sl of activeSliders) {
        const syncedLevel =
          sl.name === "water_level" || sl.name === "vesselLevel"
            ? latestByChannel.get(sl.name)
            : undefined;
        sliders.push({
          device_id: device.id,
          name: sl.name,
          state: syncedLevel ?? sl.sample,
          user_id: opts.userId,
          created_at: nowIso,
          updated_at: nowIso,
        });
      }

      const activeSwitches = opts.includeOptionalSensors
        ? catalog.switches
        : catalog.switches.filter((sw) => sw.installed);
      for (const sw of activeSwitches) {
        switches.push({
          device_id: device.id,
          name: sw.name,
          state: sw.defaultOn,
          user_id: opts.userId,
          created_at: nowIso,
          updated_at: nowIso,
        });
      }
    }
  }

  return {
    sensors,
    sliders,
    switches,
    deviceCount: writable.length,
    channelCount: totalChannels,
  };
}

// ---------------------------------------------------------------------------
// CSV / TSV / JSON Bulk File & Clipboard Parser
// ---------------------------------------------------------------------------

export type ParsedChannelSummary = {
  name: string;
  kind: "sensor" | "slider" | "switch";
  count: number;
};

export type ParsedBulkPayload = {
  format: "json" | "long_csv" | "multi_unit_csv" | "wide_csv" | "empty";
  sensors: BulkSensorRow[];
  sliders: BulkSliderRow[];
  switches: BulkSwitchRow[];
  channels: ParsedChannelSummary[];
  targetDeviceIds: string[];
  earliestIso: string | null;
  latestIso: string | null;
  warnings: string[];
};

const KNOWN_SWITCH_NAMES = new Set([
  "switchJacketPump",
  "switchWarmWaterPump",
  "switchColdWaterPump",
  "switchDoseControl",
  "switchAcidPump",
  "switchBasePump",
  "uvLamp",
  "permeatePump",
  "backwashValve",
  "mbrFlow",
  "mbrAeration",
  "switchPump1",
  "switchPump2",
  "switchPump3",
]);

const KNOWN_SLIDER_ONLY_NAMES = new Set([
  "rotor",
  "aerator",
  "uvIntensity",
  "temperature_setpoint",
  "ph_setpoint",
  "agitator",
  "mbrAerationLevel",
]);

const DUAL_LEVEL_NAMES = new Set(["water_level", "vesselLevel"]);

const CHANNEL_ALIASES: Record<string, string> = {
  temp: "temperature",
  temp_c: "temperature",
  temperature_c: "temperature",
  p_h: "ph",
  do: "dissolvedOxygen",
  dissolved_oxygen: "dissolvedOxygen",
  ec: "conductivity",
  ntu: "turbidity",
  nh4: "ammonia",
  no3: "nitrate",
  uv: "uvIrradiance",
  uv_irradiance: "uvIrradiance",
  transmembrane_pressure: "tmp",
  waterlevel: "water_level",
  tank_level: "water_level",
  temp_setpoint: "temperature_setpoint",
  mixer: "rotor",
  rpm: "rotor",
};

function normalizeChannelKey(
  raw: string,
  deviceType?: DeviceType | null,
): string {
  const trimmed = raw.trim().replace(/\s+\[.*?\]$|\s+\([^)]*\)$/, "").trim();
  if (!trimmed) return "";
  // Preserve exact case if it already matches known Bioversee camelCase / _pN keys.
  const lower = trimmed.toLowerCase();
  if (lower === "level") {
    if (deviceType === "pressure_vessel") return "vesselLevel";
    if (deviceType === "water_purifier") return "pufferwtlvl";
    return "water_level";
  }
  if (CHANNEL_ALIASES[lower]) {
    return CHANNEL_ALIASES[lower]!;
  }
  for (const sw of KNOWN_SWITCH_NAMES) {
    if (sw.toLowerCase() === lower) return sw;
  }
  for (const sl of KNOWN_SLIDER_ONLY_NAMES) {
    if (sl.toLowerCase() === lower) return sl;
  }
  for (const k of Object.keys(PORT_SENSOR_SPECS)) {
    if (k.toLowerCase() === lower) return k;
  }
  return trimmed;
}

function parseFlexibleBoolean(raw: unknown): boolean | null {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") {
    if (raw === 1) return true;
    if (raw === 0) return false;
    return null;
  }
  if (typeof raw === "string") {
    const v = raw.trim().toLowerCase();
    if (v === "true" || v === "on" || v === "yes" || v === "1") return true;
    if (v === "false" || v === "off" || v === "no" || v === "0") return false;
  }
  return null;
}

function parseFlexibleNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Support decimal comma (e.g. "36,8") when no decimal dot is present.
  const normalized =
    trimmed.includes(",") && !trimmed.includes(".")
      ? trimmed.replace(",", ".")
      : trimmed;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function parseFlexibleTimestamp(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    // Seconds vs milliseconds epoch heuristic
    const ms = raw < 1e11 ? raw * 1000 : raw;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return null;
    if (/^\d+(\.\d+)?$/.test(s)) {
      return parseFlexibleTimestamp(Number(s));
    }
    const ms = Date.parse(s);
    if (!Number.isNaN(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return null;
}

function detectDelimiter(headerLine: string): string {
  let inQuotes = false;
  const counts: Record<string, number> = { "\t": 0, ",": 0, ";": 0 };
  for (let i = 0; i < headerLine.length; i += 1) {
    const ch = headerLine[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && ch in counts) {
      counts[ch]! += 1;
    }
  }
  if (counts["\t"]! > 0 && counts["\t"]! >= counts[","]! && counts["\t"]! >= counts[";"]!) {
    return "\t";
  }
  if (counts[";"]! > counts[","]!) {
    return ";";
  }
  return ",";
}

function parseDelimitedRows(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const firstNonEmpty =
    cleaned
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith("#")) ?? "";
  if (!firstNonEmpty) return [];

  const delim = detectDelimiter(firstNonEmpty);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      field = "";
      const nonComment =
        row.some((c) => c.length > 0) && !(row[0]?.startsWith("#") ?? false);
      if (nonComment) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0) && !(row[0]?.startsWith("#") ?? false)) {
      rows.push(row);
    }
  }

  return rows;
}

function resolveDeviceByRef(
  ref: string | undefined,
  writableDevices: AccessibleDevice[],
  fallbackDevice: AccessibleDevice | null,
): AccessibleDevice | null {
  if (!ref || !ref.trim()) return fallbackDevice;
  const key = ref.trim().toLowerCase();
  for (const d of writableDevices) {
    if (d.id.toLowerCase() === key) return d;
    if (d.name.trim().toLowerCase() === key) return d;
    const tag = deviceTagString(d);
    if (tag && tag.toLowerCase() === key) return d;
  }
  return null;
}

export type ParseBulkOptions = {
  rawText: string;
  defaultDevice: AccessibleDevice | null;
  writableDevices: AccessibleDevice[];
  userId: string;
  fallbackIntervalSec?: number;
};

export function parseBulkUploadText(
  opts: ParseBulkOptions,
): ParsedBulkPayload {
  const trimmed = opts.rawText.replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    return {
      format: "empty",
      sensors: [],
      sliders: [],
      switches: [],
      channels: [],
      targetDeviceIds: [],
      earliestIso: null,
      latestIso: null,
      warnings: [],
    };
  }

  const stepMs = Math.max(1, opts.fallbackIntervalSec ?? 60) * 1000;
  const sensors: BulkSensorRow[] = [];
  const sliders: BulkSliderRow[] = [];
  const switches: BulkSwitchRow[] = [];
  const warnings: string[] = [];
  const channelCounts = new Map<string, ParsedChannelSummary>();
  const latestDualLevel = new Map<string, { deviceId: string; name: string; value: number; ts: string }>();

  const bumpChannel = (kind: "sensor" | "slider" | "switch", name: string) => {
    const key = `${kind}:${name}`;
    const cur = channelCounts.get(key);
    if (cur) {
      cur.count += 1;
    } else {
      channelCounts.set(key, { name, kind, count: 1 });
    }
  };

  const pushRecord = (
    device: AccessibleDevice | null,
    rawName: string,
    rawValue: unknown,
    tsIso: string,
    explicitKind?: string,
    lineNum?: number,
  ) => {
    if (!device) {
      if (warnings.length < 8) {
        warnings.push(
          lineNum
            ? `Row ${lineNum}: No writable target device matched.`
            : "Skipped row with no writable target device.",
        );
      }
      return;
    }
    const name = normalizeChannelKey(rawName, device.type);
    if (!name) return;

    const kindHint = explicitKind?.trim().toLowerCase();
    const isSwitch =
      kindHint === "switch" ||
      (!kindHint && KNOWN_SWITCH_NAMES.has(name));
    const isSlider =
      kindHint === "slider" ||
      (!kindHint && KNOWN_SLIDER_ONLY_NAMES.has(name));

    if (isSwitch) {
      const b = parseFlexibleBoolean(rawValue);
      if (b === null) {
        if (warnings.length < 8) {
          warnings.push(
            `Row ${lineNum ?? "?"}: Invalid boolean "${String(rawValue)}" for switch "${name}".`,
          );
        }
        return;
      }
      switches.push({
        device_id: device.id,
        name,
        state: b,
        user_id: opts.userId,
        created_at: tsIso,
        updated_at: tsIso,
      });
      bumpChannel("switch", name);
      return;
    }

    // If rawValue is boolean ("true"/"false") on an unknown channel without kindHint, treat as switch.
    if (!kindHint && typeof rawValue === "boolean") {
      switches.push({
        device_id: device.id,
        name,
        state: rawValue,
        user_id: opts.userId,
        created_at: tsIso,
        updated_at: tsIso,
      });
      bumpChannel("switch", name);
      return;
    }

    const num = parseFlexibleNumber(rawValue);
    if (num === null) {
      const maybeBool = !kindHint ? parseFlexibleBoolean(rawValue) : null;
      if (maybeBool !== null && typeof rawValue === "string" && !/^[01]$/.test(rawValue.trim())) {
        switches.push({
          device_id: device.id,
          name,
          state: maybeBool,
          user_id: opts.userId,
          created_at: tsIso,
          updated_at: tsIso,
        });
        bumpChannel("switch", name);
        return;
      }
      if (warnings.length < 8) {
        warnings.push(
          `Row ${lineNum ?? "?"}: Non-numeric value "${String(rawValue)}" for "${name}".`,
        );
      }
      return;
    }

    if (isSlider) {
      sliders.push({
        device_id: device.id,
        name,
        state: num,
        user_id: opts.userId,
        created_at: tsIso,
        updated_at: tsIso,
      });
      bumpChannel("slider", name);
      return;
    }

    sensors.push({
      device_id: device.id,
      name,
      value: num,
      user_id: opts.userId,
      created_at: tsIso,
      updated_at: tsIso,
    });
    bumpChannel("sensor", name);

    if (DUAL_LEVEL_NAMES.has(name)) {
      const dKey = `${device.id}:${name}`;
      const prev = latestDualLevel.get(dKey);
      if (!prev || Date.parse(tsIso) >= Date.parse(prev.ts)) {
        latestDualLevel.set(dKey, {
          deviceId: device.id,
          name,
          value: num,
          ts: tsIso,
        });
      }
    }
  };

  let format: ParsedBulkPayload["format"] = "wide_csv";

  // 1. JSON format detection
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    format = "json";
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const now = Date.now();

      const ingestArray = (items: unknown[], forcedKind?: string, total = items.length) => {
        items.forEach((item, idx) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return;
          const rec = item as Record<string, unknown>;
          const devRef =
            (rec.device_id as string | undefined) ??
            (rec.deviceId as string | undefined) ??
            (rec.device as string | undefined) ??
            (rec.tag as string | undefined);
          const device = resolveDeviceByRef(
            devRef,
            opts.writableDevices,
            opts.defaultDevice,
          );
          const ts =
            parseFlexibleTimestamp(
              rec.created_at ?? rec.createdAt ?? rec.timestamp ?? rec.time ?? rec.ts,
            ) ??
            new Date(now - Math.max(0, total - 1 - idx) * stepMs).toISOString();

          const nameField =
            rec.name ?? rec.channel ?? rec.sensor ?? rec.signal ?? rec.metric;
          const valField = rec.value ?? rec.state ?? rec.reading;
          if (typeof nameField === "string") {
            pushRecord(
              device,
              nameField,
              valField,
              ts,
              forcedKind ?? (typeof rec.kind === "string" ? rec.kind : undefined),
              idx + 1,
            );
          } else {
            // Wide JSON object: { "timestamp": "...", "temperature": 36.8, "ph": 7.0 }
            for (const [k, v] of Object.entries(rec)) {
              if (
                k === "timestamp" ||
                k === "created_at" ||
                k === "createdAt" ||
                k === "time" ||
                k === "ts" ||
                k === "device" ||
                k === "device_id" ||
                k === "deviceId" ||
                k === "tag"
              ) {
                continue;
              }
              pushRecord(device, k, v, ts, forcedKind, idx + 1);
            }
          }
        });
      };

      if (Array.isArray(parsed)) {
        ingestArray(parsed);
      } else if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        let handledBundle = false;
        if (Array.isArray(obj.sensors)) {
          ingestArray(obj.sensors, "sensor");
          handledBundle = true;
        }
        if (Array.isArray(obj.sliders)) {
          ingestArray(obj.sliders, "slider");
          handledBundle = true;
        }
        if (Array.isArray(obj.switches)) {
          ingestArray(obj.switches, "switch");
          handledBundle = true;
        }
        if (Array.isArray(obj.rows) || Array.isArray(obj.data)) {
          ingestArray((obj.rows ?? obj.data) as unknown[]);
          handledBundle = true;
        }
        if (!handledBundle) {
          ingestArray([obj]);
        }
      }
    } catch (err) {
      warnings.push(
        `Invalid JSON: ${err instanceof Error ? err.message : "Could not parse JSON"}`,
      );
    }
  } else {
    // 2. CSV / TSV formats
    const table = parseDelimitedRows(trimmed);
    if (table.length < 2) {
      warnings.push("Enter a header row plus at least one data row.");
    } else {
      const headers = table[0]!;
      const lowerHeaders = headers.map((h) => h.toLowerCase().trim());
      const dataRows = table.slice(1);
      const now = Date.now();

      const tsIdx = lowerHeaders.findIndex((h) =>
        ["timestamp", "created_at", "time", "datetime", "date", "ts"].includes(h),
      );
      const nameIdx = lowerHeaders.findIndex((h) =>
        ["name", "channel", "sensor", "signal", "metric", "stream"].includes(h),
      );
      const valIdx = lowerHeaders.findIndex((h) =>
        ["value", "state", "reading", "val"].includes(h),
      );
      const kindIdx = lowerHeaders.findIndex((h) =>
        ["kind", "type", "table"].includes(h),
      );
      const devIdx = lowerHeaders.findIndex((h) =>
        ["device", "device_id", "deviceid", "tag", "unit"].includes(h),
      );

      // Format 2A: Long / Tidy CSV (timestamp?, name, value, kind?, device?)
      if (nameIdx !== -1 && valIdx !== -1) {
        format = "long_csv";
        dataRows.forEach((cols, rIdx) => {
          const rawName = cols[nameIdx] ?? "";
          const rawVal = cols[valIdx] ?? "";
          if (!rawName && !rawVal) return;
          const ts =
            (tsIdx !== -1 ? parseFlexibleTimestamp(cols[tsIdx]) : null) ??
            new Date(
              now - Math.max(0, dataRows.length - 1 - rIdx) * stepMs,
            ).toISOString();
          const devRef = devIdx !== -1 ? cols[devIdx] : undefined;
          const device = devRef
            ? resolveDeviceByRef(devRef, opts.writableDevices, null) ??
              opts.defaultDevice
            : opts.defaultDevice;
          const kind = kindIdx !== -1 ? cols[kindIdx] : undefined;
          pushRecord(device, rawName, rawVal, ts, kind, rIdx + 2);
        });
      } else {
        // Format 2B: Multi-Unit Export CSV (`TAG (channel)`) or Wide Multi-Channel CSV
        const multiUnitPattern = /^(.+?)\s*\(([A-Za-z0-9_]+)\)$/;
        const colSpecs = headers.map((header, cIdx) => {
          if (cIdx === tsIdx || cIdx === devIdx) return null;
          const match = header.match(multiUnitPattern);
          if (match) {
            const unitRef = match[1]!.trim();
            const channelName = match[2]!.trim();
            const matchedDevice =
              resolveDeviceByRef(unitRef, opts.writableDevices, null) ??
              opts.defaultDevice;
            return {
              colIdx: cIdx,
              channel: channelName,
              device: matchedDevice,
              isMultiUnit: true,
            };
          }
          return {
            colIdx: cIdx,
            channel: header,
            device: null as AccessibleDevice | null,
            isMultiUnit: false,
          };
        });

        if (colSpecs.some((c) => c?.isMultiUnit)) {
          format = "multi_unit_csv";
        } else {
          format = "wide_csv";
        }

        dataRows.forEach((cols, rIdx) => {
          const ts =
            (tsIdx !== -1 ? parseFlexibleTimestamp(cols[tsIdx]) : null) ??
            new Date(
              now - Math.max(0, dataRows.length - 1 - rIdx) * stepMs,
            ).toISOString();
          const rowDevice =
            devIdx !== -1 && cols[devIdx]
              ? resolveDeviceByRef(cols[devIdx], opts.writableDevices, null) ??
                opts.defaultDevice
              : opts.defaultDevice;

          for (const spec of colSpecs) {
            if (!spec) continue;
            const cell = cols[spec.colIdx];
            if (cell == null || cell === "") continue;
            pushRecord(
              spec.device ?? rowDevice,
              spec.channel,
              cell,
              ts,
              undefined,
              rIdx + 2,
            );
          }
        });
      }
    }
  }

  // Keep tank fill slider synced with the final imported water_level / vesselLevel reading.
  for (const lvl of latestDualLevel.values()) {
    const alreadyHasSlider = sliders.some(
      (s) => s.device_id === lvl.deviceId && s.name === lvl.name,
    );
    if (!alreadyHasSlider) {
      sliders.push({
        device_id: lvl.deviceId,
        name: lvl.name,
        state: clamp(lvl.value, 0, 100),
        user_id: opts.userId,
        created_at: lvl.ts,
        updated_at: lvl.ts,
      });
      bumpChannel("slider", lvl.name);
    }
  }

  const allTimestamps = [
    ...sensors.map((r) => r.created_at),
    ...sliders.map((r) => r.created_at),
    ...switches.map((r) => r.created_at),
  ]
    .filter((t): t is string => Boolean(t))
    .map((t) => Date.parse(t))
    .filter((n) => Number.isFinite(n));

  const earliestIso =
    allTimestamps.length > 0
      ? new Date(Math.min(...allTimestamps)).toISOString()
      : null;
  const latestIso =
    allTimestamps.length > 0
      ? new Date(Math.max(...allTimestamps)).toISOString()
      : null;

  const targetDeviceIds = [
    ...new Set([
      ...sensors.map((r) => r.device_id),
      ...sliders.map((r) => r.device_id),
      ...switches.map((r) => r.device_id),
    ]),
  ];

  return {
    format,
    sensors,
    sliders,
    switches,
    channels: [...channelCounts.values()],
    targetDeviceIds,
    earliestIso,
    latestIso,
    warnings,
  };
}

/** Builds a ready-to-edit sample CSV template tailored to the selected device. */
export function buildSampleCsvTemplate(device: AccessibleDevice | null): string {
  const catalog = getDeviceChannelCatalog(device);
  const installedSensors = catalog.sensors.filter((s) => s.installed);
  const activeSensors =
    installedSensors.length > 0
      ? installedSensors
      : catalog.sensors.slice(0, 3);

  if (activeSensors.length === 0) {
    const now = Date.now();
    return [
      "timestamp,temperature,ph,water_level",
      `${new Date(now - 120_000).toISOString()},36.5,7.04,78`,
      `${new Date(now - 60_000).toISOString()},36.8,7.01,78`,
      `${new Date(now).toISOString()},37.0,6.99,78`,
    ].join("\n");
  }

  const headers = ["timestamp", ...activeSensors.map((s) => s.name)];
  const now = Date.now();
  const rows: string[] = [headers.join(",")];

  for (let i = 5; i >= 0; i -= 1) {
    const ts = new Date(now - i * 60_000).toISOString();
    const vals = activeSensors.map((s) => {
      const progress = (5 - i) / 5;
      const { value } = evaluateProfilePoint(s, progress, "steady", 0);
      return String(value);
    });
    rows.push([ts, ...vals].join(","));
  }

  return rows.join("\n");
}
