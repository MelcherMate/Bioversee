import { useTranslation } from "react-i18next";
import ControlClock from "../ControlClock";
import Knob from "../Knob";
import Switch from "../Switch";
import { WaterLevelMeter } from "../Canvas/WaterLevelMeter";
import "../bioreactor/BioreactorControls.css";
import "../pressure-vessel/WaterLevelPanel.css";
import type { MembraneReactorController } from "./useMembraneReactorController";

type MembraneReactorControlsProps = {
  controller: MembraneReactorController;
  showClock?: boolean;
};

export default function MembraneReactorControls({
  controller,
  showClock = true,
}: MembraneReactorControlsProps) {
  const { t } = useTranslation();
  const {
    device,
    user,
    readOnly,
    config,
    hasInternalMembrane,
    uv,
    permeate,
    aerator,
    rotor,
    level,
  } = controller;
  const eq = config.equipment;

  return (
    <div className="controlPanel">
      {showClock ? <ControlClock /> : null}

      {eq.uv_lamp && config.uv_placement !== "none" ? (
        <section className="controlPanel__section controlPanel__section--pumps">
          <div className="br-pumps">
            <h4 className="br-pumps__title">{t("pmr.uvSection")}</h4>
            <div className="br-pumps__grid">
              <Switch
                deviceId={device.id}
                name="uvLamp"
                setVal={uv.setOn}
                val={uv.on}
                label={t("pmr.uvLamp")}
                user={user}
                disabled={readOnly}
              />
              <div className="br-mixing__card">
                <Knob
                  deviceId={device.id}
                  name="uvIntensity"
                  setVal={uv.setIntensity}
                  val={uv.intensity}
                  label={t("pmr.uvIntensity")}
                  user={user}
                  min={0}
                  max={100}
                  unit="%"
                  disabled={readOnly}
                />
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {hasInternalMembrane && (eq.permeate_pump || eq.backwash_valve) ? (
        <section className="controlPanel__section controlPanel__section--pumps">
          <div className="br-pumps">
            <h4 className="br-pumps__title">{t("pmr.filtrationSection")}</h4>
            <div className="br-pumps__grid">
              {eq.permeate_pump ? (
                <Switch
                  deviceId={device.id}
                  name="permeatePump"
                  setVal={permeate.setOn}
                  val={permeate.on}
                  label={t("pmr.permeatePump")}
                  user={user}
                  disabled={readOnly}
                />
              ) : null}
              {eq.backwash_valve ? (
                <Switch
                  deviceId={device.id}
                  name="backwashValve"
                  setVal={permeate.setBackwash}
                  val={permeate.backwash}
                  label={t("pmr.backwash")}
                  user={user}
                  disabled={readOnly}
                />
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {eq.aerator || eq.stirrer ? (
        <section className="controlPanel__section controlPanel__section--mixing">
          <div className="br-mixing">
            <h4 className="br-mixing__title">{t("process.motion")}</h4>
            <div className="br-mixing__grid">
              {eq.aerator ? (
                <div className="br-mixing__card">
                  <Knob
                    deviceId={device.id}
                    name="aerator"
                    setVal={aerator.set}
                    val={aerator.value}
                    label={t("pmr.airScour")}
                    user={user}
                    min={0}
                    max={100}
                    unit="%"
                    disabled={aerator.disabled}
                  />
                </div>
              ) : null}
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
                    disabled={readOnly}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      <section className="controlPanel__section controlPanel__section--level">
        <div className="waterLevelPanel">
          <h4 className="waterLevelPanel__title">{t("process.waterLevel")}</h4>
          <WaterLevelMeter
            fillUnits={level.fillUnits}
            capacityLiters={level.capacityL}
            transferAmountText={level.transferAmountText}
            onTransferAmountChange={level.setTransferAmountText}
            onFill={level.fill}
            onDrain={level.drain}
            readOnly={readOnly}
          />
        </div>
      </section>
    </div>
  );
}
