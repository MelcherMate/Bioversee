import { supabase } from "./supabase";

export type ControllerPlatform =
  | "raspberry_pi"
  | "revpi_connect"
  | "revpi_core"
  | "revpi_compact"
  | "plc_modbus";

export type RevPiModuleId =
  | "gpio_40pin"
  | "revpi_dio"
  | "revpi_di"
  | "revpi_do"
  | "revpi_aio"
  | "revpi_mio"
  | "revpi_gate_modbus"
  | "modbus_io";

export type ControllerProtocol =
  | "pi_ingest"
  | "picontrol"
  | "modbus_tcp"
  | "opcua"
  | "codesys";

export type ServiceDesiredAction = "deploy" | "deploy_and_activate";

export type ControllerServiceSpec = {
  unit: string;
  display_name: string;
  user: string;
  working_dir: string;
  exec_start: string;
  env_file: string;
  restart: "on-failure" | "always" | "no";
  restart_sec: number;
  unit_content: string;
  desired_action?: ServiceDesiredAction;
  revision?: number;
  requested_at?: string;
  applied_revision?: number;
  applied_at?: string;
  runtime_state?: string;
  runtime_enabled?: boolean;
  apply_error?: string | null;
};

export type PiWiringEntry = {
  bcm?: number | null;
  physical?: number[];
  role: string;
  name: string;
  driver: string;
  confirmed?: boolean;
  i2c_address?: number | null;
  one_wire_id?: string | null;
};

export type EdgeControllerConfig = {
  platform: ControllerPlatform;
  modules: RevPiModuleId[];
  protocol: ControllerProtocol;
  host?: string;
  poll_ms?: number;
  notes?: string;
  service?: ControllerServiceSpec;
};

export type DeviceCredentialSummary = {
  id: string;
  device_id: string;
  label: string | null;
  last_used_at: string | null;
  created_at: string;
};

export type ControllerPlatformMeta = {
  id: ControllerPlatform;
  label: string;
  shortLabel: string;
  family: "rpi" | "revpi" | "plc";
  defaultModules: RevPiModuleId[];
  defaultProtocol: ControllerProtocol;
};

export const CONTROLLER_PLATFORMS: ControllerPlatformMeta[] = [
  {
    id: "raspberry_pi",
    label: "Raspberry Pi (GPIO)",
    shortLabel: "Raspberry Pi",
    family: "rpi",
    defaultModules: ["gpio_40pin"],
    defaultProtocol: "pi_ingest",
  },
  {
    id: "revpi_connect",
    label: "KUNBUS RevPi Connect",
    shortLabel: "RevPi Connect",
    family: "revpi",
    defaultModules: ["revpi_dio", "revpi_aio"],
    defaultProtocol: "picontrol",
  },
  {
    id: "revpi_core",
    label: "KUNBUS RevPi Core",
    shortLabel: "RevPi Core",
    family: "revpi",
    defaultModules: ["revpi_dio", "revpi_aio"],
    defaultProtocol: "picontrol",
  },
  {
    id: "revpi_compact",
    label: "KUNBUS RevPi Compact",
    shortLabel: "RevPi Compact",
    family: "revpi",
    defaultModules: ["revpi_mio"],
    defaultProtocol: "picontrol",
  },
  {
    id: "plc_modbus",
    label: "Industrial PLC (Modbus / OPC UA)",
    shortLabel: "External PLC",
    family: "plc",
    defaultModules: ["modbus_io"],
    defaultProtocol: "modbus_tcp",
  },
];

export const CONTROLLER_PLATFORM_BY_ID = Object.fromEntries(
  CONTROLLER_PLATFORMS.map((p) => [p.id, p])
) as Record<ControllerPlatform, ControllerPlatformMeta>;

