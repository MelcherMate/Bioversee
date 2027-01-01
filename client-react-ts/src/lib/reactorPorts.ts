/**
 * Lid ports of a bioreactor: a row of 4–8 nozzles on the top of the tank.
 * Each port is empty or holds one item: a sensor, or the acid / base dose
 * valve. Inlet, outlet, stirrer and the aeration line have their own fixed
 * nozzles and are not ports.
 *
 * The ports are the source of truth for the lid. The older equipment flags
 * (`sensor_temperature`, `sensor_ph`, `sensor_pressure`, `dosing`) are kept
 * and derived from the ports, so code that reads them keeps working.
 */
import type { ElectricalClass } from "./plcWiringPlan";

export type PortSensorKind =
  | "temperature"
  | "ph"
  | "dissolvedOxygen"
  | "orp"
  | "conductivity"
  | "turbidity"
  | "ammonia"
  | "nitrate"
  | "chlorine"
  | "cod"
  | "pressure"
  | "flow"
  | "level"
  | "levelHydrostatic"
  | "floatLevel";

export type PortItemKind = PortSensorKind | "dose";

/** How the item sits in the tank, which decides its drawing. */
export type PortMount =
  /** Stem into the liquid with a measuring tip. */
  | "probe"
  /** Transmitter on the lid, measures the headspace. */
  | "headspace"
  /** Ultrasonic transducer looking down at the surface. */
  | "ultrasonic"
  /** Stem to near the floor with a pressure cell. */
  | "hydrostatic"
  /** Stem with a float that switches at a level. */
  | "float"
  /** Acid / base dose valve. */
  | "dose";

export type PortItemMeta = {
  kind: PortItemKind;
  labelKey: string;
  /** Short text on the probe head and in lists. */
  short: string;
  mount: PortMount;
  /** Signal class on the controller; the dose valve has none (its outputs are on the Dosing pump). */
  cls: ElectricalClass | null;
  /** Name of the data stream / Pi sensor (bioversee_pi/gpio/catalog.py). */
  stream: string | null;
  /** Head colour of the probe. */
  accent: string;
};

export const PORT_ITEMS: PortItemMeta[] = [
  { kind: "temperature", labelKey: "ports.item.temperature", short: "TT", mount: "probe", cls: "rtd", stream: "temperature", accent: "#ef4444" },
  { kind: "ph", labelKey: "ports.item.ph", short: "pH", mount: "probe", cls: "ai", stream: "ph", accent: "#22c55e" },
  { kind: "dissolvedOxygen", labelKey: "ports.item.dissolvedOxygen", short: "DO", mount: "probe", cls: "ai", stream: "dissolvedOxygen", accent: "#0ea5e9" },
  { kind: "orp", labelKey: "ports.item.orp", short: "ORP", mount: "probe", cls: "ai", stream: "orp", accent: "#a855f7" },
  { kind: "conductivity", labelKey: "ports.item.conductivity", short: "EC", mount: "probe", cls: "ai", stream: "conductivity", accent: "#f59e0b" },
  { kind: "turbidity", labelKey: "ports.item.turbidity", short: "NTU", mount: "probe", cls: "ai", stream: "turbidity", accent: "#78716c" },
  { kind: "ammonia", labelKey: "ports.item.ammonia", short: "NH₄", mount: "probe", cls: "ai", stream: "ammonia", accent: "#14b8a6" },
  { kind: "nitrate", labelKey: "ports.item.nitrate", short: "NO₃", mount: "probe", cls: "ai", stream: "nitrate", accent: "#6366f1" },
  { kind: "chlorine", labelKey: "ports.item.chlorine", short: "Cl", mount: "probe", cls: "ai", stream: "chlorine", accent: "#84cc16" },
  { kind: "cod", labelKey: "ports.item.cod", short: "COD", mount: "probe", cls: "ai", stream: "cod", accent: "#ec4899" },
  { kind: "pressure", labelKey: "ports.item.pressure", short: "PT", mount: "headspace", cls: "ai", stream: "pressure", accent: "#eab308" },
  { kind: "flow", labelKey: "ports.item.flow", short: "FT", mount: "probe", cls: "ai", stream: "flow", accent: "#2563eb" },
  { kind: "level", labelKey: "ports.item.level", short: "LT", mount: "ultrasonic", cls: "ai", stream: "level", accent: "#0891b2" },
  { kind: "levelHydrostatic", labelKey: "ports.item.levelHydrostatic", short: "LT", mount: "hydrostatic", cls: "ai", stream: "levelHydrostatic", accent: "#0e7490" },
  { kind: "floatLevel", labelKey: "ports.item.floatLevel", short: "LS", mount: "float", cls: "di", stream: "floatLevel", accent: "#f97316" },
  { kind: "dose", labelKey: "ports.item.dose", short: "Dose", mount: "dose", cls: null, stream: null, accent: "#64748b" },
];

