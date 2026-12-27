/**
 * Process alarm limits, shared by the website (dashboard diagnostics) and the
 * pi-ingest edge function (server-side alarms, push, webhooks). Plain
 * TypeScript without imports, so Vite and Deno both load it unchanged.
 *
 * Each process channel has two independent alert tiers:
 * - "caution": working boundary (Low / High)
 * - "danger": critical boundary (Low-Low / High-High)
 *
 * An alarm raises when a reading leaves the allowed [low, high] range and
 * clears automatically once it returns inside by the channel's deadband.
 */

export type AlarmSeverity = "danger" | "warning" | "caution";

export type AlarmRuleTier = "caution" | "danger";

export type ActiveProcessAlarmKind =
  | "tmp_high"
  | "tmp_high_high"
  | "level_band"
  | "level_high_high"
  | "temp_band"
  | "temp_high_high"
  | "ph_band"
  | "ph_high_high"
  | "turbidity_high"
  | "turbidity_high_high";

/** Legacy kinds kept so existing open DB rows continue to render cleanly. */
export type LegacyProcessAlarmKind = "level_low" | "level_high";

export type ProcessAlarmKind = ActiveProcessAlarmKind | LegacyProcessAlarmKind;

/** Process alarms plus the heartbeat alarm raised by the watchdog. */
export type AlarmKind = ProcessAlarmKind | "plc_offline";

export type AlarmChannel =
  | "tmp"
  | "water_level"
  | "temperature"
  | "ph"
  | "turbidity";

export const ALARM_CHANNELS: readonly AlarmChannel[] = [
  "tmp",
  "water_level",
  "temperature",
  "ph",
  "turbidity",
];

export type AlarmChannelScale = {
  min: number;
  max: number;
  step: number;
  deadband: number;
  unit: string;
  ignoreAtOrBelow?: number;
};

export const ALARM_CHANNEL_SCALE: Record<AlarmChannel, AlarmChannelScale> = {
  tmp: { min: 0, max: 150, step: 1, deadband: 2, unit: "kPa" },
  water_level: {
    min: 0,
    max: 100,
    step: 1,
    deadband: 2,
    unit: "%",
    ignoreAtOrBelow: 0,
  },
  temperature: { min: 0, max: 100, step: 0.5, deadband: 1, unit: "°C" },
  ph: {
    min: 0,
    max: 14,
    step: 0.1,
    deadband: 0.1,
    unit: "pH",
    ignoreAtOrBelow: 0,
  },
  turbidity: { min: 0, max: 200, step: 1, deadband: 4, unit: "NTU" },
};

export const ALARM_UNITS: Record<AlarmChannel, string> = {
  tmp: "kPa",
  water_level: "%",
  temperature: "°C",
  ph: "pH",
  turbidity: "NTU",
};

export type AlarmRule = {
  kind: ActiveProcessAlarmKind;
  channel: AlarmChannel;
  /** "caution" = Low / High alert; "danger" = Low-Low / High-High alert. */
  tier: AlarmRuleTier;
  /** False disables this rule for the plant (default true). */
  enabled?: boolean;
  /** Alarm above this value. */
  high?: number;
  /** Alarm below this value. */
  low?: number;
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
  low?: number | null;
  clearHigh?: number | null;
  clearLow?: number | null;
  /** Legacy fields accepted when reading previously saved overrides. */
  highHigh?: number | null;
  lowLow?: number | null;
};

export type PlantAlarmRulesMap = Partial<
  Record<ProcessAlarmKind, PlantAlarmRuleOverride>
>;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Computes hysteresis clear thresholds automatically from `[low, high]` using
 * the channel's deadband, shrinking gracefully when `low` and `high` sit close
 * together so `clearLow <= clearHigh` always holds.
 */
