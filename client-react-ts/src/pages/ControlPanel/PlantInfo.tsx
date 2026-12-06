import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircleOutline,
  CheckmarkCircleOutline,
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
  isSnapshotLive,
  type ProcessAlert,
} from "./dashboardMetrics";

export type PlantPeople = {
  memberId: string | null;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  roles: string[];
  isManager: boolean;
};

type PlantInfoProps = {
  plant: Plant;
  devices: AccessibleDevice[];
  snapshots: DeviceCardSnapshot[];
  connections: PlantConnection[];
  alerts: ProcessAlert[];
  peopleCount: number;
  editing: boolean;
  titleFocusKey: number;
  onRename: (name: string) => Promise<void>;
  onOpenShare: () => void;
  onOpenBlueprint: (deviceId?: string) => void;
};

function PlantTitle({
  plant,
  editing,
  focusKey,
  onRename,
}: {
  plant: Plant;
  editing: boolean;
  focusKey: number;
  onRename: (name: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState(plant.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(plant.name);
    setError(null);
  }, [plant.id, plant.name]);

  useEffect(() => {
    if (!editing || focusKey === 0) return;
    const input = inputRef.current;
    input?.focus();
    input?.select();
  }, [editing, focusKey]);

  const commit = async () => {
    const name = draft.trim();
    if (!name) {
      setDraft(plant.name);
      return;
    }
    if (name === plant.name || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onRename(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDraft(plant.name);
    } finally {
      setSaving(false);
    }
  };

  if (!editing) return <h2 className="cp-cmd__name">{plant.name}</h2>;

  return (
    <>
      <input
        ref={inputRef}
        className="cp-cmd__name cp-info__name-input"
        value={draft}
        maxLength={80}
        disabled={saving}
        aria-label={t("controlPanel.renamePlant")}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(plant.name);
            requestAnimationFrame(() => inputRef.current?.blur());
          }
        }}
      />
      {error && <p className="cp-info__error">{error}</p>}
    </>
  );
}

function formatLiters(liters: number): string {
  if (liters >= 1000) return `${(liters / 1000).toFixed(2)} m³`;
  if (liters >= 100) return `${Math.round(liters)} L`;
  return `${liters.toFixed(1)} L`;
}

export default function PlantInfo({
  plant,
  devices,
  snapshots,
  connections,
  alerts,
  peopleCount,
  editing,
  titleFocusKey,
  onRename,
  onOpenShare,
  onOpenBlueprint,
}: PlantInfoProps) {
  const { t } = useTranslation();
  const snapById = new Map(snapshots.map((s) => [s.id, s]));

  const processUnits = devices.filter((d) => !isInlineFittingDevice(d));
  const inlineUnits = devices.length - processUnits.length;
  const liveCount = processUnits.filter((d) =>
    isSnapshotLive(snapById.get(d.id))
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

  return (
    <section
      className={`cp-cmd ${editing ? "is-editing" : ""}`}
      aria-label={t("controlPanel.plantInfo")}
    >
      <div className="cp-cmd__top">
        <div className="cp-cmd__title-block">
          <p className="cp-info__eyebrow">{t("controlPanel.productionLine")}</p>
          <PlantTitle
            plant={plant}
            editing={editing && plant.role === "owner"}
            focusKey={titleFocusKey}
            onRename={onRename}
          />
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

      <div className="cp-kpi-grid">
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
          className={`cp-kpi${alerts.length > 0 ? " is-alert" : " is-nominal"}`}
        >
          <span className="cp-kpi__label">{t("controlPanel.dashKpiHealth")}</span>
          <span className="cp-kpi__value cp-kpi__health">
            {alerts.length > 0 ? (
              <>
                <AlertCircleOutline
                  color="currentColor"
                  height="18px"
                  width="18px"
                />
                <span>{t("controlPanel.dashAlertCount", { count: alerts.length })}</span>
              </>
            ) : (
              <>
                <CheckmarkCircleOutline
                  color="currentColor"
                  height="18px"
                  width="18px"
                />
                <span>{t("controlPanel.dashNominal")}</span>
              </>
            )}
          </span>
          <span className="cp-kpi__sub">
            {alerts.length > 0
              ? t("controlPanel.dashClickAlertHint")
              : t("controlPanel.dashWithinBands")}
          </span>
        </div>

        <div className="cp-kpi">
          <span className="cp-kpi__label">{t("controlPanel.dashKpiLines")}</span>
          <span className="cp-kpi__value">{connections.length}</span>
          <span className="cp-kpi__sub">
            {t("controlPanel.dashProcessStreams")}
          </span>
        </div>
      </div>

      {alerts.length > 0 ? (
        <div className="cp-alerts" role="region" aria-label={t("controlPanel.dashKpiHealth")}>
          {alerts.map((alert) => (
            <button
              key={alert.id}
              type="button"
              className={`cp-alert-chip is-${alert.severity}`}
              onClick={() => onOpenBlueprint(alert.deviceId)}
            >
              <span className="cp-alert-chip__tag">{alert.tag}</span>
              <span>
                {t(`controlPanel.alert.${alert.kind}`, {
                  value: alert.valueLabel,
                })}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