export const REVPI_MODULE_OPTIONS: {
  id: RevPiModuleId;
  label: string;
  spec: string;
}[] = [
  { id: "gpio_40pin", label: "40-Pin GPIO", spec: "3.3V / I2C / 1-Wire" },
  { id: "revpi_dio", label: "RevPi DIO", spec: "14 DI / 14 DO (24V)" },
  { id: "revpi_di", label: "RevPi DI", spec: "16 DI (24V)" },
  { id: "revpi_do", label: "RevPi DO", spec: "16 DO (24V)" },
  { id: "revpi_aio", label: "RevPi AIO", spec: "4 AI (4-20mA) / 2 AO / 2 RTD" },
  { id: "revpi_mio", label: "RevPi MIO", spec: "8 DIO / 8 AI / 4 AO" },
  { id: "revpi_gate_modbus", label: "RevPi Gate Modbus", spec: "RS-485 RTU / TCP" },
  { id: "modbus_io", label: "Modbus Remote I/O", spec: "Ethernet / RS-485" },
];

export const CONTROLLER_PROTOCOLS: { id: ControllerProtocol; label: string }[] = [
  { id: "pi_ingest", label: "Bioversee HTTPS Agent" },
  { id: "picontrol", label: "RevPi piControl" },
  { id: "modbus_tcp", label: "Modbus TCP / RTU" },
  { id: "opcua", label: "OPC UA" },
  { id: "codesys", label: "CODESYS Runtime" },
];

const DEFAULT_UNIT_NAME = "bioversee-agent.service";
const VALID_UNIT_RE = /^bioversee-agent(-[a-z0-9-]+)?\.service$/;

