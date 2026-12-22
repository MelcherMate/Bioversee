import { FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  AddOutline,
  AlertCircleOutline,
  CheckmarkCircleOutline,
  CloseOutline,
  DownloadOutline,
  HelpCircleOutline,
  HourglassOutline,
  InformationCircleOutline,
  PauseCircleOutline,
  PlayOutline,
  RemoveCircleOutline,
  SendOutline,
} from "react-ionicons";
import SegmentedControl from "../../components/SegmentedControl";
import { notifyDeviceUpdated } from "../../lib/deviceEvents";
import {
  canAdminDevice,
  updateMyDeviceConfig,
  type AccessibleDevice,
} from "../../lib/devices";
import {
  buildSystemdServiceUnit,
  DEFAULT_OFFLINE_POLICY,
  defaultControllerConfig,
  defaultControllerService,
  isValidServiceEnvKey,
  normalizePlcUnitId,
  normalizeServiceUnitName,
  OFFLINE_MAX_GRACE_SEC,
  OFFLINE_MIN_GRACE_SEC,
  parseControllerConfig,
  parseDeviceOfflineBuffer,
  parseOfflinePolicy,
  SERVICE_MAX_RESTART_SEC,
  SERVICE_MAX_START_DELAY_SEC,
  toControllerConfigPatch,
  type ControllerOfflinePolicy,
  type ControllerServiceSpec,
  type EdgeControllerConfig,
  type OfflineHoldMode,
  type ServiceDesiredAction,
  type ServiceEnvVar,
  type ServicePriority,
} from "../../lib/edgeController";
import { parsePlantTag } from "../../lib/plantTags";
import { usePlcLive } from "../../lib/plcLive";
import { useDialogFit } from "../../lib/useDialogFit";
import "./ControllerSpecModal.css";
import PlcTerminal from "./PlcTerminal";

/** Popups of a controller card. "hardware" opens the PLC setup wizard. */
export type ControllerModalTab = "hardware" | "service" | "terminal";

type ControllerSpecModalProps = {
  device: AccessibleDevice | null;
  open: boolean;
  /** Which dedicated popup to show — no in-modal tab switching. */
  mode?: Exclude<ControllerModalTab, "hardware">;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};

/** What the Pi last reported about the service. */
type ServiceState =
  | "running"
  | "stopped"
  | "missing"
  | "pending"
  | "failed"
  | "unknown"
  | "simulated";

const STATE_ICON: Record<ServiceState, typeof PlayOutline> = {
  running: CheckmarkCircleOutline,
  stopped: PauseCircleOutline,
  missing: RemoveCircleOutline,
  pending: HourglassOutline,
  failed: AlertCircleOutline,
  unknown: HelpCircleOutline,
  simulated: InformationCircleOutline,
};

/** "5 minutes ago" in the UI language. */
function formatAgo(iso: string | undefined, lang: string): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const sec = Math.round((at - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  const abs = Math.abs(sec);
  if (abs < 60) return rtf.format(sec, "second");
  if (abs < 3600) return rtf.format(Math.round(sec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), "hour");
  return rtf.format(Math.round(sec / 86400), "day");
}

/** Whole seconds, clamped; keeps the typed text until the field loses focus. */
function SecondsInput({
  value,
  min,
  max,
  disabled,
  label,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  label: string;
  onChange: (next: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <span className={`ctrl-svc__num${disabled ? " is-disabled" : ""}`}>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        value={text}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== "" && Number.isFinite(n)) {
            onChange(Math.min(max, Math.max(min, Math.round(n))));
          }
        }}
        onBlur={() => setText(String(value))}
      />
      <span className="ctrl-svc__unit" aria-hidden>
        s
      </span>
    </span>
  );
}

