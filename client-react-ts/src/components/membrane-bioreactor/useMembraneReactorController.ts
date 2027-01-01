import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getLatestSensorReading,
  getLatestSliderStateIfPresent,
  getLatestSwitchStateIfPresent,
  insertSensorReading,
  insertSliderState,
  insertSwitchState,
  SENSORS_CHANGED_EVENT,
} from "../../lib/actuators";
import {
  getActuatorWriteSeq,
  isActuatorBusyLocally,
  subscribeDeviceActuators,
  type ActuatorChange,
} from "../../lib/actuatorsSync";
import { subscribePlcLive } from "../../lib/plcLive";
import { fluidMotionFactors } from "../../lib/bioreactorGeometry";
import { canOperateDevice, type DeviceWithAccess } from "../../lib/devices";
import {
  MEMBRANE_ARCHITECTURE_PRESETS,
  parseMembraneReactorConfig,
  type MembraneReactorConfig,
} from "../../lib/membraneReactorConfig";
import type { ReactorUtilityAvailability } from "../../lib/reactorUtilitySupply";
import type { AppUser } from "../../lib/user";
import {
  fillUnitsToStoredPercent,
  storedPercentToFillUnits,
  VESSEL_MAX_FILL_UNITS,
} from "../pressure-vessel/constants";
import type { DoseMode, JacketMode } from "../Canvas/BioreactorCard";

const UV_SWITCH_KEY = "uvLamp";
const UV_INTENSITY_KEY = "uvIntensity";
const PERMEATE_PUMP_KEY = "permeatePump";
const BACKWASH_KEY = "backwashValve";
const AERATOR_KEY = "aerator";
const ROTOR_KEY = "rotor";
const WATER_LEVEL_KEY = "water_level";
const DOSE_MODE_KEY = "switchDoseControl";
const JACKET_SWITCH_KEY = "switchJacketPump";

export type MembraneReactorController = {
  device: DeviceWithAccess;
  user: AppUser;
  readOnly: boolean;
  config: MembraneReactorConfig;
  hasInternalMembrane: boolean;
  uv: {
    on: boolean;
    setOn: (v: boolean) => void;
    intensity: number;
    setIntensity: (v: number) => void;
  };
  permeate: {
    on: boolean;
    setOn: (v: boolean) => void;
    backwash: boolean;
    setBackwash: (v: boolean) => void;
  };
  aerator: {
    value: number;
    set: (v: number) => void;
    disabled: boolean;
  };
  rotor: {
    value: number;
    set: (v: number) => void;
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
    tmpKpa: number | null;
    uvIrradiance: number | null;
    turbidity: number | null;
    temperature: number | null;
    ph: number | null;
  };
  vesselProps: {
    architecture: MembraneReactorConfig["architecture"];
    catalystMode: MembraneReactorConfig["catalyst_mode"];
    uvPlacement: MembraneReactorConfig["uv_placement"];
    equipment: MembraneReactorConfig["equipment"];
    piping: MembraneReactorConfig["piping"];
    fillUnits: number;
    uvOn: boolean;
    uvIntensity: number;
    permeateOn: boolean;
    backwashOn: boolean;
    aeratorVal: number;
    rotorVal: number;
    tmpKpa: number;
    jacketMode: JacketMode;
    doseMode: DoseMode;
    fluidMotion: ReturnType<typeof fluidMotionFactors>;
  };
};

