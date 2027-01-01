/**
 * PLC wiring plan: turns the plant designed on the website into an I/O list,
 * a channel assignment on the chosen controller, and a parts list.
 *
 * Pure functions only; the setup page owns persistence and display.
 */
import type { AccessibleDevice } from "./devices";
import { parseProcessVesselConfig } from "./processVesselConfig";
import {
  isDoseUtilityKind,
  isJacketUtilityKind,
  parsePipeFittingConfig,
} from "./pipeFittings";
import { parseBioreactorConfig } from "./bioreactorGeometry";
import { parseMembraneReactorConfig } from "./membraneReactorConfig";
import { parsePlantTag } from "./plantTags";
import { PORT_ITEM_BY_KIND, portSensors } from "./reactorPorts";

/** Electrical class of a signal, as seen from the controller. */
export type ElectricalClass = "do" | "di" | "ao" | "ai" | "rtd";

export const ELECTRICAL_CLASSES: ElectricalClass[] = [
  "do",
  "di",
  "ao",
  "ai",
  "rtd",
];

export type PlanPlatform =
  | "raspberry_pi"
  | "revpi_connect"
  | "revpi_core"
  | "revpi_compact";

export const PLAN_PLATFORMS: PlanPlatform[] = [
  "revpi_connect",
  "revpi_core",
  "revpi_compact",
  "raspberry_pi",
];

export type PlanModuleType =
  | "revpi_dio"
  | "revpi_di"
  | "revpi_do"
  | "revpi_aio"
  | "revpi_mio"
  | "gpio"
  | "mcp23017"
  | "ads1115"
  | "mcp4728"
  | "onewire";

/** RevPi I/O modules the plan can start from (user selection). */
export const PLAN_REVPI_MODULES: PlanModuleType[] = [
  "revpi_dio",
  "revpi_di",
  "revpi_do",
  "revpi_aio",
  "revpi_mio",
];

export function defaultPlanModules(platform: PlanPlatform): PlanModuleType[] {
  if (platform === "revpi_compact") return ["revpi_mio"];
  if (platform === "raspberry_pi") return [];
  return ["revpi_dio", "revpi_aio"];
}

export type PlanSignal = {
  /** `${deviceId}:${key}` — stable across plan rebuilds. */
  id: string;
  deviceId: string;
  /** Plant tag, or the device name when untagged. */
  tag: string;
  deviceName: string;
  key: string;
  /** i18n key for the signal label. */
  labelKey: string;
  /** Values for the label (a sensor that is on the lid more than once names its port). */
  labelParams?: Record<string, string | number>;
  /** Name the Pi agent uses for this actuator / sensor. */
  agentName: string;
  cls: ElectricalClass;
  /** Optional feedback input (off by default). */
  feedback: boolean;
  /** Symbolic channel name to give the I/O point in piCtory / the wizard. */
  symbol: string;
};

type SignalDef = {
  key: string;
  agentName?: string;
  cls: ElectricalClass;
  feedback?: boolean;
  labelKey?: string;
  labelParams?: Record<string, string | number>;
};

function def(
  key: string,
  cls: ElectricalClass,
  agentName?: string,
  feedback = false
): SignalDef {
  return { key, cls, agentName, feedback };
}

function tagSymbol(tag: string, fallback: string): string {
  const cleaned = tag.replace(/[^A-Za-z0-9]+/g, "");
  return cleaned || fallback.replace(/[^A-Za-z0-9]+/g, "").slice(0, 8) || "DEV";
}

/**
 * Signals per device. Reactors only carry their own motors and probes: the
 * jacket is heated / cooled by the Heat exchanger unit and acid / base come
 * from the Dosing pump unit, so those outputs belong to the units.
 */
