import { useTranslation } from "react-i18next";
import {
  AlertCircleOutline,
  CheckmarkCircleOutline,
  CloseCircleOutline,
  GitNetworkOutline,
  PeopleOutline,
} from "react-ionicons";
import type { AccessibleDevice, DeviceCardSnapshot } from "../../lib/devices";
import { isInlineFittingDevice } from "../../lib/pipeFittings";
import type { PlantConnection } from "../../lib/plantGraph";
import type { Plant } from "../../lib/plants";
import {
  deviceCapacityL,
  extractMetricMap,
  isProcessUnitOnline,
  type PlantControllerRow,
  type PlantDiagnostic,
} from "./dashboardMetrics";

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
}: PlantInfoProps) {
  const { t } = useTranslation();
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

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = diagnostics.length - errorCount;
  const healthClass =
    errorCount > 0
      ? "is-error"
      : warningCount > 0
        ? "is-warn"
        : "is-nominal";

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
              <span className="cp-kpi__label">
                {t("controlPanel.dashKpiHealth")}
              </span>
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
                  {errorCount > 0 ? (
                    <span className="cp-diag-count is-error">
                      <CloseCircleOutline
                        color="currentColor"
                        height="12px"
                        width="12px"
                      />
                      <span>
                        {t("controlPanel.dashErrorCount", {
                          count: errorCount,
                        })}
                      </span>
                    </span>
                  ) : null}
                  {warningCount > 0 ? (
                    <span className="cp-diag-count is-warning">
                      <AlertCircleOutline
                        color="currentColor"
                        height="12px"
                        width="12px"
                      />
                      <span>
                        {t("controlPanel.dashWarningCount", {
                          count: warningCount,
                        })}
                      </span>
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="cp-diag-list">
                {diagnostics.map((diag) => (
                  <button
                    key={diag.id}
                    type="button"
                    className={`cp-diag-item is-${diag.severity}`}
                    onClick={() => onInspectDiagnostic(diag)}
                  >
                    <span className="cp-diag-item__dot" aria-hidden />
                    <span className="cp-diag-item__tag">{diag.tag}</span>
                    <span className="cp-diag-item__text">
                      {t(`controlPanel.alert.${diag.kind}`, {
                        value: diag.valueLabel,
                      })}
                    </span>
                  </button>
                ))}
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
