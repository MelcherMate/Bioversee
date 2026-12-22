import { supabase } from "./supabase";
import type { Json } from "./database.types";
import {
  parsePlantTag,
  tagFromString,
  type PlantDeviceTag,
} from "./plantTags";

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

export type ServicePriority = "normal" | "high";

export type ServiceEnvVar = { key: string; value: string };

export type OfflineHoldMode = "hold" | "shutdown";

export type ControllerOfflinePolicy = {
  /** "hold" keeps running local closed-loop control & safety interlocks; "shutdown" turns loads off after grace_sec. */
  mode: OfflineHoldMode;
  /** Seconds without cloud contact before safe shutdown (10..3600). */
  grace_sec: number;
  /** Max minutes to hold autonomously in "hold" mode (0 = unlimited). */
  max_hold_min: number;
  /** Max sensor readings stored in the Pi's local SQLite ring buffer (200..250000). */
  buffer_max_rows: number;
};

export type OfflineBufferReport = {
  queued: number;
  single_queued: number;
  plant_queued: number;
  oldest_at: string | null;
  newest_at: string | null;
  dropped_total: number;
  flushed_total: number;
  last_flush_at: string | null;
  db_bytes: number;
  policy_mode: OfflineHoldMode;
  grace_sec: number;
  max_hold_min: number;
  buffer_max_rows: number;
  holding_offline: boolean;
  failsafe_active: boolean;
  reported_at: string | null;
};

export const OFFLINE_MIN_GRACE_SEC = 10;
export const OFFLINE_MAX_GRACE_SEC = 3600;
export const OFFLINE_MAX_HOLD_MIN = 10080;
export const OFFLINE_MIN_BUFFER_ROWS = 200;
export const OFFLINE_MAX_BUFFER_ROWS = 250000;

export const DEFAULT_OFFLINE_POLICY: ControllerOfflinePolicy = {
  mode: "hold",
  grace_sec: 120,
  max_hold_min: 0,
  buffer_max_rows: 50000,
};

/** Longest start delay: systemd counts it against the 90 s start timeout. */
export const SERVICE_MAX_START_DELAY_SEC = 60;
export const SERVICE_MAX_RESTART_SEC = 600;

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isValidServiceEnvKey(key: string): boolean {
  return ENV_KEY_RE.test(key.trim());
}

/** One quoted Environment= line; quotes, backslashes and % are escaped. */
function serviceEnvLine({ key, value }: ServiceEnvVar): string {
  const v = value
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/%/g, "%%");
  return `Environment="${key.trim()}=${v}"`;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export type ControllerServiceSpec = {
  unit: string;
  display_name: string;
  user: string;
  working_dir: string;
  exec_start: string;
  env_file: string;
  restart: "on-failure" | "always" | "no";
  restart_sec: number;
  /** Start once the network is up (After=/Wants=network-online.target). */
  wait_network: boolean;
  /** Seconds to wait before the agent starts, e.g. for sensors after boot. */
  start_delay_sec: number;
  /** "high" runs the control loop ahead of other programs (Nice=-5). */
  priority: ServicePriority;
  /** Extra Environment= lines for the agent. */
  env_vars: ServiceEnvVar[];
  unit_content: string;
  /** File content last queued for the Pi; tells whether the draft was sent. */
  sent_unit_content?: string;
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
  /** Distinct PLC / edge controller tag (e.g. PLC-101). Not the process unit tag. */
  unit_id?: string;
  /** Parts of `unit_id` (class, number, area, suffix) and its service description. */
  tag?: PlantDeviceTag;
  host?: string;
  lan_ip?: string;
  poll_ms?: number;
  notes?: string;
  service?: ControllerServiceSpec;
  offline?: ControllerOfflinePolicy;
};

export type DeviceCredentialSummary = {
  id: string;
  device_id: string;
  label: string | null;
  last_used_at: string | null;
  created_at: string;
};

export type TerminalRequest = {
  session_until: string;
  seq: number;
  cmd_id: string;
  cmd: string;
  cwd?: string;
  timeout_s?: number;
  interrupt_id?: string | null;
  requested_at: string;
};

export type TerminalHistoryItem = {
  id: string;
  seq: number;
  cmd: string;
  cwd: string;
  stdout: string;
  stderr: string;
  exit_code: number;
  duration_ms: number;
  completed_at: string;
};

