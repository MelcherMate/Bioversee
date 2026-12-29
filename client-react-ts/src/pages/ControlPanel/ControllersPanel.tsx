import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AddOutline,
  HardwareChipOutline,
  QrCodeOutline,
  SettingsOutline,
  TerminalOutline,
} from "react-ionicons";
import QrLabelModal from "../../components/QrLabelModal";
import type { AccessibleDevice } from "../../lib/devices";
import { subscribeOpiNavigation } from "../../lib/opiNavigation";
import { usePlantContext } from "../../lib/PlantContext";
import type { QrLabelItem } from "../../lib/qrCode";
import type { ControllerModalTab } from "./ControllerSpecModal";
import type { PlantControllerRow } from "./dashboardMetrics";

type ControllerFilter = "all" | "rpi" | "revpi";

type ControllersPanelProps = {
  rows: PlantControllerRow[];
  onConfigure: (device: AccessibleDevice, initialTab?: ControllerModalTab) => void;
  /** Opens the PLC setup wizard for a controller that isn't paired yet. */
  onAddPlc?: () => void;
};

export default function ControllersPanel({
  rows,
  onConfigure,
  onAddPlc,
}: ControllersPanelProps) {
  const { t } = useTranslation();
  const { plants } = usePlantContext();
  const [filter, setFilter] = useState<ControllerFilter>("all");
  const [qrRow, setQrRow] = useState<PlantControllerRow | null>(null);

  useEffect(() => {
    return subscribeOpiNavigation((nav) => {
      if (
        nav.destination === "dashboard_controllers" ||
        nav.destination === "qr_labels"
      ) {
        setFilter("all");
      }
      if (nav.destination === "qr_labels") {
        const wanted = nav.controller_device_id ?? nav.device_id;
        const hit = wanted
          ? (rows.find((r) => r.device.id === wanted) ?? rows[0] ?? null)
          : (rows[0] ?? null);
        if (hit) setQrRow(hit);
      } else {
        setQrRow(null);
      }
    });
  }, [rows]);

  const qrItems = useMemo<QrLabelItem[]>(() => {
    if (!qrRow) return [];
    const plantName = plants.find((p) => p.id === qrRow.device.plant_id)?.name;
    const items: QrLabelItem[] = [
      {
        deviceId: qrRow.device.id,
        tag: qrRow.plcId ?? qrRow.device.name,
        title: qrRow.cfg.tag?.service || qrRow.platform.label,
        subtitle: qrRow.platform.shortLabel,
        plantName,
        target: "loopcheck",
      },
    ];
    for (const unit of qrRow.connectedDevices) {
      if (!unit.isProcessUnit) continue;
      items.push({
        deviceId: unit.id,
        tag: unit.tag ?? unit.name,
        title: unit.name,
        plantName,
        target: "controls",
      });
    }
    return items;
  }, [qrRow, plants]);

  const counts = useMemo(() => {
    let rpi = 0;
    let revpi = 0;
    let online = 0;
    for (const row of rows) {
      if (row.platform.family === "rpi") rpi += 1;
      else revpi += 1;
      if (row.online) online += 1;
    }
    return { rpi, revpi, online };
  }, [rows]);

  const filterChips = useMemo(() => {
    if (counts.rpi === 0 || counts.revpi === 0) return [];
    return [
      {
        key: "all" as const,
        label: t("controllerPanel.filterAll", { count: rows.length }),
      },
      {
        key: "rpi" as const,
        label: t("controllerPanel.filterRpi", { count: counts.rpi }),
      },
      {
        key: "revpi" as const,
        label: t("controllerPanel.filterRevpi", { count: counts.revpi }),
      },
    ];
  }, [counts, rows.length, t]);

  const activeFilter: ControllerFilter =
    (filter === "rpi" && counts.rpi === 0) ||
    (filter === "revpi" && counts.revpi === 0)
      ? "all"
      : filter;

  const filtered = useMemo(() => {
    if (activeFilter === "rpi") {
      return rows.filter((r) => r.platform.family === "rpi");
    }
    if (activeFilter === "revpi") {
      return rows.filter((r) => r.platform.family !== "rpi");
    }
    return rows;
  }, [rows, activeFilter]);

  return (
    <section className="cp-panel cp-ctrl" data-tour="plc-panel">
      <div className="cp-panel__head">
        <div className="cp-panel__title-group">
          <h3 className="cp-panel__title">{t("controllerPanel.sectionTitle")}</h3>
          <span className="cp-panel__unit">
            {t("controllerPanel.onlineCount", {
              online: counts.online,
              total: rows.length,
            })}
          </span>
        </div>

        <div className="cp-ctrl__head-actions">
          {filterChips.length > 0 ? (
            <div className="cp-panel__chips" role="tablist">
              {filterChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === chip.key}
                  className={`cp-panel__chip${
                    activeFilter === chip.key ? " is-active" : ""
                  }`}
                  onClick={() => setFilter(chip.key)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          ) : null}
          {onAddPlc ? (
            <button
              type="button"
              className="cp-ctrl__add"
              data-tour="add-plc"
              onClick={onAddPlc}
            >
              <AddOutline color="currentColor" height="15px" width="15px" />
              <span>{t("plcWizard.addPlc")}</span>
            </button>
          ) : null}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="cp-panel__empty cp-ctrl__empty">
          <p>{t("controllerPanel.emptyPlcs")}</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="cp-panel__empty">
          <p>{t("controllerPanel.noneInFilter")}</p>
        </div>
      ) : (
        <div className="cp-ctrl__grid">
          {filtered.map((row) => {
            const primaryDevice = row.connectedDevices[0];
            const extraDeviceCount = Math.max(
              0,
              row.connectedDevices.length - 1,
            );
            const allConnectedSummary = row.connectedDevices
              .map((d) => (d.tag ? `${d.tag} (${d.name})` : d.name))
              .join(", ");
            const showDeviceNameBesideTag =
              Boolean(primaryDevice?.name) &&
              (!primaryDevice?.tag ||
                primaryDevice.name.trim().toUpperCase() !==
                  primaryDevice.tag.trim().toUpperCase());

            return (
              <article
                key={row.device.id}
                data-plc-device={row.device.id}
                className={`cp-ctrl-card ${
                  row.online ? "is-online" : "is-offline"
                }`}
              >
                <header className="cp-ctrl-card__top">
                  <div className="cp-ctrl-card__identity">
                    <span
                      className={`cp-ctrl-card__tag${
                        row.plcIdAssigned ? "" : " is-suggested"
                      }`}
                      title={
                        row.plcIdAssigned
                          ? t("controllerPanel.plcIdLabel")
                          : t("controllerPanel.plcIdSuggested")
                      }
                    >
                      {row.plcId ?? t("controllerPanel.noPlcId")}
                    </span>
                    {row.plcIdAssigned && row.cfg.tag?.service ? (
                      <span
                        className="cp-ctrl-card__plc-desc"
                        title={row.cfg.tag.service}
                      >
                        {row.cfg.tag.service}
                      </span>
                    ) : null}
                  </div>

                  <span
                    className={`cp-ctrl-card__badge ${
                      row.online ? "is-online" : "is-offline"
                    }`}
                  >
                    <span className="cp-ctrl-card__dot" aria-hidden />
                    {t(
                      row.online
                        ? "controllerPanel.hb.online"
                        : "controllerPanel.hb.offline",
                    )}
                  </span>
                </header>

                <dl className="cp-ctrl-card__fields">
                  <div className="cp-ctrl-card__field">
                    <dt>{t("controllerPanel.fieldDevice")}</dt>
                    <dd title={allConnectedSummary}>
                      {primaryDevice?.tag ? (
                        <span className="cp-card__tag">{primaryDevice.tag}</span>
                      ) : null}
                      {showDeviceNameBesideTag ? (
                        <span className="cp-ctrl-card__device-name">
                          {primaryDevice.name}
                        </span>
                      ) : null}
                      {extraDeviceCount > 0 ? (
                        <span className="cp-ctrl-card__more-devices">
                          +{extraDeviceCount}
                        </span>
                      ) : null}
                    </dd>
                  </div>

                  <div className="cp-ctrl-card__field">
                    <dt>{t("controllerPanel.fieldType")}</dt>
                    <dd>
                      <span className="cp-ctrl-card__type-val">
                        {row.platform.shortLabel}
                      </span>
                    </dd>
                  </div>

                  <div className="cp-ctrl-card__field">
                    <dt>{t("controllerPanel.fieldIp")}</dt>
                    <dd>
                      <span
                        className={`cp-ctrl-card__ip-val${
                          row.lanIp ? "" : " is-muted"
                        }`}
                      >
                        {row.lanIp ?? "—"}
                      </span>
                    </dd>
                  </div>

                  <div className="cp-ctrl-card__field">
                    <dt>{t("controllerPanel.fieldOffline")}</dt>
                    <dd className="cp-ctrl-card__offline-dd">
                      <span className="cp-ctrl-card__type-val">
                        {row.offlinePolicy.mode === "hold"
                          ? row.offlinePolicy.max_hold_min > 0
                            ? t("controllerPanel.offlineCardHoldTimed", {
                                hours: Math.max(
                                  1,
                                  Math.round(
                                    row.offlinePolicy.max_hold_min / 60,
                                  ),
                                ),
                              })
                            : t("controllerPanel.offlineCardHold")
                          : t("controllerPanel.offlineCardShutdown", {
                              sec: row.offlinePolicy.grace_sec,
                            })}
                      </span>
                      {row.online && (row.offlineBuffer?.queued ?? 0) > 0 ? (
                        <span className="cp-ctrl-card__buffer-chip is-syncing">
                          {t("controllerPanel.offlineBackfilling", {
                            count: row.offlineBuffer?.queued ?? 0,
                          })}
                        </span>
                      ) : !row.online &&
                        row.bound &&
                        row.offlinePolicy.mode === "hold" ? (
                        <span className="cp-ctrl-card__buffer-chip is-holding">
                          {t("controllerPanel.offlineHoldingBadge")}
                        </span>
                      ) : null}
                    </dd>
                  </div>
                </dl>

                <footer className="cp-ctrl-card__actions">
                  <div className="cp-ctrl-card__ports">
                    <button
                      type="button"
                      className="cp-ctrl-card__port"
                      data-opi-plc-btn="wiring"
                      onClick={() => onConfigure(row.device, "hardware")}
                    >
                      <HardwareChipOutline
                        color="currentColor"
                        height="16px"
                        width="16px"
                      />
                      <span>{t("controllerPanel.btnHardware")}</span>
                    </button>
                    <button
                      type="button"
                      className="cp-ctrl-card__port"
                      data-opi-plc-btn="service"
                      onClick={() => onConfigure(row.device, "service")}
                    >
                      <SettingsOutline
                        color="currentColor"
                        height="16px"
                        width="16px"
                      />
                      <span>{t("controllerPanel.btnService")}</span>
                    </button>
                    <button
                      type="button"
                      className="cp-ctrl-card__port"
                      data-opi-plc-btn="qr"
                      onClick={() => setQrRow(row)}
                      title={t("plcWizard.qrLabelsHint")}
                    >
                      <QrCodeOutline
                        color="currentColor"
                        height="16px"
                        width="16px"
                      />
                      <span>{t("controllerPanel.btnQr")}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    className="cp-ctrl-card__shell"
                    data-opi-plc-btn="shell"
                    onClick={() => onConfigure(row.device, "terminal")}
                  >
                    <TerminalOutline
                      color="currentColor"
                      height="16px"
                      width="16px"
                    />
                    <span>{t("controllerPanel.btnShell")}</span>
                  </button>
                </footer>
              </article>
            );
          })}
        </div>
      )}
      <QrLabelModal
        open={qrRow !== null}
        items={qrItems}
        sheetStem={qrRow?.plcId ?? qrRow?.device.name ?? "controller"}
        onClose={() => setQrRow(null)}
      />
    </section>
  );
}
