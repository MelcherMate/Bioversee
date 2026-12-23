/**
 * Process alarm limits, shared by the website (dashboard diagnostics) and the
 * pi-ingest edge function (server-side alarms, push, webhooks). Plain
 * TypeScript without imports, so Vite and Deno both load it unchanged.
 *
 * An alarm raises when a reading crosses its limit. It clears only once the
 * reading is back inside the limit by a small deadband, so a value sitting at
 * the limit does not flip between alarm and clear.
 */

export type AlarmSeverity = "danger" | "warning" | "caution";

export type ProcessAlarmKind =
  | "tmp_high"
  | "level_low"
  | "level_high"
  | "temp_band"
  | "ph_band"
  | "turbidity_high";

/** Process alarms plus the heartbeat alarm raised by the watchdog. */
export type AlarmKind = ProcessAlarmKind | "plc_offline";

export type AlarmChannel = "tmp" | "water_level" | "temperature" | "ph" | "turbidity";

export type AlarmRule = {
  kind: ProcessAlarmKind;
  channel: AlarmChannel;
  /** Alarm above this value. */
  high?: number;
  /** Danger above this value. */
  highHigh?: number;
  /** Alarm below this value. */
  low?: number;
  /** Danger below this value. */
  lowLow?: number;
  /** An open alarm clears at or below this value... */
  clearHigh?: number;
  /** ...and at or above this one. */
  clearLow?: number;
  /** Readings at or below this are not judged (no probe, empty reading). */
  ignoreAtOrBelow?: number;
};

/** The limits, in the order the dashboard lists them. */
export const ALARM_RULES: readonly AlarmRule[] = [
  { kind: "tmp_high", channel: "tmp", high: 60, highHigh: 80, clearHigh: 58 },
  { kind: "level_high", channel: "water_level", high: 95, clearHigh: 93 },
  { kind: "level_low", channel: "water_level", low: 10, clearLow: 12, ignoreAtOrBelow: 0 },
  {
    kind: "temp_band",
    channel: "temperature",
    high: 45,
    highHigh: 55,
    low: 5,
    clearHigh: 44,
    clearLow: 6,
  },
  {
    kind: "ph_band",
    channel: "ph",
    high: 9.5,
    highHigh: 10.5,
    low: 4,
    lowLow: 3,
    clearHigh: 9.4,
    clearLow: 4.1,
    ignoreAtOrBelow: 0,
  },
  { kind: "turbidity_high", channel: "turbidity", high: 80, clearHigh: 76 },
];

export const ALARM_UNITS: Record<AlarmChannel, string> = {
  tmp: "kPa",
  water_level: "%",
  temperature: "°C",
  ph: "pH",
  turbidity: "NTU",
};

const SEVERITY_RANK: Record<AlarmSeverity, number> = { caution: 1, warning: 2, danger: 3 };

/** Higher is more serious. */
export function severityRank(severity: AlarmSeverity): number {
  return SEVERITY_RANK[severity] ?? 0;
}

/** Port suffix of a repeated lid-port probe ("ph_p3" -> 3). */
function portOf(name: string): number | null {
  const m = /_p(\d+)$/i.exec(name.trim());
  return m ? Number(m[1]) : null;
}

/**
 * The channel whose limits apply to a sensor stream, or null. Repeated
 * lid-port probes carry a port suffix ("ph_p3"). Float switches (0/1),
 * setpoints and other streams have no limits.
 */
export function alarmChannel(name: string): AlarmChannel | null {
  const n = name.trim().toLowerCase().replace(/_p\d+$/, "");
  if (n === "ph" || n === "p_h") return "ph";
  if (n === "temperature" || n === "temp") return "temperature";
  if (n === "tmp" || n.includes("transmembrane")) return "tmp";
  if (n === "water_level" || n === "level" || n === "levelhydrostatic" || n === "level_hydrostatic") {
    return "water_level";
  }
  if (n === "turbidity") return "turbidity";
  return null;
}