export function computeAutoClears(
  channel: AlarmChannel,
  low: number | undefined,
  high: number | undefined,
): { clearLow: number | undefined; clearHigh: number | undefined } {
  const scale = ALARM_CHANNEL_SCALE[channel];
  const d = scale.deadband;
  if (low !== undefined && high !== undefined) {
    const span = Math.max(0, high - low);
    const eff = low + 2 * d > high ? round3(span * 0.25) : d;
    return {
      clearLow: round3(low + eff),
      clearHigh: round3(high - eff),
    };
  }
  if (high !== undefined) {
    const eff = Math.min(d, Math.max(0, round3((high - scale.min) * 0.5)));
    return {
      clearLow: undefined,
      clearHigh: round3(high - eff),
    };
  }
  if (low !== undefined) {
    const eff = Math.min(d, Math.max(0, round3((scale.max - low) * 0.5)));
    return {
      clearLow: round3(low + eff),
      clearHigh: undefined,
    };
  }
  return { clearLow: undefined, clearHigh: undefined };
}

/** The factory limits, ordered by channel (Caution Low/High followed by Danger High-High). */
export const ALARM_RULES: readonly AlarmRule[] = [
  {
    kind: "tmp_high",
    channel: "tmp",
    tier: "caution",
    enabled: true,
    high: 60,
    clearHigh: 58,
  },
  {
    kind: "tmp_high_high",
    channel: "tmp",
    tier: "danger",
    enabled: true,
    high: 80,
    clearHigh: 78,
  },
  {
    kind: "level_band",
    channel: "water_level",
    tier: "caution",
    enabled: true,
    low: 10,
    high: 95,
    clearLow: 12,
    clearHigh: 93,
    ignoreAtOrBelow: 0,
  },
  {
    kind: "level_high_high",
    channel: "water_level",
    tier: "danger",
    enabled: false,
    low: 5,
    high: 98,
    clearLow: 7,
    clearHigh: 96,
    ignoreAtOrBelow: 0,
  },
  {
    kind: "temp_band",
    channel: "temperature",
    tier: "caution",
    enabled: true,
    low: 5,
    high: 45,
    clearLow: 6,
    clearHigh: 44,
  },
  {
    kind: "temp_high_high",
    channel: "temperature",
    tier: "danger",
    enabled: true,
    high: 55,
    clearHigh: 54,
  },
  {
    kind: "ph_band",
    channel: "ph",
    tier: "caution",
    enabled: true,
    low: 4,
    high: 9.5,
    clearLow: 4.1,
    clearHigh: 9.4,
    ignoreAtOrBelow: 0,
  },
  {
    kind: "ph_high_high",
    channel: "ph",
    tier: "danger",
    enabled: true,
    low: 3,
    high: 10.5,
    clearLow: 3.1,
    clearHigh: 10.4,
    ignoreAtOrBelow: 0,
  },
  {
    kind: "turbidity_high",
    channel: "turbidity",
    tier: "caution",
    enabled: true,
    high: 80,
    clearHigh: 76,
  },
  {
    kind: "turbidity_high_high",
    channel: "turbidity",
    tier: "danger",
    enabled: false,
    high: 120,
    clearHigh: 116,
  },
];