export function slugifyServiceUnit(nameOrTag: string): string {
  const slug = nameOrTag
    .trim()
    .toLowerCase()
    .replace(/^bioversee-agent-?/, "")
    .replace(/\.service$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  if (!slug || slug === "agent" || slug === "default") {
    return DEFAULT_UNIT_NAME;
  }
  const candidate = `bioversee-agent-${slug}.service`;
  return VALID_UNIT_RE.test(candidate) ? candidate : DEFAULT_UNIT_NAME;
}

export function normalizeServiceUnitName(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (VALID_UNIT_RE.test(trimmed)) return trimmed;
  return slugifyServiceUnit(trimmed);
}

export function buildSystemdServiceUnit(
  spec: Omit<ControllerServiceSpec, "unit_content">
): string {
  const user = spec.user.trim() || "pi";
  const workingDir = spec.working_dir.trim() || "/opt/bioversee-pi";
  const execStart =
    spec.exec_start.trim() || "/opt/bioversee-pi/.venv/bin/bioversee-agent";
  const envFile = spec.env_file.trim() || "/etc/bioversee/pi.env";
  const restart = spec.restart || "on-failure";
  const restartSec =
    Number.isFinite(spec.restart_sec) && spec.restart_sec >= 1
      ? Math.round(spec.restart_sec)
      : 5;
  const desc = spec.display_name.trim() || "Default";
  return [
    "[Unit]",
    `Description=Bioversee agent: ${desc}`,
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `User=${user}`,
    `Group=${user}`,
    `WorkingDirectory=${workingDir}`,
    "Environment=PYTHONUNBUFFERED=1",
    `EnvironmentFile=-${envFile}`,
    `ExecStart=${execStart}`,
    `Restart=${restart}`,
    `RestartSec=${restartSec}`,
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}

export function defaultControllerService(
  displayName = "Default"
): ControllerServiceSpec {
  const cleanName = displayName.trim() || "Default";
  const unit = slugifyServiceUnit(cleanName);
  const base = {
    unit,
    display_name: cleanName,
    user: "pi",
    working_dir: "/opt/bioversee-pi",
    exec_start: "/opt/bioversee-pi/.venv/bin/bioversee-agent",
    env_file: "/etc/bioversee/pi.env",
    restart: "on-failure" as const,
    restart_sec: 5,
  };
  return {
    ...base,
    unit_content: buildSystemdServiceUnit(base),
  };
}

function parseControllerService(
  raw: unknown,
  fallbackLabel?: string
): ControllerServiceSpec | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const def = defaultControllerService(
    typeof o.display_name === "string" && o.display_name.trim()
      ? o.display_name
      : fallbackLabel || "Default"
  );
  const restart =
    o.restart === "always" || o.restart === "no" || o.restart === "on-failure"
      ? o.restart
      : def.restart;
  const restart_sec =
    typeof o.restart_sec === "number" && Number.isFinite(o.restart_sec) && o.restart_sec >= 1
      ? Math.round(o.restart_sec)
      : def.restart_sec;
  const unit =
    typeof o.unit === "string" && o.unit.trim()
      ? normalizeServiceUnitName(o.unit)
      : def.unit;
  const base = {
    unit,
    display_name:
      typeof o.display_name === "string" && o.display_name.trim()
        ? o.display_name.trim()
        : def.display_name,
    user:
      typeof o.user === "string" && o.user.trim() ? o.user.trim() : def.user,
    working_dir:
      typeof o.working_dir === "string" && o.working_dir.trim()
        ? o.working_dir.trim()
        : def.working_dir,
    exec_start:
      typeof o.exec_start === "string" && o.exec_start.trim()
        ? o.exec_start.trim()
        : def.exec_start,
    env_file:
      typeof o.env_file === "string" && o.env_file.trim()
        ? o.env_file.trim()
        : def.env_file,
    restart,
    restart_sec,
  };
  return {
    ...base,
    unit_content:
      typeof o.unit_content === "string" && o.unit_content.trim()
        ? o.unit_content
        : buildSystemdServiceUnit(base),
    ...(o.desired_action === "deploy" || o.desired_action === "deploy_and_activate"
      ? { desired_action: o.desired_action }
      : {}),
    ...(typeof o.revision === "number" ? { revision: o.revision } : {}),
    ...(typeof o.requested_at === "string" ? { requested_at: o.requested_at } : {}),
    ...(typeof o.applied_revision === "number"
      ? { applied_revision: o.applied_revision }
      : {}),
    ...(typeof o.applied_at === "string" ? { applied_at: o.applied_at } : {}),
    ...(typeof o.runtime_state === "string"
      ? { runtime_state: o.runtime_state }
      : {}),
    ...(typeof o.runtime_enabled === "boolean"
      ? { runtime_enabled: o.runtime_enabled }
      : {}),
    ...(typeof o.apply_error === "string"
      ? { apply_error: o.apply_error }
      : o.apply_error === null
        ? { apply_error: null }
        : {}),
  };
}

function isPlatform(v: unknown): v is ControllerPlatform {
  return (
    v === "raspberry_pi" ||
    v === "revpi_connect" ||
    v === "revpi_core" ||
    v === "revpi_compact" ||
    v === "plc_modbus"
  );
}

function isProtocol(v: unknown): v is ControllerProtocol {
  return (
    v === "pi_ingest" ||
    v === "picontrol" ||
    v === "modbus_tcp" ||
    v === "opcua" ||
    v === "codesys"
  );
}

const MODULE_ID_SET = new Set<RevPiModuleId>(
  REVPI_MODULE_OPTIONS.map((m) => m.id)
);

export function parsePiWiring(config: Record<string, unknown> | undefined): PiWiringEntry[] {
  if (!config || typeof config !== "object") return [];
  const piRaw = config.pi;
  if (!piRaw || typeof piRaw !== "object" || Array.isArray(piRaw)) return [];
  const wiringRaw = (piRaw as Record<string, unknown>).wiring;
  if (!Array.isArray(wiringRaw)) return [];
  const result: PiWiringEntry[] = [];
  for (const item of wiringRaw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    const role = typeof o.role === "string" ? o.role.trim() : "";
    if (!name || !role) continue;
    result.push({
      bcm: typeof o.bcm === "number" ? o.bcm : null,
      physical: Array.isArray(o.physical)
        ? o.physical.filter((p): p is number => typeof p === "number")
        : [],
      role,
      name,
      driver: typeof o.driver === "string" ? o.driver : "generic",
      confirmed: typeof o.confirmed === "boolean" ? o.confirmed : true,
      i2c_address: typeof o.i2c_address === "number" ? o.i2c_address : null,
      one_wire_id: typeof o.one_wire_id === "string" ? o.one_wire_id : null,
    });
  }
  return result;
}

export function defaultControllerConfig(
  platform: ControllerPlatform = "raspberry_pi"
): EdgeControllerConfig {
  const meta = CONTROLLER_PLATFORM_BY_ID[platform];
  return {
    platform,
    modules: [...meta.defaultModules],
    protocol: meta.defaultProtocol,
    poll_ms: 5000,
  };
}

export function parseControllerConfig(
  config: Record<string, unknown> | undefined
): EdgeControllerConfig {
  const raw =
    config && typeof config.controller === "object" && !Array.isArray(config.controller)
      ? (config.controller as Record<string, unknown>)
      : null;
  if (!raw) return defaultControllerConfig("raspberry_pi");
  const platform: ControllerPlatform = isPlatform(raw.platform)
    ? raw.platform
    : "raspberry_pi";
  const base = defaultControllerConfig(platform);
  const modules = Array.isArray(raw.modules)
    ? raw.modules.filter(
        (m): m is RevPiModuleId =>
          typeof m === "string" && MODULE_ID_SET.has(m as RevPiModuleId)
      )
    : [];
  const protocol: ControllerProtocol = isProtocol(raw.protocol)
    ? raw.protocol
    : base.protocol;
  const host = typeof raw.host === "string" ? raw.host.trim() : undefined;
  const poll_ms =
    typeof raw.poll_ms === "number" && Number.isFinite(raw.poll_ms) && raw.poll_ms >= 250
      ? Math.round(raw.poll_ms)
      : base.poll_ms;
  const notes = typeof raw.notes === "string" ? raw.notes.trim() : undefined;
  const service = parseControllerService(raw.service);
  return {
    platform,
    modules: modules.length > 0 ? modules : base.modules,
    protocol,
    ...(host ? { host } : {}),
    poll_ms,
    ...(notes ? { notes } : {}),
    ...(service ? { service } : {}),
  };
}

export function toControllerConfigPatch(
  controller: EdgeControllerConfig
): { controller: EdgeControllerConfig } {
  return { controller };
}

/** Suggest how a Raspberry Pi GPIO / I2C wire maps cleanly onto RevPi industrial I/O. */
export function suggestRevPiChannel(entry: PiWiringEntry): string {
  const driver = entry.driver.toLowerCase();
  const name = entry.name.toLowerCase();
  if (driver.includes("ds18b20") || name.includes("temp")) {
    return "RevPi AIO · RTD / Pt100 IN";
  }
  if (driver.includes("ads1115") || driver.includes("analog") || name.includes("tmp")) {
    return "RevPi AIO · AI 4–20 mA / 0–10 V";
  }
  if (driver.includes("ezo") || driver.includes("i2c")) {
    return "RevPi Gate / RS-485 Modbus probe";
  }
  if (entry.role === "actuator") {
    if (
      name.includes("intensity") ||
      name.includes("rotor") ||
      name.includes("aerator") ||
      driver.includes("pwm")
    ) {
      return "RevPi AIO/MIO · AO 0–10 V / PWM";
    }
    return "RevPi DIO · DO 24 V DC";
  }
  if (driver.includes("float") || driver.includes("pulse")) {
    return "RevPi DIO · DI 24 V DC / Counter";
  }
  return "RevPi DIO / AIO Channel";
}

export function formatWireSource(entry: PiWiringEntry): string {
  if (entry.i2c_address != null) {
    return `I2C 0x${entry.i2c_address.toString(16)}`;
  }
  if (entry.bcm != null) {
    return `GPIO ${entry.bcm}`;
  }
  if (entry.physical && entry.physical.length > 0) {
    return `Pin ${entry.physical.join(",")}`;
  }
  return entry.driver;
}

export async function fetchPlantDeviceCredentials(
  deviceIds: string[]
): Promise<DeviceCredentialSummary[]> {
  if (deviceIds.length === 0) return [];
  const { data, error } = await supabase
    .from("device_credentials")
    .select("id, device_id, label, last_used_at, created_at")
    .in("device_id", deviceIds)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error || !Array.isArray(data)) return [];
  return data.map((row) => ({
    id: String(row.id),
    device_id: String(row.device_id),
    label: row.label ?? null,
    last_used_at: row.last_used_at ?? null,
    created_at: String(row.created_at),
  }));
}
