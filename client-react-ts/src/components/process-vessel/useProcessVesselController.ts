import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getLatestSensorReading,
  getLatestSliderState,
  getLatestSwitchState,
  insertSensorReading,
  insertSliderState,
  SENSORS_CHANGED_EVENT,
} from "../../lib/actuators";
import { subscribeDeviceActuators } from "../../lib/actuatorsSync";
import { fluidMotionFactors } from "../../lib/bioreactorGeometry";
import { canOperateDevice, type DeviceWithAccess } from "../../lib/devices";
import { subscribePlcLive } from "../../lib/plcLive";
import {
  parseProcessVesselConfig,
  type ProcessVesselConfig,
} from "../../lib/processVesselConfig";
import type { AppUser } from "../../lib/user";
import {
  fillUnitsToStoredPercent,
  storedPercentToFillUnits,
  VESSEL_MAX_FILL_UNITS,
} from "../pressure-vessel/constants";

const WATER_LEVEL_KEY = "water_level";
const ROTOR_KEY = "rotor";
const CIP_SWITCH_KEY = "cipSpray";
const OUTLET_OPEN_KEY = "open";
const RAKE_SWITCH_KEY = "scraperRun";
const RAKE_RPM_KEY = "scraperRpm";
const FLOC_RPM_KEY = "flocRpm";
const SLUDGE_VALVE_KEY = "sludgeValve";
const SLUDGE_BLANKET_KEY = "sludgeBlanket";
const TURBIDITY_KEY = "turbidity";
const TEMPERATURE_KEY = "temperature";

export type ProcessVesselController = {
  device: DeviceWithAccess;
  user: AppUser;
  readOnly: boolean;
  config: ProcessVesselConfig;
  rotor: {
    value: number;
    set: (v: number) => void;
  };
  cip: {
    on: boolean;
    setOn: (v: boolean) => void;
  };
  outlet: {
    open: boolean;
    setOpen: (v: boolean) => void;
  };
  rake: {
    on: boolean;
    setOn: (v: boolean) => void;
    rpm: number;
    setRpm: (v: number) => void;
  };
  /** Slow paddle mixer in the clarifier feedwell. */
  floc: {
    rpm: number;
    setRpm: (v: number) => void;
  };
  sludge: {
    valveOpen: boolean;
    setValveOpen: (v: boolean) => void;
    blanketPct: number;
    setBlanketPct: (v: number) => void;
    desludge: () => void;
  };
  level: {
    fillUnits: number;
    capacityL: number;
    transferAmountText: string;
    setTransferAmountText: (v: string) => void;
    fill: () => void;
    drain: () => void;
  };
  sensors: {
    temperature: number | null;
    turbidity: number | null;
  };
  fluidMotion: ReturnType<typeof fluidMotionFactors>;
};