function signalDefsFor(device: AccessibleDevice): SignalDef[] {
  if (device.type === "bioreactor") {
    const cfg = parseBioreactorConfig(device.config);
    const eq = cfg.equipment;
    // Every sensor in a lid port is an input; the first of a kind keeps the
    // plain name (temperature, ph, …) so existing data streams and wiring stay.
    const sensors: SignalDef[] = portSensors(cfg.ports).map((ps) => ({
      key: ps.key,
      agentName: ps.key,
      cls: ps.meta.cls ?? "ai",
      ...(ps.repeated
        ? { labelKey: "wiring.sig.atPort", labelParams: { kind: ps.kind, port: ps.port } }
        : { labelKey: `wiring.sig.${ps.kind}` }),
    }));
    return [
      ...(eq.stirrer ? [def("rotor", "ao", "rotor")] : []),
      ...(eq.aerator ? [def("aerator", "ao", "aerator")] : []),
      ...sensors,
    ];
  }
  if (device.type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(device.config);
    const eq = cfg.equipment;
    const hasUv = eq.uv_lamp && cfg.uv_placement !== "none";
    return [
      ...(hasUv ? [def("uvLamp", "do", "uvLamp")] : []),
      ...(hasUv ? [def("uvIntensity", "ao", "uvIntensity")] : []),
      ...(eq.permeate_pump ? [def("permeatePump", "do", "permeatePump")] : []),
      ...(eq.backwash_valve ? [def("backwashValve", "do", "backwashValve")] : []),
      ...(eq.stirrer ? [def("rotor", "ao", "rotor")] : []),
      ...(eq.aerator ? [def("aerator", "ao", "aerator")] : []),
      ...(eq.sensor_temperature ? [def("temperature", "rtd", "temperature")] : []),
      ...(eq.sensor_ph ? [def("ph", "ai", "ph")] : []),
      ...(eq.sensor_tmp ? [def("tmp", "ai", "tmp")] : []),
      ...(eq.sensor_uv_irradiance
        ? [def("uvIrradiance", "ai", "uvIrradiance")]
        : []),
      ...(eq.sensor_turbidity ? [def("turbidity", "ai", "turbidity")] : []),
    ];
  }
  if (device.type === "pipe_fitting") {
    const cfg = parsePipeFittingConfig(device.config, device);
    const kind = cfg.kind;
    if (kind === "sensor") {
      const sk = cfg.sensorKind ?? "temperature";
      const meta = PORT_ITEM_BY_KIND[sk] ?? PORT_ITEM_BY_KIND.temperature;
      return [
        {
          key: sk,
          agentName: sk,
          cls: meta.cls ?? "ai",
          labelKey: `wiring.sig.${sk}`,
        },
      ];
    }
    if (kind === "valve") {
      return [
        def("position", "ao", "valvePosition"),
        def("positionFb", "ai", "valvePositionFeedback", true),
      ];
    }
    if (kind === "pump") {
      return [def("run", "do", "pumpRun"), def("runFb", "di", "pumpRunning", true)];
    }
    if (kind === "air_compressor") {
      return [
        def("run", "do", "compressorRun"),
        def("runFb", "di", "compressorRunning", true),
      ];
    }
    if (kind === "water_source" || kind === "membrane_cell") {
      return [def("open", "do", "open"), def("openFb", "di", "openFeedback", true)];
    }
    if (kind === "uv_reactor") {
      return [
        def("run", "do", "uvLampRun"),
        def("runFb", "di", "uvLampRunning", true),
        def("uvIntensity", "ai", "uvIntensity"),
      ];
    }
    if (kind === "storage_tank" || kind === "clarifier") {
      // Like a bioreactor: every sensor in a lid / bridge nozzle is an input (the
      // first of a kind keeps the plain stream name), plus the drives the vessel
      // is built with. Jacket and dose outputs belong to the Heat exchanger and
      // Dosing pump units piped to it.
      const pv = parseProcessVesselConfig(device.config);
      const sensors: SignalDef[] = portSensors(pv.ports).map((ps) => ({
        key: ps.key,
        agentName: ps.key,
        cls: ps.meta.cls ?? "ai",
        ...(ps.repeated
          ? { labelKey: "wiring.sig.atPort", labelParams: { kind: ps.kind, port: ps.port } }
          : { labelKey: `wiring.sig.${ps.kind}` }),
      }));
      if (kind === "storage_tank") {
        const eq = pv.storage_equipment;
        return [
          ...(eq.outflow ? [def("open", "do", "open")] : []),
          ...(eq.cip_spray ? [def("cipSpray", "do", "cipSpray")] : []),
          ...sensors,
        ];
      }
      const eq = pv.clarifier_equipment;
      return [
        ...(eq.effluent_launder ? [def("open", "do", "open")] : []),
        ...(eq.scraper_drive
          ? [{ ...def("scraperRun", "do", "clarifierScraper"), labelKey: "wiring.sig.clarifierScraper" }]
          : []),
        ...(eq.floc_mixer ? [def("flocMixer", "ao", "flocMixer")] : []),
        ...(eq.sludge_blowdown ? [def("sludgeValve", "do", "sludgeValve")] : []),
        ...sensors,
      ];
    }
    if (isJacketUtilityKind(kind)) {
      return [
        def("circPump", "do", "jacketCirculation"),
        def("heating", "do", "jacketHeating"),
        def("cooling", "do", "jacketCooling"),
      ];
    }
    if (kind === "coagulant_utility") {
      return [def("enable", "do", "enable")];
    }
    if (isDoseUtilityKind(kind)) {
      return [def("doseAcid", "do", "doseAcid"), def("doseBase", "do", "doseBase")];
    }
  }
  return [];
}

/** Every signal the plant needs, in plant order (by tag, then name). */
export function collectPlanSignals(devices: AccessibleDevice[]): PlanSignal[] {
  const rows = devices.map((device) => {
    const tag = parsePlantTag(device.config)?.full ?? "";
    return { device, tag, label: tag || device.name };
  });
  rows.sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" })
  );
  const out: PlanSignal[] = [];
  for (const { device, tag, label } of rows) {
    const symbolBase = tagSymbol(tag || device.name, device.id);
    for (const d of signalDefsFor(device)) {
      out.push({
        id: `${device.id}:${d.key}`,
        deviceId: device.id,
        tag: label,
        deviceName: device.name,
        key: d.key,
        labelKey: d.labelKey ?? `wiring.sig.${d.key}`,
        ...(d.labelParams ? { labelParams: d.labelParams } : {}),
        agentName: d.agentName ?? d.key,
        cls: d.cls,
        feedback: Boolean(d.feedback),
        symbol: `${symbolBase}_${d.key}`,
      });
    }
  }
  return out;
}

// --- Hardware model -------------------------------------------------------

type Channel = { id: string; terminal: string };

type ModuleInstance = {
  /** `${type}#${index}`: stable key stored with the channel assignment. */
  key: string;
  type: PlanModuleType;
  index: number;
  label: string;
  /** I²C address or similar, when the module has one. */
  address: string | null;
  /** True when the plant needs it but the user has not selected it. */
  extra: boolean;
  classes: Partial<Record<ElectricalClass, Channel[]>>;
  /** Channel id -> signal id. DO and DI can share the same pins. */
  used: Map<string, string>;
  /** Channels are created on demand (1-Wire bus). */
  unlimited?: boolean;
};

function chans(prefix: string, n: number, id = (i: number) => `${prefix}${i}`) {
  return Array.from({ length: n }, (_, i) => ({
    id: id(i + 1),
    terminal: `${prefix}${i + 1}`,
  }));
}

/** BCM numbers usable as plain digital pins, with their 40-pin header number. */
const PI_DIGITAL_PINS: { bcm: number; pin: number }[] = [
  { bcm: 17, pin: 11 },
  { bcm: 27, pin: 13 },
  { bcm: 22, pin: 15 },
  { bcm: 23, pin: 16 },
  { bcm: 24, pin: 18 },
  { bcm: 25, pin: 22 },
  { bcm: 5, pin: 29 },
  { bcm: 6, pin: 31 },
  { bcm: 16, pin: 36 },
  { bcm: 20, pin: 38 },
  { bcm: 21, pin: 40 },
  { bcm: 26, pin: 37 },
];

/** The Pi has two independent hardware PWM channels (GPIO18 and GPIO13). */
const PI_PWM_PINS: { bcm: number; pin: number; name: string }[] = [
  { bcm: 18, pin: 12, name: "PWM0" },
  { bcm: 13, pin: 33, name: "PWM1" },
];

export const PI_ADS_LIMIT = 4;

