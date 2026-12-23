import { useTranslation } from "react-i18next";
import {
  AlertCircleOutline,
  CheckmarkCircleOutline,
  CheckmarkOutline,
  CloseCircleOutline,
  GitNetworkOutline,
  InformationCircleOutline,
  NotificationsOutline,
  PeopleOutline,
  WarningOutline,
} from "react-ionicons";
import { useState } from "react";
import type { AccessibleDevice, DeviceCardSnapshot } from "../../lib/devices";
import { isInlineFittingDevice } from "../../lib/pipeFittings";
import type { PlantConnection } from "../../lib/plantGraph";
import type { Plant } from "../../lib/plants";
import {
  deviceCapacityL,
  extractMetricMap,
  DIAGNOSTIC_LEVELS,
  isProcessUnitOnline,
  type PlantControllerRow,
  type PlantDiagnostic,
  type PlantDiagnosticSeverity,
} from "./dashboardMetrics";

/** One icon per level, so the levels differ by shape as well as colour. */
const LEVEL_ICON: Record<PlantDiagnosticSeverity, typeof WarningOutline> = {
  danger: CloseCircleOutline,
  warning: WarningOutline,
  caution: AlertCircleOutline,
  notice: InformationCircleOutline,
};

type PlantInfoProps = {
  plant: Plant;
  devices: AccessibleDevice[];
  snapshots: DeviceCardSnapshot[];
  unitControllers: PlantControllerRow[];
  connections: PlantConnection[];
  diagnostics: PlantDiagnostic[];
  peopleCount: number;
  onOpenShare: () => void;
  onOpenBlueprint: (deviceId?: string) => void;
  onInspectDiagnostic: (diagnostic: PlantDiagnostic) => void;
  /** Acknowledge a server alarm. */
  onAckAlarm: (alarmId: string) => Promise<void>;
  onOpenAlarmSettings: () => void;
};

function formatLiters(liters: number): string {
  if (liters >= 1000) return `${(liters / 1000).toFixed(2)} m³`;
  if (liters >= 100) return `${Math.round(liters)} L`;
  return `${liters.toFixed(1)} L`;
}

