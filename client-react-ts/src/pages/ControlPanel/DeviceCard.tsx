import { useTranslation } from "react-i18next";
import { ArrowForwardOutline, SettingsOutline } from "react-ionicons";
import { parseBioreactorConfig } from "../../lib/bioreactorGeometry";
import { DEVICE_TYPE_META } from "../../lib/deviceIcons";
import type { AccessibleDevice, DeviceCardSnapshot, DeviceType } from "../../lib/devices";
import {
  MEMBRANE_ARCHITECTURE_PRESETS,
  parseMembraneReactorConfig,
} from "../../lib/membraneReactorConfig";
import { parsePlantTag } from "../../lib/plantTags";
import MembraneLibraryPreview from "../../components/membrane-bioreactor/MembraneLibraryPreview";
import BioreactorLibraryPreview from "../../components/VesselShapeSkeleton/BioreactorLibraryPreview";
import DeviceTypeGlyph from "./DeviceTypeGlyph";
import {
  deviceCapacityL,
  devicePipeSpecLabel,
  evaluateUnitAlerts,
  extractMetricMap,
  formatSnapshotAge,
  isSnapshotLive,
} from "./dashboardMetrics";

type DeviceCardProps = {
  device: AccessibleDevice;
  snapshot?: DeviceCardSnapshot;
  onInspect: (deviceId: string) => void;
  onSettings: (device: AccessibleDevice) => void;
};

const DISPLAY_CHANNELS: {
  key: string;
  labelKey: string;
  fallbackLabel: string;
  format: (v: number) => string;
}[] = [
  { key: "temperature", labelKey: "process.temperature", fallbackLabel: "Temp", format: (v) => `${v.toFixed(1)}°C` },
  { key: "ph", labelKey: "process.ph", fallbackLabel: "pH", format: (v) => v.toFixed(2) },
  { key: "tmp", labelKey: "pmr.chartTmp", fallbackLabel: "TMP", format: (v) => `${v.toFixed(1)} kPa` },
  { key: "uvIrradiance", labelKey: "pmr.uvIntensity", fallbackLabel: "UV", format: (v) => `${v.toFixed(1)} mW/cm²` },
  { key: "turbidity", labelKey: "pmr.chartTurbidity", fallbackLabel: "Turbidity", format: (v) => `${Math.round(v)} NTU` },
  { key: "pressure", labelKey: "process.pressure", fallbackLabel: "Press", format: (v) => `${v.toFixed(1)}` },
];

