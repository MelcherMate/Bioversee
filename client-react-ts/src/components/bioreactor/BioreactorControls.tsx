import { useTranslation } from "react-i18next";
import ControlClock from "../ControlClock";
import Knob from "../Knob";
import Switch from "../Switch";
import { WaterLevelMeter } from "../Canvas/WaterLevelMeter";
import "../pressure-vessel/WaterLevelPanel.css";
import type { BioreactorController } from "./useBioreactorController";
import "./BioreactorControls.css";

type BioreactorControlsProps = {
  controller: BioreactorController;
  showClock?: boolean;
};

export default function BioreactorControls({
  controller,
  showClock = true,
}: BioreactorControlsProps) {
  const { t } = useTranslation();
  const { device, user, readOnly, equipment: eq, pumps, rotor, aerator, level } =
    controller;
  const showPumps = eq.thermal_jacket || eq.dosing;
  const showMotion = eq.stirrer || eq.aerator;

  return (
    <div className="controlPanel">
      {showClock ? <ControlClock /> : null}
      {showPumps ? (
        <section className="controlPanel__section controlPanel__section--pumps">
          <div className="br-pumps">
            <h4 className="br-pumps__title">{t("process.pumps")}</h4>
            {/* Switches first, setpoints below: with both pumps the two
                switches share a row and each setpoint sits under its pump. */}
            <div className="br-pumps__grid">
              {eq.thermal_jacket ? (
                <Switch
                  deviceId={device.id}
                  name="switchJacketPump"
                  setVal={pumps.setJacket}
                  val={pumps.jacket}
                  label={t("process.jacket")}
                  user={user}
                  disabled={pumps.jacketDisabled}
                  title={
                    pumps.jacketDisabled && !readOnly
                      ? t("process.needsJacketUtility")
                      : undefined
                  }
                />
              ) : null}
              {eq.dosing ? (
                <Switch
                  deviceId={device.id}
                  name="switchDoseControl"
                  setVal={pumps.setDose}
                  val={pumps.dose}
                  label={t("process.dose")}
                  user={user}
                  disabled={pumps.doseDisabled}
                  title={
                    pumps.doseDisabled && !readOnly
                      ? t("process.needsDoseUtility")
                      : undefined
                  }
                />
              ) : null}
              {eq.thermal_jacket ? (
                <div className="br-mixing__card">
                  <Knob
                    deviceId={device.id}
                    name="temperature_setpoint"
                    setVal={pumps.setTempSetpoint}
                    val={pumps.tempSetpoint}
                    label={t("process.tempSetpoint")}
                    user={user}
                    min={15}
                    max={50}
                    unit="°C"
                    decimals={1}
                    disabled={readOnly || pumps.jacketDisabled}
                  />
                </div>
              ) : null}
              {eq.dosing ? (
                <div className="br-mixing__card">
                  <Knob
                    deviceId={device.id}
                    name="ph_setpoint"
                    setVal={pumps.setPhSetpoint}
                    val={pumps.phSetpoint}
                    label={t("process.phSetpoint")}
                    user={user}
                    min={4}
                    max={10}
                    unit="pH"
                    decimals={2}
                    disabled={readOnly || pumps.doseDisabled}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
      {showMotion ? (
        <section className="controlPanel__section controlPanel__section--mixing">
          <div className="br-mixing">
            <h4 className="br-mixing__title">{t("process.motion")}</h4>
            <div className="br-mixing__grid">
              {eq.stirrer ? (
                <div className="br-mixing__card">
                  <Knob
                    deviceId={device.id}
                    name="rotor"
                    setVal={rotor.set}
                    val={rotor.value}
                    label={t("process.rotor")}
                    user={user}
                    min={0}
                    max={300}
                    unit="rpm"
                    disabled={rotor.disabled}
                  />
                </div>
              ) : null}
              {eq.aerator ? (
                <div className="br-mixing__card">
                  <Knob
                    deviceId={device.id}
                    name="aerator"
                    setVal={aerator.set}
                    val={aerator.value}
                    label={t("process.aerator")}
                    user={user}
                    unit="%"
                    step={10}
                    disabled={aerator.disabled}
                    title={
                      aerator.needsAirSupply && !readOnly
                        ? t("process.needsAirCompressor")
                        : undefined
                    }
                  />
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
      <section
        className="controlPanel__section controlPanel__section--level"
        data-opi-control="water_level"
      >
        <WaterLevelMeter {...level} />
      </section>
    </div>
  );
}
