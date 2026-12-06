import { useTranslation } from "react-i18next";
import Chart from "../Chart/index";
import type { MembraneReactorEquipment } from "../../lib/membraneReactorConfig";
import "../bioreactor/BioreactorControls.css";

type MembraneReactorChartsProps = {
  deviceId: string;
  equipment: MembraneReactorEquipment;
};

export function hasMembraneReactorCharts(
  eq: MembraneReactorEquipment
): boolean {
  return (
    eq.sensor_tmp ||
    eq.sensor_uv_irradiance ||
    eq.sensor_turbidity ||
    eq.sensor_temperature ||
    eq.sensor_ph
  );
}

export default function MembraneReactorCharts({
  deviceId,
  equipment: eq,
}: MembraneReactorChartsProps) {
  const { t } = useTranslation();
  if (!hasMembraneReactorCharts(eq)) return null;

  return (
    <div className="chartBox">
      {eq.sensor_tmp ? (
        <Chart
          deviceId={deviceId}
          name="tmp"
          label={t("pmr.chartTmp")}
          unit="kPa"
        />
      ) : null}
      {eq.sensor_uv_irradiance ? (
        <Chart
          deviceId={deviceId}
          name="uvIrradiance"
          label={t("pmr.chartUv")}
          unit="mW/cm²"
        />
      ) : null}
      {eq.sensor_turbidity ? (
        <Chart
          deviceId={deviceId}
          name="turbidity"
          label={t("pmr.chartTurbidity")}
          unit="NTU"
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
      {eq.sensor_ph ? (
        <Chart
          deviceId={deviceId}
          name="ph"
          label={t("process.ph")}
          unit="pH"
        />
      ) : null}
    </div>
  );
}