function makeModule(
  type: PlanModuleType,
  index: number,
  extra: boolean
): ModuleInstance {
  const base = {
    key: `${type}#${index}`,
    type,
    index,
    extra,
    used: new Map<string, string>(),
    address: null as string | null,
  };
  switch (type) {
    case "revpi_dio":
      return {
        ...base,
        label: `RevPi DIO #${index}`,
        classes: {
          do: chans("O_", 14),
          di: chans("I_", 14),
        },
      };
    case "revpi_di":
      return {
        ...base,
        label: `RevPi DI #${index}`,
        classes: { di: chans("I_", 16) },
      };
    case "revpi_do":
      return {
        ...base,
        label: `RevPi DO #${index}`,
        classes: { do: chans("O_", 16) },
      };
    case "revpi_aio":
      return {
        ...base,
        label: `RevPi AIO #${index}`,
        classes: {
          ai: chans("AI ", 4, (i) => `AI${i}`),
          ao: chans("AO ", 2, (i) => `AO${i}`),
          rtd: chans("RTD ", 2, (i) => `RTD${i}`),
        },
      };
    case "revpi_mio": {
      const dio = chans("DIO ", 4, (i) => `DIO${i}`);
      return {
        ...base,
        label: `RevPi MIO #${index}`,
        classes: {
          do: dio,
          di: dio,
          ai: chans("AI ", 8, (i) => `AI${i}`),
          ao: chans("AO ", 8, (i) => `AO${i}`),
        },
      };
    }
    case "gpio": {
      const digital = PI_DIGITAL_PINS.map((p) => ({
        id: `GPIO${p.bcm}`,
        terminal: `GPIO${p.bcm} (pin ${p.pin})`,
      }));
      return {
        ...base,
        label: "Raspberry Pi 40-pin header",
        classes: {
          do: digital,
          di: digital,
          ao: PI_PWM_PINS.map((p) => ({
            id: `GPIO${p.bcm}`,
            terminal: `GPIO${p.bcm} (pin ${p.pin}) ${p.name}`,
          })),
        },
      };
    }
    case "mcp23017": {
      const pins = [
        ...Array.from({ length: 8 }, (_, i) => `GPA${i}`),
        ...Array.from({ length: 8 }, (_, i) => `GPB${i}`),
      ].map((id) => ({ id, terminal: id }));
      return {
        ...base,
        label: `MCP23017 I/O expander #${index}`,
        address: `0x${(0x20 + index - 1).toString(16)}`,
        classes: { do: pins, di: pins },
      };
    }
    case "ads1115":
      return {
        ...base,
        label: `ADS1115 ADC #${index}`,
        address: `0x${(0x48 + index - 1).toString(16)}`,
        classes: {
          ai: [0, 1, 2, 3].map((i) => ({ id: `A${i}`, terminal: `A${i}` })),
        },
      };
    case "mcp4728":
      return {
        ...base,
        label: `MCP4728 DAC #${index}`,
        address: `0x${(0x60 + index - 1).toString(16)}`,
        classes: {
          ao: ["A", "B", "C", "D"].map((c) => ({ id: `CH${c}`, terminal: `CH ${c}` })),
        },
      };
    case "onewire":
      return {
        ...base,
        label: "1-Wire bus (GPIO4)",
        classes: { rtd: [] },
        unlimited: true,
      };
  }
}

function expansionFor(
  platform: PlanPlatform,
  cls: ElectricalClass
): PlanModuleType {
  if (platform === "raspberry_pi") {
    if (cls === "do" || cls === "di") return "mcp23017";
    if (cls === "ao") return "mcp4728";
    if (cls === "ai") return "ads1115";
    return "onewire";
  }
  if (cls === "do" || cls === "di") return "revpi_dio";
  return "revpi_aio";
}

// --- Plan -----------------------------------------------------------------

export type PlanRow = {
  signal: PlanSignal;
  /** Class actually wired (a temperature set to 4–20 mA becomes `ai`). */
  cls: ElectricalClass;
  moduleKey: string;
  moduleLabel: string;
  /** Printed terminal / pin on the module. */
  terminal: string;
  /** Pi: BCM / expander pin id, RevPi: channel id. */
  channelId: string;
};

/** One channel of a module, for the board view. */
export type PlanModuleChannel = {
  id: string;
  terminal: string;
  classes: ElectricalClass[];
  /** Signal ids on this channel (more than one is a conflict). */
  usedBy: string[];
};

export type PlanModule = {
  key: string;
  type: PlanModuleType;
  label: string;
  address: string | null;
  extra: boolean;
  rows: PlanRow[];
  channels: PlanModuleChannel[];
};

/**
 * `taken`: two signals share one channel. `wrong_type`: the chosen channel
 * can't carry this kind of signal. `missing_module`: the chosen channel is on
 * a module this controller can't have.
 */
export type PlanConflictKind = "taken" | "wrong_type" | "missing_module";

export type PlanConflict = {
  signalId: string;
  kind: PlanConflictKind;
  /** `moduleKey|channelId` the conflict is about. */
  pin: string;
  /** Printed terminal, when the channel exists. */
  terminal: string | null;
  /** Other signals on the same channel (kind `taken`). */
  others: string[];
};

/** A channel a signal of one class can be moved to. */
export type PlanChannelOption = {
  /** `moduleKey|channelId` */
  pin: string;
  moduleKey: string;
  moduleLabel: string;
  channelId: string;
  terminal: string;
  /** Signal ids on this channel right now. */
  usedBy: string[];
};

/** `add` is how many of `qty` the user still has to buy (0 = already owned). */
export type PlanPart = { name: string; qty: number; add: number };

export type WiringPlan = {
  platform: PlanPlatform;
  modules: PlanModule[];
  /** Wired rows in module / terminal order. */
  rows: PlanRow[];
  /** Signals present in the plant but switched off in the plan. */
  skipped: PlanSignal[];
  parts: PlanPart[];
  counts: Record<ElectricalClass, number>;
  warnings: string[];
  /** Persist and pass back as `previous` so wired channels never move. */
  assignments: Record<string, string>;
  /** Pins that clash or can't be honoured. Sending is blocked while any exist. */
  conflicts: PlanConflict[];
  /** Channels each class can be pinned to (1-Wire probes are not pinnable). */
  options: Record<ElectricalClass, PlanChannelOption[]>;
};

export type PlanInput = {
  signals: PlanSignal[];
  platform: PlanPlatform;
  /** RevPi modules the user owns (empty = platform default). */
  modules?: PlanModuleType[];
  /** Signal ids to include even though they are optional (feedback). */
  includeFeedback?: ReadonlySet<string>;
  /** Signal ids left out of the plan. */
  disabled?: ReadonlySet<string>;
  /** Temperature probes read through 4–20 mA instead of Pt100 / DS18B20. */
  analogTemperature?: ReadonlySet<string>;
  /** Earlier `assignments`: `signalId -> moduleKey|channelId`. */
  previous?: Readonly<Record<string, string>>;
  /** Channels the user picked by hand (`signalId -> moduleKey|channelId`). They win over everything else. */
  overrides?: Readonly<Record<string, string>>;
};

