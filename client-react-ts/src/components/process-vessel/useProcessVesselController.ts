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
import { fluidMotionFactors } from "../../lib/bioreactorGeometry";
import { canOperateDevice, type DeviceWithAccess } from "../../lib/devices";
import { subscribePlcLive } from "../../lib/plcLive";
import {
  parseProcessVesselConfig,
  type ProcessVesselConfig,
} from "../../lib/processVesselConfig";
import type { AppUser } from "../../lib/user";
import type {
  DoseMode,
  JacketMode,
} from "../Canvas/BioreactorCard";
import {
  fillUnitsToStoredPercent,
  storedPercentToFillUnits,
  VESSEL_MAX_FILL_UNITS,
} from "../pressure-vessel/constants";
import {
  useDrainAnimation,
  type DrainVisualState,
} from "../pressure-vessel/useDrainAnimation";
import {
  useInletFillAnimation,
  type InletFillVisualState,
} from "../pressure-vessel/useInletFillAnimation";
import { layoutProcessVessel } from "./processVesselLayout";

const WATER_LEVEL_KEY = "water_level";
const ROTOR_KEY = "rotor";
const CIP_SWITCH_KEY = "cipSpray";
const OUTLET_OPEN_KEY = "open";
const RAKE_SWITCH_KEY = "scraperRun";
const RAKE_RPM_KEY = "scraperRpm";
const FLOC_RPM_KEY = "flocRpm";
const SLUDGE_VALVE_KEY = "sludgeValve";
const SLUDGE_BLANKET_KEY = "sludgeBlanket";
const COAG_DOSE_KEY = "coagDose";
const WARM_PUMP_KEY = "warmWaterPump";
const COLD_PUMP_KEY = "coldWaterPump";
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
  dosing: {
    on: boolean;
    setOn: (v: boolean) => void;
    mode: DoseMode;
  };
  jacket: {
    warm: boolean;
    setWarm: (v: boolean) => void;
    cold: boolean;
    setCold: (v: boolean) => void;
    mode: JacketMode;
  };
  level: {
    fillUnits: number;
    /** Water running in through the inlet pipe (same animation as a reactor's Fill). */
    inletFill: InletFillVisualState;
    /** Water running out through the bottom pipe (same as a reactor's Drain). */
    drainAnim: DrainVisualState;
    busy: boolean;
    /** Level straight from the running fill / drain loop (for the meter). */
    getLiveFillUnits: () => number;
    fillDisabled: boolean;
    drainDisabled: boolean;
    fillActive: boolean;
    drainActive: boolean;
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
  /** True while a fill or drain owns the level (a DB echo must not reset it). */
  const busyRef = useRef(false);
  /** Our own level writes echo back through realtime; ignore them until then. */
  const suppressLevelUntilRef = useRef(0);
  /** The first stored level after mount is taken as it is; later changes animate. */
  const levelHydratedRef = useRef(false);
  /** Set by the level logic below; the DB pull hands every stored level to it. */
  const applyStoredLevelRef = useRef<(percent: number) => void>(() => {});
  const [rotorVal, setRotorVal] = useState(0);
  const [cipOn, setCipOn] = useState(false);
  const [outletOpen, setOutletOpen] = useState(config.open !== false);
  const [rakeOn, setRakeOn] = useState(true);
  const [rakeRpm, setRakeRpm] = useState(4);
  const [flocRpm, setFlocRpm] = useState(20);
  const [sludgeValveOpen, setSludgeValveOpen] = useState(false);
  const [sludgeBlanketPct, setSludgeBlanketPct] = useState(24);
  const [coagDoseOn, setCoagDoseOn] = useState(false);
  const [warmPumpOn, setWarmPumpOn] = useState(false);
  const [coldPumpOn, setColdPumpOn] = useState(false);
  const [temperature, setTemperature] = useState<number | null>(null);
  const [turbidity, setTurbidity] = useState<number | null>(null);

  const capacityL =
    config.volume_m3 != null && config.volume_m3 > 0
      ? config.volume_m3 * 1000
      : config.kind === "clarifier"
        ? 1500
        : 1000;

  const deviceId = device?.id ?? null;

  useEffect(() => {
    if (!deviceId) return;
    let active = true;
    levelHydratedRef.current = false;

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
      pullSlider(WATER_LEVEL_KEY, (v) => applyStoredLevelRef.current(v));
      pullSlider(ROTOR_KEY, (v) => setRotorVal((prev) => (prev === v ? prev : v)));
      pullSwitch(CIP_SWITCH_KEY, (v) => setCipOn((prev) => (prev === v ? prev : v)));
      pullSwitch(OUTLET_OPEN_KEY, (v) => setOutletOpen((prev) => (prev === v ? prev : v)));
      pullSwitch(RAKE_SWITCH_KEY, (v) => setRakeOn((prev) => (prev === v ? prev : v)));
      pullSlider(RAKE_RPM_KEY, (v) => setRakeRpm((prev) => (prev === v ? prev : v)));
      pullSlider(FLOC_RPM_KEY, (v) => setFlocRpm((prev) => (prev === v ? prev : v)));
      pullSwitch(SLUDGE_VALVE_KEY, (v) =>
        setSludgeValveOpen((prev) => (prev === v ? prev : v))
      );
      pullSlider(SLUDGE_BLANKET_KEY, (v) =>
        setSludgeBlanketPct((prev) => (prev === v ? prev : v))
      );
      pullSwitch(COAG_DOSE_KEY, (v) => setCoagDoseOn((prev) => (prev === v ? prev : v)));
      pullSwitch(WARM_PUMP_KEY, (v) => setWarmPumpOn((prev) => (prev === v ? prev : v)));
      pullSwitch(COLD_PUMP_KEY, (v) => setColdPumpOn((prev) => (prev === v ? prev : v)));
    };

    const pullSensors = () => {
      void getLatestSensorReading(deviceId, TEMPERATURE_KEY)
        .then((r) => {
          if (active && r != null) setTemperature((prev) => (prev === r ? prev : r));
        })
        .catch(() => {});
      void getLatestSensorReading(deviceId, TURBIDITY_KEY)
        .then((r) => {
          if (active && r != null) setTurbidity((prev) => (prev === r ? prev : r));
        })
        .catch(() => {});
    };

    const applyActuatorChange = (change?: ActuatorChange) => {
      if (!active) return;
      if (!change) {
        pullActuators();
        return;
      }
      if (change.kind === "slider") {
        const val = Number(change.state);
        if (!Number.isFinite(val)) return;
        switch (change.name) {
          case WATER_LEVEL_KEY:
            applyStoredLevelRef.current(val);
            break;
          case ROTOR_KEY:
            setRotorVal((prev) => (prev === val ? prev : val));
            break;
          case RAKE_RPM_KEY:
            setRakeRpm((prev) => (prev === val ? prev : val));
            break;
          case FLOC_RPM_KEY:
            setFlocRpm((prev) => (prev === val ? prev : val));
            break;
          case SLUDGE_BLANKET_KEY:
            setSludgeBlanketPct((prev) => (prev === val ? prev : val));
            break;
        }
        return;
      }
      const val = Boolean(change.state);
      switch (change.name) {
        case CIP_SWITCH_KEY:
          setCipOn((prev) => (prev === val ? prev : val));
          break;
        case OUTLET_OPEN_KEY:
          setOutletOpen((prev) => (prev === val ? prev : val));
          break;
        case RAKE_SWITCH_KEY:
          setRakeOn((prev) => (prev === val ? prev : val));
          break;
        case SLUDGE_VALVE_KEY:
          setSludgeValveOpen((prev) => (prev === val ? prev : val));
          break;
        case COAG_DOSE_KEY:
          setCoagDoseOn((prev) => (prev === val ? prev : val));
          break;
        case WARM_PUMP_KEY:
          setWarmPumpOn((prev) => (prev === val ? prev : val));
          break;
        case COLD_PUMP_KEY:
          setColdPumpOn((prev) => (prev === val ? prev : val));
          break;
      }
    };

    pullActuators();
    pullSensors();

    const unsubAct = subscribeDeviceActuators(deviceId, applyActuatorChange);
    // Live PLC channel strictly updates sensor telemetry & hardware interlocks
    // (never triggers DB re-polls on local switch/slider writes).
    const unsubPlc = subscribePlcLive(deviceId, (snap) => {
      if (!active) return;
      if (typeof snap.sensors.temperature === "number") {
        setTemperature(snap.sensors.temperature);
      }
      if (typeof snap.sensors.turbidity === "number") {
        setTurbidity(snap.sensors.turbidity);
      }
      if (snap.interlocks[ROTOR_KEY] && typeof snap.actualSliders[ROTOR_KEY] === "number") {
        setRotorVal(snap.actualSliders[ROTOR_KEY]);
      }
      if (snap.interlocks[RAKE_SWITCH_KEY] && snap.actualSwitches[RAKE_SWITCH_KEY] === false) {
        setRakeOn(false);
      }
    });
    const onSensors = (event: Event) => {
      const ids = (event as CustomEvent<{ deviceIds?: string[] }>).detail?.deviceIds;
      if (!ids || ids.includes(deviceId)) {
        pullSensors();
      }
    };
    window.addEventListener(SENSORS_CHANGED_EVENT, onSensors);
    return () => {
      active = false;
      unsubAct();
      unsubPlc();
      window.removeEventListener(SENSORS_CHANGED_EVENT, onSensors);
    };
  }, [deviceId]);

  const readOnly = !device || !canOperateDevice(device.role);

  // Fill and Drain work like a reactor's: the water runs through the inlet pipe,
  // falls to the surface and the level rises (or leaves through the bottom pipe),
  // until the amount asked for has moved. The level is saved when it is done.
  const flowGeom = useMemo(() => {
    const layout = layoutProcessVessel(config);
    return {
      inlet: {
        pipePathLength: layout.fillInlet.pipePathLength,
        columnHeight: layout.fillInlet.columnHeight,
      },
      drain: {
        pipePathLength: layout.outflow.pipePathLength,
        columnHeight: layout.outflow.columnHeight,
      },
    };
  }, [config]);
  const [isFillHeld, setIsFillHeld] = useState(false);
  const [isDrainHeld, setIsDrainHeld] = useState(false);
  const [fillTargetUnits, setFillTargetUnits] = useState<number | null>(null);
  const [drainTargetUnits, setDrainTargetUnits] = useState<number | null>(null);
  const fillUnitsRef = useRef(fillUnits);
  fillUnitsRef.current = fillUnits;
  // The animation loops report every step here, so a finished job saves the
  // level it really ended on (React state may still be a frame behind).
  const setLevelUnits = useCallback((v: number) => {
    fillUnitsRef.current = v;
    setFillUnits(v);
  }, []);
  const persistLevel = useCallback(
    (units: number) => {
      if (!device || readOnly) return;
      const pct = fillUnitsToStoredPercent(units, capacityL);
      suppressLevelUntilRef.current = Date.now() + 2500;
      void insertSliderState(device.id, WATER_LEVEL_KEY, pct, user.id);
      void insertSensorReading(device.id, WATER_LEVEL_KEY, pct, user.id);
    },
    [device, readOnly, capacityL, user.id]
  );
  /** The running job replays a level someone else stored (another tab, the phone, Opi). */
  const remoteJobRef = useRef(false);
  const finishFill = useCallback(() => {
    setIsFillHeld(false);
    setFillTargetUnits(null);
    if (remoteJobRef.current) remoteJobRef.current = false;
    else persistLevel(fillUnitsRef.current);
  }, [persistLevel]);
  const finishDrain = useCallback(() => {
    setIsDrainHeld(false);
    setDrainTargetUnits(null);
    if (remoteJobRef.current) remoteJobRef.current = false;
    else persistLevel(fillUnitsRef.current);
  }, [persistLevel]);
  const inletFill = useInletFillAnimation(fillUnits, setLevelUnits, isFillHeld, flowGeom.inlet, {
    targetFillUnits: fillTargetUnits,
    onTargetReached: finishFill,
  });
  const drainAnim = useDrainAnimation(fillUnits, setLevelUnits, isDrainHeld, flowGeom.drain, {
    targetFillUnits: drainTargetUnits,
    onTargetReached: finishDrain,
  });
  const busy =
    isFillHeld || isDrainHeld || inletFill.isAnimating || drainAnim.isAnimating;
  busyRef.current = busy;

  const startLevelJob = useCallback((target: number, remote: boolean) => {
    busyRef.current = true;
    remoteJobRef.current = remote;
    if (target > fillUnitsRef.current) {
      setDrainTargetUnits(null);
      setIsDrainHeld(false);
      setFillTargetUnits(target);
      setIsFillHeld(true);
    } else {
      setFillTargetUnits(null);
      setIsFillHeld(false);
      setDrainTargetUnits(target);
      setIsDrainHeld(true);
    }
  }, []);

  applyStoredLevelRef.current = (percent: number) => {
    if (busyRef.current || Date.now() < suppressLevelUntilRef.current) return;
    const next = storedPercentToFillUnits(percent, capacityL);
    if (!levelHydratedRef.current) {
      levelHydratedRef.current = true;
      setLevelUnits(next);
      return;
    }
    // About a quarter liter: small enough to show a 1 L step made elsewhere.
    const minDelta = Math.max(
      0.05,
      (0.25 / Math.max(capacityL, 1)) * VESSEL_MAX_FILL_UNITS
    );
    if (Math.abs(next - fillUnitsRef.current) < minDelta) return;
    // Someone else moved the level: the water runs through the pipes here too.
    startLevelJob(next, true);
  };

  const adjustLevel = useCallback(
    (deltaSign: 1 | -1) => {
      if (!device || readOnly || busyRef.current) return;
      const parsed = Number(transferAmountText.replace(",", "."));
      const deltaLiters =
        Number.isFinite(parsed) && parsed > 0 ? parsed : capacityL * 0.2;
      const curLiters = (fillUnitsRef.current / VESSEL_MAX_FILL_UNITS) * capacityL;
      const nextLiters = Math.min(
        capacityL,
        Math.max(0, curLiters + deltaSign * deltaLiters)
      );
      if (Math.abs(nextLiters - curLiters) < 0.01) return;
      const target =
        capacityL > 0
          ? storedPercentToFillUnits((nextLiters / capacityL) * 100, capacityL)
          : 0;
      if (Math.abs(target - fillUnitsRef.current) < 0.05) return;
      startLevelJob(target, false);
    },
    [device, readOnly, transferAmountText, capacityL, startLevelJob]
  );

  const getLiveFillUnits = () => {
    if (isFillHeld || inletFill.isAnimating) return inletFill.getLiveFillUnits();
    if (isDrainHeld || drainAnim.isAnimating) return drainAnim.getLiveFillUnits();
    return fillUnits;
  };
  const fillDisabled =
    readOnly || busy || fillUnits >= VESSEL_MAX_FILL_UNITS - 0.05;
  const drainDisabled = readOnly || busy || fillUnits <= 0.05;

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
    dosing: {
      on: coagDoseOn,
      setOn: setCoagDoseOn,
      mode: coagDoseOn ? "acid" : "idle",
    },
    jacket: {
      warm: warmPumpOn,
      setWarm: (v: boolean) => {
        setWarmPumpOn(v);
        if (v && coldPumpOn) {
          setColdPumpOn(false);
          if (!readOnly) {
            void insertSwitchState(device.id, COLD_PUMP_KEY, false, user.id).catch(
              () => {}
            );
          }
        }
      },
      cold: coldPumpOn,
      setCold: (v: boolean) => {
        setColdPumpOn(v);
        if (v && warmPumpOn) {
          setWarmPumpOn(false);
          if (!readOnly) {
            void insertSwitchState(device.id, WARM_PUMP_KEY, false, user.id).catch(
              () => {}
            );
          }
        }
      },
      mode: warmPumpOn ? "warm" : coldPumpOn ? "cold" : "idle",
    },
    level: {
      fillUnits,
      inletFill,
      drainAnim,
      busy,
      getLiveFillUnits,
      fillDisabled,
      drainDisabled,
      fillActive: isFillHeld,
      drainActive: isDrainHeld,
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