export function channelOfAlarmKind(kind: ProcessAlarmKind): AlarmChannel {
  switch (kind) {
    case "tmp_high":
    case "tmp_high_high":
      return "tmp";
    case "level_band":
    case "level_high_high":
    case "level_low":
    case "level_high":
      return "water_level";
    case "temp_band":
    case "temp_high_high":
      return "temperature";
    case "ph_band":
    case "ph_high_high":
      return "ph";
    case "turbidity_high":
    case "turbidity_high_high":
      return "turbidity";
  }
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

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
 * Normalizes legacy override payloads (from before Level was unified into
 * `level_band` and High-High was separated into `*_high_high`) into the
 * current 10-rule structure.
 */
function extractRuleOverride(
  map: Record<string, unknown> | null,
  base: AlarmRule,
): Record<string, unknown> | null {
  if (!map) return null;
  const direct = asObj(map[base.kind]);
  if (direct) return direct;

  // Migrate legacy split level_low / level_high into level_band.
  if (base.kind === "level_band") {
    const lowOv = asObj(map.level_low);
    const highOv = asObj(map.level_high);
    if (!lowOv && !highOv) return null;
    const lowOff = lowOv?.enabled === false;
    const highOff = highOv?.enabled === false;
    if (lowOff && highOff) {
      return { enabled: false };
    }
    return {
      enabled: true,
      low: lowOff ? null : lowOv?.low,
      high: highOff ? null : highOv?.high,
      clearLow: lowOff ? null : lowOv?.clearLow,
      clearHigh: highOff ? null : highOv?.clearHigh,
    };
  }

  // Migrate legacy highHigh / lowLow fields stored on caution rules.
  const legacyParent: Partial<Record<ActiveProcessAlarmKind, string>> = {
    tmp_high_high: "tmp_high",
    temp_high_high: "temp_band",
    ph_high_high: "ph_band",
    turbidity_high_high: "turbidity_high",
  };
  const parentKey = legacyParent[base.kind];
  if (parentKey) {
    const parent = asObj(map[parentKey]);
    if (
      parent &&
      ("highHigh" in parent || "lowLow" in parent || parent.enabled === false)
    ) {
      const hh = parent.highHigh;
      const ll = parent.lowLow;
      const clearedAllDanger =
        (hh === null || (hh === undefined && base.high === undefined)) &&
        (ll === null || (ll === undefined && base.low === undefined));
      if (parent.enabled === false || clearedAllDanger) {
        return { enabled: false };
      }
      return {
        ...(hh !== undefined ? { high: hh } : {}),
        ...(ll !== undefined ? { low: ll } : {}),
      };
    }
  }
  return null;
}

/**
 * Merges a plant's stored `alarm_rules` JSON overrides onto `ALARM_RULES`,
 * keeping safe auto-computed deadbands even if partial overrides were stored.
 */
export function resolveAlarmRules(rawOverrides?: unknown): AlarmRule[] {
  const map = asObj(rawOverrides);
  const resolved = ALARM_RULES.map((base) => {
    const ov = extractRuleOverride(map, base);
    const baseEnabled = base.enabled !== false;
    if (!ov) {
      return { ...base, enabled: baseEnabled };
    }
    const enabled = typeof ov.enabled === "boolean" ? ov.enabled : baseEnabled;
    let low = mergeNumField(ov.low, base.low);
    let high = mergeNumField(ov.high, base.high);

    if (low !== undefined && high !== undefined && low >= high) {
      const step = ALARM_CHANNEL_SCALE[base.channel].step;
      high = round3(low + step);
    }

    const auto = computeAutoClears(base.channel, low, high);
    const lowChanged = !sameOptNum(low, base.low);
    const highChanged = !sameOptNum(high, base.high);

    let clearLow =
      low === undefined
        ? undefined
        : ov.clearLow !== undefined
          ? mergeNumField(ov.clearLow, auto.clearLow)
          : lowChanged
            ? auto.clearLow
            : (base.clearLow ?? auto.clearLow);
    let clearHigh =
      high === undefined
        ? undefined
        : ov.clearHigh !== undefined
          ? mergeNumField(ov.clearHigh, auto.clearHigh)
          : highChanged
            ? auto.clearHigh
            : (base.clearHigh ?? auto.clearHigh);

    if (low !== undefined && (clearLow === undefined || clearLow < low)) {
      clearLow = auto.clearLow;
    }
    if (high !== undefined && (clearHigh === undefined || clearHigh > high)) {
      clearHigh = auto.clearHigh;
    }
    if (
      clearLow !== undefined &&
      clearHigh !== undefined &&
      clearLow > clearHigh
    ) {
      clearLow = auto.clearLow;
      clearHigh = auto.clearHigh;
    }

    return {
      ...base,
      enabled,
      low,
      high,
      clearLow,
      clearHigh,
    };
  });

  // Ensure each channel's danger band is at least as wide as its caution band.
  for (const ch of ALARM_CHANNELS) {
    const caution = resolved.find(
      (r) => r.channel === ch && r.tier === "caution",
    );
    const danger = resolved.find(
      (r) => r.channel === ch && r.tier === "danger",
    );
    if (!caution || !danger) continue;
    let changed = false;
    if (
      caution.high !== undefined &&
      danger.high !== undefined &&
      danger.high < caution.high
    ) {
      danger.high = caution.high;
      changed = true;
    }
    if (
      caution.low !== undefined &&
      danger.low !== undefined &&
      danger.low > caution.low
    ) {
      danger.low = caution.low;
      changed = true;
    }
    if (changed) {
      const auto = computeAutoClears(ch, danger.low, danger.high);
      danger.clearLow = auto.clearLow;
      danger.clearHigh = auto.clearHigh;
    }
  }

  return resolved;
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
      !sameOptNum(ra.low, rb.low) ||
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
    const curEnabled = cur.enabled !== false;
    const baseEnabled = base.enabled !== false;
    if (curEnabled !== baseEnabled) {
      patch.enabled = curEnabled;
    }
    const high = encode(cur.high, base.high);
    const low = encode(cur.low, base.low);
    const clearHigh = encode(cur.clearHigh, base.clearHigh);
    const clearLow = encode(cur.clearLow, base.clearLow);
    if (high !== undefined) patch.high = high;
    if (low !== undefined) patch.low = low;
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
  | "danger_low_above_caution";

export function validateAlarmRule(
  rule: AlarmRule,
  allRules?: readonly AlarmRule[],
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
  if (rule.tier === "danger" && allRules) {
    const caution = allRules.find(
      (r) =>
        r.channel === rule.channel &&
        r.tier === "caution" &&
        r.enabled !== false,
    );
    if (caution) {
      if (
        rule.high !== undefined &&
        caution.high !== undefined &&
        rule.high < caution.high
      ) {
        return "danger_high_below_caution";
      }
      if (
        rule.low !== undefined &&
        caution.low !== undefined &&
        rule.low > caution.low
      ) {
        return "danger_low_above_caution";
      }
    }
  }
  return null;
}

const SEVERITY_RANK: Record<AlarmSeverity, number> = {
  caution: 1,
  warning: 2,
  danger: 3,
};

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
  if (
    n === "water_level" ||
    n === "level" ||
    n === "levelhydrostatic" ||
    n === "level_hydrostatic"
  ) {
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

export type RuleResult = {
  raise: boolean;
  clear: boolean;
  severity: AlarmSeverity;
};

export function checkRule(rule: AlarmRule, value: number): RuleResult {
  const severity: AlarmSeverity = rule.tier === "danger" ? "danger" : "caution";
  if (rule.enabled === false) {
    return { raise: false, clear: true, severity };
  }
  if (rule.ignoreAtOrBelow !== undefined && value <= rule.ignoreAtOrBelow) {
    return { raise: false, clear: false, severity };
  }
  const raise =
    (rule.high !== undefined && value > rule.high) ||
    (rule.low !== undefined && value < rule.low);
  const inside =
    (rule.clearHigh === undefined || value <= rule.clearHigh) &&
    (rule.clearLow === undefined || value >= rule.clearLow);
  return { raise, clear: !raise && inside, severity };
}

export type AlarmCheck = RuleResult & {
  kind: ActiveProcessAlarmKind;
  tier: AlarmRuleTier;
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
  const label =
    formatAlarmValue(channel, value) + (port !== null ? ` · N${port}` : "");
  return rules
    .filter((r) => r.channel === channel)
    .map((rule) => ({
      ...checkRule(rule, value),
      kind: rule.kind,
      tier: rule.tier,
      signal: name,
      channel,
      value,
      valueLabel: label,
    }));
}

export type AlarmReading = {
  name?: unknown;
  value?: unknown;
  created_at?: unknown;
};

/** What pi-ingest hands to the `ingest_alarm_samples` RPC. */
export type AlarmSample = {
  kind: ActiveProcessAlarmKind;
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
    const parsed =
      typeof r.created_at === "string" ? Date.parse(r.created_at) : NaN;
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