export default function PlantInfo({
  plant,
  devices,
  snapshots,
  unitControllers,
  connections,
  diagnostics,
  peopleCount,
  onOpenShare,
  onOpenBlueprint,
  onInspectDiagnostic,
  onAckAlarm,
  onOpenAlarmSettings,
}: PlantInfoProps) {
  const { t } = useTranslation();
  const [ackBusy, setAckBusy] = useState<string | null>(null);
  const snapById = new Map(snapshots.map((s) => [s.id, s]));

  const processUnits = devices.filter((d) => !isInlineFittingDevice(d));
  const inlineUnits = devices.length - processUnits.length;
  const liveCount = processUnits.filter((d) =>
    isProcessUnitOnline(d.id, snapById, unitControllers),
  ).length;

  let totalCapacityL = 0;
  let totalHoldUpL = 0;
  for (const unit of processUnits) {
    const cap = deviceCapacityL(unit);
    if (cap == null) continue;
    totalCapacityL += cap;
    const lvl = extractMetricMap(snapById.get(unit.id)).get("water_level")?.value;
    if (lvl != null) {
      totalHoldUpL += (cap * Math.min(100, Math.max(0, lvl))) / 100;
    }
  }
  const holdupPct =
    totalCapacityL > 0 ? Math.round((totalHoldUpL / totalCapacityL) * 100) : 0;

  // Most serious first; the tile takes the colour of the worst level.
  const levelCounts = DIAGNOSTIC_LEVELS.map((level) => ({
    level,
    count: diagnostics.filter((d) => d.severity === level).length,
  })).filter((c) => c.count > 0);
  const healthClass = levelCounts[0] ? `is-${levelCounts[0].level}` : "is-nominal";

  const settingsButton = (
    <button
      type="button"
      className="cp-diag-settings"
      title={t("alarms.settings")}
      aria-label={t("alarms.settings")}
      onClick={onOpenAlarmSettings}
    >
      <NotificationsOutline color="currentColor" height="13px" width="13px" />
    </button>
  );

  return (
    <section
      className="cp-cmd"
      aria-label={t("controlPanel.plantInfo")}
    >
      <div className="cp-cmd__top">
        <div className="cp-cmd__title-block">
          <p className="cp-info__eyebrow">{t("controlPanel.productionLine")}</p>
          <h2 className="cp-cmd__name">{plant.name}</h2>
        </div>

        <div className="cp-cmd__actions">
          <button
            type="button"
            className="cp-cmd__pill-btn"
            onClick={onOpenShare}
          >
            <PeopleOutline color="currentColor" height="15px" width="15px" />
            <span>
              {t("controlPanel.dashTeam", { count: peopleCount })}
            </span>
          </button>
          <button
            type="button"
            className="cp-cmd__pill-btn cp-cmd__pill-btn--primary"
            onClick={() => onOpenBlueprint()}
          >
            <GitNetworkOutline
              color="currentColor"
              height="15px"
              width="15px"
            />
            <span>{t("controlPanel.dashOpenBlueprint")}</span>
          </button>
        </div>
      </div>

      <div
        className={`cp-kpi-grid${
          diagnostics.length > 0 ? " has-diagnostics" : ""
        }`}
      >
        <div className="cp-kpi">
          <span className="cp-kpi__label">{t("controlPanel.dashKpiUnits")}</span>
          <span className="cp-kpi__value">
            {liveCount}
            <span className="cp-kpi__muted"> / {processUnits.length}</span>
          </span>
          <span className="cp-kpi__sub">
            {inlineUnits > 0
              ? t("controlPanel.dashInlineCount", { count: inlineUnits })
              : t("controlPanel.dashOnlineNow")}
          </span>
        </div>

        <div className="cp-kpi">
          <span className="cp-kpi__label">{t("controlPanel.dashKpiHoldup")}</span>
          <span className="cp-kpi__value">
            {formatLiters(totalHoldUpL)}
            <span className="cp-kpi__muted"> / {formatLiters(totalCapacityL)}</span>
          </span>
          <div className="cp-kpi__bar" aria-hidden>
            <div
              className="cp-kpi__bar-fill"
              style={{ width: `${holdupPct}%` }}
            />
          </div>
        </div>

        <div
          className={`cp-kpi cp-kpi--diag ${healthClass}`}
          role="region"
          aria-label={t("controlPanel.dashKpiHealth")}
        >
          {diagnostics.length === 0 ? (
            <>
              <div className="cp-kpi__head">
                <span className="cp-kpi__label">
                  {t("controlPanel.dashKpiHealth")}
                </span>
                {settingsButton}
              </div>
              <span className="cp-kpi__value cp-kpi__health">
                <CheckmarkCircleOutline
                  color="currentColor"
                  height="18px"
                  width="18px"
                />
                <span>{t("controlPanel.dashNominal")}</span>
              </span>
              <span className="cp-kpi__sub">
                {t("controlPanel.dashWithinBands")}
              </span>
            </>
          ) : (
            <>
              <div className="cp-kpi__head">
                <span className="cp-kpi__label">
                  {t("controlPanel.dashKpiHealth")}
                </span>
                <div className="cp-diag-counts">
                  {levelCounts.map(({ level, count }) => {
                    const Icon = LEVEL_ICON[level];
                    return (
                      <span key={level} className={`cp-diag-count is-${level}`}>
                        <Icon color="currentColor" height="12px" width="12px" />
                        <span>{t(`controlPanel.diagLevel.${level}`)}</span>
                        <span className="cp-diag-count__n">{count}</span>
                      </span>
                    );
                  })}
                  {settingsButton}
                </div>
              </div>
              <div className="cp-diag-list">
                {diagnostics.map((diag) => {
                  const Icon = LEVEL_ICON[diag.severity];
                  const level = t(`controlPanel.diagLevel.${diag.severity}`);
                  const text = t(`controlPanel.alert.${diag.kind}`, {
                    value: diag.valueLabel,
                  });
                  const alarm = diag.alarm;
                  const acked = Boolean(alarm?.ackedAt);
                  return (
                    <div
                      key={diag.id}
                      className={`cp-diag-item is-${diag.severity}${acked ? " is-acked" : ""}`}
                    >
                      <button
                        type="button"
                        className="cp-diag-item__main"
                        title={level}
                        aria-label={`${level}: ${diag.tag} ${text}`}
                        onClick={() => onInspectDiagnostic(diag)}
                      >
                        <span className="cp-diag-item__icon" aria-hidden>
                          <Icon color="currentColor" height="13px" width="13px" />
                        </span>
                        <span className="cp-diag-item__tag">{diag.tag}</span>
                        <span className="cp-diag-item__text">{text}</span>
                      </button>
                      {alarm && acked ? (
                        <span
                          className="cp-diag-item__acked"
                          title={t("alarms.ackedBy", {
                            name: alarm.ackedByName ?? "",
                            time: alarm.ackedAt
                              ? new Date(alarm.ackedAt).toLocaleTimeString([], {
                                  hour: "numeric",
                                  minute: "2-digit",
                                })
                              : "",
                          })}
                        >
                          <CheckmarkOutline color="currentColor" height="11px" width="11px" />
                          <span>{alarm.ackedByName}</span>
                        </span>
                      ) : alarm?.canAck ? (
                        <button
                          type="button"
                          className="cp-diag-item__ack"
                          disabled={ackBusy === alarm.id}
                          title={t("alarms.ackHint")}
                          onClick={() => {
                            setAckBusy(alarm.id);
                            void onAckAlarm(alarm.id).finally(() => setAckBusy(null));
                          }}
                        >
                          {t("alarms.ack")}
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="cp-kpi">
          <span className="cp-kpi__label">{t("controlPanel.dashKpiLines")}</span>
          <span className="cp-kpi__value">{connections.length}</span>
          <span className="cp-kpi__sub">
            {t("controlPanel.dashProcessStreams")}
          </span>
        </div>
      </div>
    </section>
  );
}
