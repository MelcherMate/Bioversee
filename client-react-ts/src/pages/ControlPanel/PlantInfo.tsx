import { useTranslation } from "react-i18next";
import {
  AlertCircleOutline,
  CheckmarkCircleOutline,
  CheckmarkOutline,
  CloseCircleOutline,
  GitNetworkOutline,
  InformationCircleOutline,
  PeopleOutline,
  SettingsOutline,
  WarningOutline,
} from "react-ionicons";
import { useState } from "react";
import type { AccessibleDevice, DeviceCardSnapshot } from "../../lib/devices";
import { isInlineFittingDevice } from "../../lib/pipeFittings";
import { PIPE_STANDARDS } from "../../lib/pipeStandards";
import type { PlantConnection } from "../../lib/plantGraph";
import type { Plant } from "../../lib/plants";
import { PLANT_SCALE_TIERS } from "../../lib/plantSettings";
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
  onOpenSettings?: () => void;
  onOpenBlueprint: (deviceId?: string) => void;
  onInspectDiagnostic: (diagnostic: PlantDiagnostic) => void;
  /** Acknowledge a server alarm. */
  onAckAlarm: (alarmId: string) => Promise<void>;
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
  onOpenSettings,
  onOpenBlueprint,
  onInspectDiagnostic,
  onAckAlarm,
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

  return (
    <section
      className="cp-cmd"
      aria-label={t("controlPanel.plantInfo")}
    >
      <div className="cp-cmd__top">
        <div className="cp-cmd__title-block">
          <p className="cp-info__eyebrow">{t("controlPanel.productionLine")}</p>
          <div className="cp-cmd__title-row">
            <h2 className="cp-cmd__name">{plant.name}</h2>
            <div className="cp-cmd__specs" aria-label={t("controlPanel.plantSettings")}>
              <span className="cp-cmd__spec-pill cp-cmd__spec-pill--accent">
                {t(PLANT_SCALE_TIERS[plant.settings.scale].shortLabelKey)} ·{" "}
                {PLANT_SCALE_TIERS[plant.settings.scale].rangeLabel}
              </span>
              <span className="cp-cmd__spec-pill">
                {PIPE_STANDARDS[plant.settings.pipingStandard].label}
              </span>
              <span className="cp-cmd__spec-pill">
                {plant.settings.volumeUnit === "m3" ? "m³" : "L"}
              </span>
              {plant.settings.areaCode ? (
                <span className="cp-cmd__spec-pill cp-cmd__spec-pill--mono">
                  {t("plantSetup.areaBadge", { area: plant.settings.areaCode })}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="cp-cmd__actions">
          {onOpenSettings ? (
            <button
              type="button"
              className="cp-cmd__pill-btn"
              onClick={onOpenSettings}
              data-tour="plant-settings"
            >
              <SettingsOutline color="currentColor" height="15px" width="15px" />
              <span>{t("controlPanel.plantSettings")}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="cp-cmd__pill-btn"
            onClick={onOpenShare}
            data-tour="share-team"
          >
            <PeopleOutline color="currentColor" height="15px" width="15px" />
            <span>
              {t("controlPanel.dashTeam", { count: peopleCount })}
            </span>
          </button>
          <button
            type="button"
            className="cp-cmd__pill-btn cp-cmd__pill-btn--primary"
            data-tour="open-blueprint"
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
        data-tour="kpi-strip"
      >
        <div className="cp-kpi" data-opi="kpi-units">
          <div className="cp-kpi__head">
            <span className="cp-kpi__label">
              {t("controlPanel.dashKpiUnits")}
            </span>
          </div>
          <div className="cp-kpi__value">
            <span className="cp-kpi__primary">{liveCount}</span>
            <span className="cp-kpi__denom">
              <span className="cp-kpi__sep" aria-hidden>
                /
              </span>
              <span className="cp-kpi__muted">{processUnits.length}</span>
            </span>
          </div>
          <div className="cp-kpi__foot">
            <span className="cp-kpi__sub">
              {inlineUnits > 0
                ? t("controlPanel.dashInlineCount", { count: inlineUnits })
                : t("controlPanel.dashOnlineNow")}
            </span>
          </div>
        </div>

        <div className="cp-kpi" data-opi="kpi-holdup">
          <div className="cp-kpi__head">
            <span className="cp-kpi__label">
              {t("controlPanel.dashKpiHoldup")}
            </span>
          </div>
          <div className="cp-kpi__value">
            <span className="cp-kpi__primary">
              {formatLiters(totalHoldUpL)}
            </span>
            <span className="cp-kpi__denom">
              <span className="cp-kpi__sep" aria-hidden>
                /
              </span>
              <span className="cp-kpi__muted">
                {formatLiters(totalCapacityL)}
              </span>
            </span>
          </div>
          <div className="cp-kpi__foot cp-kpi__foot--bar">
            <div className="cp-kpi__bar" aria-hidden>
              <div
                className="cp-kpi__bar-fill"
                style={{ width: `${holdupPct}%` }}
              />
            </div>
            <span className="cp-kpi__pct">{holdupPct}%</span>
          </div>
        </div>

        <div
          className={`cp-kpi cp-kpi--diag ${healthClass}`}
          data-opi="kpi-diagnostics"
          role="region"
          aria-label={t("controlPanel.dashKpiHealth")}
        >
          {diagnostics.length === 0 ? (
            <>
              <div className="cp-kpi__head">
                <span className="cp-kpi__label">
                  {t("controlPanel.dashKpiHealth")}
                </span>
              </div>
              <div
                className="cp-kpi__value cp-kpi__health"
                title={t("controlPanel.dashNominal")}
              >
                <span className="cp-kpi__health-icon" aria-hidden>
                  <CheckmarkCircleOutline
                    color="currentColor"
                    height="19px"
                    width="19px"
                  />
                </span>
                <span className="cp-kpi__health-text">
                  {t("controlPanel.dashNominal")}
                </span>
              </div>
              <div className="cp-kpi__foot">
                <span className="cp-kpi__sub">
                  {t("controlPanel.dashWithinBands")}
                </span>
              </div>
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
                        <span className="cp-diag-count__icon" aria-hidden>
                          <Icon color="currentColor" height="12px" width="12px" />
                        </span>
                        <span>{t(`controlPanel.diagLevel.${level}`)}</span>
                        <span className="cp-diag-count__n">{count}</span>
                      </span>
                    );
                  })}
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

        <div className="cp-kpi" data-opi="kpi-lines">
          <div className="cp-kpi__head">
            <span className="cp-kpi__label">
              {t("controlPanel.dashKpiLines")}
            </span>
          </div>
          <div className="cp-kpi__value">
            <span>{connections.length}</span>
          </div>
          <div className="cp-kpi__foot">
            <span className="cp-kpi__sub">
              {t("controlPanel.dashProcessStreams")}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
