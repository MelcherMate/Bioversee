import { useTranslation } from "react-i18next";
import Chart from "../Chart/index";
import type { BioreactorEquipment } from "../../lib/bioreactorGeometry";
import "./BioreactorControls.css";

type BioreactorChartsProps = {
  deviceId: string;
  equipment: BioreactorEquipment;
  /** Jacket temperature target — same °C the control loop tracks. */
  tempSetpoint?: number | null;
  /** Dose pH target — same value the acid/base loop tracks. */
  phSetpoint?: number | null;
};

export function hasBioreactorCharts(eq: BioreactorEquipment): boolean {
  return eq.sensor_temperature || eq.sensor_ph || eq.sensor_pressure;
}

export default function BioreactorCharts({
  deviceId,
  equipment: eq,
  tempSetpoint = null,
  phSetpoint = null,
}: BioreactorChartsProps) {
  const { t } = useTranslation();
  if (!hasBioreactorCharts(eq)) return null;

  return (
    <div className="chartBox">
      {eq.sensor_temperature ? (
        <Chart
          deviceId={deviceId}
          name="temperature"
          label={t("process.temperature")}
          unit="°C"
          setpoint={eq.thermal_jacket ? tempSetpoint : null}
          setpointLabel={t("process.tempSetpoint")}
        />
      ) : null}
      {eq.sensor_ph ? (
        <Chart
          deviceId={deviceId}
          name="ph"
          label={t("process.ph")}
          unit="pH"
          setpoint={eq.dosing ? phSetpoint : null}
          setpointLabel={t("process.phSetpoint")}
        />
      ) : null}
      {eq.sensor_pressure ? (
        <Chart
          deviceId={deviceId}
          name="pressure"
          label={t("process.pressure")}
          unit="psi"
        />
      ) : null}
    </div>
  );
}
