import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getLatestSensorReading,
  getLatestSliderState,
  getLatestSwitchState,
  insertSensorReading,
  insertSliderState,
  insertSwitchState,
  SENSORS_CHANGED_EVENT,
} from "../../lib/actuators";
import { subscribeDeviceActuators } from "../../lib/actuatorsSync";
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

  useEffect(() => {
    if (!device) return;
    let active = true;

    const pull = () => {
      void getLatestSwitchState(device.id, UV_SWITCH_KEY)
        .then((v) => active && setUvOnState(v))
        .catch(() => {});
      void getLatestSliderState(device.id, UV_INTENSITY_KEY)
        .then((v) => active && setUvIntensityState(v))
        .catch(() => {});
      void getLatestSwitchState(device.id, PERMEATE_PUMP_KEY)
        .then((v) => active && setPermeateOnState(v))
        .catch(() => {});
      void getLatestSwitchState(device.id, BACKWASH_KEY)
        .then((v) => active && setBackwashOnState(v))
        .catch(() => {});
      void getLatestSliderState(device.id, AERATOR_KEY)
        .then((v) => active && setAeratorValState(v))
        .catch(() => {});
      void getLatestSliderState(device.id, ROTOR_KEY)
        .then((v) => active && setRotorValState(v))
        .catch(() => {});
      void getLatestSwitchState(device.id, JACKET_SWITCH_KEY)
        .then((v) => active && setJacketOn(v))
        .catch(() => {});
      void getLatestSwitchState(device.id, DOSE_MODE_KEY)
        .then((v) => active && setDoseOn(v))
        .catch(() => {});
      void getLatestSliderState(device.id, WATER_LEVEL_KEY)
        .then((v) => {
          if (active && Number.isFinite(v) && v >= 0) {
            setFillUnitsState(storedPercentToFillUnits(v, capacityL));
          }
        })
        .catch(() => {});
      void getLatestSensorReading(device.id, "tmp")
        .then((v) => active && setTmpKpa(v))
        .catch(() => {});
      void getLatestSensorReading(device.id, "uvIrradiance")
        .then((v) => active && setUvIrradiance(v))
        .catch(() => {});
      void getLatestSensorReading(device.id, "turbidity")
        .then((v) => active && setTurbidity(v))
        .catch(() => {});
      void getLatestSensorReading(device.id, "temperature")
        .then((v) => active && setTemperature(v))
        .catch(() => {});
      void getLatestSensorReading(device.id, "ph")
        .then((v) => active && setPh(v))
        .catch(() => {});
    };

    pull();
    const unsub = subscribeDeviceActuators(device.id, pull);
    const unsubLive = subscribePlcLive(device.id, (snap) => {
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
      if (!ids || ids.includes(device.id)) {
        pull();
      }
    };
    window.addEventListener(SENSORS_CHANGED_EVENT, onSensorsChanged);
    const interval = window.setInterval(pull, 10_000);
    return () => {
      active = false;
      unsub();
      unsubLive();
      window.removeEventListener(SENSORS_CHANGED_EVENT, onSensorsChanged);
      window.clearInterval(interval);
    };
  }, [device, capacityL]);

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