export const PORT_ITEM_BY_KIND: Record<PortItemKind, PortItemMeta> = Object.fromEntries(
  PORT_ITEMS.map((m) => [m.kind, m])
) as Record<PortItemKind, PortItemMeta>;

export type PortSensorMeta = Omit<PortItemMeta, "kind"> & {
  kind: PortSensorKind;
};

/** All sensor items from the reactor catalog (excludes the acid/base dose valve). */
export const PORT_SENSOR_ITEMS: PortSensorMeta[] = PORT_ITEMS.filter(
  (m): m is PortSensorMeta => m.kind !== "dose"
);

export const PORT_SENSOR_BY_KIND: Record<PortSensorKind, PortSensorMeta> =
  Object.fromEntries(PORT_SENSOR_ITEMS.map((m) => [m.kind, m])) as Record<
    PortSensorKind,
    PortSensorMeta
  >;

export type PortSensorEngineeringSpec = {
  unit: string;
  decimals: number;
};

/** Canonical engineering units and display precision shared by reactor & pipe sensors. */
export const PORT_SENSOR_UNITS: Record<PortSensorKind, PortSensorEngineeringSpec> = {
  temperature: { unit: "°C", decimals: 1 },
  ph: { unit: "pH", decimals: 2 },
  dissolvedOxygen: { unit: "mg/L", decimals: 2 },
  orp: { unit: "mV", decimals: 0 },
  conductivity: { unit: "µS/cm", decimals: 0 },
  turbidity: { unit: "NTU", decimals: 1 },
  ammonia: { unit: "mg/L", decimals: 2 },
  nitrate: { unit: "mg/L", decimals: 2 },
  chlorine: { unit: "mg/L", decimals: 2 },
  cod: { unit: "mg/L", decimals: 1 },
  pressure: { unit: "psi", decimals: 1 },
  flow: { unit: "L/min", decimals: 1 },
  level: { unit: "%", decimals: 1 },
  levelHydrostatic: { unit: "%", decimals: 1 },
  floatLevel: { unit: "", decimals: 0 },
};

export function formatPortSensorValue(
  kind: PortSensorKind,
  value: number
): string {
  if (kind === "floatLevel") {
    return value >= 0.5 ? "HIGH" : "LOW";
  }
  const spec = PORT_SENSOR_UNITS[kind];
  const num = value.toFixed(spec.decimals);
  return spec.unit ? `${num} ${spec.unit}` : num;
}

export function isPortItemKind(value: unknown): value is PortItemKind {
  return typeof value === "string" && value in PORT_ITEM_BY_KIND;
}

export function isPortSensorKind(value: unknown): value is PortSensorKind {
  return (
    typeof value === "string" &&
    value !== "dose" &&
    value in PORT_ITEM_BY_KIND
  );
}

export const PORT_MIN = 4;
export const PORT_MAX = 8;

export type PortBounds = {
  min?: number;
  max?: number;
  allowDose?: boolean;
};

export type ReactorPorts = {
  /** Number of nozzles on the lid (4–8 on reactors/clarifiers, 0–4 on storage tanks). */
  count: number;
  /** One entry per nozzle, left to right; null = empty. Always `count` long. */
  slots: (PortItemKind | null)[];
};