const PI_MODULE_TYPES: PlanModuleType[] = [
  "gpio",
  "mcp23017",
  "ads1115",
  "mcp4728",
  "onewire",
];

/** `moduleKey|channelId` -> parts, or null when it isn't a known module. */
export function parsePin(pin: string): {
  moduleKey: string;
  type: PlanModuleType;
  index: number;
  channelId: string;
} | null {
  const sep = pin.lastIndexOf("|");
  if (sep < 0) return null;
  const moduleKey = pin.slice(0, sep);
  const channelId = pin.slice(sep + 1);
  const hash = moduleKey.indexOf("#");
  if (hash < 0 || !channelId) return null;
  const type = moduleKey.slice(0, hash) as PlanModuleType;
  const index = Number(moduleKey.slice(hash + 1));
  if (!Number.isInteger(index) || index < 1 || index > 16) return null;
  if (!PLAN_REVPI_MODULES.includes(type) && !PI_MODULE_TYPES.includes(type)) {
    return null;
  }
  return { moduleKey, type, index, channelId };
}

export function isSignalWired(
  signal: PlanSignal,
  input: Pick<PlanInput, "includeFeedback" | "disabled">
): boolean {
  if (input.disabled?.has(signal.id)) return false;
  if (signal.feedback) return Boolean(input.includeFeedback?.has(signal.id));
  return true;
}