export type TerminalState = {
  online: boolean;
  user: string;
  hostname: string;
  lan_ip: string | null;
  platform: string;
  os_info: string;
  cwd: string;
  home_dir: string;
  heartbeat_at: string;
  running_id: string | null;
  running_cmd: string | null;
  running_started_at: string | null;
  last_seq: number;
  history: TerminalHistoryItem[];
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
  { id: "revpi_mio", label: "RevPi MIO", spec: "4 DIO / 8 AI / 8 AO" },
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
  const restartSec = clampInt(spec.restart_sec, 1, SERVICE_MAX_RESTART_SEC, 5);
  const startDelay = clampInt(spec.start_delay_sec, 0, SERVICE_MAX_START_DELAY_SEC, 0);
  const desc = spec.display_name.trim() || "Default";
  const envLines = (spec.env_vars ?? [])
    .filter((e) => isValidServiceEnvKey(e.key))
    .map(serviceEnvLine);
  return [
    "[Unit]",
    `Description=Bioversee agent: ${desc}`,
    ...(spec.wait_network === false
      ? []
      : ["After=network-online.target", "Wants=network-online.target"]),
    "",
    "[Service]",
    "Type=simple",
    `User=${user}`,
    `Group=${user}`,
    `WorkingDirectory=${workingDir}`,
    "Environment=PYTHONUNBUFFERED=1",
    ...envLines,
    `EnvironmentFile=-${envFile}`,
    ...(startDelay > 0 ? [`ExecStartPre=/bin/sleep ${startDelay}`] : []),
    `ExecStart=${execStart}`,
    `Restart=${restart}`,
    `RestartSec=${restartSec}`,
    ...(spec.priority === "high" ? ["Nice=-5"] : []),
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}

export function defaultControllerService(
  displayName = "Default",
  defaultUser = "pi"
): ControllerServiceSpec {
  const cleanName = displayName.trim() || "Default";
  const base = {
    unit: DEFAULT_UNIT_NAME,
    display_name: cleanName,
    user: defaultUser.trim() || "pi",
    working_dir: "/opt/bioversee-pi",
    exec_start: "/opt/bioversee-pi/.venv/bin/bioversee-agent",
    env_file: "/etc/bioversee/pi.env",
    restart: "on-failure" as const,
    restart_sec: 5,
    wait_network: true,
    start_delay_sec: 0,
    priority: "normal" as ServicePriority,
    env_vars: [] as ServiceEnvVar[],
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
  const restart_sec = clampInt(o.restart_sec, 1, SERVICE_MAX_RESTART_SEC, def.restart_sec);
  const env_vars: ServiceEnvVar[] = Array.isArray(o.env_vars)
    ? o.env_vars.flatMap((row) => {
        if (!row || typeof row !== "object") return [];
        const r = row as Record<string, unknown>;
        return typeof r.key === "string"
          ? [{ key: r.key, value: typeof r.value === "string" ? r.value : "" }]
          : [];
      })
    : def.env_vars;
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
    wait_network: o.wait_network !== false,
    start_delay_sec: clampInt(
      o.start_delay_sec,
      0,
      SERVICE_MAX_START_DELAY_SEC,
      def.start_delay_sec
    ),
    priority: (o.priority === "high" ? "high" : "normal") as ServicePriority,
    env_vars,
  };
  return {
    ...base,
    ...(typeof o.sent_unit_content === "string"
      ? { sent_unit_content: o.sent_unit_content }
      : {}),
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

/** Area-Class-NumberSuffix is at most 8 + 1 + 8 + 1 + 8 + 4 characters. */
const PLC_UNIT_ID_MAX = 32;

export function normalizePlcUnitId(raw: string | undefined | null): string {
  if (!raw) return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-")
    .replace(/[^A-Z0-9/_-]/g, "")
    .slice(0, PLC_UNIT_ID_MAX);
}

/**
 * Tag parts of a controller's PLC ID. Parts that no longer match `unit_id`
 * (edited elsewhere) are rebuilt from it; the service description stays.
 */
function parseControllerTag(raw: unknown, unitId: string): PlantDeviceTag | undefined {
  const stored = parsePlantTag({ tag: raw });
  if (!unitId) return stored ?? undefined;
  if (stored && stored.full === unitId) return stored;
  const fromId = tagFromString(unitId);
  if (!fromId) return undefined;
  return stored?.service ? { ...fromId, service: stored.service } : fromId;
}

export function parseOfflinePolicy(
  raw: unknown,
): ControllerOfflinePolicy {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_OFFLINE_POLICY };
  }
  const o = raw as Record<string, unknown>;
  const mode: OfflineHoldMode = o.mode === "shutdown" ? "shutdown" : "hold";
  return {
    mode,
    grace_sec: clampInt(
      o.grace_sec,
      OFFLINE_MIN_GRACE_SEC,
      OFFLINE_MAX_GRACE_SEC,
      DEFAULT_OFFLINE_POLICY.grace_sec,
    ),
    max_hold_min: clampInt(
      o.max_hold_min,
      0,
      OFFLINE_MAX_HOLD_MIN,
      DEFAULT_OFFLINE_POLICY.max_hold_min,
    ),
    buffer_max_rows: clampInt(
      o.buffer_max_rows,
      OFFLINE_MIN_BUFFER_ROWS,
      OFFLINE_MAX_BUFFER_ROWS,
      DEFAULT_OFFLINE_POLICY.buffer_max_rows,
    ),
  };
}

export function parseOfflineBufferReport(
  raw: unknown,
): OfflineBufferReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.queued !== "number" || !Number.isFinite(o.queued)) return null;
  return {
    queued: Math.max(0, Math.round(o.queued)),
    single_queued:
      typeof o.single_queued === "number" && Number.isFinite(o.single_queued)
        ? Math.max(0, Math.round(o.single_queued))
        : 0,
    plant_queued:
      typeof o.plant_queued === "number" && Number.isFinite(o.plant_queued)
        ? Math.max(0, Math.round(o.plant_queued))
        : 0,
    oldest_at: typeof o.oldest_at === "string" ? o.oldest_at : null,
    newest_at: typeof o.newest_at === "string" ? o.newest_at : null,
    dropped_total:
      typeof o.dropped_total === "number" && Number.isFinite(o.dropped_total)
        ? Math.max(0, Math.round(o.dropped_total))
        : 0,
    flushed_total:
      typeof o.flushed_total === "number" && Number.isFinite(o.flushed_total)
        ? Math.max(0, Math.round(o.flushed_total))
        : 0,
    last_flush_at: typeof o.last_flush_at === "string" ? o.last_flush_at : null,
    db_bytes:
      typeof o.db_bytes === "number" && Number.isFinite(o.db_bytes)
        ? Math.max(0, Math.round(o.db_bytes))
        : 0,
    policy_mode: o.policy_mode === "shutdown" ? "shutdown" : "hold",
    grace_sec: clampInt(
      o.grace_sec,
      OFFLINE_MIN_GRACE_SEC,
      OFFLINE_MAX_GRACE_SEC,
      DEFAULT_OFFLINE_POLICY.grace_sec,
    ),
    max_hold_min: clampInt(
      o.max_hold_min,
      0,
      OFFLINE_MAX_HOLD_MIN,
      DEFAULT_OFFLINE_POLICY.max_hold_min,
    ),
    buffer_max_rows: clampInt(
      o.buffer_max_rows,
      OFFLINE_MIN_BUFFER_ROWS,
      OFFLINE_MAX_BUFFER_ROWS,
      DEFAULT_OFFLINE_POLICY.buffer_max_rows,
    ),
    holding_offline: Boolean(o.holding_offline),
    failsafe_active: Boolean(o.failsafe_active),
    reported_at: typeof o.reported_at === "string" ? o.reported_at : null,
  };
}

