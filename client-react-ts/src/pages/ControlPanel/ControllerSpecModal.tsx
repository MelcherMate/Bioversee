import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  DownloadOutline,
  PlayOutline,
  SendOutline,
} from "react-ionicons";
import {
  canAdminDevice,
  updateMyDeviceConfig,
  type AccessibleDevice,
} from "../../lib/devices";
import { notifyDeviceUpdated } from "../../lib/deviceEvents";
import {
  CONTROLLER_PLATFORMS,
  CONTROLLER_PLATFORM_BY_ID,
  CONTROLLER_PROTOCOLS,
  REVPI_MODULE_OPTIONS,
  buildSystemdServiceUnit,
  defaultControllerConfig,
  defaultControllerService,
  formatWireSource,
  nextAvailablePlcUnitId,
  normalizePlcUnitId,
  normalizeServiceUnitName,
  parseControllerConfig,
  parsePiWiring,
  slugifyServiceUnit,
  suggestRevPiChannel,
  toControllerConfigPatch,
  type ControllerPlatform,
  type ControllerProtocol,
  type ControllerServiceSpec,
  type EdgeControllerConfig,
  type RevPiModuleId,
  type ServiceDesiredAction,
} from "../../lib/edgeController";
import { parsePlantTag } from "../../lib/plantTags";
import PlcTerminal from "./PlcTerminal";
import "./ControllerSpecModal.css";

export type ControllerModalTab = "hardware" | "service" | "terminal";