export function buildWiringPlan(input: PlanInput): WiringPlan {
  const { platform } = input;
  const isPi = platform === "raspberry_pi";
  const selected = isPi
    ? []
    : (input.modules && input.modules.length > 0
        ? input.modules
        : defaultPlanModules(platform)
      ).filter((m) => PLAN_REVPI_MODULES.includes(m));

  const selectedCount = new Map<PlanModuleType, number>();
  for (const m of selected) selectedCount.set(m, (selectedCount.get(m) ?? 0) + 1);

  const modules: ModuleInstance[] = [];
  const countOf = (type: PlanModuleType) =>
    modules.filter((m) => m.type === type).length;
  const addModule = (type: PlanModuleType): ModuleInstance => {
    const index = countOf(type) + 1;
    const extra = isPi
      ? type !== "gpio" && type !== "onewire"
      : index > (selectedCount.get(type) ?? 0);
    const mod = makeModule(type, index, extra);
    modules.push(mod);
    return mod;
  };
  const ensureModule = (type: PlanModuleType, index: number) => {
    while (countOf(type) < index) addModule(type);
    return modules.find((m) => m.type === type && m.index === index)!;
  };

  if (isPi) addModule("gpio");
  else for (const m of selected) addModule(m);

  const channelsOf = (mod: ModuleInstance, cls: ElectricalClass): Channel[] => {
    if (mod.unlimited) {
      if (cls !== "rtd") return [];
      return Array.from({ length: mod.used.size + 1 }, (_, i) => ({
        id: `ow${i + 1}`,
        terminal: `GPIO4 (pin 7) · 1-Wire probe ${i + 1}`,
      }));
    }
    return mod.classes[cls] ?? [];
  };

  const wiredSignals: { signal: PlanSignal; cls: ElectricalClass }[] = [];
  const skipped: PlanSignal[] = [];
  for (const signal of input.signals) {
    if (!isSignalWired(signal, input)) {
      skipped.push(signal);
      continue;
    }
    const cls =
      signal.cls === "rtd" && input.analogTemperature?.has(signal.id)
        ? "ai"
        : signal.cls;
    wiredSignals.push({ signal, cls });
  }

  type Placement = {
    mod: ModuleInstance;
    channel: Channel;
    cls: ElectricalClass;
    pinned: boolean;
  };
  const placed = new Map<string, Placement>();
  /** `moduleKey|channelId` -> signal ids on it. */
  const occupancy = new Map<string, string[]>();
  const conflicts: PlanConflict[] = [];
  const warnings: string[] = [];
  const pinKey = (mod: ModuleInstance, channel: Channel) => `${mod.key}|${channel.id}`;
  const occupy = (signalId: string, p: Placement) => {
    placed.set(signalId, p);
    const key = pinKey(p.mod, p.channel);
    occupancy.set(key, [...(occupancy.get(key) ?? []), signalId]);
    p.mod.used.set(p.channel.id, signalId);
  };
  const fitsPlatform = (type: PlanModuleType) => isPi === !type.startsWith("revpi_");

  // 1. Channels the user picked by hand.
  for (const { signal, cls } of wiredSignals) {
    const pin = input.overrides?.[signal.id];
    if (!pin) continue;
    const parsed = parsePin(pin);
    // 1-Wire probes are numbered by the bus, not by hand.
    if (parsed?.type === "onewire") continue;
    if (!parsed || !fitsPlatform(parsed.type)) {
      conflicts.push({
        signalId: signal.id,
        kind: "missing_module",
        pin,
        terminal: null,
        others: [],
      });
      continue;
    }
    const mod = ensureModule(parsed.type, parsed.index);
    const channel = (mod.classes[cls] ?? []).find((c) => c.id === parsed.channelId);
    if (!channel) {
      const elsewhere = ELECTRICAL_CLASSES.flatMap((k) => mod.classes[k] ?? []).find(
        (c) => c.id === parsed.channelId
      );
      conflicts.push({
        signalId: signal.id,
        kind: elsewhere ? "wrong_type" : "missing_module",
        pin,
        terminal: elsewhere?.terminal ?? null,
        others: [],
      });
      continue;
    }
    occupy(signal.id, { mod, channel, cls, pinned: true });
  }

  // 2. Keep every channel that was wired before. A hand-picked channel on the
  //    same spot is reported as a conflict instead of silently moving wires.
  for (const { signal, cls } of wiredSignals) {
    if (placed.has(signal.id)) continue;
    const prev = input.previous?.[signal.id];
    const parsed = prev ? parsePin(prev) : null;
    if (!parsed || !fitsPlatform(parsed.type)) continue;
    const mod = ensureModule(parsed.type, parsed.index);
    const channel = mod.unlimited
      ? cls === "rtd" && /^ow\d+$/.test(parsed.channelId)
        ? {
            id: parsed.channelId,
            terminal: `GPIO4 (pin 7) · 1-Wire probe ${parsed.channelId.replace("ow", "")}`,
          }
        : undefined
      : (mod.classes[cls] ?? []).find((c) => c.id === parsed.channelId);
    if (!channel) continue;
    const occupants = occupancy.get(pinKey(mod, channel)) ?? [];
    if (occupants.some((id) => !placed.get(id)?.pinned)) continue;
    occupy(signal.id, { mod, channel, cls, pinned: false });
  }

  // 3. Put new signals on the first free channel, adding modules when full.
  for (const { signal, cls } of wiredSignals) {
    if (placed.has(signal.id)) continue;
    let target: { mod: ModuleInstance; channel: Channel } | null = null;
    for (const mod of modules) {
      const free = channelsOf(mod, cls).find((c) => !mod.used.has(c.id));
      if (free) {
        target = { mod, channel: free };
        break;
      }
    }
    if (!target) {
      const mod = addModule(expansionFor(platform, cls));
      const free = channelsOf(mod, cls).find((c) => !mod.used.has(c.id));
      if (!free) continue;
      target = { mod, channel: free };
    }
    occupy(signal.id, { ...target, cls, pinned: false });
  }

  for (const [pin, ids] of occupancy) {
    if (ids.length < 2) continue;
    const terminal = placed.get(ids[0]!)?.channel.terminal ?? null;
    for (const id of ids) {
      conflicts.push({
        signalId: id,
        kind: "taken",
        pin,
        terminal,
        others: ids.filter((other) => other !== id),
      });
    }
  }

  const planModules: PlanModule[] = [];
  const allRows: PlanRow[] = [];
  const assignments: Record<string, string> = {};
  const options: Record<ElectricalClass, PlanChannelOption[]> = {
    do: [],
    di: [],
    ao: [],
    ai: [],
    rtd: [],
  };
  for (const mod of modules) {
    const rows: PlanRow[] = [];
    for (const { signal } of wiredSignals) {
      const p = placed.get(signal.id);
      if (!p || p.mod !== mod) continue;
      rows.push({
        signal,
        cls: p.cls,
        moduleKey: mod.key,
        moduleLabel: mod.label,
        terminal: p.channel.terminal,
        channelId: p.channel.id,
      });
      assignments[signal.id] = `${mod.key}|${p.channel.id}`;
    }
    const channelOrder = (r: PlanRow) =>
      (mod.classes[r.cls] ?? []).findIndex((c) => c.id === r.channelId);
    rows.sort(
      (a, b) =>
        ELECTRICAL_CLASSES.indexOf(a.cls) - ELECTRICAL_CLASSES.indexOf(b.cls) ||
        channelOrder(a) - channelOrder(b) ||
        a.channelId.localeCompare(b.channelId, undefined, { numeric: true })
    );
    // Hide modules the plant does not use unless the user owns them.
    if (rows.length === 0 && mod.extra) continue;

    const channels = new Map<string, PlanModuleChannel>();
    for (const cls of ELECTRICAL_CLASSES) {
      const list = mod.unlimited
        ? rows
            .filter((r) => r.cls === cls)
            .map((r) => ({ id: r.channelId, terminal: r.terminal }))
        : (mod.classes[cls] ?? []);
      for (const c of list) {
        const usedBy = occupancy.get(`${mod.key}|${c.id}`) ?? [];
        const entry = channels.get(c.id);
        if (entry) {
          if (!entry.classes.includes(cls)) entry.classes.push(cls);
        } else {
          channels.set(c.id, {
            id: c.id,
            terminal: c.terminal,
            classes: [cls],
            usedBy,
          });
        }
        if (!mod.unlimited) {
          options[cls].push({
            pin: `${mod.key}|${c.id}`,
            moduleKey: mod.key,
            moduleLabel: mod.label,
            channelId: c.id,
            terminal: c.terminal,
            usedBy,
          });
        }
      }
    }

    planModules.push({
      key: mod.key,
      type: mod.type,
      label: mod.label,
      address: mod.address,
      extra: mod.extra,
      rows,
      channels: [...channels.values()],
    });
    allRows.push(...rows);
  }

  const counts: Record<ElectricalClass, number> = {
    do: 0,
    di: 0,
    ao: 0,
    ai: 0,
    rtd: 0,
  };
  for (const row of allRows) counts[row.cls] += 1;

  const adsCount = planModules.filter((m) => m.type === "ads1115").length;
  if (isPi && adsCount > PI_ADS_LIMIT) {
    warnings.push("wiring.warn.adsLimit");
  }
  if (isPi && modules.filter((m) => m.type === "mcp4728").length > 8) {
    warnings.push("wiring.warn.dacLimit");
  }

  return {
    platform,
    modules: planModules,
    rows: allRows,
    skipped,
    parts: buildParts(platform, planModules, counts),
    counts,
    warnings,
    assignments,
    conflicts,
    options,
  };
}