export default function ControllerSpecModal({
  device,
  open,
  mode = "service",
  onClose,
  onSaved,
}: ControllerSpecModalProps) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  // The expanded terminal has a fixed size; every other view fits its content.
  const fitRef = useDialogFit({
    enabled: open && !(mode === "terminal" && expanded),
  });
  const [draft, setDraft] = useState<EdgeControllerConfig>(() =>
    defaultControllerConfig(),
  );
  const [svcDraft, setSvcDraft] = useState<ControllerServiceSpec>(() =>
    defaultControllerService(),
  );
  const [customUnitEdited, setCustomUnitEdited] = useState(false);
  const [pollText, setPollText] = useState("5000");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deployMessage, setDeployMessage] = useState<string | null>(null);

  // The parent hands in a fresh device object whenever the plant refreshes
  // (heartbeats, polling). Reading it through a ref keeps the form from being
  // reset to the saved values while the user edits it.
  const deviceRef = useRef(device);
  deviceRef.current = device;
  const deviceId = device?.id;
  const liveSnap = usePlcLive(open && mode !== "terminal" ? deviceId : null);

  useEffect(() => {
    const device = deviceRef.current;
    if (!open || !device) return;
    const parsed = parseControllerConfig(device.config);
    setDraft(parsed);
    setPollText(String(parsed.poll_ms ?? 5000));
    const processTagOnOpen = parsePlantTag(device.config);
    const defLabel = processTagOnOpen?.full || device.name || "Default";
    const initialSvc = parsed.service ?? defaultControllerService(defLabel);
    setSvcDraft(initialSvc);
    // A file that no longer matches the form was edited by hand: keep it that way.
    setCustomUnitEdited(
      initialSvc.unit_content !== buildSystemdServiceUnit(initialSvc),
    );
    setError(null);
    setDeployMessage(null);
    if (mode !== "terminal") {
      setExpanded(false);
    }
    // Reset when the modal opens (or switches device / tab), nothing else.
  }, [open, deviceId, mode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !device) return null;

  const canEdit = canAdminDevice(device.role);
  const processTag = parsePlantTag(device.config);
  const plcId = normalizePlcUnitId(draft.unit_id) || "PLC";
  const processLabel =
    processTag?.full ||
    processTag?.service ||
    device.name ||
    t("controllerPanel.processUnit");
  const modalTitle =
    mode === "terminal"
      ? t("controllerPanel.modalTitleShell")
      : t("controllerPanel.modalTitleService");

  const patchSvc = (patch: Partial<ControllerServiceSpec>) => {
    setSvcDraft((prev) => {
      const merged: ControllerServiceSpec = { ...prev, ...patch };
      if (!customUnitEdited && patch.unit_content === undefined) {
        merged.unit_content = buildSystemdServiceUnit(merged);
      }
      return merged;
    });
  };

  const patchOffline = (patch: Partial<ControllerOfflinePolicy>) => {
    setDraft((prev) => ({
      ...prev,
      offline: {
        ...(prev.offline ?? DEFAULT_OFFLINE_POLICY),
        ...patch,
      },
    }));
  };

  const patchEnv = (index: number, patch: Partial<ServiceEnvVar>) =>
    patchSvc({
      env_vars: svcDraft.env_vars.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });

  const buildPayloadConfig = (
    serviceAction?: ServiceDesiredAction,
  ): EdgeControllerConfig => {
    const parsedPoll = Number.parseInt(pollText, 10);
    const prevSvc = draft.service;
    const nextRev = serviceAction
      ? Math.max(prevSvc?.revision ?? 0, prevSvc?.applied_revision ?? 0) + 1
      : prevSvc?.revision;
    const nextService: ControllerServiceSpec = {
      ...svcDraft,
      unit: normalizeServiceUnitName(svcDraft.unit),
      ...(serviceAction
        ? {
            desired_action: serviceAction,
            revision: nextRev,
            requested_at: new Date().toISOString(),
            apply_error: null,
            sent_unit_content: svcDraft.unit_content,
          }
        : {}),
    };
    const unitId = normalizePlcUnitId(draft.unit_id);
    return {
      ...draft,
      ...(unitId ? { unit_id: unitId } : { unit_id: undefined }),
      poll_ms:
        Number.isFinite(parsedPoll) && parsedPoll >= 250 ? parsedPoll : 5000,
      service: nextService,
      offline: parseOfflinePolicy(draft.offline),
    };
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true);
    setError(null);
    setDeployMessage(null);
    try {
      const cleanConfig = buildPayloadConfig();
      await updateMyDeviceConfig(
        device.id,
        toControllerConfigPatch(cleanConfig),
      );
      notifyDeviceUpdated(device.id);
      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("deviceSettings.couldNotSave"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSendService = async (action: ServiceDesiredAction) => {
    if (!canEdit || busy) return;
    setBusy(true);
    setError(null);
    setDeployMessage(null);
    try {
      const cleanConfig = buildPayloadConfig(action);
      await updateMyDeviceConfig(
        device.id,
        toControllerConfigPatch(cleanConfig),
      );
      setDraft(cleanConfig);
      if (cleanConfig.service) setSvcDraft(cleanConfig.service);
      notifyDeviceUpdated(device.id);
      await onSaved();
      setDeployMessage(
        action === "deploy_and_activate"
          ? t("controllerPanel.svcQueuedActivate", {
              unit: cleanConfig.service?.unit,
              rev: cleanConfig.service?.revision,
            })
          : t("controllerPanel.svcQueuedSend", {
              unit: cleanConfig.service?.unit,
              rev: cleanConfig.service?.revision,
            }),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("deviceSettings.couldNotSave"),
      );
    } finally {
      setBusy(false);
    }
  };

  const downloadUnit = () => {
    const blob = new Blob([svcDraft.unit_content], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = normalizeServiceUnitName(svcDraft.unit);
    a.click();
    URL.revokeObjectURL(url);
  };

  // Live state: the device prop refreshes while the popup is open, so this
  // follows the Pi's reports instead of the values from when it opened.
  const liveSvc = parseControllerConfig(device.config).service;
  const liveRev = liveSvc?.revision ?? 0;
  const liveApplied = liveSvc?.applied_revision ?? 0;
  const pending = Boolean(liveSvc?.desired_action) && liveRev > liveApplied;
  const runtime = liveSvc?.runtime_state ?? null;
  const svcState: ServiceState = liveSvc?.apply_error
    ? "failed"
    : pending
      ? "pending"
      : runtime === "active"
        ? "running"
        : runtime === "missing"
          ? "missing"
          : runtime === "simulated"
            ? "simulated"
            : runtime
              ? "stopped"
              : "unknown";
  const StateIcon = STATE_ICON[svcState];
  // Older configs have no copy of the sent file; the stored one stands in.
  const sentContent =
    liveSvc?.sent_unit_content ??
    (liveApplied > 0 ? liveSvc?.unit_content : undefined);
  const unsent = sentContent !== svcDraft.unit_content;
  const appliedAgo = formatAgo(liveSvc?.applied_at, i18n.language);
  const stateMeta = [
    liveSvc?.unit || normalizeServiceUnitName(svcDraft.unit),
    liveSvc?.runtime_enabled === true
      ? t("controllerPanel.svcAtBoot")
      : liveSvc?.runtime_enabled === false && runtime
        ? t("controllerPanel.svcNotAtBoot")
        : null,
    liveApplied > 0 && appliedAgo
      ? t("controllerPanel.svcAppliedRev", {
          rev: liveApplied,
          ago: appliedAgo,
        })
      : null,
  ].filter(Boolean);
  const formLocked = !canEdit || busy || customUnitEdited;
  const offlineDraft = draft.offline ?? DEFAULT_OFFLINE_POLICY;
  const liveBuffer =
    liveSnap?.offlineBuffer ?? parseDeviceOfflineBuffer(device.config);
  const badEnvKeys = svcDraft.env_vars.some(
    (row) => row.key.trim() !== "" && !isValidServiceEnvKey(row.key),
  );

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
        className={`ctrl-modal__dialog bv-dialog${
          mode === "terminal" && expanded ? " is-expanded" : ""
        }`}
        role="dialog"
        aria-modal="true"
        aria-label={modalTitle}
      >
        <form
          className="ctrl-modal__form"
          onSubmit={(e) => {
            if (mode === "terminal") {
              e.preventDefault();
              return;
            }
            void handleSubmit(e);
          }}
        >
          <div className="ctrl-modal__head">
            <div className="ctrl-modal__head-left">
              <span className="ctrl-modal__tag">{plcId}</span>
              <div>
                <p className="ctrl-modal__eyebrow">
                  {t("controllerPanel.forProcess", { unit: processLabel })}
                </p>
                <h2 className="ctrl-modal__title">{modalTitle}</h2>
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

          {mode === "terminal" ? (
            <PlcTerminal
              device={device}
              canAdmin={canEdit}
              expanded={expanded}
              onToggleExpand={() => setExpanded((prev) => !prev)}
            />
          ) : (
            <div className="ctrl-modal__body">
              <section
                className={`ctrl-svc__status is-${svcState}`}
                aria-live="polite"
              >
                <span className="ctrl-svc__status-icon" aria-hidden>
                  <StateIcon color="currentColor" height="20px" width="20px" />
                </span>
                <div className="ctrl-svc__status-text">
                  <p className="ctrl-svc__status-title">
                    {t(`controllerPanel.svcState.${svcState}`, {
                      rev: liveRev,
                      state: runtime,
                    })}
                  </p>
                  {stateMeta.length > 0 ? (
                    <p className="ctrl-svc__status-meta">
                      {stateMeta.join(" · ")}
                    </p>
                  ) : null}
                  {svcState === "failed" ? (
                    <p className="ctrl-svc__status-error">
                      {liveSvc?.apply_error}
                    </p>
                  ) : null}
                </div>
                {unsent ? (
                  <span className="ctrl-svc__unsent">
                    {t("controllerPanel.svcUnsent")}
                  </span>
                ) : null}
              </section>

              <fieldset
                className="ctrl-modal__col ctrl-svc__form"
                disabled={formLocked}
              >
                <section className="ctrl-modal__card ctrl-svc__section">
                  <h3 className="ctrl-svc__title">
                    {t("controllerPanel.svcSecService")}
                  </h3>
                  <div className="ctrl-svc__grid2">
                    <label className="ctrl-modal__field">
                      <span className="ctrl-svc__label">
                        {t("controllerPanel.svcName")}
                        <code className="ctrl-svc__key">Description</code>
                      </span>
                      <input
                        className="ctrl-modal__input"
                        value={svcDraft.display_name}
                        onChange={(e) =>
                          patchSvc({ display_name: e.target.value })
                        }
                      />
                    </label>
                    <label className="ctrl-modal__field">
                      <span className="ctrl-svc__label">
                        {t("controllerPanel.svcUser")}
                        <code className="ctrl-svc__key">User</code>
                      </span>
                      <input
                        className="ctrl-modal__input ctrl-modal__input--mono"
                        value={svcDraft.user}
                        onChange={(e) => patchSvc({ user: e.target.value })}
                      />
                    </label>
                  </div>
                </section>

                <section className="ctrl-modal__card ctrl-svc__section">
                  <h3 className="ctrl-svc__title">
                    {t("controllerPanel.svcSecRestart")}
                  </h3>
                  <div className="ctrl-svc__row">
                    <span className="ctrl-svc__label">
                      {t("controllerPanel.svcRestartLabel")}
                      <code className="ctrl-svc__key">Restart</code>
                    </span>
                    <SegmentedControl<ControllerServiceSpec["restart"]>
                      className="ctrl-svc__seg"
                      accent
                      disabled={formLocked}
                      aria-label={t("controllerPanel.svcRestartLabel")}
                      value={svcDraft.restart}
                      onChange={(restart) => patchSvc({ restart })}
                      options={[
                        {
                          value: "on-failure",
                          label: t("controllerPanel.svcRestartOnFailure"),
                        },
                        {
                          value: "always",
                          label: t("controllerPanel.svcRestartAlways"),
                        },
                        {
                          value: "no",
                          label: t("controllerPanel.svcRestartNo"),
                        },
                      ]}
                    />
                  </div>
                  <div className="ctrl-svc__row">
                    <span className="ctrl-svc__label">
                      {t("controllerPanel.svcRestartDelay")}
                      <code className="ctrl-svc__key">RestartSec</code>
                    </span>
                    <SecondsInput
                      value={svcDraft.restart_sec}
                      min={1}
                      max={SERVICE_MAX_RESTART_SEC}
                      disabled={formLocked || svcDraft.restart === "no"}
                      label={t("controllerPanel.svcRestartDelay")}
                      onChange={(restart_sec) => patchSvc({ restart_sec })}
                    />
                  </div>
                </section>

                <section className="ctrl-modal__card ctrl-svc__section">
                  <h3 className="ctrl-svc__title">
                    {t("controllerPanel.svcSecStartup")}
                  </h3>
                  <label className="ctrl-svc__row">
                    <span className="ctrl-svc__label">
                      {t("controllerPanel.svcWaitNetwork")}
                      <code className="ctrl-svc__key">
                        network-online.target
                      </code>
                    </span>
                    <input
                      type="checkbox"
                      className="ctrl-svc__switch"
                      checked={svcDraft.wait_network}
                      onChange={(e) =>
                        patchSvc({ wait_network: e.target.checked })
                      }
                    />
                  </label>
                  <div className="ctrl-svc__row">
                    <span className="ctrl-svc__label">
                      {t("controllerPanel.svcStartDelay")}
                      <code className="ctrl-svc__key">ExecStartPre</code>
                    </span>
                    <SecondsInput
                      value={svcDraft.start_delay_sec}
                      min={0}
                      max={SERVICE_MAX_START_DELAY_SEC}
                      disabled={formLocked}
                      label={t("controllerPanel.svcStartDelay")}
                      onChange={(start_delay_sec) =>
                        patchSvc({ start_delay_sec })
                      }
                    />
                  </div>
                  <div className="ctrl-svc__row">
                    <span className="ctrl-svc__label">
                      {t("controllerPanel.svcPriority")}
                      <code className="ctrl-svc__key">Nice</code>
                    </span>
                    <SegmentedControl<ServicePriority>
                      className="ctrl-svc__seg"
                      accent
                      disabled={formLocked}
                      aria-label={t("controllerPanel.svcPriority")}
                      value={svcDraft.priority}
                      onChange={(priority) => patchSvc({ priority })}
                      options={[
                        {
                          value: "normal",
                          label: t("controllerPanel.svcPriorityNormal"),
                        },
                        {
                          value: "high",
                          label: t("controllerPanel.svcPriorityHigh"),
                        },
                      ]}
                    />
                  </div>
                </section>

                <section className="ctrl-modal__card ctrl-svc__section">
                  <div className="ctrl-svc__title-row">
                    <h3 className="ctrl-svc__title">
                      {t("controllerPanel.svcSecEnv")}
                      <code className="ctrl-svc__key">Environment</code>
                    </h3>
                    <button
                      type="button"
                      className="ctrl-modal__mini-btn"
                      onClick={() =>
                        patchSvc({
                          env_vars: [
                            ...svcDraft.env_vars,
                            { key: "", value: "" },
                          ],
                        })
                      }
                    >
                      <AddOutline
                        color="currentColor"
                        height="12px"
                        width="12px"
                      />
                      <span>{t("controllerPanel.svcEnvAdd")}</span>
                    </button>
                  </div>
                  {svcDraft.env_vars.length === 0 ? (
                    <p className="ctrl-svc__hint">
                      {t("controllerPanel.svcEnvEmpty")}
                    </p>
                  ) : (
                    <div className="ctrl-svc__env-list">
                      {svcDraft.env_vars.map((row, i) => {
                        const bad =
                          row.key.trim() !== "" &&
                          !isValidServiceEnvKey(row.key);
                        return (
                          <div className="ctrl-svc__env-row" key={i}>
                            <input
                              className={`ctrl-modal__input ctrl-modal__input--mono${
                                bad ? " is-invalid" : ""
                              }`}
                              placeholder="NAME"
                              aria-invalid={bad}
                              value={row.key}
                              onChange={(e) =>
                                patchEnv(i, { key: e.target.value })
                              }
                            />
                            <span className="ctrl-svc__eq" aria-hidden>
                              =
                            </span>
                            <input
                              className="ctrl-modal__input ctrl-modal__input--mono"
                              placeholder={t("controllerPanel.svcEnvValue")}
                              value={row.value}
                              onChange={(e) =>
                                patchEnv(i, { value: e.target.value })
                              }
                            />
                            <button
                              type="button"
                              className="ctrl-svc__icon-btn"
                              aria-label={t("controllerPanel.svcEnvRemove")}
                              title={t("controllerPanel.svcEnvRemove")}
                              onClick={() =>
                                patchSvc({
                                  env_vars: svcDraft.env_vars.filter(
                                    (_, j) => j !== i,
                                  ),
                                })
                              }
                            >
                              <CloseOutline
                                color="currentColor"
                                height="14px"
                                width="14px"
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {badEnvKeys ? (
                    <p className="ctrl-svc__warn">
                      {t("controllerPanel.svcEnvInvalid")}
                    </p>
                  ) : null}
                </section>

                <details className="ctrl-modal__card ctrl-svc__section ctrl-svc__advanced">
                  <summary className="ctrl-svc__title">
                    {t("controllerPanel.svcSecAdvanced")}
                  </summary>
                  <div className="ctrl-svc__stack">
                    <label className="ctrl-modal__field">
                      <span className="ctrl-svc__label">
                        {t("controllerPanel.svcUnitFile")}
                      </span>
                      <input
                        className="ctrl-modal__input ctrl-modal__input--mono"
                        value={svcDraft.unit}
                        onChange={(e) => patchSvc({ unit: e.target.value })}
                        onBlur={() =>
                          patchSvc({
                            unit: normalizeServiceUnitName(svcDraft.unit),
                          })
                        }
                      />
                    </label>
                    <label className="ctrl-modal__field">
                      <span className="ctrl-svc__label">
                        {t("controllerPanel.svcProgram")}
                        <code className="ctrl-svc__key">ExecStart</code>
                      </span>
                      <input
                        className="ctrl-modal__input ctrl-modal__input--mono"
                        value={svcDraft.exec_start}
                        onChange={(e) =>
                          patchSvc({ exec_start: e.target.value })
                        }
                      />
                    </label>
                    <label className="ctrl-modal__field">
                      <span className="ctrl-svc__label">
                        {t("controllerPanel.svcWorkingDir")}
                        <code className="ctrl-svc__key">WorkingDirectory</code>
                      </span>
                      <input
                        className="ctrl-modal__input ctrl-modal__input--mono"
                        value={svcDraft.working_dir}
                        onChange={(e) =>
                          patchSvc({ working_dir: e.target.value })
                        }
                      />
                    </label>
                    <label className="ctrl-modal__field">
                      <span className="ctrl-svc__label">
                        {t("controllerPanel.svcEnvFile")}
                        <code className="ctrl-svc__key">EnvironmentFile</code>
                      </span>
                      <input
                        className="ctrl-modal__input ctrl-modal__input--mono"
                        value={svcDraft.env_file}
                        onChange={(e) => patchSvc({ env_file: e.target.value })}
                      />
                    </label>
                  </div>
                </details>
              </fieldset>

              <div className="ctrl-modal__col">
                <section className="ctrl-modal__card ctrl-svc__section">
                  <div className="ctrl-svc__title-row">
                    <h3 className="ctrl-svc__title">
                      {t("controllerPanel.offlineSecTitle")}
                      <code className="ctrl-svc__key">SQLite</code>
                    </h3>
                    {liveBuffer ? (
                      <span
                        className={`ctrl-svc__buf-pill${
                          liveBuffer.queued > 0 ? " is-syncing" : " is-synced"
                        }`}
                      >
                        {liveBuffer.queued > 0
                          ? t("controllerPanel.offlineBufQueued", {
                              count: liveBuffer.queued,
                            })
                          : t("controllerPanel.offlineBufSynced", {
                              count: liveBuffer.flushed_total,
                            })}
                      </span>
                    ) : null}
                  </div>

                  <div className="ctrl-svc__row">
                    <span className="ctrl-svc__label">
                      {t("controllerPanel.offlineModeLabel")}
                    </span>
                    <SegmentedControl<OfflineHoldMode>
                      className="ctrl-svc__seg"
                      accent
                      disabled={!canEdit || busy}
                      aria-label={t("controllerPanel.offlineModeLabel")}
                      value={offlineDraft.mode}
                      onChange={(mode) => patchOffline({ mode })}
                      options={[
                        {
                          value: "hold",
                          label: t("controllerPanel.offlineModeHold"),
                        },
                        {
                          value: "shutdown",
                          label: t("controllerPanel.offlineModeShutdown"),
                        },
                      ]}
                    />
                  </div>

                  {offlineDraft.mode === "hold" ? (
                    <div className="ctrl-svc__row">
                      <span className="ctrl-svc__label">
                        {t("controllerPanel.offlineMaxHoldLabel")}
                      </span>
                      <select
                        className="ctrl-modal__input ctrl-svc__select-compact"
                        disabled={!canEdit || busy}
                        value={offlineDraft.max_hold_min}
                        onChange={(e) =>
                          patchOffline({
                            max_hold_min: Number(e.target.value),
                          })
                        }
                      >
                        <option value={0}>
                          {t("controllerPanel.offlineHoldUnlimited")}
                        </option>
                        <option value={60}>1 h</option>
                        <option value={240}>4 h</option>
                        <option value={720}>12 h</option>
                        <option value={1440}>24 h</option>
                      </select>
                    </div>
                  ) : (
                    <div className="ctrl-svc__row">
                      <span className="ctrl-svc__label">
                        {t("controllerPanel.offlineGraceLabel")}
                      </span>
                      <SecondsInput
                        value={offlineDraft.grace_sec}
                        min={OFFLINE_MIN_GRACE_SEC}
                        max={OFFLINE_MAX_GRACE_SEC}
                        disabled={!canEdit || busy}
                        label={t("controllerPanel.offlineGraceLabel")}
                        onChange={(grace_sec) => patchOffline({ grace_sec })}
                      />
                    </div>
                  )}

                  <div className="ctrl-svc__row">
                    <span className="ctrl-svc__label">
                      {t("controllerPanel.offlineBufferCapLabel")}
                    </span>
                    <select
                      className="ctrl-modal__input ctrl-svc__select-compact"
                      disabled={!canEdit || busy}
                      value={offlineDraft.buffer_max_rows}
                      onChange={(e) =>
                        patchOffline({
                          buffer_max_rows: Number(e.target.value),
                        })
                      }
                    >
                      <option value={10000}>10,000</option>
                      <option value={50000}>50,000</option>
                      <option value={100000}>100,000</option>
                      <option value={250000}>250,000</option>
                    </select>
                  </div>

                  <p className="ctrl-svc__hint">
                    {t("controllerPanel.offlineSafetyHint")}
                  </p>
                </section>

                <section className="ctrl-modal__card ctrl-modal__mapping">
                  <div className="ctrl-modal__map-head">
                    <span
                      className="ctrl-svc__path"
                      title={`/etc/systemd/system/${normalizeServiceUnitName(svcDraft.unit)}`}
                    >
                      /etc/systemd/system/
                      {normalizeServiceUnitName(svcDraft.unit)}
                    </span>
                    <div className="ctrl-modal__svc-mini-actions">
                      {canEdit ? (
                        customUnitEdited ? (
                          <button
                            type="button"
                            className="ctrl-modal__mini-btn"
                            disabled={busy}
                            onClick={() => {
                              setCustomUnitEdited(false);
                              setSvcDraft((prev) => ({
                                ...prev,
                                unit_content: buildSystemdServiceUnit(prev),
                              }));
                            }}
                          >
                            {t("controllerPanel.svcUseForm")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="ctrl-modal__mini-btn"
                            disabled={busy}
                            onClick={() => setCustomUnitEdited(true)}
                          >
                            {t("controllerPanel.svcEditByHand")}
                          </button>
                        )
                      ) : null}
                      <button
                        type="button"
                        className="ctrl-modal__mini-btn"
                        onClick={downloadUnit}
                      >
                        <DownloadOutline
                          color="currentColor"
                          height="12px"
                          width="12px"
                        />
                        <span>.service</span>
                      </button>
                    </div>
                  </div>
                  {customUnitEdited ? (
                    <p className="ctrl-svc__hand-note">
                      {t("controllerPanel.svcHandEdited")}
                    </p>
                  ) : null}
                  <textarea
                    className={`ctrl-modal__textarea${
                      customUnitEdited ? " is-editing" : ""
                    }`}
                    value={svcDraft.unit_content}
                    readOnly={!customUnitEdited}
                    disabled={!canEdit || busy}
                    spellCheck={false}
                    aria-label={normalizeServiceUnitName(svcDraft.unit)}
                    onChange={(e) =>
                      setSvcDraft((prev) => ({
                        ...prev,
                        unit_content: e.target.value,
                      }))
                    }
                  />
                </section>
              </div>
            </div>
          )}

          {mode !== "terminal" ? (
            <div className="ctrl-modal__foot">
              <div className="ctrl-modal__foot-meta">
                {error ? (
                  <p className="ctrl-modal__error">{error}</p>
                ) : deployMessage ? (
                  <p className="ctrl-modal__ok">{deployMessage}</p>
                ) : null}
              </div>
              <div className="ctrl-modal__foot-actions">
                <button
                  type="button"
                  className="ctrl-modal__cancel"
                  disabled={busy}
                  onClick={onClose}
                >
                  {t("common.close")}
                </button>
                {canEdit ? (
                  <>
                    <button
                      type="submit"
                      className="ctrl-modal__cancel"
                      disabled={busy}
                      title={t("controllerPanel.svcSaveDraftHint")}
                    >
                      {busy
                        ? t("deviceSettings.saving")
                        : t("controllerPanel.svcSaveDraft")}
                    </button>
                    <button
                      type="button"
                      className="ctrl-modal__secondary"
                      disabled={busy}
                      title={t("controllerPanel.svcSendOnlyHint")}
                      onClick={() => void handleSendService("deploy")}
                    >
                      <SendOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                      <span>{t("controllerPanel.svcSendOnly")}</span>
                    </button>
                    <button
                      type="button"
                      className="ctrl-modal__primary ctrl-modal__primary--icon"
                      disabled={busy}
                      title={t("controllerPanel.svcActivateHint")}
                      onClick={() =>
                        void handleSendService("deploy_and_activate")
                      }
                    >
                      <PlayOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                      <span>{t("controllerPanel.svcSendAndActivate")}</span>
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}
        </form>
      </div>
    </div>,
    document.body,
  );
}