export function useMembraneReactorController(
  device: DeviceWithAccess | null,
  user: AppUser,
  utilitySupply?: ReactorUtilityAvailability
): MembraneReactorController | null {
  const [uvOn, setUvOnState] = useState(false);
  const [uvIntensity, setUvIntensityState] = useState(75);
  const [permeateOn, setPermeateOnState] = useState(false);
  const [backwashOn, setBackwashOnState] = useState(false);
  const [aeratorVal, setAeratorValState] = useState(0);
  const [rotorVal, setRotorValState] = useState(0);
  const [fillUnits, setFillUnitsState] = useState(
    Math.round(VESSEL_MAX_FILL_UNITS * 0.85)
  );
  const [transferAmountText, setTransferAmountText] = useState("0.5");
  const [jacketOn, setJacketOn] = useState(false);
  const [doseOn, setDoseOn] = useState(false);

  const [tmpKpa, setTmpKpa] = useState<number | null>(null);
  const [uvIrradiance, setUvIrradiance] = useState<number | null>(null);
  const [turbidity, setTurbidity] = useState<number | null>(null);
  const [temperature, setTemperature] = useState<number | null>(null);
  const [ph, setPh] = useState<number | null>(null);

  const config = useMemo(
    () => parseMembraneReactorConfig(device?.config),
    [device?.config]
  );

  const capacityL =
    config.volume_m3 != null && config.volume_m3 > 0
      ? config.volume_m3 * 1000
      : 2.5;

  const deviceId = device?.id ?? null;
  const capacityLRef = useRef(capacityL);
  capacityLRef.current = capacityL;

  useEffect(() => {
    if (!deviceId) return;
    let active = true;

    const pullSlider = (name: string, apply: (val: number) => void) => {
      if (isActuatorBusyLocally(deviceId, "slider", name)) return;
      const seqBefore = getActuatorWriteSeq(deviceId, "slider", name);
      void getLatestSliderStateIfPresent(deviceId, name)
        .then((v) => {
          if (!active || v === null) return;
          if (
            isActuatorBusyLocally(deviceId, "slider", name) ||
            getActuatorWriteSeq(deviceId, "slider", name) !== seqBefore
          ) {
            return;
          }
          apply(v);
        })
        .catch(() => {});
    };

    const pullSwitch = (name: string, apply: (val: boolean) => void) => {
      if (isActuatorBusyLocally(deviceId, "switch", name)) return;
      const seqBefore = getActuatorWriteSeq(deviceId, "switch", name);
      void getLatestSwitchStateIfPresent(deviceId, name)
        .then((v) => {
          if (!active || v === null) return;
          if (
            isActuatorBusyLocally(deviceId, "switch", name) ||
            getActuatorWriteSeq(deviceId, "switch", name) !== seqBefore
          ) {
            return;
          }
          apply(v);
        })
        .catch(() => {});
    };

    const pullActuators = () => {
      pullSwitch(UV_SWITCH_KEY, (v) => setUvOnState((prev) => (prev === v ? prev : v)));
      pullSlider(UV_INTENSITY_KEY, (v) =>
        setUvIntensityState((prev) => (prev === v ? prev : v))
      );
      pullSwitch(PERMEATE_PUMP_KEY, (v) =>
        setPermeateOnState((prev) => (prev === v ? prev : v))
      );
      pullSwitch(BACKWASH_KEY, (v) =>
        setBackwashOnState((prev) => (prev === v ? prev : v))
      );
      pullSlider(AERATOR_KEY, (v) =>
        setAeratorValState((prev) => (prev === v ? prev : v))
      );
      pullSlider(ROTOR_KEY, (v) =>
        setRotorValState((prev) => (prev === v ? prev : v))
      );
      pullSwitch(JACKET_SWITCH_KEY, (v) =>
        setJacketOn((prev) => (prev === v ? prev : v))
      );
      pullSwitch(DOSE_MODE_KEY, (v) =>
        setDoseOn((prev) => (prev === v ? prev : v))
      );
      pullSlider(WATER_LEVEL_KEY, (v) => {
        if (Number.isFinite(v) && v >= 0) {
          setFillUnitsState(storedPercentToFillUnits(v, capacityLRef.current));
        }
      });
    };

    const pullSensors = () => {
      void getLatestSensorReading(deviceId, "tmp")
        .then((v) => active && setTmpKpa(v))
        .catch(() => {});
      void getLatestSensorReading(deviceId, "uvIrradiance")
        .then((v) => active && setUvIrradiance(v))
        .catch(() => {});
      void getLatestSensorReading(deviceId, "turbidity")
        .then((v) => active && setTurbidity(v))
        .catch(() => {});
      void getLatestSensorReading(deviceId, "temperature")
        .then((v) => active && setTemperature(v))
        .catch(() => {});
      void getLatestSensorReading(deviceId, "ph")
        .then((v) => active && setPh(v))
        .catch(() => {});
    };

    const applyActuatorChange = (change?: ActuatorChange) => {
      if (!active) return;
      if (!change) {
        pullActuators();
        return;
      }
      if (change.kind === "slider") {
        const v = Number(change.state);
        if (!Number.isFinite(v)) return;
        switch (change.name) {
          case UV_INTENSITY_KEY:
            setUvIntensityState((prev) => (prev === v ? prev : v));
            break;
          case AERATOR_KEY:
            setAeratorValState((prev) => (prev === v ? prev : v));
            break;
          case ROTOR_KEY:
            setRotorValState((prev) => (prev === v ? prev : v));
            break;
          case WATER_LEVEL_KEY:
            if (v >= 0) {
              setFillUnitsState(storedPercentToFillUnits(v, capacityLRef.current));
            }
            break;
        }
        return;
      }
      const v = Boolean(change.state);
      switch (change.name) {
        case UV_SWITCH_KEY:
          setUvOnState((prev) => (prev === v ? prev : v));
          break;
        case PERMEATE_PUMP_KEY:
          setPermeateOnState((prev) => (prev === v ? prev : v));
          break;
        case BACKWASH_KEY:
          setBackwashOnState((prev) => (prev === v ? prev : v));
          break;
        case JACKET_SWITCH_KEY:
          setJacketOn((prev) => (prev === v ? prev : v));
          break;
        case DOSE_MODE_KEY:
          setDoseOn((prev) => (prev === v ? prev : v));
          break;
      }
    };

    pullActuators();
    pullSensors();
    const unsub = subscribeDeviceActuators(deviceId, applyActuatorChange);
    const unsubLive = subscribePlcLive(deviceId, (snap) => {
      if (!active) return;
      if (typeof snap.sensors.tmp === "number") setTmpKpa(snap.sensors.tmp);
      if (typeof snap.sensors.uvIrradiance === "number") {
        setUvIrradiance(snap.sensors.uvIrradiance);
      }
      if (typeof snap.sensors.turbidity === "number") {
        setTurbidity(snap.sensors.turbidity);
      }
      if (typeof snap.sensors.temperature === "number") {
        setTemperature(snap.sensors.temperature);
      }
      if (typeof snap.sensors.ph === "number") setPh(snap.sensors.ph);

      if (snap.interlocks[UV_SWITCH_KEY] && snap.actualSwitches[UV_SWITCH_KEY] === false) {
        setUvOnState(false);
      }
      if (snap.interlocks[PERMEATE_PUMP_KEY] && snap.actualSwitches[PERMEATE_PUMP_KEY] === false) {
        setPermeateOnState(false);
      }
      if (snap.interlocks[ROTOR_KEY] && typeof snap.actualSliders[ROTOR_KEY] === "number") {
        setRotorValState(snap.actualSliders[ROTOR_KEY]);
      }
    });
    const onSensorsChanged = (event: Event) => {
      const ids = (event as CustomEvent<{ deviceIds?: string[] }>).detail
        ?.deviceIds;
      if (!ids || ids.includes(deviceId)) {
        pullSensors();
      }
    };
    window.addEventListener(SENSORS_CHANGED_EVENT, onSensorsChanged);
    const interval = window.setInterval(pullSensors, 10_000);
    return () => {
      active = false;
      unsub();
      unsubLive();
      window.removeEventListener(SENSORS_CHANGED_EVENT, onSensorsChanged);
      window.clearInterval(interval);
    };
  }, [deviceId]);

  const readOnly = !device || !canOperateDevice(device.role);
  const airDisabled = readOnly || (utilitySupply ? !utilitySupply.air : false);

  const setPermeateOn = useCallback(
    (on: boolean) => {
      setPermeateOnState(on);
      if (device && !readOnly && on && backwashOn) {
        setBackwashOnState(false);
        void insertSwitchState(device.id, BACKWASH_KEY, false, user.id);
      }
    },
    [device, readOnly, backwashOn, user.id]
  );

  const setBackwash = useCallback(
    (on: boolean) => {
      setBackwashOnState(on);
      if (device && !readOnly && on && permeateOn) {
        setPermeateOnState(false);
        void insertSwitchState(device.id, PERMEATE_PUMP_KEY, false, user.id);
      }
    },
    [device, readOnly, permeateOn, user.id]
  );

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
      setFillUnitsState(nextUnits);
      const pct =
        capacityL > 0
          ? Math.round((nextLiters / capacityL) * 100 * 1000) / 1000
          : fillUnitsToStoredPercent(nextUnits, capacityL);
      void insertSliderState(device.id, WATER_LEVEL_KEY, pct, user.id);
      void insertSensorReading(device.id, WATER_LEVEL_KEY, pct, user.id);
    },
    [device, readOnly, transferAmountText, capacityL, fillUnits, user.id]
  );

  if (!device) return null;

  const hasInternalMembrane =
    MEMBRANE_ARCHITECTURE_PRESETS[config.architecture].hasInternalMembrane;
  const fluidMotion = fluidMotionFactors(config.fluid);

  return {
    device,
    user,
    readOnly,
    config,
    hasInternalMembrane,
    uv: {
      on: uvOn,
      setOn: setUvOnState,
      intensity: uvIntensity,
      setIntensity: setUvIntensityState,
    },
    permeate: {
      on: permeateOn,
      setOn: setPermeateOn,
      backwash: backwashOn,
      setBackwash,
    },
    aerator: {
      value: aeratorVal,
      set: setAeratorValState,
      disabled: airDisabled,
    },
    rotor: {
      value: rotorVal,
      set: setRotorValState,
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
      tmpKpa,
      uvIrradiance,
      turbidity,
      temperature,
      ph,
    },
    vesselProps: {
      architecture: config.architecture,
      catalystMode: config.catalyst_mode,
      uvPlacement: config.uv_placement,
      equipment: config.equipment,
      piping: config.piping,
      fillUnits,
      uvOn,
      uvIntensity,
      permeateOn,
      backwashOn,
      aeratorVal,
      rotorVal,
      tmpKpa: tmpKpa ?? 14,
      jacketMode:
        config.equipment.thermal_jacket && jacketOn && utilitySupply?.jacket
          ? "cold"
          : "idle",
      doseMode:
        config.equipment.dosing && doseOn && utilitySupply?.acid
          ? "acid"
          : "idle",
      fluidMotion,
    },
  };
}