function buildParts(
  platform: PlanPlatform,
  modules: PlanModule[],
  counts: Record<ElectricalClass, number>
): PlanPart[] {
  const parts: PlanPart[] = [];
  const push = (name: string, qty: number, add = 0) => {
    if (qty > 0) parts.push({ name, qty, add });
  };
  if (platform === "raspberry_pi") {
    const doTotal = counts.do;
    push("Raspberry Pi (40-pin header), 5 V supply", 1);
    push(
      "8-channel opto-isolated relay board (or solid-state relays for the load voltage)",
      Math.ceil(doTotal / 8)
    );
    const mcp = modules.filter((m) => m.type === "mcp23017").length;
    push("MCP23017 I²C I/O expander", mcp, mcp);
    push(
      "Opto-isolated 24 V input board (8 channels) for feedback inputs",
      Math.ceil(counts.di / 8)
    );
    const pwm = modules
      .filter((m) => m.type === "gpio")
      .flatMap((m) => m.rows)
      .filter((r) => r.cls === "ao").length;
    push("PWM to 0–10 V converter module", pwm);
    const dac = modules.filter((m) => m.type === "mcp4728").length;
    push("MCP4728 quad DAC with 0–10 V output stage", dac, dac);
    const adc = modules.filter((m) => m.type === "ads1115").length;
    push("ADS1115 16-bit ADC board", adc, adc);
    push("150 Ω 0.1 % shunt resistor (one per 4–20 mA input)", counts.ai);
    const probes = modules
      .filter((m) => m.type === "onewire")
      .flatMap((m) => m.rows).length;
    push("DS18B20 waterproof temperature probe", probes);
    push("4.7 kΩ pull-up resistor (1-Wire data to 3.3 V)", probes > 0 ? 1 : 0);
    push("2-wire 4–20 mA transmitter with 24 V loop supply", counts.ai);
    // Current loops, 24 V inputs and the 0–10 V converters run on it.
    push("24 V DC power supply", counts.ai + counts.di + pwm > 0 ? 1 : 0);
    return parts;
  }
  const meta: Record<string, string> = {
    revpi_connect: "KUNBUS RevPi Connect",
    revpi_core: "KUNBUS RevPi Core",
    revpi_compact: "KUNBUS RevPi Compact",
  };
  push(meta[platform] ?? "KUNBUS RevPi", 1);
  const names: Record<string, string> = {
    revpi_dio: "RevPi DIO (14 DI / 14 DO)",
    revpi_di: "RevPi DI (16 DI)",
    revpi_do: "RevPi DO (16 DO)",
    revpi_aio: "RevPi AIO (4 AI / 2 AO / 2 RTD)",
    revpi_mio: "RevPi MIO (4 DIO / 8 AI / 8 AO)",
  };
  const byType = new Map<string, { qty: number; extra: number }>();
  for (const m of modules) {
    const cur = byType.get(m.type) ?? { qty: 0, extra: 0 };
    cur.qty += 1;
    if (m.extra) cur.extra += 1;
    byType.set(m.type, cur);
  }
  for (const [type, v] of byType) {
    push(names[type] ?? type, v.qty, v.extra);
  }
  push("24 V DC power supply", 1);
  push("Interposing relay / contactor for each switched load", counts.do);
  push("Pt100 temperature probe (3-wire)", counts.rtd);
  push("4–20 mA transmitter or loop-powered sensor", counts.ai);
  push("Actuator with 0–10 V control input", counts.ao);
  return parts;
}

/** Plan as CSV (one row per wired signal). */
export function planToCsv(plan: WiringPlan): string {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = [
    ["module", "address", "terminal", "class", "tag", "signal", "agent_name", "symbol"]
      .map(q)
      .join(","),
  ];
  for (const m of plan.modules) {
    for (const r of m.rows) {
      lines.push(
        [
          m.label,
          m.address ?? "",
          r.terminal,
          r.cls,
          r.signal.tag,
          r.signal.key,
          r.signal.agentName,
          r.signal.symbol,
        ]
          .map(q)
          .join(",")
      );
    }
  }
  return lines.join("\n");
}

// --- Saved setups ---------------------------------------------------------

/** Everything a saved wiring setup stores; the plan is rebuilt from it. */
export type WiringSetupData = {
  /** Owned RevPi modules, by type. */
  moduleCounts: Partial<Record<PlanModuleType, number>>;
  /** Optional feedback inputs that are switched on. */
  feedback: string[];
  /** Signals left out of the plan. */
  disabled: string[];
  /** Temperature probes read through 4–20 mA. */
  analogTemp: string[];
  /** Channels picked by hand: `signalId -> moduleKey|channelId`. */
  overrides: Record<string, string>;
  /** Every channel of the last plan, so wired channels never move. */
  assignments: Record<string, string>;
};

export const PLAN_MODULE_MAX = 4;

export function isPlanPlatform(value: unknown): value is PlanPlatform {
  return PLAN_PLATFORMS.includes(value as PlanPlatform);
}

export function defaultModuleCounts(
  platform: PlanPlatform
): Partial<Record<PlanModuleType, number>> {
  const counts: Partial<Record<PlanModuleType, number>> = {};
  for (const m of defaultPlanModules(platform)) counts[m] = (counts[m] ?? 0) + 1;
  return counts;
}

/** Module counts from a controller's module list (`["revpi_dio", "revpi_dio", …]`). */
export function moduleCountsFromList(
  modules: readonly string[]
): Partial<Record<PlanModuleType, number>> {
  const counts: Partial<Record<PlanModuleType, number>> = {};
  for (const m of modules) {
    if (!PLAN_REVPI_MODULES.includes(m as PlanModuleType)) continue;
    const type = m as PlanModuleType;
    counts[type] = Math.min(PLAN_MODULE_MAX, (counts[type] ?? 0) + 1);
  }
  return counts;
}

export function moduleListFromCounts(
  platform: PlanPlatform,
  counts: Partial<Record<PlanModuleType, number>>
): PlanModuleType[] {
  if (platform === "raspberry_pi") return [];
  const list: PlanModuleType[] = [];
  for (const type of PLAN_REVPI_MODULES) {
    for (let i = 0; i < (counts[type] ?? 0); i += 1) list.push(type);
  }
  return list;
}

export function emptySetupData(platform: PlanPlatform): WiringSetupData {
  return {
    moduleCounts: defaultModuleCounts(platform),
    feedback: [],
    disabled: [],
    analogTemp: [],
    overrides: {},
    assignments: {},
  };
}

function stringList(raw: unknown): string[] {
  return Array.isArray(raw)
    ? [...new Set(raw.filter((v): v is string => typeof v === "string"))]
    : [];
}

function pinRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" && parsePin(value)) out[key] = value;
  }
  return out;
}

export function parseSetupData(raw: unknown, platform: PlanPlatform): WiringSetupData {
  const base = emptySetupData(platform);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const o = raw as Record<string, unknown>;
  let moduleCounts = base.moduleCounts;
  if (o.moduleCounts && typeof o.moduleCounts === "object" && !Array.isArray(o.moduleCounts)) {
    moduleCounts = {};
    for (const type of PLAN_REVPI_MODULES) {
      const n = (o.moduleCounts as Record<string, unknown>)[type];
      if (typeof n === "number" && Number.isInteger(n) && n > 0) {
        moduleCounts[type] = Math.min(PLAN_MODULE_MAX, n);
      }
    }
  }
  return {
    moduleCounts,
    feedback: stringList(o.feedback),
    disabled: stringList(o.disabled),
    analogTemp: stringList(o.analogTemp),
    overrides: pinRecord(o.overrides),
    assignments: pinRecord(o.assignments),
  };
}