export default function DeviceCard({
  device,
  snapshot,
  onInspect,
  onSettings,
}: DeviceCardProps) {
  const { t } = useTranslation();
  const type = device.type as DeviceType;
  const meta = DEVICE_TYPE_META[type];
  const online = isSnapshotLive(snapshot);
  const ageLabel = formatSnapshotAge(snapshot);
  const tag = parsePlantTag(device.config);
  const metrics = extractMetricMap(snapshot);
  const alerts = evaluateUnitAlerts(device, snapshot);
  const alertChannels = new Set<string>(
    alerts.map((a) =>
      a.kind === "tmp_high"
        ? "tmp"
        : a.kind === "temp_band"
          ? "temperature"
          : a.kind === "ph_band"
            ? "ph"
            : a.kind === "turbidity_high"
              ? "turbidity"
              : "water_level"
    )
  );

  const capacityL = deviceCapacityL(device);
  const levelVal = metrics.get("water_level")?.value ?? null;
  const levelPct =
    levelVal != null ? Math.min(100, Math.max(0, levelVal)) : null;
  const currentL =
    capacityL != null && levelPct != null ? (capacityL * levelPct) / 100 : null;

  const bioCfg =
    type === "bioreactor" ? parseBioreactorConfig(device.config) : null;
  const pmrCfg =
    type === "membrane_bioreactor"
      ? parseMembraneReactorConfig(device.config)
      : null;

  const pipeSpec = devicePipeSpecLabel(device);
  const subtitle = pmrCfg
    ? t(MEMBRANE_ARCHITECTURE_PRESETS[pmrCfg.architecture].labelKey)
    : meta
      ? t(meta.labelKey)
      : type;

  const visibleMetrics = DISPLAY_CHANNELS.filter((ch) => metrics.has(ch.key)).slice(
    0,
    4
  );

  return (
    <article className={`cp-card${alerts.length > 0 ? " is-alert" : ""}`}>
      <div className="cp-card__head">
        <span className="cp-card__preview" aria-hidden>
          {pmrCfg ? (
            <MembraneLibraryPreview
              architecture={pmrCfg.architecture}
              height={38}
            />
          ) : bioCfg ? (
            <BioreactorLibraryPreview shape={bioCfg.vessel_shape} height={38} />
          ) : (
            <DeviceTypeGlyph type={type} size={26} />
          )}
        </span>

        <div className="cp-card__titles">
          <div className="cp-card__name-row">
            {tag ? <span className="cp-card__tag">{tag.full}</span> : null}
            <span className="cp-card__name">
              {tag?.service || device.name}
            </span>
          </div>
          <span className="cp-card__type">{subtitle}</span>
        </div>

        <div className="cp-card__status">
          <span
            className={`cp-card__pulse ${online ? "is-live" : "is-idle"}`}
            title={online ? t("controlPanel.live") : t("controlPanel.idle")}
          />
          <span className="cp-card__age">{online ? "LIVE" : ageLabel}</span>
        </div>
      </div>

      {pipeSpec ? (
        <div className="cp-card__specs">
          <span className="cp-card__spec-chip">{pipeSpec}</span>
          {capacityL != null ? (
            <span className="cp-card__spec-chip">
              {capacityL >= 1000
                ? `${(capacityL / 1000).toFixed(2)} m³`
                : `${capacityL} L`}
            </span>
          ) : null}
        </div>
      ) : null}

      {capacityL != null ? (
        <div className="cp-card__level">
          <div className="cp-card__level-head">
            <span>{t("process.level")}</span>
            <span className="cp-card__level-val">
              {levelPct != null && currentL != null
                ? `${Math.round(levelPct)}% · ${currentL.toFixed(1)} L`
                : "—"}
            </span>
          </div>
          <div className="cp-card__level-bar">
            <div
              className={`cp-card__level-fill${alertChannels.has("water_level") ? " is-warn" : ""}`}
              style={{ width: `${levelPct ?? 0}%` }}
            />
          </div>
        </div>
      ) : null}

      <div className="cp-card__metrics">
        {visibleMetrics.length === 0 ? (
          <span className="cp-card__empty-metric">
            {t("controlPanel.noMetrics")}
          </span>
        ) : (
          visibleMetrics.map((ch) => {
            const val = metrics.get(ch.key)!.value;
            const warn = alertChannels.has(ch.key);
            return (
              <div
                key={ch.key}
                className={`cp-card__metric${warn ? " is-warn" : ""}`}
              >
                <span className="cp-card__metric-label">
                  {ch.fallbackLabel}
                </span>
                <span className="cp-card__metric-value">{ch.format(val)}</span>
              </div>
            );
          })
        )}
      </div>

      <div className="cp-card__foot">
        <button
          type="button"
          className="cp-card__inspect"
          onClick={() => onInspect(device.id)}
        >
          <span>{t("controlPanel.dashInspectBlueprint")}</span>
          <ArrowForwardOutline color="currentColor" height="14px" width="14px" />
        </button>
        <button
          type="button"
          className="cp-card__gear"
          aria-label={t("deviceSettings.aria")}
          title={t("deviceSettings.aria")}
          onClick={() => onSettings(device)}
        >
          <SettingsOutline color="currentColor" height="15px" width="15px" />
        </button>
      </div>
    </article>
  );
}
