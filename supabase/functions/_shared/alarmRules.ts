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
  /** False disables this rule for the plant (default true). */
  enabled?: boolean;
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

export type PlantAlarmRuleOverride = {
  enabled?: boolean;
  high?: number | null;
  highHigh?: number | null;
  low?: number | null;
  lowLow?: number | null;
  clearHigh?: number | null;
  clearLow?: number | null;
};

export type PlantAlarmRulesMap = Partial<
  Record<ProcessAlarmKind, PlantAlarmRuleOverride>
>;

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

export const DEFAULT_RULE_DEADBAND: Record<ProcessAlarmKind, number> = {
  tmp_high: 2,
  level_high: 2,
  level_low: 2,
  temp_band: 1,
  ph_band: 0.1,
  turbidity_high: 4,
};

function mergeNumField(
  overrideVal: unknown,
  fallback: number | undefined,
): number | undefined {
  if (overrideVal === null) return undefined;
  if (typeof overrideVal === "number" && Number.isFinite(overrideVal)) {
    return overrideVal;
  }
  return fallback;
}

/**
 * Merges a plant's stored `alarm_rules` JSON overrides onto `ALARM_RULES`,
 * keeping safe deadband bounds even if partial overrides were stored.
 */
export function resolveAlarmRules(rawOverrides?: unknown): AlarmRule[] {
  const map =
    rawOverrides && typeof rawOverrides === "object" && !Array.isArray(rawOverrides)
      ? (rawOverrides as Record<string, unknown>)
      : null;
  return ALARM_RULES.map((base) => {
    const raw = map?.[base.kind];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ...base, enabled: base.enabled !== false };
    }
    const ov = raw as Record<string, unknown>;
    const enabled = typeof ov.enabled === "boolean" ? ov.enabled : true;
    const high = mergeNumField(ov.high, base.high);
    const highHigh =
      high !== undefined ? mergeNumField(ov.highHigh, base.highHigh) : undefined;
    const low = mergeNumField(ov.low, base.low);
    const lowLow =
      low !== undefined ? mergeNumField(ov.lowLow, base.lowLow) : undefined;
    let clearHigh =
      high !== undefined ? mergeNumField(ov.clearHigh, base.clearHigh) : undefined;
    let clearLow =
      low !== undefined ? mergeNumField(ov.clearLow, base.clearLow) : undefined;

    if (high !== undefined && clearHigh !== undefined && clearHigh > high) {
      clearHigh = high;
    }
    if (low !== undefined && clearLow !== undefined && clearLow < low) {
      clearLow = low;
    }
    if (
      highHigh !== undefined &&
      high !== undefined &&
      highHigh < high
    ) {
      return {
        ...base,
        enabled,
        high,
        highHigh: high,
        low,
        lowLow,
        clearHigh,
        clearLow,
      };
    }
    if (lowLow !== undefined && low !== undefined && lowLow > low) {
      return {
        ...base,
        enabled,
        high,
        highHigh,
        low,
        lowLow: low,
        clearHigh,
        clearLow,
      };
    }

    return {
      ...base,
      enabled,
      high,
      highHigh,
      low,
      lowLow,
      clearHigh,
      clearLow,
    };
  });
}

function sameOptNum(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return Math.abs(a - b) < 1e-6;
}

export function areAlarmRulesEqual(
  a: readonly AlarmRule[],
  b: readonly AlarmRule[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ra = a[i];
    const rb = b.find((r) => r.kind === ra?.kind);
    if (!ra || !rb) return false;
    if ((ra.enabled !== false) !== (rb.enabled !== false)) return false;
    if (
      !sameOptNum(ra.high, rb.high) ||
      !sameOptNum(ra.highHigh, rb.highHigh) ||
      !sameOptNum(ra.low, rb.low) ||
      !sameOptNum(ra.lowLow, rb.lowLow) ||
      !sameOptNum(ra.clearHigh, rb.clearHigh) ||
      !sameOptNum(ra.clearLow, rb.clearLow)
    ) {
      return false;
    }
  }
  return true;
}