/** Order-independent fingerprint, to tell whether a draft differs from what was saved. */
export function setupSignature(platform: string, data: WiringSetupData): string {
  const sortedRecord = (r: Record<string, string>) =>
    Object.keys(r)
      .sort()
      .map((k) => [k, r[k]]);
  return JSON.stringify([
    platform,
    platform === "raspberry_pi"
      ? []
      : PLAN_REVPI_MODULES.map((type) => data.moduleCounts[type] ?? 0),
    [...data.feedback].sort(),
    [...data.disabled].sort(),
    [...data.analogTemp].sort(),
    sortedRecord(data.overrides),
    sortedRecord(data.assignments),
  ]);
}

/** Build the plan a setup describes for the current plant. */
export function buildPlanFromSetup(
  signals: PlanSignal[],
  platform: PlanPlatform,
  data: WiringSetupData
): WiringPlan {
  return buildWiringPlan({
    signals,
    platform,
    modules: moduleListFromCounts(platform, data.moduleCounts),
    includeFeedback: new Set(data.feedback),
    disabled: new Set(data.disabled),
    analogTemperature: new Set(data.analogTemp),
    previous: data.assignments,
    overrides: data.overrides,
  });
}

// --- Cloud format ---------------------------------------------------------

/** One wired signal as the controller reads it. */
export type CloudPlanRow = {
  signal_id: string;
  device_id: string;
  key: string;
  agent_name: string;
  cls: ElectricalClass;
  symbol: string;
  feedback: boolean;
  channel_id: string;
  module: { key: string; type: PlanModuleType; address: string | null };
  /** Plant tag of the equipment and a readable signal name (for the Pi). */
  tag?: string;
  label?: string;
};

/** A channel of a module as the Pi's wiring editor offers it. */
export type CloudPlanChannel = {
  id: string;
  terminal: string;
  classes: ElectricalClass[];
};

/** A module with its channels, so the Pi can validate edits without its own catalog. */
export type CloudPlanModule = {
  key: string;
  type: PlanModuleType;
  label: string;
  address: string | null;
  /** True when channels are created on demand (1-Wire) and can't be moved by hand. */
  fixed: boolean;
  channels: CloudPlanChannel[];
};

/** A signal of the plant that is not wired right now (the Pi can add it). */
export type CloudPlanSkipped = {
  signal_id: string;
  device_id: string;
  key: string;
  agent_name: string;
  cls: ElectricalClass;
  symbol: string;
  feedback: boolean;
  tag?: string;
  label?: string;
};

export type PlanEditor = "web" | "pi";

export type CloudPlan = {
  version: 1;
  /** The controller only acts on the plan while this is true. */
  active: boolean;
  platform: PlanPlatform;
  /** Device the controller is paired with; carries status and test requests. */
  anchor_device_id: string;
  updated_at: string;
  rows: CloudPlanRow[];
  /** Saved setup the plan was built from (null for an unsaved draft). */
  setup_id: string | null;
  setup_name: string | null;
  /** The choices behind the plan, so the setup wizard can reopen them. */
  setup_data: WiringSetupData | null;
  /** Raised by the database on every save; 0 for plans from before revisions. */
  revision: number;
  /** Who saved this revision. */
  updated_by: PlanEditor | null;
  /** Modules with their channels (absent in plans sent by an older website). */
  modules: CloudPlanModule[];
  /** Signals of the plant that are not wired (absent in older plans). */
  skipped: CloudPlanSkipped[];
};

export type CloudPlanSource = {
  id: string | null;
  name: string | null;
  data: WiringSetupData | null;
};

/** Readable names for a signal, e.g. `{ tag: "BR-101", label: "Stirrer speed" }`. */
export type SignalLabeler = (signal: PlanSignal) => { tag: string; label: string };

export function planToCloud(
  plan: WiringPlan,
  anchorDeviceId: string,
  active: boolean,
  source: CloudPlanSource = { id: null, name: null, data: null },
  labeler?: SignalLabeler
): CloudPlan {
  const rows: CloudPlanRow[] = [];
  const names = (signal: PlanSignal) =>
    labeler ? labeler(signal) : { tag: signal.tag, label: signal.key };
  for (const mod of plan.modules) {
    for (const row of mod.rows) {
      const { tag, label } = names(row.signal);
      rows.push({
        signal_id: row.signal.id,
        device_id: row.signal.deviceId,
        key: row.signal.key,
        agent_name: row.signal.agentName,
        cls: row.cls,
        symbol: row.signal.symbol,
        feedback: row.signal.feedback,
        channel_id: row.channelId,
        module: { key: mod.key, type: mod.type, address: mod.address },
        tag,
        label,
      });
    }
  }
  const modules: CloudPlanModule[] = plan.modules.map((mod) => ({
    key: mod.key,
    type: mod.type,
    label: mod.label,
    address: mod.address,
    fixed: mod.type === "onewire",
    channels: mod.channels.map((c) => ({
      id: c.id,
      terminal: c.terminal,
      classes: [...c.classes],
    })),
  }));
  const skipped: CloudPlanSkipped[] = plan.skipped.map((signal) => {
    const { tag, label } = names(signal);
    return {
      signal_id: signal.id,
      device_id: signal.deviceId,
      key: signal.key,
      agent_name: signal.agentName,
      cls: signal.cls,
      symbol: signal.symbol,
      feedback: signal.feedback,
      tag,
      label,
    };
  });
  return {
    version: 1,
    active,
    platform: plan.platform,
    anchor_device_id: anchorDeviceId,
    updated_at: new Date().toISOString(),
    rows,
    setup_id: source.id,
    setup_name: source.name,
    setup_data: source.data,
    // The database sets the real revision when the plan is saved.
    revision: 0,
    updated_by: null,
    modules,
    skipped,
  };
}

/** Rows only, to tell whether the plan changed since it was sent. */
export function cloudPlanSignature(rows: CloudPlanRow[]): string {
  return JSON.stringify(
    rows.map((r) => [r.symbol, r.cls, r.module.key, r.channel_id, r.device_id, r.key])
  );
}