export function formatAlarmValue(channel: AlarmChannel, value: number): string {
  switch (channel) {
    case "tmp":
      return `${value.toFixed(1)} kPa`;
    case "water_level":
      return `${Math.round(value)}%`;
    case "temperature":
      return `${value.toFixed(1)}°C`;
    case "ph":
      return value.toFixed(2);
    case "turbidity":
      return `${Math.round(value)} NTU`;
  }
}

export type RuleResult = { raise: boolean; clear: boolean; severity: AlarmSeverity };

export function checkRule(rule: AlarmRule, value: number): RuleResult {
  if (rule.ignoreAtOrBelow !== undefined && value <= rule.ignoreAtOrBelow) {
    return { raise: false, clear: false, severity: "caution" };
  }
  const raise =
    (rule.high !== undefined && value > rule.high) || (rule.low !== undefined && value < rule.low);
  const danger =
    (rule.highHigh !== undefined && value > rule.highHigh) ||
    (rule.lowLow !== undefined && value < rule.lowLow);
  const inside =
    (rule.clearHigh === undefined || value <= rule.clearHigh) &&
    (rule.clearLow === undefined || value >= rule.clearLow);
  return { raise, clear: !raise && inside, severity: danger ? "danger" : "caution" };
}

export type AlarmCheck = RuleResult & {
  kind: ProcessAlarmKind;
  /** Sensor stream the reading came in on ("ph", "ph_p3"). */
  signal: string;
  channel: AlarmChannel;
  value: number;
  /** Value with unit ("72.0 kPa"); a repeated probe adds its port ("3.20 · N3"). */
  valueLabel: string;
};

/** Every limit check for one reading (none when the stream has no limits). */
export function checkSignal(name: string, value: number): AlarmCheck[] {
  if (!Number.isFinite(value)) return [];
  const channel = alarmChannel(name);
  if (!channel) return [];
  const port = portOf(name);
  const label = formatAlarmValue(channel, value) + (port !== null ? ` · N${port}` : "");
  return ALARM_RULES.filter((r) => r.channel === channel).map((rule) => ({
    ...checkRule(rule, value),
    kind: rule.kind,
    signal: name,
    channel,
    value,
    valueLabel: label,
  }));
}

export type AlarmReading = { name?: unknown; value?: unknown; created_at?: unknown };

/** What pi-ingest hands to the `ingest_alarm_samples` RPC. */
export type AlarmSample = {
  kind: ProcessAlarmKind;
  signal: string;
  raise: boolean;
  clear: boolean;
  severity: AlarmSeverity;
  value: number;
  value_label: string;
};

/**
 * Limit checks for a batch of readings: the newest reading per stream,
 * skipping readings older than `maxAgeMs` (a backlog flushed after an
 * outage describes the past, not the plant now).
 */
export function buildAlarmSamples(
  readings: readonly AlarmReading[],
  nowMs: number,
  maxAgeMs = 15 * 60 * 1000,
): AlarmSample[] {
  const latest = new Map<string, { value: number; at: number }>();
  for (const r of readings) {
    const name = typeof r?.name === "string" ? r.name.trim() : "";
    const value = Number(r?.value);
    if (!name || !Number.isFinite(value) || !alarmChannel(name)) continue;
    const parsed = typeof r.created_at === "string" ? Date.parse(r.created_at) : NaN;
    const at = Number.isFinite(parsed) ? parsed : nowMs;
    if (nowMs - at > maxAgeMs) continue;
    const prev = latest.get(name);
    if (!prev || at >= prev.at) latest.set(name, { value, at });
  }
  const samples: AlarmSample[] = [];
  for (const [name, { value }] of latest) {
    for (const c of checkSignal(name, value)) {
      samples.push({
        kind: c.kind,
        signal: c.signal,
        raise: c.raise,
        clear: c.clear,
        severity: c.severity,
        value: c.value,
        value_label: c.valueLabel,
      });
    }
  }
  return samples;
}