export function parseDeviceOfflineBuffer(
  config: Record<string, unknown> | undefined,
): OfflineBufferReport | null {
  if (!config || typeof config !== "object") return null;
  const piRaw = config.pi;
  if (!piRaw || typeof piRaw !== "object" || Array.isArray(piRaw)) return null;
  return parseOfflineBufferReport(
    (piRaw as Record<string, unknown>).offline_buffer,
  );
}

export function defaultControllerConfig(
  platform: ControllerPlatform = "raspberry_pi"
): EdgeControllerConfig {
  const meta = CONTROLLER_PLATFORM_BY_ID[platform];
  return {
    platform,
    modules: [...meta.defaultModules],
    protocol: meta.defaultProtocol,
    poll_ms: 2500,
    offline: { ...DEFAULT_OFFLINE_POLICY },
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
  const storedUnitId = normalizePlcUnitId(
    typeof raw.unit_id === "string" ? raw.unit_id : ""
  );
  const tag = parseControllerTag(raw.tag, storedUnitId);
  const unit_id = storedUnitId || (tag ? normalizePlcUnitId(tag.full) : "");
  const host = typeof raw.host === "string" ? raw.host.trim() : undefined;
  const lan_ip = typeof raw.lan_ip === "string" ? raw.lan_ip.trim() : undefined;
  const poll_ms =
    typeof raw.poll_ms === "number" && Number.isFinite(raw.poll_ms) && raw.poll_ms >= 250
      ? Math.round(raw.poll_ms)
      : base.poll_ms;
  const notes = typeof raw.notes === "string" ? raw.notes.trim() : undefined;
  const service = parseControllerService(raw.service);
  const offline = parseOfflinePolicy(raw.offline);
  return {
    platform,
    modules: modules.length > 0 ? modules : base.modules,
    protocol,
    ...(unit_id ? { unit_id } : {}),
    ...(tag ? { tag } : {}),
    ...(host ? { host } : {}),
    ...(lan_ip ? { lan_ip } : {}),
    poll_ms,
    ...(notes ? { notes } : {}),
    ...(service ? { service } : {}),
    offline,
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

export function parseTerminalRequest(
  config: Record<string, unknown> | undefined
): TerminalRequest | null {
  if (!config || typeof config !== "object") return null;
  const raw = config.terminal_req;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.seq !== "number") return null;
  return {
    session_until: typeof o.session_until === "string" ? o.session_until : "",
    seq: o.seq,
    cmd_id: typeof o.cmd_id === "string" ? o.cmd_id : "",
    cmd: typeof o.cmd === "string" ? o.cmd : "",
    ...(typeof o.cwd === "string" ? { cwd: o.cwd } : {}),
    ...(typeof o.timeout_s === "number" ? { timeout_s: o.timeout_s } : {}),
    interrupt_id: typeof o.interrupt_id === "string" ? o.interrupt_id : null,
    requested_at: typeof o.requested_at === "string" ? o.requested_at : "",
  };
}

export function parsePiHostInfo(config: Record<string, unknown> | undefined): {
  user: string | null;
  hostname: string | null;
  model: string | null;
  lan_ip: string | null;
  agent_version: string | null;
} {
  if (!config || typeof config !== "object") {
    return {
      user: null,
      hostname: null,
      model: null,
      lan_ip: null,
      agent_version: null,
    };
  }
  const pi =
    config.pi && typeof config.pi === "object" && !Array.isArray(config.pi)
      ? (config.pi as Record<string, unknown>)
      : null;
  return {
    user:
      pi && typeof pi.user === "string" && pi.user.trim()
        ? pi.user.trim()
        : null,
    hostname:
      pi && typeof pi.hostname === "string" && pi.hostname.trim()
        ? pi.hostname.trim()
        : null,
    model:
      pi && typeof pi.model === "string" && pi.model.trim()
        ? pi.model.trim()
        : null,
    lan_ip:
      pi && typeof pi.lan_ip === "string" && pi.lan_ip.trim()
        ? pi.lan_ip.trim()
        : null,
    agent_version:
      pi && typeof pi.agent_version === "string" && pi.agent_version.trim()
        ? pi.agent_version.trim()
        : null,
  };
}

/** Drop fabricated / generic labels that are not a real Linux hostname. */
function cleanReportedHostname(
  value: string | null | undefined
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower === "raspberry pi" ||
    lower === "headless plc" ||
    lower === "controller" ||
    lower === "localhost" ||
    lower.endsWith(" plc")
  ) {
    return null;
  }
  return trimmed;
}

/**
 * Resolve the actual identity reported by the linked Raspberry Pi / PLC.
 * Never fabricates placeholder strings like `pi@controller` when no device has reported yet.
 */
export function resolveControllerShellIdentity(
  config: Record<string, unknown> | undefined,
  termState: TerminalState | null = null,
  opts?: {
    liveUser?: string | null;
    liveHost?: string | null;
    liveModel?: string | null;
    liveLanIp?: string | null;
    liveAgentVersion?: string | null;
    liveOnline?: boolean;
    credentialLabels?: (string | null | undefined)[];
  }
): {
  user: string | null;
  host: string | null;
  model: string | null;
  lanIp: string | null;
  agentVersion: string | null;
  paired: boolean;
} {
  const ctrl = parseControllerConfig(config);
  const pi = parsePiHostInfo(config);
  const credHost =
    (opts?.credentialLabels ?? [])
      .map((l) => cleanReportedHostname(l))
      .find((h): h is string => Boolean(h)) ?? null;
  const hasCredentials = (opts?.credentialLabels?.length ?? 0) > 0;

  const host =
    cleanReportedHostname(opts?.liveHost) ||
    cleanReportedHostname(termState?.hostname) ||
    cleanReportedHostname(pi.hostname) ||
    cleanReportedHostname(ctrl.host) ||
    credHost ||
    cleanReportedHostname(opts?.liveLanIp) ||
    cleanReportedHostname(termState?.lan_ip) ||
    cleanReportedHostname(pi.lan_ip) ||
    cleanReportedHostname(ctrl.lan_ip) ||
    null;

  const paired = Boolean(
    opts?.liveOnline ||
      hasCredentials ||
      cleanReportedHostname(pi.hostname) ||
      pi.agent_version ||
      cleanReportedHostname(ctrl.host) ||
      cleanReportedHostname(termState?.hostname) ||
      termState?.heartbeat_at
  );

  const serviceUser =
    paired && ctrl.service && typeof ctrl.service.user === "string"
      ? ctrl.service.user.trim()
      : "";

  const user =
    (opts?.liveUser || "").trim() ||
    (termState?.user || "").trim() ||
    pi.user ||
    serviceUser ||
    null;

  const model = opts?.liveModel || pi.model || null;
  const lanIp =
    opts?.liveLanIp || termState?.lan_ip || pi.lan_ip || ctrl.lan_ip || null;
  const agentVersion = opts?.liveAgentVersion || pi.agent_version || null;

  return {
    user,
    host,
    model,
    lanIp,
    agentVersion,
    paired,
  };
}

export async function patchControllerHost(
  deviceId: string,
  host: string
): Promise<Record<string, unknown>> {
  const trimmed = host.trim();
  // Read existing controller sub-object so even unmigrated shallow-merge DBs preserve all fields.
  const { data: existingRow } = await supabase
    .from("devices")
    .select("config")
    .eq("id", deviceId)
    .maybeSingle();
  const existingCfg =
    existingRow?.config &&
    typeof existingRow.config === "object" &&
    !Array.isArray(existingRow.config)
      ? (existingRow.config as Record<string, unknown>)
      : {};
  const existingCtrl =
    existingCfg.controller &&
    typeof existingCfg.controller === "object" &&
    !Array.isArray(existingCfg.controller)
      ? { ...(existingCfg.controller as Record<string, unknown>) }
      : {};

  if (trimmed) {
    existingCtrl.host = trimmed;
  } else {
    existingCtrl.host = null;
  }

  const { data, error } = await supabase.rpc("update_my_device_config", {
    p_device_id: deviceId,
    p_config: {
      controller: existingCtrl,
    } as unknown as Json,
  });
  if (error) throw error;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return {};
}

export function parseTerminalState(
  config: Record<string, unknown> | undefined
): TerminalState | null {
  if (!config || typeof config !== "object") return null;
  const raw = config.terminal_state;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const histRaw = Array.isArray(o.history) ? o.history : [];
  const history: TerminalHistoryItem[] = [];
  for (const item of histRaw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const h = item as Record<string, unknown>;
    if (typeof h.seq !== "number") continue;
    history.push({
      id: typeof h.id === "string" ? h.id : `cmd-${h.seq}`,
      seq: h.seq,
      cmd: typeof h.cmd === "string" ? h.cmd : "",
      cwd: typeof h.cwd === "string" ? h.cwd : "",
      stdout: typeof h.stdout === "string" ? h.stdout : "",
      stderr: typeof h.stderr === "string" ? h.stderr : "",
      exit_code: typeof h.exit_code === "number" ? h.exit_code : 0,
      duration_ms: typeof h.duration_ms === "number" ? h.duration_ms : 0,
      completed_at: typeof h.completed_at === "string" ? h.completed_at : "",
    });
  }
  return {
    online: Boolean(o.online),
    user: typeof o.user === "string" && o.user.trim() ? o.user.trim() : "",
    hostname:
      typeof o.hostname === "string" && o.hostname.trim()
        ? o.hostname.trim()
        : "",
    lan_ip:
      typeof o.lan_ip === "string" && o.lan_ip.trim()
        ? o.lan_ip.trim()
        : null,
    platform: typeof o.platform === "string" ? o.platform : "raspberry_pi",
    os_info: typeof o.os_info === "string" ? o.os_info : "",
    cwd: typeof o.cwd === "string" && o.cwd ? o.cwd : "~",
    home_dir: typeof o.home_dir === "string" ? o.home_dir : "",
    heartbeat_at: typeof o.heartbeat_at === "string" ? o.heartbeat_at : "",
    running_id: typeof o.running_id === "string" ? o.running_id : null,
    running_cmd: typeof o.running_cmd === "string" ? o.running_cmd : null,
    running_started_at:
      typeof o.running_started_at === "string" ? o.running_started_at : null,
    last_seq: typeof o.last_seq === "number" ? o.last_seq : 0,
    history,
  };
}

export async function sendTerminalRequest(
  deviceId: string,
  req: TerminalRequest
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc("update_my_device_config", {
    p_device_id: deviceId,
    p_config: { terminal_req: req } as unknown as Json,
  });
  if (error) throw error;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return {};
}