export function parseCloudPlan(raw: unknown): CloudPlan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.rows)) return null;
  const platform = isPlanPlatform(o.platform) ? o.platform : "revpi_connect";
  return {
    version: 1,
    active: o.active === true,
    platform,
    anchor_device_id: typeof o.anchor_device_id === "string" ? o.anchor_device_id : "",
    updated_at: typeof o.updated_at === "string" ? o.updated_at : "",
    rows: o.rows.filter(
      (r): r is CloudPlanRow => Boolean(r) && typeof r === "object"
    ),
    setup_id: typeof o.setup_id === "string" && o.setup_id ? o.setup_id : null,
    setup_name: typeof o.setup_name === "string" && o.setup_name ? o.setup_name : null,
    setup_data:
      o.setup_data && typeof o.setup_data === "object"
        ? parseSetupData(o.setup_data, platform)
        : null,
    revision:
      typeof o.revision === "number" && Number.isFinite(o.revision) && o.revision > 0
        ? Math.floor(o.revision)
        : 0,
    updated_by: o.updated_by === "pi" || o.updated_by === "web" ? o.updated_by : null,
    modules: Array.isArray(o.modules) ? o.modules.flatMap(parseCloudModule) : [],
    skipped: Array.isArray(o.skipped)
      ? o.skipped.filter(
          (r): r is CloudPlanSkipped =>
            Boolean(r) && typeof r === "object" && typeof (r as CloudPlanSkipped).signal_id === "string"
        )
      : [],
  };
}

function parseCloudModule(raw: unknown): CloudPlanModule[] {
  if (!raw || typeof raw !== "object") return [];
  const m = raw as Record<string, unknown>;
  if (typeof m.key !== "string" || !Array.isArray(m.channels)) return [];
  const channels: CloudPlanChannel[] = [];
  for (const c of m.channels) {
    if (!c || typeof c !== "object") continue;
    const ch = c as Record<string, unknown>;
    if (typeof ch.id !== "string") continue;
    channels.push({
      id: ch.id,
      terminal: typeof ch.terminal === "string" ? ch.terminal : ch.id,
      classes: Array.isArray(ch.classes)
        ? ch.classes.filter((k): k is ElectricalClass => ELECTRICAL_CLASSES.includes(k as ElectricalClass))
        : [],
    });
  }
  return [
    {
      key: m.key,
      type: m.type as PlanModuleType,
      label: typeof m.label === "string" ? m.label : m.key,
      address: typeof m.address === "string" ? m.address : null,
      fixed: m.fixed === true,
      channels,
    },
  ];
}

/** `moduleKey|channelId` of a plan row. */
export function planRowPin(row: Pick<CloudPlanRow, "channel_id" | "module">): string {
  return `${row.module.key}|${row.channel_id}`;
}

/**
 * Choices of a plan edited on the Pi. The Pi keeps `setup_data` up to date; for
 * plans without it the channels are rebuilt from the rows (every wired signal
 * pinned where it is, signals the plan lists as unwired switched off).
 */
export function setupDataFromCloudPlan(plan: CloudPlan): WiringSetupData {
  const assignments: Record<string, string> = {};
  for (const row of plan.rows) assignments[row.signal_id] = planRowPin(row);
  if (plan.setup_data) return { ...plan.setup_data, assignments };
  return {
    ...emptySetupData(plan.platform),
    moduleCounts: defaultModuleCounts(plan.platform),
    disabled: plan.skipped.filter((s) => !s.feedback).map((s) => s.signal_id),
    overrides: { ...assignments },
    assignments,
  };
}

export type PlanChange =
  | { kind: "moved"; row: CloudPlanRow; from: string; to: string }
  | { kind: "added"; row: CloudPlanRow; to: string }
  | { kind: "removed"; row: CloudPlanRow; from: string };

/** Terminal text of a channel, e.g. `O_3` or `GPIO17 (pin 11)`. */
function terminalOf(plan: Pick<CloudPlan, "modules">, moduleKey: string, channelId: string): string {
  const mod = plan.modules.find((m) => m.key === moduleKey);
  return mod?.channels.find((c) => c.id === channelId)?.terminal ?? channelId;
}

/** What changes on the controller when `next` replaces `current` (matched by signal). */
export function diffCloudPlans(
  current: Pick<CloudPlan, "rows" | "modules">,
  next: Pick<CloudPlan, "rows" | "modules">
): PlanChange[] {
  const before = new Map(current.rows.map((r) => [r.signal_id, r]));
  const after = new Map(next.rows.map((r) => [r.signal_id, r]));
  const out: PlanChange[] = [];
  for (const row of next.rows) {
    const old = before.get(row.signal_id);
    const to = terminalOf(next, row.module.key, row.channel_id);
    if (!old) {
      out.push({ kind: "added", row, to });
    } else if (planRowPin(old) !== planRowPin(row) || old.cls !== row.cls) {
      out.push({ kind: "moved", row, from: terminalOf(current, old.module.key, old.channel_id), to });
    }
  }
  for (const row of current.rows) {
    if (!after.has(row.signal_id)) {
      out.push({ kind: "removed", row, from: terminalOf(current, row.module.key, row.channel_id) });
    }
  }
  return out;
}

/** Live state of one channel, reported by the controller. */
export type PlantIoStatus = {
  /** Measured value (inputs) or read-back (outputs). */
  v: boolean | number | null;
  /** Commanded value (outputs only). */
  o?: boolean | number | null;
  ok: boolean | null;
  n?: string | null;
};

export type PlantIoReport = {
  at: string | null;
  simulated: boolean;
  channels: Record<string, PlantIoStatus>;
};

export function parsePlantIoReport(
  config: Record<string, unknown> | undefined
): PlantIoReport | null {
  const pi = config?.pi;
  if (!pi || typeof pi !== "object" || Array.isArray(pi)) return null;
  const io = (pi as Record<string, unknown>).plant_io;
  if (!io || typeof io !== "object" || Array.isArray(io)) return null;
  const channels: Record<string, PlantIoStatus> = {};
  for (const [symbol, raw] of Object.entries(io as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const scalar = (v: unknown) =>
      typeof v === "boolean" || typeof v === "number" ? v : null;
    channels[symbol] = {
      v: scalar(r.v),
      o: scalar(r.o),
      ok: typeof r.ok === "boolean" ? r.ok : null,
      n: typeof r.n === "string" ? r.n : null,
    };
  }
  const at = (pi as Record<string, unknown>).plant_io_at;
  return {
    at: typeof at === "string" ? at : null,
    simulated: (pi as Record<string, unknown>).plant_sim === true,
    channels,
  };
}
