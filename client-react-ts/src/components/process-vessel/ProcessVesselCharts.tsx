import { useTranslation } from "react-i18next";
import Chart from "../Chart/index";
import {
  processVesselCharts,
  type ProcessVesselConfig,
} from "../../lib/processVesselConfig";
import { PORT_ITEM_BY_KIND, PORT_SENSOR_UNITS } from "../../lib/reactorPorts";
import "../bioreactor/BioreactorControls.css";

export default function ProcessVesselCharts({
  deviceId,
  config,
}: {
  deviceId: string;
  config: ProcessVesselConfig;
}) {
  const { t } = useTranslation();
  const charts = processVesselCharts(config);
  if (!charts.length) return null;
  return (
    <div className="chartBox">
      {charts.map(({ name, kind }) => (
        <Chart
          key={name}
          deviceId={deviceId}
          name={name}
          label={
            kind === "water_level"
              ? t("processVessel.chartLevel")
              : kind === "sludgeBlanket"
                ? t("processVessel.sludgeBlanket")
                : t(PORT_ITEM_BY_KIND[kind].labelKey)
          }
          unit={kind === "water_level" || kind === "sludgeBlanket" ? "%" : PORT_SENSOR_UNITS[kind].unit}
        />
      ))}
    </div>
  );
}