export function useProcessVesselController(
  device: DeviceWithAccess | null,
  user: AppUser
): ProcessVesselController | null {
  const config = useMemo(
    () => parseProcessVesselConfig(device?.config),
    [device?.config]
  );

  const [fillUnits, setFillUnits] = useState(
    Math.round(VESSEL_MAX_FILL_UNITS * (config.kind === "clarifier" ? 0.88 : 0.72))
  );
  const [transferAmountText, setTransferAmountText] = useState("100");
  const [rotorVal, setRotorVal] = useState(0);
  const [cipOn, setCipOn] = useState(false);
  const [outletOpen, setOutletOpen] = useState(config.open !== false);
  const [rakeOn, setRakeOn] = useState(true);
  const [rakeRpm, setRakeRpm] = useState(4);
  const [flocRpm, setFlocRpm] = useState(20);
  const [sludgeValveOpen, setSludgeValveOpen] = useState(false);
  const [sludgeBlanketPct, setSludgeBlanketPct] = useState(24);
  const [temperature, setTemperature] = useState<number | null>(null);
  const [turbidity, setTurbidity] = useState<number | null>(null);

  const capacityL =
    config.volume_m3 != null && config.volume_m3 > 0
      ? config.volume_m3 * 1000
      : config.kind === "clarifier"
        ? 1500
        : 1000;

  useEffect(() => {
    if (!device) return;
    let active = true;
    const pull = () => {
      void getLatestSliderState(device.id, WATER_LEVEL_KEY).then((v) => {
        if (active && v != null) setFillUnits(storedPercentToFillUnits(v, capacityL));
      });
      void getLatestSliderState(device.id, ROTOR_KEY).then((v) => {
        if (active && v != null) setRotorVal(v);
      });
      void getLatestSwitchState(device.id, CIP_SWITCH_KEY).then((v) => {
        if (active && v != null) setCipOn(v);
      });
      void getLatestSwitchState(device.id, OUTLET_OPEN_KEY).then((v) => {
        if (active && v != null) setOutletOpen(v);
      });
      void getLatestSwitchState(device.id, RAKE_SWITCH_KEY).then((v) => {
        if (active && v != null) setRakeOn(v);
      });
      void getLatestSliderState(device.id, RAKE_RPM_KEY).then((v) => {
        if (active && v != null) setRakeRpm(v);
      });
      void getLatestSliderState(device.id, FLOC_RPM_KEY).then((v) => {
        if (active && v != null) setFlocRpm(v);
      });
      void getLatestSwitchState(device.id, SLUDGE_VALVE_KEY).then((v) => {
        if (active && v != null) setSludgeValveOpen(v);
      });
      void getLatestSliderState(device.id, SLUDGE_BLANKET_KEY).then((v) => {
        if (active && v != null) setSludgeBlanketPct(v);
      });
      void getLatestSensorReading(device.id, TEMPERATURE_KEY).then((r) => {
        if (active && r != null) setTemperature(r);
      });
      void getLatestSensorReading(device.id, TURBIDITY_KEY).then((r) => {
        if (active && r != null) setTurbidity(r);
      });
    };
    pull();
    const unsubAct = subscribeDeviceActuators(device.id, pull);
    const unsubPlc = subscribePlcLive(device.id, pull);
    const onSensors = () => pull();
    window.addEventListener(SENSORS_CHANGED_EVENT, onSensors);
    return () => {
      active = false;
      unsubAct();
      unsubPlc();
      window.removeEventListener(SENSORS_CHANGED_EVENT, onSensors);
    };
  }, [device, capacityL]);

  const readOnly = !device || !canOperateDevice(device.role);

  const adjustLevel = useCallback(
    (deltaSign: 1 | -1) => {
      if (!device || readOnly) return;
      const parsed = Number(transferAmountText.replace(",", "."));
      const deltaLiters =
        Number.isFinite(parsed) && parsed > 0 ? parsed : capacityL * 0.2;
      const curLiters = (fillUnits / VESSEL_MAX_FILL_UNITS) * capacityL;
      const nextLiters = Math.min(
        capacityL,
        Math.max(0, curLiters + deltaSign * deltaLiters)
      );
      const nextUnits =
        capacityL > 0
          ? Math.min(
              VESSEL_MAX_FILL_UNITS,
              Math.max(0, (nextLiters / capacityL) * VESSEL_MAX_FILL_UNITS)
            )
          : 0;
      setFillUnits(nextUnits);
      const pct =
        capacityL > 0
          ? Math.round((nextLiters / capacityL) * 100 * 1000) / 1000
          : fillUnitsToStoredPercent(nextUnits, capacityL);
      void insertSliderState(device.id, WATER_LEVEL_KEY, pct, user.id);
      void insertSensorReading(device.id, WATER_LEVEL_KEY, pct, user.id);
    },
    [device, readOnly, transferAmountText, capacityL, fillUnits, user.id]
  );

  const desludge = useCallback(() => {
    if (!device || readOnly) return;
    const next = Math.max(6, sludgeBlanketPct - 12);
    setSludgeBlanketPct(next);
    void insertSliderState(device.id, SLUDGE_BLANKET_KEY, next, user.id);
    void insertSensorReading(device.id, SLUDGE_BLANKET_KEY, next, user.id);
  }, [device, readOnly, sludgeBlanketPct, user.id]);

  if (!device) return null;

  return {
    device,
    user,
    readOnly,
    config,
    rotor: { value: rotorVal, set: setRotorVal },
    cip: { on: cipOn, setOn: setCipOn },
    outlet: { open: outletOpen, setOpen: setOutletOpen },
    rake: {
      on: rakeOn,
      setOn: setRakeOn,
      rpm: rakeRpm,
      setRpm: setRakeRpm,
    },
    floc: { rpm: flocRpm, setRpm: setFlocRpm },
    sludge: {
      valveOpen: sludgeValveOpen,
      setValveOpen: setSludgeValveOpen,
      blanketPct: sludgeBlanketPct,
      setBlanketPct: setSludgeBlanketPct,
      desludge,
    },
    level: {
      fillUnits,
      capacityL,
      transferAmountText,
      setTransferAmountText,
      fill: () => adjustLevel(1),
      drain: () => adjustLevel(-1),
    },
    sensors: {
      temperature,
      turbidity,
    },
    fluidMotion: fluidMotionFactors(config.fluid),
  };
}
