import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowForwardOutline, SettingsOutline } from "react-ionicons";
import {
  ALARM_RULES,
  type AlarmRule,
} from "../../../../supabase/functions/_shared/alarmRules.ts";
import type { AccessibleDevice, DeviceCardSnapshot } from "../../lib/devices";
import { DEVICE_TYPE_META } from "../../lib/deviceIcons";
import { subscribeOpiNavigation } from "../../lib/opiNavigation";
import {
  fittingDisplayNameKey,
  isInlineFittingDevice,
  isInlineSensorDevice,
  parsePipeFittingConfig,
} from "../../lib/pipeFittings";
import { parsePlantTag } from "../../lib/plantTags";
import {
  deviceDisplayTag,
  devicePipeSpecLabel,
  evaluateUnitAlerts,
  extractMetricMap,
  formatSnapshotAge,
  isSnapshotLive,
} from "./dashboardMetrics";

type SortKey = "tag" | "status" | "level" | "temp" | "tmp";

type ScadaMatrixProps = {
  devices: AccessibleDevice[];
  snapshots: DeviceCardSnapshot[];
  alarmRules?: readonly AlarmRule[];
  onInspect: (deviceId: string) => void;
  onSettings: (device: AccessibleDevice) => void;
};

export default function ScadaMatrix({
  devices,
  snapshots,
  alarmRules = ALARM_RULES,
  onInspect,
  onSettings,
}: ScadaMatrixProps) {
  const { t } = useTranslation();
  const [includeInline, setIncludeInline] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("tag");
  const [sortAsc, setSortAsc] = useState(true);

  useEffect(() => {
    return subscribeOpiNavigation((nav) => {
      if (nav.destination === "dashboard_process" && nav.device_id) {
        const target = devices.find((d) => d.id === nav.device_id);
        if (target && isInlineFittingDevice(target)) {
          setIncludeInline(true);
        }
      }
    });
  }, [devices]);

  const snapById = useMemo(
    () => new Map(snapshots.map((s) => [s.id, s])),
    [snapshots]
  );

  const rows = useMemo(() => {
    const filtered = includeInline
      ? devices
      : devices.filter((d) => !isInlineFittingDevice(d));
    const sorted = [...filtered].sort((a, b) => {
      const sa = snapById.get(a.id);
      const sb = snapById.get(b.id);
      const ma = extractMetricMap(sa);
      const mb = extractMetricMap(sb);
      let cmp = 0;
      if (sortBy === "tag") {
        cmp = deviceDisplayTag(a).localeCompare(deviceDisplayTag(b));
      } else if (sortBy === "status") {
        cmp = Number(isSnapshotLive(sb)) - Number(isSnapshotLive(sa));
      } else if (sortBy === "level") {
        cmp =
          (ma.get("water_level")?.value ?? -1) -
          (mb.get("water_level")?.value ?? -1);
      } else if (sortBy === "temp") {
        cmp =
          (ma.get("temperature")?.value ?? -999) -
          (mb.get("temperature")?.value ?? -999);
      } else if (sortBy === "tmp") {
        cmp = (ma.get("tmp")?.value ?? -1) - (mb.get("tmp")?.value ?? -1);
      }
      return sortAsc ? cmp : -cmp;
    });
    return sorted;
  }, [devices, includeInline, snapById, sortBy, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortAsc((v) => !v);
    } else {
      setSortBy(key);
      setSortAsc(key === "tag");
    }
  };

  return (
    <div className="cp-scada" data-opi="scada-table">
      <div className="cp-scada__toolbar">
        <label className="cp-scada__toggle" data-opi="scada-show-inline">
          <input
            type="checkbox"
            checked={includeInline}
            onChange={(e) => setIncludeInline(e.target.checked)}
          />
          <span>{t("controlPanel.dashShowInline")}</span>
        </label>
        <span className="cp-scada__count">
          {rows.length} {t("controlPanel.statDevices").toLowerCase()}
        </span>
      </div>

      <div className="cp-scada__wrap">
        <table className="cp-scada__table">
          <thead>
            <tr>
              <th>
                <button
                  type="button"
                  className="cp-scada__sort"
                  onClick={() => toggleSort("tag")}
                >
                  Tag {sortBy === "tag" ? (sortAsc ? "▲" : "▼") : ""}
                </button>
              </th>
              <th>{t("controlPanel.dashColService")}</th>
              <th>{t("pipingSpec.title")}</th>
              <th>
                <button
                  type="button"
                  className="cp-scada__sort"
                  onClick={() => toggleSort("status")}
                >
                  {t("controlPanel.dashColStatus")}{" "}
                  {sortBy === "status" ? (sortAsc ? "▲" : "▼") : ""}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="cp-scada__sort"
                  onClick={() => toggleSort("level")}
                >
                  {t("process.level")}{" "}
                  {sortBy === "level" ? (sortAsc ? "▲" : "▼") : ""}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="cp-scada__sort"
                  onClick={() => toggleSort("temp")}
                >
                  Temp {sortBy === "temp" ? (sortAsc ? "▲" : "▼") : ""}
                </button>
              </th>
              <th>pH</th>
              <th>
                <button
                  type="button"
                  className="cp-scada__sort"
                  onClick={() => toggleSort("tmp")}
                >
                  TMP / Press {sortBy === "tmp" ? (sortAsc ? "▲" : "▼") : ""}
                </button>
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((dev) => {
              const inline = isInlineFittingDevice(dev);
              const inlineSensor = isInlineSensorDevice(dev);
              const snap = snapById.get(dev.id);
              const metrics = extractMetricMap(snap);
              const tag = parsePlantTag(dev.config);
              const live = isSnapshotLive(snap);
              const alerts = evaluateUnitAlerts(dev, snap, alarmRules);
              const meta = DEVICE_TYPE_META[dev.type];
              const typeLabel = inline
                ? t(fittingDisplayNameKey(parsePipeFittingConfig(dev.config, dev)))
                : meta
                  ? t(meta.labelKey)
                  : dev.type;
              const pipeSpec = inline
                ? (() => {
                    const cfg = parsePipeFittingConfig(dev.config, dev);
                    return cfg.kind === "reducer"
                      ? devicePipeSpecLabel(dev)
                      : "—";
                  })()
                : devicePipeSpecLabel(dev);

              const lvl = metrics.get("water_level")?.value;
              const temp = metrics.get("temperature")?.value;
              const ph = metrics.get("ph")?.value;
              const tmp = metrics.get("tmp")?.value;
              const press = metrics.get("pressure")?.value;

              return (
                <tr
                  key={dev.id}
                  data-scada-device={dev.id}
                  className={alerts.length > 0 ? "is-alert" : ""}
                >
                  <td>
                    <span className="cp-card__tag">{tag?.full || dev.name}</span>
                  </td>
                  <td>
                    <div className="cp-scada__service">
                      <span className="cp-scada__service-main">
                        {tag?.service || dev.name}
                      </span>
                      <span className="cp-scada__service-sub">{typeLabel}</span>
                    </div>
                  </td>
                  <td className="cp-scada__mono">{pipeSpec || "—"}</td>
                  <td>
                    {inline && !inlineSensor ? (
                      <span className="cp-scada__badge is-inline">Inline</span>
                    ) : (
                      <span
                        className={`cp-scada__badge ${live ? "is-live" : "is-idle"}`}
                      >
                        {live ? "LIVE" : formatSnapshotAge(snap)}
                      </span>
                    )}
                  </td>
                  <td className="cp-scada__num">
                    {lvl != null ? `${Math.round(lvl)}%` : "—"}
                  </td>
                  <td className="cp-scada__num">
                    {temp != null ? `${temp.toFixed(1)}°C` : "—"}
                  </td>
                  <td className="cp-scada__num">
                    {ph != null ? ph.toFixed(2) : "—"}
                  </td>
                  <td className="cp-scada__num">
                    {tmp != null
                      ? `${tmp.toFixed(1)} kPa`
                      : press != null
                        ? press.toFixed(1)
                        : "—"}
                  </td>
                  <td className="cp-scada__actions">
                    <button
                      type="button"
                      className="cp-scada__btn"
                      title={t("controlPanel.dashInspectBlueprint")}
                      onClick={() => onInspect(dev.id)}
                    >
                      <ArrowForwardOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                    </button>
                    <button
                      type="button"
                      className="cp-scada__btn"
                      title={t("deviceSettings.aria")}
                      onClick={() => onSettings(dev)}
                    >
                      <SettingsOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