function clampCount(n: number, bounds?: PortBounds): number {
  const min = bounds?.min ?? PORT_MIN;
  const max = bounds?.max ?? PORT_MAX;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function withCount(
  ports: ReactorPorts,
  count: number,
  bounds?: PortBounds
): ReactorPorts {
  const n = clampCount(count, bounds);
  const allowDose = bounds?.allowDose !== false;
  const slots = ports.slots
    .slice(0, n)
    .map((s) => (!allowDose && s === "dose" ? null : s));
  while (slots.length < n) slots.push(null);
  return { count: n, slots };
}

export function setPortItem(
  ports: ReactorPorts,
  index: number,
  item: PortItemKind | null
): ReactorPorts {
  if (index < 0 || index >= ports.count) return ports;
  const slots = ports.slots.slice();
  // Only one dose valve: moving it frees its old port.
  if (item === "dose") {
    for (let i = 0; i < slots.length; i += 1) if (slots[i] === "dose") slots[i] = null;
  }
  slots[index] = item;
  return { count: ports.count, slots };
}

export function defaultPorts(): ReactorPorts {
  return { count: 6, slots: ["pressure", "dose", "temperature", "ph", null, null] };
}

type LegacySensorFlags = {
  sensor_temperature?: boolean;
  sensor_ph?: boolean;
  sensor_pressure?: boolean;
  dosing?: boolean;
};

/** Ports for a reactor saved before ports existed: its old lid items, in their old order. */
export function portsFromEquipment(eq: LegacySensorFlags): ReactorPorts {
  const items: PortItemKind[] = [];
  if (eq.sensor_pressure !== false) items.push("pressure");
  if (eq.dosing !== false) items.push("dose");
  if (eq.sensor_temperature !== false) items.push("temperature");
  if (eq.sensor_ph !== false) items.push("ph");
  const count = clampCount(Math.max(6, items.length));
  return withCount({ count, slots: items }, count);
}

export function parsePorts(
  raw: unknown,
  legacy: LegacySensorFlags,
  bounds?: PortBounds
): ReactorPorts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return withCount(portsFromEquipment(legacy), portsFromEquipment(legacy).count, bounds);
  }
  const o = raw as Record<string, unknown>;
  const count =
    typeof o.count === "number" && Number.isFinite(o.count)
      ? clampCount(o.count, bounds)
      : null;
  if (count === null || !Array.isArray(o.slots)) {
    return withCount(portsFromEquipment(legacy), portsFromEquipment(legacy).count, bounds);
  }
  const allowDose = bounds?.allowDose !== false;
  let doseSeen = false;
  const slots = o.slots.slice(0, count).map((v) => {
    if (!isPortItemKind(v)) return null;
    if (v === "dose") {
      if (!allowDose || doseSeen) return null;
      doseSeen = true;
    }
    return v;
  });
  return withCount({ count, slots }, count, bounds);
}

/** The old equipment flags, as the ports now define them. */
export function equipmentFlagsFromPorts(ports: ReactorPorts): Required<LegacySensorFlags> {
  const has = (k: PortItemKind) => ports.slots.includes(k);
  return {
    sensor_temperature: has("temperature"),
    sensor_ph: has("ph"),
    sensor_pressure: has("pressure"),
    dosing: has("dose"),
  };
}

export type PortSensor = {
  /** 1-based port number as printed on the lid. */
  port: number;
  kind: PortSensorKind;
  meta: PortItemMeta;
  /** Signal key / data stream name: the kind for the first one, `kind_pN` for more of the same. */
  key: string;
  /** Set when another port holds the same kind (the label then names the port). */
  repeated: boolean;
};

/** Every sensor on the lid with a stable key (the first of each kind keeps the plain name). */
export function portSensors(ports: ReactorPorts): PortSensor[] {
  const firstSeen = new Set<string>();
  const total = new Map<string, number>();
  for (const k of ports.slots) if (k && k !== "dose") total.set(k, (total.get(k) ?? 0) + 1);
  const out: PortSensor[] = [];
  ports.slots.forEach((k, i) => {
    if (!k || k === "dose") return;
    const port = i + 1;
    const key = firstSeen.has(k) ? `${k}_p${port}` : k;
    firstSeen.add(k);
    out.push({ port, kind: k, meta: PORT_ITEM_BY_KIND[k], key, repeated: (total.get(k) ?? 0) > 1 });
  });
  return out;
}
