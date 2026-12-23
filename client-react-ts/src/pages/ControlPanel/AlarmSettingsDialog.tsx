import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ALARM_RULES,
  ALARM_UNITS,
  type AlarmRule,
} from "../../../../supabase/functions/_shared/alarmRules.ts";
import {
  deleteAlarmWebhook,
  getAlarmPolicy,
  listAlarmWebhooks,
  saveAlarmWebhook,
  testAlarmWebhook,
  type AlarmPolicy,
  type AlarmWebhook,
} from "../../lib/alarms";
import { canAdminPlant, type Plant } from "../../lib/plants";
import { listPlantRoster, type PlantRosterMember } from "../../lib/sharing";
import { useDialogFit } from "../../lib/useDialogFit";
import "./AlarmSettingsDialog.css";
import "./ControllerSpecModal.css";

type AlarmSettingsDialogProps = {
  plant: Plant;
  open: boolean;
  /** The alarm SQL is installed (otherwise only the limits are shown). */
  installed: boolean;
  onClose: () => void;
};

const NOTIFIED_ROLES = new Set(["owner", "admin", "operator"]);

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function num(v: number, unit: string): string {
  return unit === "pH" ? String(v) : `${v} ${unit}`.replace(" %", "%").replace(" °C", "°C");
}

/** "> 9.5 · < 4" for one level of a rule. */
function limitText(rule: AlarmRule, level: "alarm" | "danger"): string {
  const unit = ALARM_UNITS[rule.channel];
  const high = level === "alarm" ? rule.high : rule.highHigh;
  const low = level === "alarm" ? rule.low : rule.lowLow;
  const parts = [
    ...(high !== undefined ? [`> ${num(high, unit)}`] : []),
    ...(low !== undefined ? [`< ${num(low, unit)}`] : []),
  ];
  return parts.length ? parts.join(" · ") : "–";
}

function clearText(rule: AlarmRule): string {
  const unit = ALARM_UNITS[rule.channel];
  if (rule.clearLow !== undefined && rule.clearHigh !== undefined) {
    return `${num(rule.clearLow, unit)} – ${num(rule.clearHigh, unit)}`;
  }
  if (rule.clearHigh !== undefined) return `≤ ${num(rule.clearHigh, unit)}`;
  if (rule.clearLow !== undefined) return `≥ ${num(rule.clearLow, unit)}`;
  return "–";
}

