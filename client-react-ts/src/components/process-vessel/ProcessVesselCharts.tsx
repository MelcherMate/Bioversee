import { useTranslation } from "react-i18next";
import Chart from "../Chart/index";
import {
  hasProcessVesselCharts,
  type ProcessVesselConfig,
} from "../../lib/processVesselConfig";
import "../bioreactor/BioreactorControls.css";

export default function ProcessVesselCharts({
  deviceId,
  config,
}: {
  deviceId: string;
  config: ProcessVesselConfig;
}) {
  const { t } = useTranslation();
  if (!hasProcessVesselCharts(config)) return null;

  if (config.kind === "storage_tank") {
    const eq = config.storage_equipment;
    return (
      <div className="chartBox">
        {eq.sensor_level ? (
          <Chart
            deviceId={deviceId}
            name="water_level"
            label={t("processVessel.chartLevel")}
            unit="%"
          />
        ) : null}
        {eq.sensor_temperature ? (
          <Chart
            deviceId={deviceId}
            name="temperature"
            label={t("process.temperature")}
            unit="°C"
          />
        ) : null}
      </div>
    );
  }

  const ceq = config.clarifier_equipment;
  return (
    <div className="chartBox">
      {ceq.sensor_turbidity ? (
        <Chart
          deviceId={deviceId}
          name="turbidity"
          label={t("pmr.chartTurbidity")}
          unit="NTU"
        />
      ) : null}
      {ceq.sensor_sludge_blanket ? (
        <Chart
          deviceId={deviceId}
          name="sludgeBlanket"
          label={t("processVessel.sludgeBlanket")}
          unit="%"
        />
      ) : null}
    </div>
  );
}