type ControllerSpecModalProps = {
  device: AccessibleDevice | null;
  open: boolean;
  /** Which dedicated popup to show — no in-modal tab switching. */
  mode?: ControllerModalTab;
  plantDevices?: AccessibleDevice[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};

export default function ControllerSpecModal({
  device,
  open,
  mode = "hardware",
  plantDevices = [],
  onClose,
  onSaved,
}: ControllerSpecModalProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<EdgeControllerConfig>(() =>
    defaultControllerConfig()
  );
  const [svcDraft, setSvcDraft] = useState<ControllerServiceSpec>(() =>
    defaultControllerService()
  );
  const [customUnitEdited, setCustomUnitEdited] = useState(false);
  const [pollText, setPollText] = useState("5000");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deployMessage, setDeployMessage] = useState<string | null>(null);

  // The parent hands in a fresh device object and device list whenever the
  // plant refreshes (heartbeats, polling). Reading them through refs keeps
  // the form from being reset to the saved values while the user edits it.
  const deviceRef = useRef(device);
  deviceRef.current = device;
  const plantDevicesRef = useRef(plantDevices);
  plantDevicesRef.current = plantDevices;
  const deviceId = device?.id;

  useEffect(() => {
    const device = deviceRef.current;
    const plantDevices = plantDevicesRef.current;
    if (!open || !device) return;
    const parsed = parseControllerConfig(device.config);
    if (mode === "hardware" && !parsed.unit_id) {
      const siblingIds = plantDevices
        .filter((d) => d.id !== device.id)
        .map((d) => parseControllerConfig(d.config).unit_id);
      setDraft({
        ...parsed,
        unit_id: nextAvailablePlcUnitId(siblingIds),
      });
    } else {
      setDraft(parsed);
    }
    setPollText(String(parsed.poll_ms ?? 5000));
    const processTagOnOpen = parsePlantTag(device.config);
    const defLabel = processTagOnOpen?.full || device.name || "Default";
    const initialSvc = parsed.service ?? defaultControllerService(defLabel);
    setSvcDraft(initialSvc);
    setCustomUnitEdited(false);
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

  const wiring = useMemo(
    () => (device ? parsePiWiring(device.config) : []),
    [device]
  );

  if (!open || !device) return null;

  const canEdit = canAdminDevice(device.role);
  const processTag = parsePlantTag(device.config);
  const platformMeta = CONTROLLER_PLATFORM_BY_ID[draft.platform];
  const isRevPiOrPlc = platformMeta.family !== "rpi";
  const plcId = normalizePlcUnitId(draft.unit_id) || "PLC";
  const processLabel =
    processTag?.full || processTag?.service || device.name || t("controllerPanel.processUnit");
  const modalTitle =
    mode === "service"
      ? t("controllerPanel.modalTitleService")
      : mode === "terminal"
        ? t("controllerPanel.modalTitleShell")
        : t("controllerPanel.modalTitleHardware");

  const onSelectPlatform = (nextPlatform: ControllerPlatform) => {
    const def = defaultControllerConfig(nextPlatform);
    setDraft((prev) => {
      // Controllers that take the same I/O modules (RevPi Connect / Core)
      // keep the user's module and protocol choice; others start from defaults.
      const sameModules =
        CONTROLLER_PLATFORM_BY_ID[prev.platform].defaultModules.join() ===
        CONTROLLER_PLATFORM_BY_ID[nextPlatform].defaultModules.join();
      return {
        ...prev,
        platform: nextPlatform,
        modules: sameModules ? prev.modules : def.modules,
        protocol: sameModules ? prev.protocol : def.protocol,
      };
    });
  };

  const toggleModule = (modId: RevPiModuleId) => {
    setDraft((prev) => {
      const exists = prev.modules.includes(modId);
      const next = exists
        ? prev.modules.filter((m) => m !== modId)
        : [...prev.modules, modId];
      return {
        ...prev,
        modules: next.length > 0 ? next : [modId],
      };
    });
  };

  const patchSvc = (patch: Partial<ControllerServiceSpec>) => {
    setSvcDraft((prev) => {
      const merged: ControllerServiceSpec = { ...prev, ...patch };
      if (!customUnitEdited && patch.unit_content === undefined) {
        merged.unit_content = buildSystemdServiceUnit(merged);
      }
      return merged;
    });
  };

  const buildPayloadConfig = (
    serviceAction?: ServiceDesiredAction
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
        toControllerConfigPatch(cleanConfig)
      );
      notifyDeviceUpdated(device.id);
      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("deviceSettings.couldNotSave")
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
        toControllerConfigPatch(cleanConfig)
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
            })
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("deviceSettings.couldNotSave")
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

  const svcRev = svcDraft.revision ?? 0;
  const svcApplied = svcDraft.applied_revision ?? 0;
  const svcPending = svcRev > svcApplied && Boolean(svcDraft.desired_action);

  return createPortal(
    <div className="ctrl-modal" role="presentation">
      <button
        type="button"
        className="ctrl-modal__backdrop"
        aria-label={t("common.close")}
        onClick={onClose}
      />
      <div
        className={`ctrl-modal__dialog${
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
          ) : mode === "hardware" ? (
            <div className="ctrl-modal__body">
              <section className="ctrl-modal__setup-banner">
                <div className="ctrl-modal__setup-banner-copy">
                  <p className="ctrl-modal__setup-banner-title">
                    {t("controllerPanel.openPiWizardTitle")}
                  </p>
                  <p className="ctrl-modal__setup-banner-body">
                    {t("controllerPanel.openPiWizardBody")}
                  </p>
                </div>
                <Link className="ctrl-modal__wizard-btn" to="/pi-setup">
                  {t("controllerPanel.openPiWizard")}
                </Link>
              </section>

              <div className="ctrl-modal__col">
                <section className="ctrl-modal__card">
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">
                      {t("controllerPanel.plcIdLabel")}
                    </span>
                    <input
                      className="ctrl-modal__input ctrl-modal__input--mono"
                      value={draft.unit_id ?? ""}
                      placeholder="PLC-101"
                      disabled={!canEdit || busy}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          unit_id: e.target.value.toUpperCase(),
                        }))
                      }
                    />
                  </label>
                  <p className="ctrl-modal__hint">
                    {t("controllerPanel.plcIdHint", { unit: processLabel })}
                  </p>
                </section>

                <section className="ctrl-modal__card">
                  <p className="ctrl-modal__label">
                    {t("controllerPanel.platformLabel")}
                  </p>
                  <div className="ctrl-modal__chips">
                    {CONTROLLER_PLATFORMS.map((plat) => (
                      <button
                        key={plat.id}
                        type="button"
                        className={`ctrl-modal__chip${draft.platform === plat.id ? " is-active" : ""}`}
                        disabled={!canEdit || busy}
                        onClick={() => onSelectPlatform(plat.id)}
                      >
                        {plat.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="ctrl-modal__card">
                  <p className="ctrl-modal__label">
                    {t("controllerPanel.modulesLabel")}
                  </p>
                  <div className="ctrl-modal__modules">
                    {REVPI_MODULE_OPTIONS.map((mod) => {
                      const active = draft.modules.includes(mod.id);
                      return (
                        <button
                          key={mod.id}
                          type="button"
                          className={`ctrl-modal__mod${active ? " is-active" : ""}`}
                          disabled={!canEdit || busy}
                          onClick={() => toggleModule(mod.id)}
                        >
                          <span className="ctrl-modal__mod-name">{mod.label}</span>
                          <span className="ctrl-modal__mod-spec">{mod.spec}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="ctrl-modal__card ctrl-modal__row2">
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">
                      {t("controllerPanel.protocolLabel")}
                    </span>
                    <select
                      className="ctrl-modal__input"
                      value={draft.protocol}
                      disabled={!canEdit || busy}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          protocol: e.target.value as ControllerProtocol,
                        }))
                      }
                    >
                      {CONTROLLER_PROTOCOLS.map((proto) => (
                        <option key={proto.id} value={proto.id}>
                          {proto.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">
                      {t("controllerPanel.hostLabel")}
                    </span>
                    <input
                      className="ctrl-modal__input ctrl-modal__input--mono"
                      value={draft.host ?? ""}
                      placeholder={
                        isRevPiOrPlc ? "revpi-mbr01.local" : "rpi-reactor01.local"
                      }
                      disabled={!canEdit || busy}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, host: e.target.value }))
                      }
                    />
                  </label>

                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">
                      {t("controllerPanel.pollLabel")}
                    </span>
                    <input
                      className="ctrl-modal__input ctrl-modal__input--mono"
                      type="number"
                      min={250}
                      step={250}
                      value={pollText}
                      disabled={!canEdit || busy}
                      onChange={(e) => setPollText(e.target.value)}
                    />
                  </label>
                </section>
              </div>

              <div className="ctrl-modal__col">
                <section className="ctrl-modal__card ctrl-modal__mapping">
                  <div className="ctrl-modal__map-head">
                    <p className="ctrl-modal__label">
                      {isRevPiOrPlc
                        ? t("controllerPanel.revpiMapLabel")
                        : t("controllerPanel.gpioMapLabel")}
                    </p>
                  </div>

                  {wiring.length === 0 ? (
                    <p className="ctrl-modal__empty">
                      {t("controllerPanel.noWiringYet")}
                    </p>
                  ) : (
                    <ul className="ctrl-modal__wire-list">
                      {wiring.map((wire, idx) => (
                        <li
                          key={`${wire.name}-${idx}`}
                          className="ctrl-modal__wire-row"
                        >
                          <div className="ctrl-modal__wire-main">
                            <span className="ctrl-modal__wire-name">
                              {wire.name}
                            </span>
                            <span className="ctrl-modal__wire-pin">
                              {formatWireSource(wire)} · {wire.role}
                            </span>
                          </div>
                          {isRevPiOrPlc ? (
                            <span className="ctrl-modal__wire-target">
                              → {suggestRevPiChannel(wire)}
                            </span>
                          ) : (
                            <span className="ctrl-modal__wire-driver">
                              {wire.driver}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          ) : (
            <div className="ctrl-modal__body">
              <div className="ctrl-modal__col">
                <section className="ctrl-modal__card ctrl-modal__svc-grid">
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">
                      {t("controllerPanel.svcDisplayName")}
                    </span>
                    <input
                      className="ctrl-modal__input"
                      value={svcDraft.display_name}
                      disabled={!canEdit || busy}
                      onChange={(e) => {
                        const val = e.target.value;
                        patchSvc({
                          display_name: val,
                          unit: slugifyServiceUnit(val),
                        });
                      }}
                    />
                  </label>
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">
                      {t("controllerPanel.svcUnitName")}
                    </span>
                    <input
                      className="ctrl-modal__input ctrl-modal__input--mono"
                      value={svcDraft.unit}
                      disabled={!canEdit || busy}
                      onChange={(e) => patchSvc({ unit: e.target.value })}
                      onBlur={() =>
                        patchSvc({
                          unit: normalizeServiceUnitName(svcDraft.unit),
                        })
                      }
                    />
                  </label>
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">User</span>
                    <input
                      className="ctrl-modal__input ctrl-modal__input--mono"
                      value={svcDraft.user}
                      disabled={!canEdit || busy}
                      onChange={(e) => patchSvc({ user: e.target.value })}
                    />
                  </label>
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">Restart</span>
                    <select
                      className="ctrl-modal__input"
                      value={svcDraft.restart}
                      disabled={!canEdit || busy}
                      onChange={(e) =>
                        patchSvc({
                          restart: e.target.value as ControllerServiceSpec["restart"],
                        })
                      }
                    >
                      <option value="on-failure">on-failure</option>
                      <option value="always">always</option>
                      <option value="no">no</option>
                    </select>
                  </label>
                </section>

                <section className="ctrl-modal__card ctrl-modal__svc-stack">
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">WorkingDirectory</span>
                    <input
                      className="ctrl-modal__input ctrl-modal__input--mono"
                      value={svcDraft.working_dir}
                      disabled={!canEdit || busy}
                      onChange={(e) => patchSvc({ working_dir: e.target.value })}
                    />
                  </label>
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">ExecStart</span>
                    <input
                      className="ctrl-modal__input ctrl-modal__input--mono"
                      value={svcDraft.exec_start}
                      disabled={!canEdit || busy}
                      onChange={(e) => patchSvc({ exec_start: e.target.value })}
                    />
                  </label>
                  <label className="ctrl-modal__field">
                    <span className="ctrl-modal__label">EnvironmentFile</span>
                    <input
                      className="ctrl-modal__input ctrl-modal__input--mono"
                      value={svcDraft.env_file}
                      disabled={!canEdit || busy}
                      onChange={(e) => patchSvc({ env_file: e.target.value })}
                    />
                  </label>
                </section>

                <div className="ctrl-modal__svc-status">
                  <span
                    className={`ctrl-modal__svc-badge${
                      svcDraft.apply_error
                        ? " is-error"
                        : svcPending
                          ? " is-pending"
                          : svcDraft.runtime_state === "active"
                            ? " is-active"
                            : ""
                    }`}
                  >
                    {svcDraft.apply_error
                      ? svcDraft.apply_error
                      : svcPending
                        ? t("controllerPanel.svcStatusPending", { rev: svcRev })
                        : svcDraft.runtime_state
                          ? `${svcDraft.runtime_state}${svcApplied > 0 ? ` · rev ${svcApplied}` : ""}`
                          : t("controllerPanel.svcStatusDraft")}
                  </span>
                </div>
              </div>

              <div className="ctrl-modal__col">
                <section className="ctrl-modal__card ctrl-modal__mapping">
                  <div className="ctrl-modal__map-head">
                    <span className="ctrl-modal__label">
                      /etc/systemd/system/{normalizeServiceUnitName(svcDraft.unit)}
                    </span>
                    <div className="ctrl-modal__svc-mini-actions">
                      {customUnitEdited ? (
                        <button
                          type="button"
                          className="ctrl-modal__mini-btn"
                          onClick={() => {
                            setCustomUnitEdited(false);
                            setSvcDraft((prev) => ({
                              ...prev,
                              unit_content: buildSystemdServiceUnit(prev),
                            }));
                          }}
                        >
                          {t("controllerPanel.svcResetTemplate")}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="ctrl-modal__mini-btn"
                        onClick={downloadUnit}
                      >
                        <DownloadOutline color="currentColor" height="12px" width="12px" />
                        <span>.service</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    className="ctrl-modal__textarea"
                    value={svcDraft.unit_content}
                    disabled={!canEdit || busy}
                    spellCheck={false}
                    onChange={(e) => {
                      setCustomUnitEdited(true);
                      setSvcDraft((prev) => ({
                        ...prev,
                        unit_content: e.target.value,
                      }));
                    }}
                  />
                </section>

                {canEdit ? (
                  <div className="ctrl-modal__deploy-bar">
                    <button
                      type="button"
                      className="ctrl-modal__deploy-btn"
                      disabled={busy}
                      onClick={() => void handleSendService("deploy")}
                    >
                      <SendOutline color="currentColor" height="14px" width="14px" />
                      <span>{t("controllerPanel.svcSendOnly")}</span>
                    </button>
                    <button
                      type="button"
                      className="ctrl-modal__deploy-btn ctrl-modal__deploy-btn--activate"
                      disabled={busy}
                      onClick={() => void handleSendService("deploy_and_activate")}
                    >
                      <PlayOutline color="currentColor" height="14px" width="14px" />
                      <span>{t("controllerPanel.svcSendAndActivate")}</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {mode !== "terminal" ? (
            <div className="ctrl-modal__foot">
              <div className="ctrl-modal__foot-meta">
                {error ? <p className="ctrl-modal__error">{error}</p> : null}
                {deployMessage ? (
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
                  <button
                    type="submit"
                    className="ctrl-modal__primary"
                    disabled={busy}
                  >
                    {busy ? t("deviceSettings.saving") : t("common.save")}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </form>
      </div>
    </div>,
    document.body
  );
}