export default function AlarmSettingsDialog({
  plant,
  open,
  installed,
  onClose,
}: AlarmSettingsDialogProps) {
  const { t } = useTranslation();
  const fitRef = useDialogFit({ enabled: open });
  const isAdmin = canAdminPlant(plant.role);
  const [hooks, setHooks] = useState<AlarmWebhook[]>([]);
  const [policy, setPolicy] = useState<AlarmPolicy | null>(null);
  const [members, setMembers] = useState<PlantRosterMember[]>([]);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [shownSecret, setShownSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHooks = useCallback(async () => {
    if (!isAdmin || !installed) return;
    try {
      setHooks(await listAlarmWebhooks(plant.id));
    } catch (err) {
      setError(errorText(err));
    }
  }, [installed, isAdmin, plant.id]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setShownSecret(null);
    void loadHooks();
    if (installed) {
      void getAlarmPolicy()
        .then(setPolicy)
        .catch(() => setPolicy(null));
    }
    void listPlantRoster(plant.id)
      .then(setMembers)
      .catch(() => setMembers([]));
  }, [open, installed, plant.id, loadHooks]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const addHook = () =>
    run("add", async () => {
      await saveAlarmWebhook({ plantId: plant.id, url: url.trim(), label: label.trim(), enabled: true });
      setUrl("");
      setLabel("");
      await loadHooks();
    });

  const toggleHook = (hook: AlarmWebhook) =>
    run(`toggle:${hook.id}`, async () => {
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
    run(`test:${hook.id}`, async () => {
      await testAlarmWebhook(hook.id);
      await loadHooks();
    });

  const removeHook = (hook: AlarmWebhook) => {
    if (!window.confirm(t("alarms.webhookDeleteConfirm", { name: hook.label || hook.url }))) return;
    void run(`delete:${hook.id}`, async () => {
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

  return createPortal(
    <div className="ctrl-modal" role="presentation">
      <button
        type="button"
        className="ctrl-modal__backdrop bv-backdrop"
        aria-label={t("common.close")}
        onClick={onClose}
      />
      <div
        ref={fitRef}
        className="ctrl-modal__dialog bv-dialog alarm-dlg"
        role="dialog"
        aria-modal="true"
        aria-label={t("alarms.settings")}
      >
        <div className="ctrl-modal__head">
          <div className="ctrl-modal__head-left">
            <div>
              <p className="ctrl-modal__eyebrow">{plant.name}</p>
              <h2 className="ctrl-modal__title">{t("alarms.settings")}</h2>
            </div>
          </div>
          <button
            type="button"
            className="ctrl-modal__close"
            onClick={onClose}
            aria-label={t("common.close")}
          >
            ×
          </button>
        </div>

        <div className="ctrl-modal__body alarm-dlg__body">
          <div className="ctrl-modal__col">
            {!installed ? (
              <section className="ctrl-modal__card">
                <p className="alarm-dlg__muted">{t("alarms.notInstalled")}</p>
              </section>
            ) : isAdmin ? (
              <section className="ctrl-modal__card">
                <span className="ctrl-modal__label">{t("alarms.webhooks")}</span>
                {hooks.length === 0 ? (
                  <p className="alarm-dlg__muted">{t("alarms.webhookNone")}</p>
                ) : (
                  <ul className="alarm-dlg__hooks">
                    {hooks.map((hook) => (
                      <li key={hook.id} className={`alarm-dlg__hook${hook.enabled ? "" : " is-off"}`}>
                        <div className="alarm-dlg__hook-top">
                          <strong className="alarm-dlg__hook-name">
                            {hook.label || hostOf(hook.url)}
                          </strong>
                          <label className="alarm-dlg__switch">
                            <input
                              type="checkbox"
                              checked={hook.enabled}
                              disabled={busy !== null}
                              onChange={() => void toggleHook(hook)}
                            />
                            <span>{hook.enabled ? t("alarms.webhookOn") : t("alarms.webhookOff")}</span>
                          </label>
                        </div>
                        <span className="alarm-dlg__url" title={hook.url}>
                          {hook.url}
                        </span>
                        <div className="alarm-dlg__hook-foot">
                          <span className={`alarm-dlg__status is-${hook.lastStatus ?? "none"}`}>
                            {hook.lastStatus === "ok"
                              ? t("alarms.webhookOk", { ago: ago(hook.lastDeliveryAt ?? "") })
                              : hook.lastStatus === "failed"
                                ? t("alarms.webhookFailed", {
                                    error: hook.lastError ?? "",
                                    ago: ago(hook.lastDeliveryAt ?? ""),
                                  })
                                : t("alarms.webhookNever")}
                          </span>
                          <div className="alarm-dlg__hook-actions">
                            <button
                              type="button"
                              className="ctrl-modal__mini-btn"
                              disabled={busy !== null || !hook.enabled}
                              onClick={() => void testHook(hook)}
                            >
                              {busy === `test:${hook.id}` ? t("alarms.webhookTesting") : t("alarms.webhookTest")}
                            </button>
                            <button
                              type="button"
                              className="ctrl-modal__mini-btn"
                              onClick={() => setShownSecret((id) => (id === hook.id ? null : hook.id))}
                            >
                              {t("alarms.webhookSecret")}
                            </button>
                            <button
                              type="button"
                              className="ctrl-modal__mini-btn alarm-dlg__danger"
                              disabled={busy !== null}
                              onClick={() => removeHook(hook)}
                            >
                              {t("alarms.webhookDelete")}
                            </button>
                          </div>
                        </div>
                        {shownSecret === hook.id && (
                          <div className="alarm-dlg__secret">
                            <code>{hook.secret}</code>
                            <button
                              type="button"
                              className="ctrl-modal__mini-btn"
                              onClick={() => void copySecret(hook)}
                            >
                              {copied === hook.id ? t("alarms.copied") : t("alarms.copy")}
                            </button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <form
                  className="alarm-dlg__add"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void addHook();
                  }}
                >
                  <input
                    className="ctrl-modal__input"
                    value={label}
                    maxLength={60}
                    placeholder={t("alarms.webhookLabel")}
                    aria-label={t("alarms.webhookLabel")}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                  <input
                    className="ctrl-modal__input ctrl-modal__input--mono"
                    value={url}
                    maxLength={500}
                    placeholder="https://"
                    aria-label={t("alarms.webhookUrl")}
                    onChange={(e) => setUrl(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="ctrl-modal__secondary"
                    disabled={busy !== null || !url.trim().startsWith("https://")}
                  >
                    {t("alarms.webhookAdd")}
                  </button>
                </form>
              </section>
            ) : null}

            <section className="ctrl-modal__card">
              <span className="ctrl-modal__label">{t("alarms.recipients")}</span>
              {recipients.length === 0 ? (
                <p className="alarm-dlg__muted">–</p>
              ) : (
                <ul className="alarm-dlg__people">
                  {recipients.map((m) => (
                    <li key={m.member_id}>
                      <span className="alarm-dlg__person">{m.display_name || m.email}</span>
                      <span className="alarm-dlg__role">{t(`common.${m.role}`)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <div className="ctrl-modal__col">
            <section className="ctrl-modal__card">
              <span className="ctrl-modal__label">{t("alarms.limits")}</span>
              <table className="alarm-dlg__limits">
                <thead>
                  <tr>
                    <th />
                    <th>{t("controlPanel.diagLevel.caution")}</th>
                    <th>{t("controlPanel.diagLevel.danger")}</th>
                    <th>{t("alarms.clearsAt")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ALARM_RULES.map((rule) => (
                    <tr key={rule.kind}>
                      <th scope="row">{t(`alarms.kind.${rule.kind}`)}</th>
                      <td>{limitText(rule, "alarm")}</td>
                      <td>{limitText(rule, "danger")}</td>
                      <td>{clearText(rule)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {policy && (
              <section className="ctrl-modal__card">
                <span className="ctrl-modal__label">{t("alarms.timing")}</span>
                <dl className="alarm-dlg__timing">
                  <dt>{t("alarms.onDelay")}</dt>
                  <dd>{t("alarms.seconds", { count: policy.onDelayS })}</dd>
                  <dt>{t("alarms.offlineAfter")}</dt>
                  <dd>{t("alarms.noContact", { count: minutes(policy.offlineAfterS) })}</dd>
                  <dt>{t("alarms.reminders")}</dt>
                  <dd>
                    {t("alarms.reminderPlan", {
                      first: minutes(policy.firstReminderAfterS),
                      every: minutes(policy.reminderEveryS),
                      count: policy.maxReminders,
                    })}
                  </dd>
                </dl>
              </section>
            )}
          </div>
        </div>

        <div className="ctrl-modal__foot">
          <div className="ctrl-modal__foot-meta">
            {error ? <p className="ctrl-modal__error">{error}</p> : null}
          </div>
          <div className="ctrl-modal__foot-actions">
            <button type="button" className="ctrl-modal__cancel" onClick={onClose}>
              {t("common.close")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
