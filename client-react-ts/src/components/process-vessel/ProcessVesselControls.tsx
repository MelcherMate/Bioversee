import { useTranslation } from "react-i18next";
import ControlClock from "../ControlClock";
import Knob from "../Knob";
import Switch from "../Switch";
import { WaterLevelMeter } from "../Canvas/WaterLevelMeter";
import "../bioreactor/BioreactorControls.css";
import "../pressure-vessel/WaterLevelPanel.css";
import type { ProcessVesselController } from "./useProcessVesselController";

type ProcessVesselControlsProps = {
  controller: ProcessVesselController;
  showClock?: boolean;
};

export default function ProcessVesselControls({
  controller,
  showClock = true,
}: ProcessVesselControlsProps) {
  const { t } = useTranslation();
  const {
    device,
    user,
    readOnly,
    config,
    rotor,
    cip,
    outlet,
    rake,
    floc,
    sludge,
    dosing,
    jacket,
    level,
  } = controller;

  if (config.kind === "storage_tank") {
    const eq = config.storage_equipment;
    return (
      <div className="controlPanel">
        {showClock ? <ControlClock /> : null}

        <section className="controlPanel__section controlPanel__section--pumps">
          <div className="br-pumps">
            <h4 className="br-pumps__title">{t("processVessel.tankOperations")}</h4>
            <div className="br-pumps__grid">
              {eq.outflow ? (
                <Switch
                  deviceId={device.id}
                  name="open"
                  setVal={outlet.setOpen}
                  val={outlet.open}
                  label={t("processVessel.outletValve")}
                  user={user}
                  disabled={readOnly}
                />
              ) : null}
              {eq.cip_spray ? (
                <Switch
                  deviceId={device.id}
                  name="cipSpray"
                  setVal={cip.setOn}
                  val={cip.on}
                  label={t("processVessel.cipSpray")}
                  user={user}
                  disabled={readOnly}
                />
              ) : null}
              {eq.dosing ? (
                <Switch
                  deviceId={device.id}
                  name="coagDose"
                  setVal={dosing.setOn}
                  val={dosing.on}
                  label={t("equipment.dosing")}
                  user={user}
                  disabled={readOnly}
                />
              ) : null}
              {eq.thermal_jacket ? (
                <>
                  <Switch
                    deviceId={device.id}
                    name="warmWaterPump"
                    setVal={jacket.setWarm}
                    val={jacket.warm}
                    label={t("process.warmWater")}
                    user={user}
                    disabled={readOnly}
                  />
                  <Switch
                    deviceId={device.id}
                    name="coldWaterPump"
                    setVal={jacket.setCold}
                    val={jacket.cold}
                    label={t("process.coldWater")}
                    user={user}
                    disabled={readOnly}
                  />
                </>
              ) : null}
            </div>
          </div>
        </section>

        {eq.agitator ? (
          <section className="controlPanel__section controlPanel__section--mixing">
            <div className="br-mixing">
              <h4 className="br-mixing__title">{t("process.motion")}</h4>
              <div className="br-mixing__grid">
                <div className="br-mixing__card">
                  <Knob
                    deviceId={device.id}
                    name="rotor"
                    setVal={rotor.set}
                    val={rotor.value}
                    label={t("process.rotor")}
                    user={user}
                    min={0}
                    max={250}
                    unit="rpm"
                    disabled={readOnly}
                  />
                </div>
              </div>
            </div>
          </section>
        ) : null}

        <section
          className="controlPanel__section controlPanel__section--level"
          data-opi-control="water_level"
        >
          <WaterLevelMeter
            fillUnits={level.fillUnits}
            getLiveFillUnits={level.getLiveFillUnits}
            capacityLiters={level.capacityL}
            busy={level.busy}
            transferAmountText={level.transferAmountText}
            onTransferAmountChange={level.setTransferAmountText}
            onFill={level.fill}
            onDrain={level.drain}
            fillDisabled={level.fillDisabled}
            drainDisabled={level.drainDisabled}
            fillActive={level.fillActive}
            drainActive={level.drainActive}
            readOnly={readOnly}
          />
        </section>
      </div>
    );
  }

  // Clarifier controls
  const ceq = config.clarifier_equipment;
  return (
    <div className="controlPanel">
      {showClock ? <ControlClock /> : null}

      <section className="controlPanel__section controlPanel__section--pumps">
        <div className="br-pumps">
          <h4 className="br-pumps__title">{t("processVessel.separationSection")}</h4>
          <div className="br-pumps__grid">
            {ceq.effluent_launder ? (
              <Switch
                deviceId={device.id}
                name="open"
                setVal={outlet.setOpen}
                val={outlet.open}
                label={t("processVessel.outletValve")}
                user={user}
                disabled={readOnly}
              />
            ) : null}
            {ceq.scraper_drive ? (
              <Switch
                deviceId={device.id}
                name="scraperRun"
                setVal={rake.setOn}
                val={rake.on}
                label={t("processVessel.scraperDrive")}
                user={user}
                disabled={readOnly}
              />
            ) : null}
            {ceq.sludge_blowdown ? (
              <Switch
                deviceId={device.id}
                name="sludgeValve"
                setVal={sludge.setValveOpen}
                val={sludge.valveOpen}
                label={t("processVessel.sludgeBlowdown")}
                user={user}
                disabled={readOnly}
              />
            ) : null}
            {ceq.coagulant_dosing ? (
              <Switch
                deviceId={device.id}
                name="coagDose"
                setVal={dosing.setOn}
                val={dosing.on}
                label={t("processVessel.eqCoagulantDosing")}
                user={user}
                disabled={readOnly}
              />
            ) : null}
            {ceq.thermal_jacket ? (
              <>
                <Switch
                  deviceId={device.id}
                  name="warmWaterPump"
                  setVal={jacket.setWarm}
                  val={jacket.warm}
                  label={t("process.warmWater")}
                  user={user}
                  disabled={readOnly}
                />
                <Switch
                  deviceId={device.id}
                  name="coldWaterPump"
                  setVal={jacket.setCold}
                  val={jacket.cold}
                  label={t("process.coldWater")}
                  user={user}
                  disabled={readOnly}
                />
              </>
            ) : null}
          </div>
        </div>
      </section>

      <section className="controlPanel__section controlPanel__section--mixing">
        <div className="br-mixing">
          <h4 className="br-mixing__title">{t("processVessel.rakeAndBlanket")}</h4>
          <div className="br-mixing__grid">
            {ceq.scraper_drive ? (
              <div className="br-mixing__card">
                <Knob
                  deviceId={device.id}
                  name="scraperRpm"
                  setVal={rake.setRpm}
                  val={rake.rpm}
                  label={t("processVessel.rakeSpeed")}
                  user={user}
                  min={0}
                  max={12}
                  unit="rpm"
                  disabled={readOnly || !rake.on}
                />
              </div>
            ) : null}
            {ceq.floc_mixer ? (
              <div className="br-mixing__card">
                <Knob
                  deviceId={device.id}
                  name="flocRpm"
                  setVal={floc.setRpm}
                  val={floc.rpm}
                  label={t("processVessel.flocSpeed")}
                  user={user}
                  min={0}
                  max={60}
                  unit="rpm"
                  disabled={readOnly}
                />
              </div>
            ) : null}
            <div className="br-mixing__card">
              <Knob
                deviceId={device.id}
                name="sludgeBlanket"
                setVal={sludge.setBlanketPct}
                val={sludge.blanketPct}
                label={t("processVessel.sludgeBlanket")}
                user={user}
                min={5}
                max={70}
                unit="%"
                disabled={readOnly}
              />
            </div>
          </div>
        </div>
      </section>

      <section
        className="controlPanel__section controlPanel__section--level"
        data-opi-control="water_level"
      >
        <WaterLevelMeter
          fillUnits={level.fillUnits}
          getLiveFillUnits={level.getLiveFillUnits}
          capacityLiters={level.capacityL}
          busy={level.busy}
          transferAmountText={level.transferAmountText}
          onTransferAmountChange={level.setTransferAmountText}
          onFill={level.fill}
          onDrain={level.drain}
          fillDisabled={level.fillDisabled}
          drainDisabled={level.drainDisabled}
          fillActive={level.fillActive}
          drainActive={level.drainActive}
          readOnly={readOnly}
        />
      </section>
    </div>
  );
}
