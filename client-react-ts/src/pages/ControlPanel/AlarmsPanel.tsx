import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckmarkCircleOutline,
  RefreshOutline,
  SaveOutline,
} from "react-ionicons";
import {
  ALARM_RULES,
  ALARM_UNITS,
  areAlarmRulesDefault,
  resolveAlarmRules,
  validateAlarmRule,
  type AlarmRule,
  type AlarmRuleValidationIssue,
  type ProcessAlarmKind,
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

const STEP_BY_KIND: Record<ProcessAlarmKind, number> = {
  tmp_high: 1,
  level_high: 1,
  level_low: 1,
  temp_band: 0.5,
  ph_band: 0.1,
  turbidity_high: 1,
};

function ruleSupportsLow(kind: ProcessAlarmKind): boolean {
  return kind === "level_low" || kind === "temp_band" || kind === "ph_band";
}

function ruleSupportsHigh(kind: ProcessAlarmKind): boolean {
  return (
    kind === "tmp_high" ||
    kind === "level_high" ||
    kind === "temp_band" ||
    kind === "ph_band" ||
    kind === "turbidity_high"
  );
}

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

function rulesEqual(
  a: readonly AlarmRule[],
  b: readonly AlarmRule[],
): boolean {
  if (a.length !== b.length) return false;
  const sameNum = (x: number | undefined, y: number | undefined) =>
    x === undefined && y === undefined
      ? true
      : x !== undefined && y !== undefined && Math.abs(x - y) < 1e-6;
  return a.every((ra, idx) => {
    const rb = b[idx];
    if (!rb || ra.kind !== rb.kind) return false;
    return (
      (ra.enabled !== false) === (rb.enabled !== false) &&
      sameNum(ra.high, rb.high) &&
      sameNum(ra.highHigh, rb.highHigh) &&
      sameNum(ra.low, rb.low) &&
      sameNum(ra.lowLow, rb.lowLow) &&
      sameNum(ra.clearHigh, rb.clearHigh) &&
      sameNum(ra.clearLow, rb.clearLow)
    );
  });
}

function LimitNumberInput({
  operator,
  value,
  unit,
  step,
  disabled,
  invalid,
  optional = false,
  ariaLabel,
  onChange,
}: {
  operator: ">" | "<" | "≤" | "≥";
  value: number | undefined;
  unit: string;
  step: number;
  disabled?: boolean;
  invalid?: boolean;
  optional?: boolean;
  ariaLabel: string;
  onChange: (next: number | undefined) => void;
}) {
  const [text, setText] = useState(value === undefined ? "" : String(value));

  useEffect(() => {
    setText(value === undefined ? "" : String(value));
  }, [value]);

  return (
    <span
      className={[
        "cp-alarms__num",
        disabled ? "is-disabled" : "",
        invalid ? "is-invalid" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className="cp-alarms__op" aria-hidden>
        {operator}
      </span>
      <input
        type="number"
        inputMode="decimal"
        step={step}
        value={text}
        placeholder={optional ? "–" : ""}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          if (raw.trim() === "") {
            if (optional) onChange(undefined);
            return;
          }
          const n = Number(raw);
          if (Number.isFinite(n)) {
            onChange(Math.round(n * 1000) / 1000);
          }
        }}
        onBlur={() => {
          if (text.trim() === "" && optional) {
            setText("");
            onChange(undefined);
            return;
          }
          setText(value === undefined ? "" : String(value));
        }}
      />
      <span className="cp-alarms__unit" aria-hidden>
        {unit}
      </span>
    </span>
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

  useEffect(() => {
    setDraftRules(
      alarmRules.map((r) => ({ ...r, enabled: r.enabled !== false })),
    );
    setLimitsError(null);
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

  const patchRule = (
    kind: ProcessAlarmKind,
    patch: Partial<AlarmRule>,
  ) => {
    setSavedNotice(false);
    setLimitsError(null);
    setDraftRules((prev) =>
      prev.map((r) => (r.kind === kind ? { ...r, ...patch } : r)),
    );
  };

  const issuesByKind = useMemo(() => {
    const map = new Map<ProcessAlarmKind, AlarmRuleValidationIssue>();
    for (const rule of draftRules) {
      const issue = validateAlarmRule(rule);
      if (issue) map.set(rule.kind, issue);
    }
    return map;
  }, [draftRules]);

  const isDirty = useMemo(
    () => !rulesEqual(draftRules, alarmRules),
    [draftRules, alarmRules],
  );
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

  const handleSaveLimits = async () => {
    if (!isAdmin || savingLimits || issuesByKind.size > 0) return;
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
      <section className="cp-panel cp-alarms__limits-card">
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
            <div className="cp-alarms__actions">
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
                type="button"
                className="cp-alarms__btn cp-alarms__btn--primary"
                disabled={!isDirty || issuesByKind.size > 0 || savingLimits}
                onClick={() => void handleSaveLimits()}
              >
                <span className="cp-alarms__icon" aria-hidden>
                  <SaveOutline
                    color="currentColor"
                    height="14px"
                    width="14px"
                  />
                </span>
                <span>
                  {savingLimits ? t("deviceSettings.saving") : t("alarms.saveLimits")}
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

        <div className="cp-alarms__table-wrap">
          <table className="cp-alarms__table">
            <thead>
              <tr>
                <th>{t("alarms.colParameter")}</th>
                <th>{t("alarms.colDirection")}</th>
                <th>{t("controlPanel.diagLevel.caution")}</th>
                <th>{t("controlPanel.diagLevel.danger")}</th>
                <th>{t("alarms.clearsAt")}</th>
              </tr>
            </thead>
            <tbody>
              {draftRules.map((rule) => {
                const unit = ALARM_UNITS[rule.channel];
                const step = STEP_BY_KIND[rule.kind];
                const hasLow = ruleSupportsLow(rule.kind);
                const hasHigh = ruleSupportsHigh(rule.kind);
                const isBand = hasLow && hasHigh;
                const enabled = rule.enabled !== false;
                const issue = issuesByKind.get(rule.kind);
                const locked = !isAdmin || !enabled || savingLimits;
                const ruleLabel = t(`alarms.kind.${rule.kind}`);

                return [
                  hasLow ? (
                    <tr
                      key={`${rule.kind}:low`}
                      className={[
                        !enabled ? "is-off" : "",
                        isBand ? "is-band-top" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <th scope="row" rowSpan={isBand ? 2 : 1}>
                        <div className="cp-alarms__rule-cell">
                          <input
                            type="checkbox"
                            className="cp-alarms__toggle"
                            checked={enabled}
                            disabled={!isAdmin || savingLimits}
                            aria-label={ruleLabel}
                            onChange={(e) =>
                              patchRule(rule.kind, {
                                enabled: e.target.checked,
                              })
                            }
                          />
                          <div className="cp-alarms__rule-meta">
                            <span className="cp-alarms__rule-name">
                              {ruleLabel}
                            </span>
                            {issue ? (
                              <span className="cp-alarms__rule-issue">
                                {t(`alarms.validation.${issue}`)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </th>
                      <td>
                        <span className="cp-alarms__dir-badge is-low">
                          {t("alarms.dirLow")}
                        </span>
                      </td>
                      <td>
                        <LimitNumberInput
                          operator="<"
                          value={rule.low}
                          unit={unit}
                          step={step}
                          disabled={locked}
                          invalid={Boolean(issue)}
                          ariaLabel={`${ruleLabel} — ${t("alarms.dirLow")} ${t("controlPanel.diagLevel.caution")}`}
                          onChange={(low) => patchRule(rule.kind, { low })}
                        />
                      </td>
                      <td>
                        <LimitNumberInput
                          operator="<"
                          value={rule.lowLow}
                          unit={unit}
                          step={step}
                          optional
                          disabled={locked}
                          invalid={issue === "danger_low_above_caution"}
                          ariaLabel={`${ruleLabel} — ${t("alarms.dirLow")} ${t("controlPanel.diagLevel.danger")}`}
                          onChange={(lowLow) =>
                            patchRule(rule.kind, { lowLow })
                          }
                        />
                      </td>
                      <td>
                        <LimitNumberInput
                          operator="≥"
                          value={rule.clearLow}
                          unit={unit}
                          step={step}
                          optional
                          disabled={locked}
                          invalid={
                            issue === "clear_low_below_caution" ||
                            issue === "clear_band_inverted"
                          }
                          ariaLabel={`${ruleLabel} — ${t("alarms.dirLow")} ${t("alarms.clearsAt")}`}
                          onChange={(clearLow) =>
                            patchRule(rule.kind, { clearLow })
                          }
                        />
                      </td>
                    </tr>
                  ) : null,
                  hasHigh ? (
                    <tr
                      key={`${rule.kind}:high`}
                      className={[
                        !enabled ? "is-off" : "",
                        isBand ? "is-band-bottom" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      {!isBand ? (
                        <th scope="row">
                          <div className="cp-alarms__rule-cell">
                            <input
                              type="checkbox"
                              className="cp-alarms__toggle"
                              checked={enabled}
                              disabled={!isAdmin || savingLimits}
                              aria-label={ruleLabel}
                              onChange={(e) =>
                                patchRule(rule.kind, {
                                  enabled: e.target.checked,
                                })
                              }
                            />
                            <div className="cp-alarms__rule-meta">
                              <span className="cp-alarms__rule-name">
                                {ruleLabel}
                              </span>
                              {issue ? (
                                <span className="cp-alarms__rule-issue">
                                  {t(`alarms.validation.${issue}`)}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </th>
                      ) : null}
                      <td>
                        <span className="cp-alarms__dir-badge is-high">
                          {t("alarms.dirHigh")}
                        </span>
                      </td>
                      <td>
                        <LimitNumberInput
                          operator=">"
                          value={rule.high}
                          unit={unit}
                          step={step}
                          disabled={locked}
                          invalid={Boolean(issue)}
                          ariaLabel={`${ruleLabel} — ${t("alarms.dirHigh")} ${t("controlPanel.diagLevel.caution")}`}
                          onChange={(high) => patchRule(rule.kind, { high })}
                        />
                      </td>
                      <td>
                        <LimitNumberInput
                          operator=">"
                          value={rule.highHigh}
                          unit={unit}
                          step={step}
                          optional
                          disabled={locked}
                          invalid={issue === "danger_high_below_caution"}
                          ariaLabel={`${ruleLabel} — ${t("alarms.dirHigh")} ${t("controlPanel.diagLevel.danger")}`}
                          onChange={(highHigh) =>
                            patchRule(rule.kind, { highHigh })
                          }
                        />
                      </td>
                      <td>
                        <LimitNumberInput
                          operator="≤"
                          value={rule.clearHigh}
                          unit={unit}
                          step={step}
                          optional
                          disabled={locked}
                          invalid={
                            issue === "clear_high_above_caution" ||
                            issue === "clear_band_inverted"
                          }
                          ariaLabel={`${ruleLabel} — ${t("alarms.dirHigh")} ${t("alarms.clearsAt")}`}
                          onChange={(clearHigh) =>
                            patchRule(rule.kind, { clearHigh })
                          }
                        />
                      </td>
                    </tr>
                  ) : null,
                ];
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="cp-alarms__split">
        <section className="cp-panel">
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

        <section className="cp-panel">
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