export function areAlarmRulesDefault(rules: readonly AlarmRule[]): boolean {
  return areAlarmRulesEqual(rules, ALARM_RULES);
}

/** Compact JSON payload stored in `plants.alarm_rules`. */
export function alarmRulesToOverrides(
  rules: readonly AlarmRule[],
): PlantAlarmRulesMap {
  const out: PlantAlarmRulesMap = {};
  for (const base of ALARM_RULES) {
    const cur = rules.find((r) => r.kind === base.kind);
    if (!cur) continue;
    const encode = (
      val: number | undefined,
      def: number | undefined,
    ): number | null | undefined => {
      if (sameOptNum(val, def)) return undefined;
      return val === undefined ? null : val;
    };
    const patch: PlantAlarmRuleOverride = {};
    if (cur.enabled === false) patch.enabled = false;
    const high = encode(cur.high, base.high);
    const highHigh = encode(cur.highHigh, base.highHigh);
    const low = encode(cur.low, base.low);
    const lowLow = encode(cur.lowLow, base.lowLow);
    const clearHigh = encode(cur.clearHigh, base.clearHigh);
    const clearLow = encode(cur.clearLow, base.clearLow);
    if (high !== undefined) patch.high = high;
    if (highHigh !== undefined) patch.highHigh = highHigh;
    if (low !== undefined) patch.low = low;
    if (lowLow !== undefined) patch.lowLow = lowLow;
    if (clearHigh !== undefined) patch.clearHigh = clearHigh;
    if (clearLow !== undefined) patch.clearLow = clearLow;
    if (Object.keys(patch).length > 0) {
      out[base.kind] = patch;
    }
  }
  return out;
}

export type AlarmRuleValidationIssue =
  | "missing_limit"
  | "band_inverted"
  | "danger_high_below_caution"
  | "danger_low_above_caution"
  | "clear_high_above_caution"
  | "clear_low_below_caution"
  | "clear_band_inverted";

export function validateAlarmRule(
  rule: AlarmRule,
): AlarmRuleValidationIssue | null {
  if (rule.enabled === false) return null;
  if (rule.high === undefined && rule.low === undefined) {
    return "missing_limit";
  }
  if (
    rule.low !== undefined &&
    rule.high !== undefined &&
    rule.low >= rule.high
  ) {
    return "band_inverted";
  }
  if (
    rule.high !== undefined &&
    rule.highHigh !== undefined &&
    rule.highHigh < rule.high
  ) {
    return "danger_high_below_caution";
  }
  if (
    rule.low !== undefined &&
    rule.lowLow !== undefined &&
    rule.lowLow > rule.low
  ) {
    return "danger_low_above_caution";
  }
  if (
    rule.high !== undefined &&
    rule.clearHigh !== undefined &&
    rule.clearHigh > rule.high
  ) {
    return "clear_high_above_caution";
  }
  if (
    rule.low !== undefined &&
    rule.clearLow !== undefined &&
    rule.clearLow < rule.low
  ) {
    return "clear_low_below_caution";
  }
  if (
    rule.clearLow !== undefined &&
    rule.clearHigh !== undefined &&
    rule.clearLow > rule.clearHigh
  ) {
    return "clear_band_inverted";
  }
  return null;
}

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
  if (rule.enabled === false) {
    return { raise: false, clear: true, severity: "caution" };
  }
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
export function checkSignal(
  name: string,
  value: number,
  rules: readonly AlarmRule[] = ALARM_RULES,
): AlarmCheck[] {
  if (!Number.isFinite(value)) return [];
  const channel = alarmChannel(name);
  if (!channel) return [];
  const port = portOf(name);
  const label = formatAlarmValue(channel, value) + (port !== null ? ` · N${port}` : "");
  return rules.filter((r) => r.channel === channel).map((rule) => ({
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
  rules: readonly AlarmRule[] = ALARM_RULES,
): AlarmSample[] {
  const latest = new Map<string, { value: number; at: number }>();
  for (const r of readings) {
    const name = typeof r?.name === "string" ? r?.name.trim() : "";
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
    for (const c of checkSignal(name, value, rules)) {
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
