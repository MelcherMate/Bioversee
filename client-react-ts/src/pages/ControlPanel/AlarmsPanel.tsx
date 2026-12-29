import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  CheckmarkCircleOutline,
  RefreshOutline,
  SaveOutline,
} from "react-ionicons";
import {
  ALARM_CHANNELS,
  ALARM_CHANNEL_SCALE,
  ALARM_RULES,
  areAlarmRulesDefault,
  areAlarmRulesEqual,
  computeAutoClears,
  resolveAlarmRules,
  validateAlarmRule,
  type ActiveProcessAlarmKind,
  type AlarmChannel,
  type AlarmChannelScale,
  type AlarmRule,
  type AlarmRuleTier,
  type AlarmRuleValidationIssue,
} from "../../../../supabase/functions/_shared/alarmRules.ts";
import {
  deleteAlarmWebhook,
  getAlarmPolicy,
  listAlarmWebhooks,
  saveAlarmWebhook,
  savePlantAlarmRules,
  testAlarmWebhook,
  type AlarmPolicy,
  type AlarmWebhook,
} from "../../lib/alarms";
import { canAdminPlant, type Plant } from "../../lib/plants";
import { listPlantRoster, type PlantRosterMember } from "../../lib/sharing";
import "./AlarmsPanel.css";

type AlarmsPanelProps = {
  plant: Plant;
  installed: boolean;
  alarmRules: readonly AlarmRule[];
  onRulesSaved: (next: AlarmRule[]) => void;
};

const NOTIFIED_ROLES = new Set(["owner", "admin", "operator"]);

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function parseDecimalInput(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (
    !normalized ||
    normalized === "-" ||
    normalized === "+" ||
    normalized === "."
  ) {
    return null;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? round3(n) : null;
}

function RangeBoundInput({
  side,
  value,
  scale,
  siblingValue,
  disabled,
  invalid,
  ariaLabel,
  onChange,
}: {
  side: "low" | "high";
  value: number | undefined;
  scale: AlarmChannelScale;
  siblingValue: number;
  disabled?: boolean;
  invalid?: boolean;
  ariaLabel: string;
  onChange: (next: number | undefined) => void;
}) {
  const shownNum = value ?? (side === "low" ? scale.min : scale.max);
  const [text, setText] = useState(String(shownNum));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (focusedRef.current) return;
    setText(String(value ?? (side === "low" ? scale.min : scale.max)));
  }, [value, side, scale.min, scale.max]);

  const badText =
    text.trim() !== "" &&
    parseDecimalInput(text) === null &&
    text.trim() !== "-";

  const isFloor = side === "low" && value === undefined;

  const commitValue = (raw: number | null, empty: boolean) => {
    if (side === "low") {
      if (empty || raw === null) {
        setText(String(scale.min));
        onChange(undefined);
        return;
      }
      const maxAllowed = round3(siblingValue - scale.step);
      const clamped = Math.min(maxAllowed, raw);
      if (clamped <= scale.min + 1e-6 && scale.min === 0) {
        setText(String(scale.min));
        onChange(undefined);
      } else {
        setText(String(clamped));
        onChange(clamped);
      }
      return;
    }

    if (empty || raw === null) {
      const fallback = Math.max(round3(siblingValue + scale.step), scale.max);
      setText(String(fallback));
      onChange(fallback);
      return;
    }
    const minAllowed = round3(siblingValue + scale.step);
    const clamped = Math.max(minAllowed, raw);
    setText(String(clamped));
    onChange(clamped);
  };

  return (
    <span
      className={[
        "cp-alarms__bound-box",
        disabled ? "is-disabled" : "",
        invalid || badText ? "is-invalid" : "",
        isFloor ? "is-floor" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <input
        type="text"
        inputMode="decimal"
        value={text}
        disabled={disabled}
        aria-label={ariaLabel}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          if (raw.trim() === "" && side === "low") {
            onChange(undefined);
            return;
          }
          const parsed = parseDecimalInput(raw);
          if (parsed === null) return;
          if (side === "low") {
            if (parsed < siblingValue) {
              onChange(
                parsed <= scale.min + 1e-6 && scale.min === 0
                  ? undefined
                  : parsed,
              );
            }
          } else if (parsed > siblingValue) {
            onChange(parsed);
          }
        }}
        onBlur={() => {
          focusedRef.current = false;
          const trimmed = text.trim();
          if (trimmed === "") {
            commitValue(null, true);
            return;
          }
          const parsed = parseDecimalInput(trimmed);
          if (parsed === null) {
            setText(String(shownNum));
            return;
          }
          commitValue(parsed, false);
        }}
      />
      <span className="cp-alarms__unit" aria-hidden>
        {scale.unit}
      </span>
    </span>
  );
}

type DragMode = "low" | "high" | "range";

function DualRangeSlider({
  tier,
  scale,
  low,
  high,
  disabled,
  lowAriaLabel,
  highAriaLabel,
  onChange,
}: {
  tier: AlarmRuleTier;
  scale: AlarmChannelScale;
  low: number | undefined;
  high: number | undefined;
  disabled: boolean;
  lowAriaLabel: string;
  highAriaLabel: string;
  onChange: (nextLow: number | undefined, nextHigh: number | undefined) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [activeDrag, setActiveDrag] = useState<DragMode | null>(null);
  const dragModeRef = useRef<DragMode | null>(null);
  const rangeGrabRef = useRef<{
    startClientX: number;
    startLow: number;
    spanWidth: number;
  } | null>(null);

  const effLow = low ?? scale.min;
  const effHigh = high ?? scale.max;

  const latestRef = useRef({ low, high, effLow, effHigh, onChange });
  latestRef.current = { low, high, effLow, effHigh, onChange };

  const span = Math.max(1e-6, scale.max - scale.min);
  const lowPct = clamp(((effLow - scale.min) / span) * 100, 0, 100);
  const highPct = clamp(((effHigh - scale.min) / span) * 100, lowPct, 100);

  const valueFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return scale.min;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return scale.min;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const raw = scale.min + ratio * (scale.max - scale.min);
    const steps = Math.round((raw - scale.min) / scale.step);
    return round3(
      clamp(scale.min + steps * scale.step, scale.min, scale.max),
    );
  };

  const applyKnobValue = (knob: "low" | "high", val: number) => {
    const cur = latestRef.current;
    if (knob === "low") {
      const maxAllowed = round3(
        Math.max(scale.min, Math.min(scale.max, cur.effHigh) - scale.step),
      );
      const next = clamp(val, scale.min, maxAllowed);
      const nextLow =
        next <= scale.min + 1e-6 && scale.min === 0 ? undefined : next;
      cur.onChange(nextLow, cur.high ?? scale.max);
    } else {
      const minAllowed = round3(
        Math.min(scale.max, Math.max(scale.min, cur.effLow) + scale.step),
      );
      const nextHigh = clamp(val, minAllowed, scale.max);
      cur.onChange(cur.low, nextHigh);
    }
  };

  const applyRangePan = (clientX: number) => {
    const grab = rangeGrabRef.current;
    const el = trackRef.current;
    if (!grab || !el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;

    const deltaVal =
      ((clientX - grab.startClientX) / rect.width) * (scale.max - scale.min);
    const maxLow = Math.max(scale.min, round3(scale.max - grab.spanWidth));
    const clampedLow = clamp(grab.startLow + deltaVal, scale.min, maxLow);
    const steps = Math.round((clampedLow - scale.min) / scale.step);
    let snappedLow = round3(
      clamp(scale.min + steps * scale.step, scale.min, maxLow),
    );
    let snappedHigh = round3(snappedLow + grab.spanWidth);
    if (snappedHigh > scale.max) {
      snappedHigh = scale.max;
      snappedLow = round3(Math.max(scale.min, snappedHigh - grab.spanWidth));
    }
    const nextLow =
      snappedLow <= scale.min + 1e-6 && scale.min === 0
        ? undefined
        : snappedLow;
    latestRef.current.onChange(nextLow, snappedHigh);
  };

  const captureTrackPointer = (pointerId: number) => {
    try {
      trackRef.current?.setPointerCapture(pointerId);
    } catch {
      /* ignore synthetic pointer capture errors */
    }
  };

  const beginDrag = (
    e: ReactPointerEvent<HTMLElement>,
    knob: "low" | "high",
  ) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    dragModeRef.current = knob;
    rangeGrabRef.current = null;
    setActiveDrag(knob);
    captureTrackPointer(e.pointerId);
  };

  const beginRangeDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    const clampedLow = clamp(effLow, scale.min, scale.max);
    const clampedHigh = clamp(effHigh, clampedLow, scale.max);
    const spanWidth = round3(clampedHigh - clampedLow);
    // If the range covers the entire scale, let a click adjust the nearest knob.
    if (spanWidth >= scale.max - scale.min - 1e-6) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    dragModeRef.current = "range";
    rangeGrabRef.current = {
      startClientX: e.clientX,
      startLow: clampedLow,
      spanWidth,
    };
    setActiveDrag("range");
    captureTrackPointer(e.pointerId);
  };

  const handleTrackPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    const clickedVal = valueFromClientX(e.clientX);
    const distLow = Math.abs(clickedVal - effLow);
    const distHigh = Math.abs(clickedVal - effHigh);
    const chosen: "low" | "high" =
      distLow === distHigh
        ? clickedVal < effLow
          ? "low"
          : "high"
        : distLow < distHigh
          ? "low"
          : "high";
    dragModeRef.current = chosen;
    rangeGrabRef.current = null;
    setActiveDrag(chosen);
    applyKnobValue(chosen, clickedVal);
    captureTrackPointer(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const mode = dragModeRef.current;
    if (!mode || disabled) return;
    if (mode === "range") {
      applyRangePan(e.clientX);
    } else {
      applyKnobValue(mode, valueFromClientX(e.clientX));
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragModeRef.current) return;
    dragModeRef.current = null;
    rangeGrabRef.current = null;
    setActiveDrag(null);
    try {
      if (trackRef.current?.hasPointerCapture(e.pointerId)) {
        trackRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
  };

  const handleKnobKeyDown = (
    e: ReactKeyboardEvent<HTMLButtonElement>,
    knob: "low" | "high",
  ) => {
    if (disabled) return;
    const current = knob === "low" ? effLow : effHigh;
    const bigStep = scale.step * 5;
    let target: number | null = null;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      target = round3(current - scale.step);
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      target = round3(current + scale.step);
    } else if (e.key === "PageDown") {
      target = round3(current - bigStep);
    } else if (e.key === "PageUp") {
      target = round3(current + bigStep);
    } else if (e.key === "Home") {
      target = scale.min;
    } else if (e.key === "End") {
      target = scale.max;
    }
    if (target !== null) {
      e.preventDefault();
      applyKnobValue(knob, target);
    }
  };

  return (
    <div
      ref={trackRef}
      className={[
        "cp-alarms__slider",
        `is-${tier}`,
        disabled ? "is-disabled" : "",
        activeDrag ? "is-dragging" : "",
        activeDrag === "range" ? "is-dragging-range" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onPointerDown={handleTrackPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div className="cp-alarms__track">
        <div
          className={`cp-alarms__fill is-${tier}`}
          style={{
            left: `${lowPct}%`,
            width: `${Math.max(0, highPct - lowPct)}%`,
          }}
        />
      </div>
      <div
        className="cp-alarms__range-grip"
        style={{
          left: `${lowPct}%`,
          width: `${Math.max(0, highPct - lowPct)}%`,
        }}
        onPointerDown={beginRangeDrag}
      />
      <button
        type="button"
        role="slider"
        disabled={disabled}
        className={`cp-alarms__knob is-${tier}${
          activeDrag === "low" || activeDrag === "range" ? " is-active" : ""
        }`}
        style={{
          left: `${lowPct}%`,
          zIndex: activeDrag === "low" || lowPct > 88 ? 4 : 3,
        }}
        aria-label={lowAriaLabel}
        aria-valuemin={scale.min}
        aria-valuemax={round3(Math.max(scale.min, effHigh - scale.step))}
        aria-valuenow={effLow}
        aria-valuetext={`${effLow} ${scale.unit}`}
        onPointerDown={(e) => beginDrag(e, "low")}
        onKeyDown={(e) => handleKnobKeyDown(e, "low")}
      />
      <button
        type="button"
        role="slider"
        disabled={disabled}
        className={`cp-alarms__knob is-${tier}${
          activeDrag === "high" || activeDrag === "range" ? " is-active" : ""
        }`}
        style={{
          left: `${highPct}%`,
          zIndex: activeDrag === "high" ? 4 : 3,
        }}
        aria-label={highAriaLabel}
        aria-valuemin={round3(Math.min(scale.max, effLow + scale.step))}
        aria-valuemax={scale.max}
        aria-valuenow={effHigh}
        aria-valuetext={`${effHigh} ${scale.unit}`}
        onPointerDown={(e) => beginDrag(e, "high")}
        onKeyDown={(e) => handleKnobKeyDown(e, "high")}
      />
    </div>
  );
}

export default function AlarmsPanel({
  plant,
  installed,
  alarmRules,
  onRulesSaved,
}: AlarmsPanelProps) {
  const { t } = useTranslation();
  const isAdmin = canAdminPlant(plant.role);

  const [draftRules, setDraftRules] = useState<AlarmRule[]>(() =>
    alarmRules.map((r) => ({ ...r, enabled: r.enabled !== false })),
  );
  const [savingLimits, setSavingLimits] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [limitsError, setLimitsError] = useState<string | null>(null);

  const [hooks, setHooks] = useState<AlarmWebhook[]>([]);
  const [policy, setPolicy] = useState<AlarmPolicy | null>(null);
  const [members, setMembers] = useState<PlantRosterMember[]>([]);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [shownSecret, setShownSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [hookError, setHookError] = useState<string | null>(null);

  const lastPlantIdRef = useRef(plant.id);
  const isDirty = useMemo(
    () => !areAlarmRulesEqual(draftRules, alarmRules),
    [draftRules, alarmRules],
  );
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  // Reset draft when switching plants, or sync external rule updates only when
  // the user does not have unsaved edits in progress.
  useEffect(() => {
    const plantChanged = lastPlantIdRef.current !== plant.id;
    lastPlantIdRef.current = plant.id;
    if (plantChanged) {
      setDraftRules(
        alarmRules.map((r) => ({ ...r, enabled: r.enabled !== false })),
      );
      setLimitsError(null);
      setSavedNotice(false);
      return;
    }
    if (!isDirtyRef.current) {
      setDraftRules((prev) =>
        areAlarmRulesEqual(prev, alarmRules)
          ? prev
          : alarmRules.map((r) => ({ ...r, enabled: r.enabled !== false })),
      );
    }
  }, [plant.id, alarmRules]);

  const loadHooks = useCallback(async () => {
    if (!isAdmin || !installed) return;
    try {
      setHooks(await listAlarmWebhooks(plant.id));
    } catch (err) {
      setHookError(errorText(err));
    }
  }, [installed, isAdmin, plant.id]);

  useEffect(() => {
    setHookError(null);
    setShownSecret(null);
    void loadHooks();
    if (installed) {
      void getAlarmPolicy()
        .then(setPolicy)
        .catch(() => setPolicy(null));
    } else {
      setPolicy(null);
    }
    void listPlantRoster(plant.id)
      .then(setMembers)
      .catch(() => setMembers([]));
  }, [installed, plant.id, loadHooks]);

  const toggleRuleEnabled = (
    kind: ActiveProcessAlarmKind,
    enabled: boolean,
  ) => {
    setSavedNotice(false);
    setLimitsError(null);
    setDraftRules((prev) =>
      prev.map((r) => (r.kind === kind ? { ...r, enabled } : r)),
    );
  };

  /**
   * Updates the `[low, high]` working range for one tier (`caution` or
   * `danger`), recomputes automatic hysteresis clear deadbands, and nudges the
   * sibling tier on the same channel so `Low-Low / High-High` is never narrower
   * than `Low / High`.
   */
  const updateChannelTierRange = (
    channel: AlarmChannel,
    tier: AlarmRuleTier,
    rawLow: number | undefined,
    rawHigh: number | undefined,
  ) => {
    setSavedNotice(false);
    setLimitsError(null);
    const scale = ALARM_CHANNEL_SCALE[channel];

    setDraftRules((prev) => {
      const low =
        rawLow !== undefined && rawLow <= scale.min + 1e-6 && scale.min === 0
          ? undefined
          : rawLow;
      let high = rawHigh ?? scale.max;
      const effLow = low ?? scale.min;
      if (high <= effLow) {
        high = round3(effLow + scale.step);
      }

      return prev.map((r) => {
        if (r.channel !== channel) return r;

        if (r.tier === tier) {
          const clears = computeAutoClears(channel, low, high);
          return { ...r, low, high, ...clears };
        }

        if (tier === "caution" && r.tier === "danger") {
          let dLow = r.low;
          let dHigh = r.high ?? scale.max;
          if (dHigh < high) dHigh = high;
          if (dLow !== undefined && (low === undefined || low < dLow)) {
            dLow = low;
          }
          if (dLow !== undefined && dHigh <= dLow) {
            dHigh = round3(dLow + scale.step);
          }
          const clears = computeAutoClears(channel, dLow, dHigh);
          return { ...r, low: dLow, high: dHigh, ...clears };
        }

        if (tier === "danger" && r.tier === "caution") {
          const origLow = r.low ?? scale.min;
          const origHigh = r.high ?? scale.max;
          const dEffLow = low ?? scale.min;
          const dEffHigh = high;
          const targetSpan = Math.max(
            scale.step,
            Math.min(round3(origHigh - origLow), round3(dEffHigh - dEffLow)),
          );

          let cEffLow = origLow;
          let cEffHigh = origHigh;

          if (cEffLow < dEffLow) {
            cEffLow = dEffLow;
            if (cEffHigh < round3(cEffLow + targetSpan)) {
              cEffHigh = Math.min(dEffHigh, round3(cEffLow + targetSpan));
            }
          }
          if (cEffHigh > dEffHigh) {
            cEffHigh = dEffHigh;
            if (cEffLow > round3(cEffHigh - targetSpan)) {
              cEffLow = Math.max(dEffLow, round3(cEffHigh - targetSpan));
            }
          }
          if (cEffHigh <= cEffLow) {
            cEffHigh = round3(cEffLow + scale.step);
          }

          const cLow =
            cEffLow <= scale.min + 1e-6 && scale.min === 0
              ? undefined
              : cEffLow;
          const clears = computeAutoClears(channel, cLow, cEffHigh);
          return { ...r, low: cLow, high: cEffHigh, ...clears };
        }

        return r;
      });
    });
  };

  const issuesByKind = useMemo(() => {
    const map = new Map<ActiveProcessAlarmKind, AlarmRuleValidationIssue>();
    for (const rule of draftRules) {
      const issue = validateAlarmRule(rule, draftRules);
      if (issue) map.set(rule.kind, issue);
    }
    return map;
  }, [draftRules]);

  const isDefault = useMemo(
    () => areAlarmRulesDefault(draftRules),
    [draftRules],
  );
  const enabledCount = useMemo(
    () => draftRules.filter((r) => r.enabled !== false).length,
    [draftRules],
  );

  const handleResetDefaults = () => {
    setDraftRules(resolveAlarmRules(null));
    setSavedNotice(false);
    setLimitsError(null);
  };

  const handleSaveLimits = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!isAdmin || savingLimits) return;
    if (issuesByKind.size > 0) {
      const [firstKind, firstIssue] = [...issuesByKind.entries()][0]!;
      setLimitsError(
        `${t(`alarms.kind.${firstKind}`)}: ${t(`alarms.validation.${firstIssue}`)}`,
      );
      return;
    }
    setSavingLimits(true);
    setLimitsError(null);
    try {
      const saved = await savePlantAlarmRules(plant.id, draftRules);
      setDraftRules(saved);
      onRulesSaved(saved);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2600);
    } catch (err) {
      setLimitsError(errorText(err));
    } finally {
      setSavingLimits(false);
    }
  };

  const runHook = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setHookError(null);
    try {
      await fn();
    } catch (err) {
      setHookError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const addHook = () =>
    runHook("add", async () => {
      await saveAlarmWebhook({
        plantId: plant.id,
        url: url.trim(),
        label: label.trim(),
        enabled: true,
      });
      setUrl("");
      setLabel("");
      await loadHooks();
    });

  const toggleHook = (hook: AlarmWebhook) =>
    runHook(`toggle:${hook.id}`, async () => {
      await saveAlarmWebhook({
        plantId: plant.id,
        id: hook.id,
        url: hook.url,
        label: hook.label,
        enabled: !hook.enabled,
      });
      await loadHooks();
    });

  const testHook = (hook: AlarmWebhook) =>
    runHook(`test:${hook.id}`, async () => {
      await testAlarmWebhook(hook.id);
      await loadHooks();
    });

  const removeHook = (hook: AlarmWebhook) => {
    if (
      !window.confirm(
        t("alarms.webhookDeleteConfirm", { name: hook.label || hook.url }),
      )
    ) {
      return;
    }
    void runHook(`delete:${hook.id}`, async () => {
      await deleteAlarmWebhook(hook.id);
      await loadHooks();
    });
  };

  const copySecret = async (hook: AlarmWebhook) => {
    try {
      await navigator.clipboard.writeText(hook.secret);
      setCopied(hook.id);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setShownSecret(hook.id);
    }
  };

  const ago = (iso: string) => {
    const mins = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    if (mins < 1) return t("notifications.justNow");
    if (mins < 60) return t("notifications.minutesAgo", { count: mins });
    const hours = Math.floor(mins / 60);
    if (hours < 24) return t("notifications.hoursAgo", { count: hours });
    return t("notifications.daysAgo", { count: Math.floor(hours / 24) });
  };

  const recipients = members.filter((m) => NOTIFIED_ROLES.has(m.role));
  const minutes = (s: number) => Math.max(1, Math.round(s / 60));

  return (
    <div className="cp-alarms">
      <form
        className="cp-panel cp-alarms__limits-card"
        data-tour="limits-sliders"
        onSubmit={(e) => void handleSaveLimits(e)}
      >
        <div className="cp-panel__head cp-alarms__head">
          <div className="cp-alarms__title-stack">
            <div className="cp-panel__title-group">
              <h3 className="cp-panel__title">{t("alarms.limits")}</h3>
              <span className="cp-panel__unit">
                {enabledCount}/{ALARM_RULES.length}
              </span>
            </div>
            <p className="cp-alarms__hint">{t("alarms.limitsHint")}</p>
          </div>

          {isAdmin ? (
            <div className="cp-alarms__actions" data-opi="alarms-save-actions">
              {savedNotice ? (
                <span className="cp-alarms__saved">
                  <span className="cp-alarms__icon" aria-hidden>
                    <CheckmarkCircleOutline
                      color="currentColor"
                      height="14px"
                      width="14px"
                    />
                  </span>
                  <span>{t("alarms.saved")}</span>
                </span>
              ) : null}
              <button
                type="button"
                className="cp-alarms__btn"
                disabled={isDefault || savingLimits}
                onClick={handleResetDefaults}
              >
                <span className="cp-alarms__icon" aria-hidden>
                  <RefreshOutline
                    color="currentColor"
                    height="14px"
                    width="14px"
                  />
                </span>
                <span>{t("alarms.resetDefaults")}</span>
              </button>
              <button
                type="submit"
                className="cp-alarms__btn cp-alarms__btn--primary"
                disabled={!isDirty || savingLimits}
              >
                <span className="cp-alarms__icon" aria-hidden>
                  <SaveOutline
                    color="currentColor"
                    height="14px"
                    width="14px"
                  />
                </span>
                <span>
                  {savingLimits
                    ? t("deviceSettings.saving")
                    : t("alarms.saveLimits")}
                </span>
              </button>
            </div>
          ) : (
            <span className="cp-alarms__readonly-note">
              {t("alarms.adminToEdit")}
            </span>
          )}
        </div>

        {limitsError ? (
          <p className="cp-alarms__error">{limitsError}</p>
        ) : null}

        <div className="cp-alarms__ranges">
          {ALARM_CHANNELS.map((channel) => {
            const scale = ALARM_CHANNEL_SCALE[channel];
            const cautionRule = draftRules.find(
              (r) => r.channel === channel && r.tier === "caution",
            );
            const dangerRule = draftRules.find(
              (r) => r.channel === channel && r.tier === "danger",
            );
            const paramLabel = t(`alarms.param.${channel}`);
            const channelIssue =
              (cautionRule ? issuesByKind.get(cautionRule.kind) : undefined) ??
              (dangerRule ? issuesByKind.get(dangerRule.kind) : undefined);

            const tiers = [cautionRule, dangerRule].filter(
              (r): r is AlarmRule => Boolean(r),
            );

            return (
              <div
                key={channel}
                className="cp-alarms__param-row"
                data-alarm-channel={channel}
              >
                <div className="cp-alarms__param-info">
                  <span className="cp-alarms__rule-name">{paramLabel}</span>
                  <span className="cp-alarms__scale-note">
                    {scale.min} – {scale.max} {scale.unit}
                  </span>
                  {channelIssue ? (
                    <span className="cp-alarms__rule-issue">
                      {t(`alarms.validation.${channelIssue}`)}
                    </span>
                  ) : null}
                </div>

                <div className="cp-alarms__tier-stack">
                  {tiers.map((rule) => {
                    const enabled = rule.enabled !== false;
                    const locked = !isAdmin || !enabled || savingLimits;
                    const issue = issuesByKind.get(rule.kind);
                    const isDanger = rule.tier === "danger";
                    const tierLabel = isDanger
                      ? t("alarms.tierDanger")
                      : t("alarms.tierCaution");
                    const tierHint = isDanger
                      ? t("alarms.tierDangerHint")
                      : t("alarms.tierCautionHint");
                    const effLow = rule.low ?? scale.min;
                    const effHigh = rule.high ?? scale.max;

                    return (
                      <div
                        key={rule.kind}
                        className={[
                          "cp-alarms__tier-row",
                          `is-${rule.tier}`,
                          !enabled ? "is-off" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        <input
                          type="checkbox"
                          className={`cp-alarms__toggle${
                            isDanger ? " is-danger" : ""
                          }`}
                          checked={enabled}
                          disabled={!isAdmin || savingLimits}
                          aria-label={`${paramLabel} — ${tierLabel}`}
                          onChange={(e) =>
                            toggleRuleEnabled(rule.kind, e.target.checked)
                          }
                        />

                        <span
                          className={`cp-alarms__tier-badge is-${rule.tier}`}
                          title={tierHint}
                        >
                          <span
                            className="cp-alarms__tier-dot"
                            aria-hidden
                          />
                          <span>{tierLabel}</span>
                        </span>

                        <RangeBoundInput
                          side="low"
                          value={rule.low}
                          scale={scale}
                          siblingValue={effHigh}
                          disabled={locked}
                          invalid={
                            issue === "band_inverted" ||
                            issue === "danger_low_above_caution"
                          }
                          ariaLabel={`${paramLabel} ${tierLabel} — ${t("alarms.minBound")}`}
                          onChange={(nextLow) =>
                            updateChannelTierRange(
                              channel,
                              rule.tier,
                              nextLow,
                              rule.high,
                            )
                          }
                        />

                        <DualRangeSlider
                          tier={rule.tier}
                          scale={scale}
                          low={rule.low}
                          high={rule.high}
                          disabled={locked}
                          lowAriaLabel={`${paramLabel} ${tierLabel} — ${t("alarms.minBound")}`}
                          highAriaLabel={`${paramLabel} ${tierLabel} — ${t("alarms.maxBound")}`}
                          onChange={(nextLow, nextHigh) =>
                            updateChannelTierRange(
                              channel,
                              rule.tier,
                              nextLow,
                              nextHigh,
                            )
                          }
                        />

                        <RangeBoundInput
                          side="high"
                          value={rule.high}
                          scale={scale}
                          siblingValue={effLow}
                          disabled={locked}
                          invalid={
                            issue === "missing_limit" ||
                            issue === "band_inverted" ||
                            issue === "danger_high_below_caution"
                          }
                          ariaLabel={`${paramLabel} ${tierLabel} — ${t("alarms.maxBound")}`}
                          onChange={(nextHigh) =>
                            updateChannelTierRange(
                              channel,
                              rule.tier,
                              rule.low,
                              nextHigh,
                            )
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </form>

      <div className="cp-alarms__side" data-tour="alarms-routing">
        <section className="cp-panel" data-opi="alarms-webhooks">
          <div className="cp-panel__head">
            <div className="cp-panel__title-group">
              <h3 className="cp-panel__title">{t("alarms.webhooks")}</h3>
              {installed && isAdmin ? (
                <span className="cp-panel__unit">{hooks.length}</span>
              ) : null}
            </div>
          </div>

          {!installed ? (
            <p className="cp-alarms__muted">{t("alarms.notInstalled")}</p>
          ) : !isAdmin ? (
            <p className="cp-alarms__muted">{t("alarms.adminToEdit")}</p>
          ) : (
            <>
              {hookError ? (
                <p className="cp-alarms__error">{hookError}</p>
              ) : null}
              {hooks.length === 0 ? (
                <p className="cp-alarms__muted">{t("alarms.webhookNone")}</p>
              ) : (
                <ul className="cp-alarms__hooks">
                  {hooks.map((hook) => (
                    <li
                      key={hook.id}
                      className={`cp-alarms__hook${
                        hook.enabled ? "" : " is-off"
                      }`}
                    >
                      <div className="cp-alarms__hook-top">
                        <strong className="cp-alarms__hook-name">
                          {hook.label || hostOf(hook.url)}
                        </strong>
                        <label className="cp-alarms__switch-label">
                          <input
                            type="checkbox"
                            className="cp-alarms__toggle"
                            checked={hook.enabled}
                            disabled={busy !== null}
                            onChange={() => void toggleHook(hook)}
                          />
                          <span>
                            {hook.enabled
                              ? t("alarms.webhookOn")
                              : t("alarms.webhookOff")}
                          </span>
                        </label>
                      </div>
                      <span className="cp-alarms__url" title={hook.url}>
                        {hook.url}
                      </span>
                      <div className="cp-alarms__hook-foot">
                        <span
                          className={`cp-alarms__status is-${
                            hook.lastStatus ?? "none"
                          }`}
                        >
                          {hook.lastStatus === "ok"
                            ? t("alarms.webhookOk", {
                                ago: ago(hook.lastDeliveryAt ?? ""),
                              })
                            : hook.lastStatus === "failed"
                              ? t("alarms.webhookFailed", {
                                  error: hook.lastError ?? "",
                                  ago: ago(hook.lastDeliveryAt ?? ""),
                                })
                              : t("alarms.webhookNever")}
                        </span>
                        <div className="cp-alarms__hook-actions">
                          <button
                            type="button"
                            className="cp-alarms__mini-btn"
                            disabled={busy !== null || !hook.enabled}
                            onClick={() => void testHook(hook)}
                          >
                            {busy === `test:${hook.id}`
                              ? t("alarms.webhookTesting")
                              : t("alarms.webhookTest")}
                          </button>
                          <button
                            type="button"
                            className="cp-alarms__mini-btn"
                            onClick={() =>
                              setShownSecret((id) =>
                                id === hook.id ? null : hook.id,
                              )
                            }
                          >
                            {t("alarms.webhookSecret")}
                          </button>
                          <button
                            type="button"
                            className="cp-alarms__mini-btn is-danger"
                            disabled={busy !== null}
                            onClick={() => removeHook(hook)}
                          >
                            {t("alarms.webhookDelete")}
                          </button>
                        </div>
                      </div>
                      {shownSecret === hook.id ? (
                        <div className="cp-alarms__secret">
                          <code>{hook.secret}</code>
                          <button
                            type="button"
                            className="cp-alarms__mini-btn"
                            onClick={() => void copySecret(hook)}
                          >
                            {copied === hook.id
                              ? t("alarms.copied")
                              : t("alarms.copy")}
                          </button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}

              <form
                className="cp-alarms__add"
                onSubmit={(e) => {
                  e.preventDefault();
                  void addHook();
                }}
              >
                <input
                  className="cp-alarms__input"
                  value={label}
                  maxLength={60}
                  placeholder={t("alarms.webhookLabel")}
                  aria-label={t("alarms.webhookLabel")}
                  onChange={(e) => setLabel(e.target.value)}
                />
                <input
                  className="cp-alarms__input is-mono"
                  value={url}
                  maxLength={500}
                  placeholder="https://"
                  aria-label={t("alarms.webhookUrl")}
                  onChange={(e) => setUrl(e.target.value)}
                />
                <button
                  type="submit"
                  className="cp-alarms__btn"
                  disabled={busy !== null || !url.trim().startsWith("https://")}
                >
                  {t("alarms.webhookAdd")}
                </button>
              </form>
            </>
          )}
        </section>

        <section className="cp-panel" data-opi="alarms-recipients">
          <div className="cp-panel__head">
            <div className="cp-panel__title-group">
              <h3 className="cp-panel__title">{t("alarms.recipients")}</h3>
              <span className="cp-panel__unit">{recipients.length}</span>
            </div>
          </div>

          {recipients.length === 0 ? (
            <p className="cp-alarms__muted">–</p>
          ) : (
            <ul className="cp-alarms__people">
              {recipients.map((m) => (
                <li key={m.member_id}>
                  <span className="cp-alarms__person">
                    {m.display_name || m.email}
                  </span>
                  <span className="cp-alarms__role">
                    {t(`common.${m.role}`)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {policy ? (
            <div className="cp-alarms__timing-block">
              <h4 className="cp-alarms__subhead">{t("alarms.timing")}</h4>
              <dl className="cp-alarms__timing">
                <div className="cp-alarms__timing-row">
                  <dt>{t("alarms.onDelay")}</dt>
                  <dd>{t("alarms.seconds", { count: policy.onDelayS })}</dd>
                </div>
                <div className="cp-alarms__timing-row">
                  <dt>{t("alarms.offlineAfter")}</dt>
                  <dd>
                    {t("alarms.noContact", {
                      count: minutes(policy.offlineAfterS),
                    })}
                  </dd>
                </div>
                <div className="cp-alarms__timing-row">
                  <dt>{t("alarms.reminders")}</dt>
                  <dd>
                    {t("alarms.reminderPlan", {
                      first: minutes(policy.firstReminderAfterS),
                      every: minutes(policy.reminderEveryS),
                      count: policy.maxReminders,
                    })}
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
