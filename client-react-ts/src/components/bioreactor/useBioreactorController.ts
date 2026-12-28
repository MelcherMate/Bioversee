import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ToastActions, ToastTone } from "../Toast";
import {
  fillUnitsToLiters,
  fillUnitsToPercent,
  fillUnitsToStoredPercent,
  storedPercentToFillUnits,
  VESSEL_MAX_FILL_UNITS,
} from "../pressure-vessel/constants";
import {
  drainPipeSpeed,
  useDrainAnimation,
} from "../pressure-vessel/useDrainAnimation";
import {
  useInletFillAnimation,
  type InletFeedMode,
} from "../pressure-vessel/useInletFillAnimation";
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
import { canOperateDevice, type DeviceWithAccess } from "../../lib/devices";
import {
  getLevelTransfer,
  hasLevelTransfer,
  startLevelTransfer,
  subscribeLevelTransfer,
  type LevelTransferSnapshot,
} from "../../lib/levelTransferJobs";
import {
  getPlantFlowGraph,
  hasPlantLevelProbe,
  isDeviceInPlantDrain,
  patchPlantDrainSinkLevels,
  registerPlantLevelProbe,
  registerPlantPeerDrainTrigger,
  releasePlantDrainSource,
  shiftPlantSinkLevel,
  startPlantDrainTransfer,
  startPlantSourceDoseTransfer,
  subscribePlantSinkLevel,
  triggerPlantPeerDrain,
  type PlantSinkLevelEvent,
} from "../../lib/plantTransferJobs";
import type { ReactorUtilityAvailability } from "../../lib/reactorUtilitySupply";
import {
  liveDrainRateForFront,
  planDownstreamDrain,
  PLANT_DRAWING_SCALE,
  planUpstreamFill,
  type EquipmentFixItem,
  type FillBlockReason,
} from "../../lib/plantFlow";
import {
  defaultBioreactorGeometry,
  fluidMotionFactors,
  litersFromM3,
  parseBioreactorConfig,
  type BioreactorEquipment,
  type BioreactorGeometry,
  type BioreactorPiping,
  type FluidMotionFactors,
  type VesselShapeId,
} from "../../lib/bioreactorGeometry";
import { layoutFromGeometry } from "../Canvas/bioreactorLayout";
import type { DoseMode, JacketMode } from "../Canvas/BioreactorCard";
import type { InletFillVisualState } from "../pressure-vessel/useInletFillAnimation";
import type { DrainVisualState } from "../pressure-vessel/useDrainAnimation";
import { registerTransferHandler, type TransferStatus } from "../../lib/aiAgentActions";
import type { AppUser } from "../../lib/user";
import type { ReactorPorts } from "../../lib/reactorPorts";

const WATER_LEVEL_KEY = "water_level";
/** Fallback tank size when device config has no working volume. */
const DEFAULT_TANK_CAPACITY_L = 1000;
/**
 * A plant transfer writes the receiving tank's level itself. Ignore stored
 * levels for this long after its last delivery, so neither the echo of those
 * writes nor a poll of an older value replays as a second fill or a drain.
 */
const PLANT_FEED_SUPPRESS_MS = 4000;

/** Plant pipe pouring into this vessel's inlet (see useInletFillAnimation). */
type PlantFeed = {
  mode: InletFeedMode;
  /** Arriving water in this tank's fill-units / s. */
  rate: number;
  /** Water speed handed over from the plant pipe, drawing px / s. */
  pipeSpeed: number;
};

export type PushToast = (
  tone: ToastTone,
  title: string,
  detail?: string,
  actions?: ToastActions,
) => unknown;

function tankCapacityLiters(volume_m3: number | null): number {
  if (volume_m3 != null && volume_m3 > 0) return litersFromM3(volume_m3);
  return DEFAULT_TANK_CAPACITY_L;
}

function litersFromFillUnits(fillUnits: number, capacityL: number): number {
  return (fillUnits / VESSEL_MAX_FILL_UNITS) * capacityL;
}

function formatLiters(value: number, locale: string): string {
  return value.toLocaleString(locale, {
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  });
}

/** Keep transfer amount editable while typing, but never above tank capacity. */
function clampTransferAmountInput(raw: string, capacityL: number): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  // Allow in-progress decimals like "12." / "12,"
  if (/^\d+[.,]$/.test(trimmed)) return raw;
  const normalized = trimmed.replace(",", ".");
  const value = Number(normalized);
  if (!Number.isFinite(value)) return raw;
  if (value < 0) return "0";
  if (capacityL > 0 && value > capacityL) {
    return Number.isInteger(capacityL)
      ? String(capacityL)
      : String(Math.round(capacityL * 10) / 10);
  }
  return raw;
}

type TransferJob = {
  kind: "fill" | "drain";
  startUnits: number;
  requestedLiters: number;
  capacityL: number;
};

/** Props for the reactor drawing (Canvas / BioreactorCard). */
export type BioreactorVesselState = {
  rotorVal: number;
  aeratorVal: number;
  fillUnits: number;
  inletFill: InletFillVisualState;
  drainAnim: DrainVisualState;
  jacketMode: JacketMode;
  doseMode: DoseMode;
  equipment: BioreactorEquipment;
  fluidMotion: FluidMotionFactors;
  geometry: BioreactorGeometry;
  vesselShape: VesselShapeId;
  piping: BioreactorPiping;
  ports: ReactorPorts;
  sensorAlarms: { temperature: boolean; ph: boolean };
};

export type BioreactorController = {
  device: DeviceWithAccess;
  user: AppUser;
  readOnly: boolean;
  equipment: BioreactorEquipment;
  pumps: {
    /** Jacket circulation on — duty (warm/cold) is chosen from temp vs setpoint. */
    jacket: boolean;
    setJacket: (next: boolean) => void;
    jacketDisabled: boolean;
    /** Dose control on — acid/base is chosen from live pH vs setpoint. */
    dose: boolean;
    setDose: (next: boolean) => void;
    doseDisabled: boolean;
    /** Live derived pump states (for status / hardware sync). */
    acid: boolean;
    base: boolean;
    tempSetpoint: number;
    setTempSetpoint: (value: number) => void;
    phSetpoint: number;
    setPhSetpoint: (value: number) => void;
  };
  rotor: { value: number; set: (value: number) => void; disabled: boolean };
  aerator: {
    value: number;
    set: (value: number) => void;
    disabled: boolean;
    /** True when no air compressor is piped to the sparger inlet. */
    needsAirSupply: boolean;
  };
  level: {
    fillUnits: number;
    getLiveFillUnits: () => number;
    capacityLiters: number;
    busy: boolean;
    transferAmountText: string;
    onTransferAmountChange: (value: string) => void;
    onFill: () => void;
    onDrain: () => void;
    fillDisabled: boolean;
    drainDisabled: boolean;
    fillActive: boolean;
    drainActive: boolean;
    readOnly: boolean;
  };
  /** Live vessel temperature (°C); null until a reading is available. */
  liveTempC: number | null;
  /** Live vessel pH; null until a reading is available. */
  livePh: number | null;
  vessel: BioreactorVesselState;
};

/**
 * Live state + actuator writes for one bioreactor: pumps, mixing, tank level
 * with fill/drain doses, realtime sync with other clients and level guards.
 * Returns null until the device's actuator states are loaded.
 *
 * Pass `utilitySupply` on the plant blueprint so jacket / air / dose controls
 * stay disabled until matching sources are piped in. Omit on the standalone
 * bioreactor page (local actuators only).
 */
export function useBioreactorController(
  device: DeviceWithAccess | null,
  user: AppUser,
  push: PushToast,
  utilitySupply?: ReactorUtilityAvailability | null,
): BioreactorController | null {
  const { t, i18n } = useTranslation();

  const [jacketOn, setJacketOn] = useState(false);
  const [doseOn, setDoseOn] = useState(false);
  const [acidVal, setAcidVal] = useState(false);
  const [baseVal, setBaseVal] = useState(false);
  const [tempSetpoint, setTempSetpointState] = useState(37);
  const [phSetpoint, setPhSetpointState] = useState(7);
  const [liveTempC, setLiveTempC] = useState<number | null>(null);
  const [livePh, setLivePh] = useState<number | null>(null);
  const [rotorVal, setRotorVal] = useState(0);
  const [aeratorVal, setAeratorVal] = useState(0);
  const [fillUnits, setFillUnitsState] = useState(
    Math.round(VESSEL_MAX_FILL_UNITS * 0.92),
  );
  const [isFillHeld, setIsFillHeld] = useState(false);
  const [isDrainHeld, setIsDrainHeld] = useState(false);
  const isFillHeldRef = useRef(false);
  const isDrainHeldRef = useRef(false);
  isFillHeldRef.current = isFillHeld;
  isDrainHeldRef.current = isDrainHeld;
  const [fillTargetUnits, setFillTargetUnits] = useState<number | null>(null);
  const [drainTargetUnits, setDrainTargetUnits] = useState<number | null>(null);
  /** Non-null while a plant pipe transfer owns this vessel's drain level. */
  const [plantDrainRate, setPlantDrainRate] = useState<number | null>(null);
  const fillTargetUnitsRef = useRef<number | null>(null);
  const drainTargetUnitsRef = useRef<number | null>(null);
  fillTargetUnitsRef.current = fillTargetUnits;
  drainTargetUnitsRef.current = drainTargetUnits;
  const plantDrainRateRef = useRef<number | null>(null);
  plantDrainRateRef.current = plantDrainRate;
  /** Non-null while a plant pipe pours into this vessel's inlet. */
  const [plantFeed, setPlantFeedState] = useState<PlantFeed | null>(null);
  const plantFeedRef = useRef<PlantFeed | null>(null);
  const setPlantFeed = useCallback((next: PlantFeed | null) => {
    // The ref answers within the same frame, before React re-renders.
    plantFeedRef.current = next;
    setPlantFeedState((current) =>
      current &&
      next &&
      current.mode === next.mode &&
      Math.abs(current.rate - next.rate) < 0.01 &&
      Math.abs(current.pipeSpeed - next.pipeSpeed) < 0.01
        ? current
        : next,
    );
  }, []);
  /** Latest plant delivery that came in while this vessel was draining itself. */
  const missedPlantLevelRef = useRef<PlantSinkLevelEvent | null>(null);
  /** Level the plant transfer booked for this tank when its stream ended. */
  const plantSettledUnitsRef = useRef<number | null>(null);
  const [isPipelineFeedPending, setIsPipelineFeedPending] = useState(false);
  const [transferAmountText, setTransferAmountText] = useState("");
  const [pumpsHydrated, setPumpsHydrated] = useState(false);
  const fillUnitsRef = useRef(fillUnits);
  /**
   * When false, ignore animation ticks / water writes briefly while the UI
   * detaches from one vessel and attaches to another.
   */
  const acceptsLevelTicksRef = useRef(true);
  const setFillUnits = useCallback((value: number) => {
    if (!acceptsLevelTicksRef.current) return;
    fillUnitsRef.current = value;
    setFillUnitsState(value);
  }, []);
  const transferJobRef = useRef<TransferJob | null>(null);
  /** True while fill/drain was started from a remote water_level write (phone / other tab). */
  const remoteLevelAnimRef = useRef(false);
  const remoteEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastStreamPersistAtRef = useRef(0);
  const lastStreamPercentRef = useRef<number | null>(null);
  /** Ignore realtime/poll water_level while this tab drives a local dose (avoids echo fights). */
  const suppressRemoteWaterUntilRef = useRef(0);
  /** Previous vessel — hand off in-flight transfers when switching devices. */
  const activeVesselRef = useRef<{
    id: string;
    role: string;
    volume_m3: number | null;
  } | null>(null);
  const inletAnimatingRef = useRef(false);
  const drainAnimatingRef = useRef(false);
  const levelBusyRef = useRef(false);
  const aeratorLowWarnedRef = useRef(false);
  const rotorLowWarnedRef = useRef(false);
  const sensorLowWarnedRef = useRef(false);
  const aeratorWasLowRef = useRef<boolean | null>(null);
  const rotorWasLowRef = useRef<boolean | null>(null);
  const sensorWasLowRef = useRef<boolean | null>(null);

  const { vesselShape, inletPipe, outletPipe } = useMemo(() => {
    const config = parseBioreactorConfig(device?.config);
    return {
      vesselShape: config.vessel_shape,
      inletPipe: config.piping.inlet,
      outletPipe: config.piping.outlet,
    };
  }, [device]);

  const flowGeom = useMemo(() => {
    const layout = layoutFromGeometry(defaultBioreactorGeometry(), vesselShape, {
      inlet: inletPipe,
      outlet: outletPipe,
    });
    return {
      inlet: {
        pipePathLength: layout.fillInlet.pipePathLength,
        columnHeight: layout.fillInlet.columnHeight,
      },
      drain: {
        pipePathLength: layout.outflow.pipePathLength,
        columnHeight: layout.outflow.columnHeight,
      },
      aeratorMinFillPercent: layout.aerator.minFillPercent,
      rotorMinFillPercent: layout.impeller.minFillPercent,
      sensorMinFillPercent: layout.sensors.minFillPercent,
    };
  }, [vesselShape, inletPipe, outletPipe]);

  const notifyTransferCompleteFromSnap = useCallback(
    (snap: LevelTransferSnapshot) => {
      const endUnits = snap.currentUnits;
      const deltaUnits =
        snap.kind === "fill"
          ? Math.max(0, endUnits - snap.startUnits)
          : Math.max(0, snap.startUnits - endUnits);
      const actualL = litersFromFillUnits(deltaUnits, snap.capacityL);
      const locale = i18n.language || "en";
      const actualLabel = formatLiters(actualL, locale);
      const requestedLabel = formatLiters(snap.requestedLiters, locale);
      const clipped =
        snap.requestedLiters - actualL > 0.05 ||
        (snap.kind === "fill" && endUnits >= VESSEL_MAX_FILL_UNITS - 0.05) ||
        (snap.kind === "drain" && endUnits <= 0.05);

      if (clipped && snap.requestedLiters - actualL > 0.05) {
        if (snap.kind === "fill") {
          push(
            "warning",
            t("process.fillLimitedTitle"),
            t("process.fillLimitedDetail", {
              actual: actualLabel,
              requested: requestedLabel,
            }),
          );
        } else {
          push(
            "warning",
            t("process.drainLimitedTitle"),
            t("process.drainLimitedDetail", {
              actual: actualLabel,
              requested: requestedLabel,
            }),
          );
        }
        return;
      }

      if (snap.kind === "fill") {
        push(
          "success",
          t("process.fillCompleteTitle"),
          t("process.fillCompleteDetail", { actual: actualLabel }),
        );
      } else {
        push(
          "success",
          t("process.drainCompleteTitle"),
          t("process.drainCompleteDetail", { actual: actualLabel }),
        );
      }
    },
    [i18n.language, push, t],
  );
  const notifyTransferCompleteFromSnapRef = useRef(notifyTransferCompleteFromSnap);
  notifyTransferCompleteFromSnapRef.current = notifyTransferCompleteFromSnap;

  const notifyTransferComplete = useCallback(
    (kind: "fill" | "drain") => {
      const job = transferJobRef.current;
      transferJobRef.current = null;
      if (!job || job.kind !== kind) return;
      notifyTransferCompleteFromSnap({
        deviceId: "",
        kind: job.kind,
        capacityL: job.capacityL,
        startUnits: job.startUnits,
        targetUnits: fillUnitsRef.current,
        requestedLiters: job.requestedLiters,
        currentUnits: fillUnitsRef.current,
        done: true,
      });
    },
    [notifyTransferCompleteFromSnap],
  );

  const clearRemoteEndTimer = useCallback(() => {
    if (remoteEndTimerRef.current != null) {
      clearTimeout(remoteEndTimerRef.current);
      remoteEndTimerRef.current = null;
    }
  }, []);

  const suppressRemoteWater = useCallback((ms: number) => {
    suppressRemoteWaterUntilRef.current = Math.max(
      suppressRemoteWaterUntilRef.current,
      Date.now() + ms,
    );
  }, []);

  const persistWaterLevel = useCallback(
    (fillUnits: number, { sensor = true }: { sensor?: boolean } = {}) => {
      if (!acceptsLevelTicksRef.current) return;
      if (!device || !canOperateDevice(device.role)) return;
      const capacityL = tankCapacityLiters(
        parseBioreactorConfig(device.config).volume_m3,
      );
      const percent = fillUnitsToStoredPercent(fillUnits, capacityL);
      // Echoes of our own writes must not start a second fill/drain on this tab.
      suppressRemoteWater(2500);
      insertSliderState(device.id, WATER_LEVEL_KEY, percent, user.id).catch(
        console.error,
      );
      if (sensor) {
        insertSensorReading(device.id, WATER_LEVEL_KEY, percent, user.id).catch(
          console.error,
        );
      }
    },
    [device, suppressRemoteWater, user.id],
  );

  const finishFillJob = useCallback(() => {
    // A plant pipe owns the stream: catching up with the level it has poured
    // so far is not the end — finishPlantFeed closes the inlet when it runs dry.
    if (plantFeedRef.current) return;
    if (remoteLevelAnimRef.current) {
      // Phone may still be streaming — wait briefly before closing the inlet.
      clearRemoteEndTimer();
      remoteEndTimerRef.current = setTimeout(() => {
        remoteEndTimerRef.current = null;
        setIsFillHeld(false);
        setFillTargetUnits(null);
        remoteLevelAnimRef.current = false;
      }, 550);
      return;
    }
    setIsFillHeld(false);
    setFillTargetUnits(null);
    notifyTransferComplete("fill");
    suppressRemoteWater(2500);
    persistWaterLevel(fillUnitsRef.current);
  }, [
    clearRemoteEndTimer,
    notifyTransferComplete,
    persistWaterLevel,
    suppressRemoteWater,
  ]);

  /** The plant pipe ran dry and the last water in the inlet has landed. */
  const finishPlantFeed = useCallback(() => {
    if (!plantFeedRef.current) return;
    setPlantFeed(null);
    isFillHeldRef.current = false;
    setIsFillHeld(false);
    setIsPipelineFeedPending(false);
    setFillTargetUnits(null);
    remoteLevelAnimRef.current = false;
    suppressRemoteWater(PLANT_FEED_SUPPRESS_MS);
    // Levels are stored in whole liters; end on the level the transfer wrote
    // for this tank, so a later read of it is not taken for a remote change.
    const settled = plantSettledUnitsRef.current ?? fillUnitsRef.current;
    plantSettledUnitsRef.current = null;
    if (device && acceptsLevelTicksRef.current) {
      const capacityL = tankCapacityLiters(
        parseBioreactorConfig(device.config).volume_m3,
      );
      const stored = storedPercentToFillUnits(
        fillUnitsToStoredPercent(settled, capacityL),
        capacityL,
      );
      if (stored !== fillUnitsRef.current) {
        fillUnitsRef.current = stored;
        setFillUnitsState(stored);
      }
    }
    notifyTransferComplete("fill");
  }, [device, notifyTransferComplete, setPlantFeed, suppressRemoteWater]);

  const finishDrainJob = useCallback(() => {
    // Leave the plant transfer running so volume still in the pipes can finish
    // traveling into connected reactors after this tank hits its drain target.
    if (remoteLevelAnimRef.current) {
      clearRemoteEndTimer();
      remoteEndTimerRef.current = setTimeout(() => {
        remoteEndTimerRef.current = null;
        setIsDrainHeld(false);
        setDrainTargetUnits(null);
        setPlantDrainRate(null);
        remoteLevelAnimRef.current = false;
      }, 550);
      return;
    }
    setIsDrainHeld(false);
    isDrainHeldRef.current = false;
    setDrainTargetUnits(null);
    // Keep plantDrainRate until the outlet has emptied (or a new drain starts).
    notifyTransferComplete("drain");
    suppressRemoteWater(2500);
    persistWaterLevel(fillUnitsRef.current);

    // Plant water that arrived while this tank was draining: a stream that is
    // still pouring picks up by itself, one that already ended is taken in now.
    const missed = missedPlantLevelRef.current;
    missedPlantLevelRef.current = null;
    if (
      missed &&
      !missed.feeding &&
      acceptsLevelTicksRef.current &&
      missed.units > fillUnitsRef.current + 0.05
    ) {
      setFillTargetUnits(Math.min(VESSEL_MAX_FILL_UNITS, missed.units));
      setIsFillHeld(true);
    }
  }, [
    clearRemoteEndTimer,
    notifyTransferComplete,
    persistWaterLevel,
    suppressRemoteWater,
  ]);

  const inletFill = useInletFillAnimation(
    fillUnits,
    setFillUnits,
    isFillHeld,
    flowGeom.inlet,
    {
      targetFillUnits: fillTargetUnits,
      onTargetReached: finishFillJob,
      // Plant water arrives at the pipe's own pace and speed.
      feed: plantFeed?.mode ?? null,
      onFeedReleased: finishPlantFeed,
      fillRate: plantFeed && plantFeed.rate > 0.01 ? plantFeed.rate : undefined,
      pipeSpeed: plantFeed?.pipeSpeed,
    },
  );
  const drainAnim = useDrainAnimation(
    fillUnits,
    setFillUnits,
    isDrainHeld,
    flowGeom.drain,
    {
      targetFillUnits: drainTargetUnits,
      onTargetReached: finishDrainJob,
      // Slow the column when plant pipes bottleneck the outflow.
      drainRate: plantDrainRate ?? undefined,
    },
  );
  inletAnimatingRef.current = inletFill.isAnimating;
  drainAnimatingRef.current = drainAnim.isAnimating;
  const drainOutletPrimedRef = useRef(false);
  const drainOutletClearedRef = useRef(true);
  drainOutletPrimedRef.current = drainAnim.outletPrimed;
  drainOutletClearedRef.current = drainAnim.outletCleared;
  const levelBusy =
    isFillHeld ||
    isDrainHeld ||
    isPipelineFeedPending ||
    inletFill.isAnimating ||
    drainAnim.isAnimating;
  levelBusyRef.current = levelBusy;

  // Load actuator states before mounting animations so already-on pumps /
  // set levels start in their steady state instead of replaying fill.
  useEffect(() => {
    if (!device) {
      activeVesselRef.current = null;
      setPumpsHydrated(false);
      return;
    }

    const prev = activeVesselRef.current;
    const switched = Boolean(prev && prev.id !== device.id);

    // Leave an in-flight dose running on the previous vessel — the command was
    // already issued. Detach this view, hand the remainder to a background job.
    if (switched && prev) {
      const meta = transferJobRef.current;
      const filling =
        isFillHeldRef.current && fillTargetUnitsRef.current != null;
      const draining =
        isDrainHeldRef.current && drainTargetUnitsRef.current != null;
      const kind = filling ? "fill" : draining ? "drain" : null;
      const target = filling
        ? fillTargetUnitsRef.current
        : draining
          ? drainTargetUnitsRef.current
          : null;

      acceptsLevelTicksRef.current = false;
      isFillHeldRef.current = false;
      isDrainHeldRef.current = false;

      if (
        kind &&
        target != null &&
        canOperateDevice(prev.role) &&
        !getLevelTransfer(prev.id)
      ) {
        const capacityL =
          meta?.capacityL ?? tankCapacityLiters(prev.volume_m3);
        startLevelTransfer({
          deviceId: prev.id,
          userId: user.id,
          kind,
          capacityL,
          startUnits: meta?.startUnits ?? fillUnitsRef.current,
          targetUnits: target,
          requestedLiters: meta?.requestedLiters ?? 0,
          currentUnits: fillUnitsRef.current,
          onComplete: (snap) => notifyTransferCompleteFromSnapRef.current(snap),
        });
      }

      clearRemoteEndTimer();
      remoteLevelAnimRef.current = false;
      transferJobRef.current = null;
      setIsFillHeld(false);
      setIsDrainHeld(false);
      setIsPipelineFeedPending(false);
      setFillTargetUnits(null);
      setDrainTargetUnits(null);
      setPlantFeed(null);
      setPlantDrainRate(null);
      suppressRemoteWaterUntilRef.current = 0;
      lastStreamPersistAtRef.current = 0;
      lastStreamPercentRef.current = null;
    }

    activeVesselRef.current = {
      id: device.id,
      role: device.role,
      volume_m3: parseBioreactorConfig(device.config).volume_m3,
    };

    let cancelled = false;
    setPumpsHydrated(false);

    const attachBackgroundJob = () => {
      const job = getLevelTransfer(device.id);
      if (!job) return false;
      // Job owns the tank level + DB writes. Keep local fill/drain held off so
      // inlet/drain animations don't double-advance the same dose.
      setFillUnits(job.currentUnits);
      setIsFillHeld(false);
      setIsDrainHeld(false);
      setFillTargetUnits(null);
      setDrainTargetUnits(null);
      transferJobRef.current = null;
      suppressRemoteWater(300_000);
      return true;
    };

    Promise.all([
      getLatestSwitchState(device.id, "switchJacketPump"),
      getLatestSwitchState(device.id, "switchWarmWaterPump"),
      getLatestSwitchState(device.id, "switchColdWaterPump"),
      getLatestSwitchState(device.id, "switchDoseControl"),
      getLatestSwitchState(device.id, "switchAcidPump"),
      getLatestSwitchState(device.id, "switchBasePump"),
      getLatestSliderState(device.id, WATER_LEVEL_KEY),
      getLatestSliderState(device.id, "aerator"),
      getLatestSliderState(device.id, "rotor"),
      getLatestSliderState(device.id, "temperature_setpoint"),
      getLatestSliderState(device.id, "ph_setpoint"),
      getLatestSensorReading(device.id, "temperature"),
      getLatestSensorReading(device.id, "ph"),
    ])
      .then(
        ([
          jacket,
          warm,
          cold,
          doseControl,
          acid,
          base,
          waterLevel,
          aerator,
          rotor,
          setpoint,
          phSp,
          temperature,
          ph,
        ]) => {
        if (cancelled) return;
        setJacketOn(Boolean(jacket) || Boolean(warm) || Boolean(cold));
        setAcidVal(Boolean(acid));
        setBaseVal(Boolean(base));
        // Master dose enable, or legacy acid/base left on from older UIs.
        setDoseOn(Boolean(doseControl) || Boolean(acid) || Boolean(base));
        const sp = Number(setpoint);
        if (Number.isFinite(sp) && sp > 0) setTempSetpointState(sp);
        const phSet = Number(phSp);
        if (Number.isFinite(phSet) && phSet > 0) setPhSetpointState(phSet);
        setLiveTempC(
          temperature == null || !Number.isFinite(temperature)
            ? null
            : temperature,
        );
        setLivePh(ph == null || !Number.isFinite(ph) ? null : ph);
        acceptsLevelTicksRef.current = true;
        if (!attachBackgroundJob()) {
          const percent = Math.min(100, Math.max(0, Number(waterLevel)));
          const capacityL = tankCapacityLiters(
            parseBioreactorConfig(device.config).volume_m3,
          );
          setFillUnits(storedPercentToFillUnits(percent, capacityL));
        }
        setAeratorVal(Number(aerator));
        setRotorVal(Number(rotor));
      })
      .catch((error) => console.log(error))
      .finally(() => {
        if (!cancelled) {
          acceptsLevelTicksRef.current = true;
          setPumpsHydrated(true);
        }
      });

    return () => {
      cancelled = true;
    };
    // Only re-hydrate when the selected vessel changes. Unstable callback
    // identities used to retrigger this every render and cancel the fetch,
    // leaving the UI stuck on "Loading your bioreactor...".
    // eslint-disable-next-line react-hooks/exhaustive-deps -- device fields read for the active id only
  }, [device?.id, user.id]);

  // Follow a background transfer when this vessel is on screen again.
  useEffect(() => {
    if (!device || !pumpsHydrated) return;
    if (!getLevelTransfer(device.id)) return;

    return subscribeLevelTransfer(device.id, (snap) => {
      if (!acceptsLevelTicksRef.current) return;
      setFillUnits(snap.currentUnits);
      if (!snap.done) return;
      setIsFillHeld(false);
      setIsDrainHeld(false);
      setFillTargetUnits(null);
      setDrainTargetUnits(null);
      transferJobRef.current = null;
      suppressRemoteWater(2500);
    });
  }, [device?.id, pumpsHydrated, setFillUnits, suppressRemoteWater]);

  // Keep vessel fill in sync with mobile / other tabs so level guards agree.
  // Remote level changes play the same inlet fill / drain animation as a local dose.
  useEffect(() => {
    if (!device || !pumpsHydrated) return;

    let cancelled = false;

    const capacityL = tankCapacityLiters(
      parseBioreactorConfig(device.config).volume_m3,
    );
    // ~0.25 L in fill-units — small enough to notice a 1 L remote step.
    const minDeltaUnits = Math.max(
      0.05,
      (0.25 / Math.max(capacityL, 1)) * VESSEL_MAX_FILL_UNITS,
    );

    const applyWaterPercent = (percent: number) => {
      if (cancelled) return;
      // Background job (possibly started on this vessel earlier) owns DB writes.
      if (hasLevelTransfer(device.id)) return;
      // A plant pipe is pouring in; its transfer job owns the stored level.
      if (plantFeedRef.current) return;
      // Local dose (and its write echoes) own the level on this tab.
      if (Date.now() < suppressRemoteWaterUntilRef.current) return;

      const next = storedPercentToFillUnits(percent, capacityL);
      const current = fillUnitsRef.current;

      // Already following a remote stream — chase the latest published level.
      if (remoteLevelAnimRef.current) {
        if (isFillHeldRef.current && next > current + minDeltaUnits) {
          clearRemoteEndTimer();
          setFillTargetUnits(next);
          return;
        }
        if (isDrainHeldRef.current && next < current - minDeltaUnits) {
          clearRemoteEndTimer();
          setDrainTargetUnits(next);
          return;
        }
        if (isFillHeldRef.current || isDrainHeldRef.current) return;
      }

      // Don't interrupt a transfer this tab started (or pipe retreat still running).
      if (
        isFillHeldRef.current ||
        isDrainHeldRef.current ||
        inletAnimatingRef.current ||
        drainAnimatingRef.current
      ) {
        return;
      }

      if (Math.abs(next - current) < minDeltaUnits) return;

      remoteLevelAnimRef.current = true;
      transferJobRef.current = null;
      clearRemoteEndTimer();
      if (next > current) {
        setDrainTargetUnits(null);
        setIsDrainHeld(false);
        setFillTargetUnits(next);
        setIsFillHeld(true);
      } else {
        setFillTargetUnits(null);
        setIsFillHeld(false);
        setDrainTargetUnits(next);
        setIsDrainHeld(true);
      }
    };

    const pull = () => {
      if (Date.now() < suppressRemoteWaterUntilRef.current) return;
      if (
        isFillHeldRef.current ||
        isDrainHeldRef.current ||
        inletAnimatingRef.current ||
        drainAnimatingRef.current
      ) {
        return;
      }
      getLatestSliderState(device.id, WATER_LEVEL_KEY)
        .then((state) => {
          applyWaterPercent(Number(state));
        })
        .catch((error) => console.log(error));
    };

    const unsubscribe = subscribeDeviceActuators(device.id, (change) => {
      if (cancelled) return;
      if (change) {
        if (change.kind !== "slider" || change.name !== WATER_LEVEL_KEY) return;
        applyWaterPercent(Number(change.state));
        return;
      }
      pull();
    });

    return () => {
      cancelled = true;
      clearRemoteEndTimer();
      unsubscribe();
    };
  }, [clearRemoteEndTimer, device, pumpsHydrated]);

  // Plant pipe deliveries on this tab: drive the inlet fill animation locally
  // (DB realtime alone is too late / often silent for the same client).
  useEffect(() => {
    if (!device || !pumpsHydrated) return;

    const minDeltaUnits = 0.05;
    return subscribePlantSinkLevel(device.id, (event) => {
      if (!acceptsLevelTicksRef.current) return;
      // Source tank owns the drain; don't fight it with a fill. The delivery
      // is picked up once the drain is done (see finishDrainJob).
      if (isDrainHeldRef.current) {
        missedPlantLevelRef.current = event;
        return;
      }
      missedPlantLevelRef.current = null;
      // The transfer job stores this tank's level while it pours.
      suppressRemoteWater(PLANT_FEED_SUPPRESS_MS);

      const next = Math.min(VESSEL_MAX_FILL_UNITS, Math.max(0, event.units));
      // Chase the shared plant sink — dual drains accumulate into one level.
      // Compare against the live fill target (not only painted units) so a
      // second merger stream isn't ignored while the inlet is still animating.
      const current = Math.max(
        fillUnitsRef.current,
        fillTargetUnitsRef.current ?? 0,
      );
      const target = Math.max(next, current);
      const feed = plantFeedRef.current;

      if (event.feeding) {
        // Water is at the inlet: open the stream at the pipe's pace, even
        // before the first liter has been booked onto the level.
        plantSettledUnitsRef.current = null;
        remoteLevelAnimRef.current = true;
        if (transferJobRef.current?.kind !== "fill") {
          transferJobRef.current = null;
        }
        setIsPipelineFeedPending(false);
        clearRemoteEndTimer();
        setDrainTargetUnits(null);
        setIsDrainHeld(false);
        setFillTargetUnits(target);
        setIsFillHeld(true);
        setPlantFeed({
          mode: "hold",
          rate: event.rate > 0.01 ? event.rate : (feed?.rate ?? 0),
          pipeSpeed: event.pipeSpeed / PLANT_DRAWING_SCALE,
        });
        return;
      }

      if (feed) {
        // The pipe ran dry: the water already in the inlet lands, then it
        // closes on the level the transfer booked for this tank.
        plantSettledUnitsRef.current = next;
        setFillTargetUnits(Math.max(next, fillUnitsRef.current));
        if (feed.mode !== "release") setPlantFeed({ ...feed, mode: "release" });
        return;
      }

      // A level change with no stream open (rounding top-up after the end).
      if (next <= current + minDeltaUnits) return;
      remoteLevelAnimRef.current = true;
      transferJobRef.current = null;
      clearRemoteEndTimer();
      setDrainTargetUnits(null);
      setIsDrainHeld(false);
      setFillTargetUnits(next);
      setIsFillHeld(true);
    });
  }, [clearRemoteEndTimer, device, pumpsHydrated, setPlantFeed, suppressRemoteWater]);

  // A drain into this vessel starts from the level it shows (or is draining
  // down to), not from a stored value that may lag behind.
  useEffect(() => {
    const id = device?.id;
    if (!id || !pumpsHydrated) return;
    return registerPlantLevelProbe(id, () =>
      isDrainHeldRef.current && drainTargetUnitsRef.current != null
        ? drainTargetUnitsRef.current
        : Math.max(fillUnitsRef.current, fillTargetUnitsRef.current ?? 0),
    );
  }, [device?.id, pumpsHydrated]);

  // A drain whose vessel leaves the screen stops feeding the pipes; the water
  // already in them still reaches the receivers.
  useEffect(() => {
    const id = device?.id;
    if (!id) return;
    return () => releasePlantDrainSource(id);
  }, [device?.id]);

  // Publish live water_level while this tab runs a local fill/drain so the phone
  // can animate in parallel (sensor history still written once at the end).
  useEffect(() => {
    if (!acceptsLevelTicksRef.current) return;
    if (!device || !canOperateDevice(device.role)) return;
    // Background job already streams for this vessel.
    if (hasLevelTransfer(device.id)) return;
    if (remoteLevelAnimRef.current) return;
    if (!isFillHeld && !isDrainHeld) return;

    const capacityL = tankCapacityLiters(
      parseBioreactorConfig(device.config).volume_m3,
    );
    const percent = fillUnitsToStoredPercent(fillUnits, capacityL);
    const now = performance.now();
    if (now - lastStreamPersistAtRef.current < 280) return;
    // Stream at least every ~1 L so a 1 L dose is visible on the other client.
    const minStep = capacityL > 0 ? (1 / capacityL) * 100 : 1;
    if (
      lastStreamPercentRef.current != null &&
      Math.abs(percent - lastStreamPercentRef.current) < minStep * 0.9
    ) {
      return;
    }
    lastStreamPersistAtRef.current = now;
    lastStreamPercentRef.current = percent;
    persistWaterLevel(fillUnits, { sensor: false });
  }, [device, fillUnits, isDrainHeld, isFillHeld, persistWaterLevel]);

  const parseTransferLiters = (capacityL: number): number | null => {
    const normalized = transferAmountText.trim().replace(",", ".");
    if (!normalized) return null;
    const value = Number(normalized);
    if (!Number.isFinite(value) || value <= 0) return null;
    if (capacityL > 0) return Math.min(value, capacityL);
    return value;
  };

  const onTransferAmountChange = (value: string) => {
    const capacityL = device
      ? tankCapacityLiters(parseBioreactorConfig(device.config).volume_m3)
      : DEFAULT_TANK_CAPACITY_L;
    setTransferAmountText(clampTransferAmountInput(value, capacityL));
  };

  const notifyFlowBlock = (reason: FillBlockReason | null | undefined) => {
    if (reason === "closed_valve") {
      push(
        "warning",
        t("piping.blockedClosedValveTitle"),
        t("piping.blockedClosedValveDetail"),
      );
    } else if (reason === "stopped_pump") {
      push(
        "warning",
        t("piping.blockedStoppedPumpTitle"),
        t("piping.blockedStoppedPumpDetail"),
      );
    } else if (reason === "uphill_no_head") {
      push(
        "warning",
        t("piping.blockedUphillTitle"),
        t("piping.blockedUphillDetail"),
      );
    } else if (reason === "no_source") {
      push(
        "warning",
        t("piping.blockedNoSourceTitle"),
        t("piping.blockedNoSourceDetail"),
      );
    } else if (reason === "upstream_empty") {
      push(
        "warning",
        t("piping.blockedUpstreamEmptyTitle"),
        t("piping.blockedUpstreamEmptyDetail"),
      );
    } else {
      push(
        "warning",
        t("piping.blockedDeadEndTitle"),
        t("piping.blockedDeadEndDetail"),
      );
    }
  };

  const promptEquipmentFixes = (
    fixes: EquipmentFixItem[],
    onAccepted: () => void,
  ) => {
    const names = fixes
      .map((f) => {
        const stateLabel =
          f.kind === "pump" ? t("piping.stateOff") : t("piping.stateClosed");
        return `${f.name} (${stateLabel})`;
      })
      .join(", ");
    push(
      "warning",
      t("piping.fixPromptTitle"),
      t("piping.fixPromptDetail", { names }),
      {
        acceptLabel: t("piping.toastAccept"),
        declineLabel: t("piping.toastDecline"),
        onAccept: () => {
          for (const fix of fixes) {
            window.dispatchEvent(
              new CustomEvent("bp-patch-fitting", {
                detail: { deviceId: fix.deviceId, patch: fix.patch },
              }),
            );
          }
          onAccepted();
        },
      },
    );
  };

  const runDrainNow = (litersToDrain: number): boolean => {
    if (!device || !canOperateDevice(device.role)) return false;
    if (hasLevelTransfer(device.id)) return false;
    if (isDrainHeldRef.current) {
      isDrainHeldRef.current = false;
      setIsDrainHeld(false);
      setDrainTargetUnits(null);
      setPlantDrainRate(null);
    }
    if (
      isFillHeldRef.current ||
      inletAnimatingRef.current ||
      drainAnimatingRef.current
    ) {
      return false;
    }
    const capacityL = tankCapacityLiters(
      parseBioreactorConfig(device.config).volume_m3,
    );
    const startUnits = fillUnitsRef.current;
    if (startUnits <= 0.05) return false;
    const startLiters = fillUnitsToLiters(startUnits, capacityL);
    const targetLiters = Math.max(0, startLiters - litersToDrain);
    if (targetLiters >= startLiters) return false;
    const actualDrainLiters = startLiters - targetLiters;
    const target = storedPercentToFillUnits(
      (targetLiters / capacityL) * 100,
      capacityL,
    );

    const graph = getPlantFlowGraph(device.plant_id);
    const plan = planDownstreamDrain(
      graph,
      device.id,
      startUnits / VESSEL_MAX_FILL_UNITS,
    );
    if (plan.status === "blocked" || plan.status === "needs_fix") {
      return false;
    }

    remoteLevelAnimRef.current = false;
    clearRemoteEndTimer();
    lastStreamPersistAtRef.current = 0;
    lastStreamPercentRef.current = null;
    suppressRemoteWater(300_000);
    transferJobRef.current = {
      kind: "drain",
      startUnits,
      requestedLiters: actualDrainLiters,
      capacityL,
    };
    setFillTargetUnits(null);
    setIsFillHeld(false);
    setPlantDrainRate(null);
    setDrainTargetUnits(target);
    isDrainHeldRef.current = true;
    setIsDrainHeld(true);
    shiftPlantSinkLevel(device.id, target - startUnits);

    if (plan.status !== "ready" || !graph) return true;

    const preview = plan.flow;
    if (preview.totalRate > 0.01 || preview.sinks.length > 0) {
      setPlantDrainRate(liveDrainRateForFront(preview, 0));
      if (preview.sprinkleOnly) {
        push(
          "info",
          t("piping.drainAtmosphereTitle"),
          t("piping.drainAtmosphereDetail"),
        );
      }
    }

    const sinkLevels: Record<string, { capacityL: number }> = {};
    for (const peer of graph.devices) {
      if (peer.type !== "bioreactor" || peer.id === device.id) continue;
      sinkLevels[peer.id] = {
        capacityL: tankCapacityLiters(
          parseBioreactorConfig(peer.config).volume_m3,
        ),
      };
    }

    startPlantDrainTransfer({
      sourceDeviceId: device.id,
      userId: user.id,
      plantId: device.plant_id,
      graph,
      sourceCapacityL: capacityL,
      sinkLevels,
      getSourceUnits: () => fillUnitsRef.current,
      getOutletPrimed: () => drainOutletPrimedRef.current,
      getOutletCleared: () => drainOutletClearedRef.current,
      pipeSpeed: drainPipeSpeed(flowGeom.drain) * PLANT_DRAWING_SCALE,
      startUnits,
      targetUnits: target,
      requestedUnits: (actualDrainLiters / capacityL) * VESSEL_MAX_FILL_UNITS,
      onLiveRate: (rate) => setPlantDrainRate(rate),
      onBlockedMidDrain: (reason) => {
        const halted = fillUnitsRef.current;
        setDrainTargetUnits(halted);
        isDrainHeldRef.current = false;
        setIsDrainHeld(false);
        setPlantDrainRate(null);
        notifyFlowBlock(reason);
      },
      onSourceReleased: () => setPlantDrainRate(null),
    });

    // Reactors that are not on screen start from their stored level.
    const offscreen = Object.keys(sinkLevels).filter(
      (id) => !hasPlantLevelProbe(id),
    );
    if (offscreen.length === 0) return true;
    void (async () => {
      const next: Record<string, { capacityL: number; units: number }> = {};
      await Promise.all(
        offscreen.map(async (id) => {
          const peerCap = sinkLevels[id]?.capacityL ?? DEFAULT_TANK_CAPACITY_L;
          try {
            const percent = await getLatestSliderState(id, WATER_LEVEL_KEY);
            next[id] = {
              capacityL: peerCap,
              units: storedPercentToFillUnits(percent, peerCap),
            };
          } catch {
            next[id] = { capacityL: peerCap, units: 0 };
          }
        }),
      );
      patchPlantDrainSinkLevels(device.id, next);
    })();
    return true;
  };

  const runDrainNowRef = useRef(runDrainNow);
  runDrainNowRef.current = runDrainNow;

  useEffect(() => {
    const id = device?.id;
    if (!id || !pumpsHydrated) return;
    return registerPlantPeerDrainTrigger(id, (requestedLiters) =>
      runDrainNowRef.current(requestedLiters),
    );
  }, [device?.id, pumpsHydrated]);

  const runFillNow = (litersToFill: number): boolean => {
    if (!device || !canOperateDevice(device.role)) return false;
    if (hasLevelTransfer(device.id) || isDeviceInPlantDrain(device.id)) {
      return false;
    }
    if (
      isFillHeldRef.current ||
      isDrainHeldRef.current ||
      inletAnimatingRef.current ||
      drainAnimatingRef.current
    ) {
      return false;
    }
    const capacityL = tankCapacityLiters(
      parseBioreactorConfig(device.config).volume_m3,
    );
    const startUnits = fillUnitsRef.current;
    if (startUnits >= VESSEL_MAX_FILL_UNITS - 0.05) return false;
    const startLiters = fillUnitsToLiters(startUnits, capacityL);
    const targetLiters = Math.min(capacityL, startLiters + litersToFill);
    const actualDoseLiters = targetLiters - startLiters;
    if (actualDoseLiters <= 0) return false;
    const target = storedPercentToFillUnits(
      (targetLiters / capacityL) * 100,
      capacityL,
    );

    const graph = getPlantFlowGraph(device.plant_id);
    const plan = planUpstreamFill(graph, device.id);

    if (plan.status === "unpiped") {
      remoteLevelAnimRef.current = false;
      clearRemoteEndTimer();
      lastStreamPersistAtRef.current = 0;
      lastStreamPercentRef.current = null;
      suppressRemoteWater(300_000);
      transferJobRef.current = {
        kind: "fill",
        startUnits,
        requestedLiters: litersToFill,
        capacityL,
      };
      setDrainTargetUnits(null);
      setIsDrainHeld(false);
      setFillTargetUnits(target);
      isFillHeldRef.current = true;
      setIsFillHeld(true);
      return true;
    }

    if (plan.status !== "ready" || !graph) return false;

    clearRemoteEndTimer();
    lastStreamPersistAtRef.current = 0;
    lastStreamPercentRef.current = null;
    suppressRemoteWater(300_000);
    transferJobRef.current = {
      kind: "fill",
      startUnits,
      requestedLiters: litersToFill,
      capacityL,
    };
    setDrainTargetUnits(null);
    setIsDrainHeld(false);
    setIsPipelineFeedPending(true);

    if (plan.sourceKind === "water_source") {
      const sinkLevels: Record<string, { capacityL: number; units?: number }> =
        {};
      for (const peer of graph.devices) {
        if (peer.type !== "bioreactor") continue;
        const peerCap = tankCapacityLiters(
          parseBioreactorConfig(peer.config).volume_m3,
        );
        sinkLevels[peer.id] =
          peer.id === device.id
            ? { capacityL: peerCap, units: startUnits }
            : { capacityL: peerCap };
      }

      startPlantSourceDoseTransfer({
        sourceDeviceId: plan.sourceDeviceId,
        targetReactorId: device.id,
        requestedLiters: actualDoseLiters,
        userId: user.id,
        plantId: device.plant_id,
        graph,
        sinkLevels,
        onBlockedMidDrain: (reason) => {
          setIsPipelineFeedPending(false);
          transferJobRef.current = null;
          notifyFlowBlock(reason);
        },
        onComplete: () => {
          setIsPipelineFeedPending(false);
        },
      });
      return true;
    }

    const triggered = triggerPlantPeerDrain(
      plan.sourceDeviceId,
      actualDoseLiters,
    );
    if (!triggered) {
      setIsPipelineFeedPending(false);
      transferJobRef.current = null;
      notifyFlowBlock("upstream_empty");
      return false;
    }
    return true;
  };

  /**
   * The Fill button, and the AI agent after the user pressed Allow. A button passes its
   * click event, the agent passes the liters; only a number counts as the amount.
   */
  const startFill = (litersOverride?: unknown): TransferStatus => {
    if (!device || !canOperateDevice(device.role)) return "refused";
    if (hasLevelTransfer(device.id) || isDeviceInPlantDrain(device.id)) {
      return "busy";
    }
    if (
      isFillHeld ||
      isDrainHeld ||
      isPipelineFeedPending ||
      inletFill.isAnimating ||
      drainAnim.isAnimating
    ) {
      return "busy";
    }
    const capacityL = tankCapacityLiters(
      parseBioreactorConfig(device.config).volume_m3,
    );
    const liters =
      typeof litersOverride === "number" &&
      Number.isFinite(litersOverride) &&
      litersOverride > 0
        ? Math.min(litersOverride, capacityL)
        : parseTransferLiters(capacityL);
    if (liters == null) return "refused";
    const startUnits = fillUnitsRef.current;
    if (startUnits >= VESSEL_MAX_FILL_UNITS - 0.05) {
      push("warning", t("process.tankFullTitle"), t("process.tankFullDetail"));
      return "full";
    }
    const startLiters = fillUnitsToLiters(startUnits, capacityL);
    const targetLiters = Math.min(capacityL, startLiters + liters);
    if (targetLiters <= startLiters) {
      push("warning", t("process.tankFullTitle"), t("process.tankFullDetail"));
      return "full";
    }

    const graph = getPlantFlowGraph(device.plant_id);
    const plan = planUpstreamFill(graph, device.id);

    if (plan.status === "needs_fix") {
      promptEquipmentFixes(plan.fixes, () => {
        runFillNow(liters);
      });
      return "needs_fix";
    }
    if (plan.status === "blocked") {
      notifyFlowBlock(plan.reason);
      return "blocked";
    }

    return runFillNow(liters) ? "started" : "refused";
  };

  /** The Drain button, and the AI agent after the user pressed Allow (see startFill). */
  const startDrain = (litersOverride?: unknown): TransferStatus => {
    if (!device || !canOperateDevice(device.role)) return "refused";
    if (hasLevelTransfer(device.id)) return "busy";
    if (isDrainHeld) {
      isDrainHeldRef.current = false;
      setIsDrainHeld(false);
      setDrainTargetUnits(null);
      setPlantDrainRate(null);
    }
    if (
      isFillHeld ||
      isPipelineFeedPending ||
      inletFill.isAnimating ||
      drainAnim.isAnimating
    ) {
      return "busy";
    }
    const capacityL = tankCapacityLiters(
      parseBioreactorConfig(device.config).volume_m3,
    );
    const liters =
      typeof litersOverride === "number" &&
      Number.isFinite(litersOverride) &&
      litersOverride > 0
        ? Math.min(litersOverride, capacityL)
        : parseTransferLiters(capacityL);
    if (liters == null) return "refused";
    const startUnits = fillUnitsRef.current;
    if (startUnits <= 0.05) {
      push("warning", t("process.tankEmptyTitle"), t("process.tankEmptyDetail"));
      return "empty";
    }
    const startLiters = fillUnitsToLiters(startUnits, capacityL);
    const targetLiters = Math.max(0, startLiters - liters);
    if (targetLiters >= startLiters) {
      push("warning", t("process.tankEmptyTitle"), t("process.tankEmptyDetail"));
      return "empty";
    }

    const graph = getPlantFlowGraph(device.plant_id);
    const plan = planDownstreamDrain(
      graph,
      device.id,
      startUnits / VESSEL_MAX_FILL_UNITS,
    );

    if (plan.status === "needs_fix") {
      promptEquipmentFixes(plan.fixes, () => {
        runDrainNow(liters);
      });
      return "needs_fix";
    }
    if (plan.status === "blocked") {
      notifyFlowBlock(plan.reason);
      return "blocked";
    }

    return runDrainNow(liters) ? "started" : "refused";
  };

  // The AI agent starts a fill or drain through the same functions as the buttons.
  const startFillRef = useRef(startFill);
  startFillRef.current = startFill;
  const startDrainRef = useRef(startDrain);
  startDrainRef.current = startDrain;
  const liveFillUnitsRef = useRef<() => number>(() => fillUnitsRef.current);
  useEffect(() => {
    const id = device?.id;
    if (!id || !pumpsHydrated) return;
    return registerTransferHandler(id, {
      fill: (liters) => startFillRef.current(liters),
      drain: (liters) => startDrainRef.current(liters),
      levelPercent: () => (liveFillUnitsRef.current() / VESSEL_MAX_FILL_UNITS) * 100,
    });
  }, [device?.id, pumpsHydrated]);

  // Shut off aeration only when the level drops below the sparger (edge), so
  // clients don't keep writing 0 and fighting remote setpoints.
  useEffect(() => {
    if (!device || !pumpsHydrated) return;
    if (!canOperateDevice(device.role)) return;

    const config = parseBioreactorConfig(device.config);
    if (!config.equipment.aerator) return;

    const levelPercent = fillUnitsToPercent(fillUnits);
    const tooLow = levelPercent <= flowGeom.aeratorMinFillPercent;
    // Track edges during a dose, but don't toast/zero until it settles.
    if (levelBusy) {
      aeratorWasLowRef.current = tooLow;
      return;
    }
    const wasLow = aeratorWasLowRef.current;

    if (wasLow === null) {
      aeratorWasLowRef.current = tooLow;
      if (!tooLow || aeratorVal <= 0) return;
      // Hydrated already-low with aerator on — shut off once.
    } else if (wasLow && !tooLow) {
      aeratorWasLowRef.current = false;
      aeratorLowWarnedRef.current = false;
      push(
        "success",
        t("process.aeratorLevelOk"),
        t("process.aeratorLevelOkDetail"),
      );
      return;
    } else {
      aeratorWasLowRef.current = tooLow;
      // Already low, or still high: don't re-zero on remote aerator writes.
      if (!tooLow || wasLow === true) {
        if (!tooLow) aeratorLowWarnedRef.current = false;
        return;
      }
    }

    if (aeratorVal <= 0) return;

    setAeratorVal(0);
    insertSliderState(device.id, "aerator", 0, user.id).catch(console.error);

    if (!aeratorLowWarnedRef.current) {
      aeratorLowWarnedRef.current = true;
      push(
        "warning",
        t("process.aeratorLevelTooLow"),
        t("process.aeratorLevelTooLowDetail"),
      );
    }
  }, [
    device,
    fillUnits,
    flowGeom.aeratorMinFillPercent,
    levelBusy,
    pumpsHydrated,
    push,
    t,
    user.id,
    aeratorVal,
  ]);

  // Shut off mixing only when the level drops below the lower impeller (edge).
  useEffect(() => {
    if (!device || !pumpsHydrated) return;
    if (!canOperateDevice(device.role)) return;

    const config = parseBioreactorConfig(device.config);
    if (!config.equipment.stirrer) return;

    const levelPercent = fillUnitsToPercent(fillUnits);
    const tooLow = levelPercent <= flowGeom.rotorMinFillPercent;
    if (levelBusy) {
      rotorWasLowRef.current = tooLow;
      return;
    }
    const wasLow = rotorWasLowRef.current;

    if (wasLow === null) {
      rotorWasLowRef.current = tooLow;
      if (!tooLow || rotorVal <= 0) return;
    } else if (wasLow && !tooLow) {
      rotorWasLowRef.current = false;
      rotorLowWarnedRef.current = false;
      push(
        "success",
        t("process.rotorLevelOk"),
        t("process.rotorLevelOkDetail"),
      );
      return;
    } else {
      rotorWasLowRef.current = tooLow;
      if (!tooLow || wasLow === true) {
        if (!tooLow) rotorLowWarnedRef.current = false;
        return;
      }
    }

    if (rotorVal <= 0) return;

    setRotorVal(0);
    insertSliderState(device.id, "rotor", 0, user.id).catch(console.error);

    if (!rotorLowWarnedRef.current) {
      rotorLowWarnedRef.current = true;
      push(
        "warning",
        t("process.rotorLevelTooLow"),
        t("process.rotorLevelTooLowDetail"),
      );
    }
  }, [
    device,
    fillUnits,
    flowGeom.rotorMinFillPercent,
    levelBusy,
    pumpsHydrated,
    push,
    rotorVal,
    t,
    user.id,
  ]);

  // Warn when pH / temperature probe tips sit above the liquid; toast when recovered.
  useEffect(() => {
    if (!device || !pumpsHydrated) return;

    const config = parseBioreactorConfig(device.config);
    const hasTemp = config.equipment.sensor_temperature;
    const hasPh = config.equipment.sensor_ph;
    if (!hasTemp && !hasPh) return;

    const levelPercent = fillUnitsToPercent(fillUnits);
    const tooLow = levelPercent <= flowGeom.sensorMinFillPercent;
    if (levelBusy) {
      sensorWasLowRef.current = tooLow;
      return;
    }

    if (sensorWasLowRef.current === null) {
      sensorWasLowRef.current = tooLow;
    } else if (sensorWasLowRef.current && !tooLow) {
      const okKey =
        hasTemp && hasPh
          ? "process.sensorLevelOkBoth"
          : hasTemp
            ? "process.sensorLevelOkTemp"
            : "process.sensorLevelOkPh";
      push("success", t(okKey), t("process.sensorLevelOkDetail"));
      sensorLowWarnedRef.current = false;
    }
    sensorWasLowRef.current = tooLow;

    if (!tooLow) {
      sensorLowWarnedRef.current = false;
      return;
    }

    if (sensorLowWarnedRef.current) return;
    sensorLowWarnedRef.current = true;

    const titleKey =
      hasTemp && hasPh
        ? "process.sensorLevelTooLowBoth"
        : hasTemp
          ? "process.sensorLevelTooLowTemp"
          : "process.sensorLevelTooLowPh";

    push("warning", t(titleKey), t("process.sensorLevelTooLowDetail"));
  }, [
    device,
    fillUnits,
    flowGeom.sensorMinFillPercent,
    levelBusy,
    pumpsHydrated,
    push,
    t,
  ]);

  const gateUtilities = utilitySupply != null;
  const hasJacketSupply = !gateUtilities || Boolean(utilitySupply?.jacket);
  const hasAirSupply = !gateUtilities || Boolean(utilitySupply?.air);
  const hasAcidSupply = !gateUtilities || Boolean(utilitySupply?.acid);
  const hasBaseSupply = !gateUtilities || Boolean(utilitySupply?.base);

  // Poll the same temperature / pH sensor channels the charts plot so jacket
  // and dosing track the live graph series (sensors.name = temperature | ph).
  useEffect(() => {
    if (!device || !pumpsHydrated) return;
    const eq = parseBioreactorConfig(device.config).equipment;
    const needTemp = eq.thermal_jacket && eq.sensor_temperature;
    const needPh = eq.dosing && eq.sensor_ph;
    if (!needTemp && !needPh) return;

    let cancelled = false;
    const pull = () => {
      const jobs: Promise<void>[] = [];
      if (needTemp) {
        jobs.push(
          getLatestSensorReading(device.id, "temperature")
            .then((value) => {
              if (cancelled) return;
              setLiveTempC(
                value == null || !Number.isFinite(value) ? null : value,
              );
            })
            .catch(() => {}),
        );
      }
      if (needPh) {
        jobs.push(
          getLatestSensorReading(device.id, "ph")
            .then((value) => {
              if (cancelled) return;
              setLivePh(
                value == null || !Number.isFinite(value) ? null : value,
              );
            })
            .catch(() => {}),
        );
      }
      return Promise.all(jobs);
    };
    pull();
    // Instant sub-60ms live PLC stream + 10s durable DB fallback
    const unsubLive = subscribePlcLive(device.id, (snap) => {
      if (cancelled) return;
      if (needTemp && typeof snap.sensors.temperature === "number") {
        setLiveTempC(snap.sensors.temperature);
      }
      if (needPh && typeof snap.sensors.ph === "number") {
        setLivePh(snap.sensors.ph);
      }
      if (snap.interlocks.switchJacketPump && snap.actualSwitches.switchJacketPump === false) {
        setJacketOn(false);
      }
      if (snap.interlocks.rotor && typeof snap.actualSliders.rotor === "number") {
        setRotorVal(snap.actualSliders.rotor);
      }
    });
    const onSensorsChanged = (event: Event) => {
      const ids = (event as CustomEvent<{ deviceIds?: string[] }>).detail
        ?.deviceIds;
      if (!ids || ids.includes(device.id)) {
        void pull();
      }
    };
    window.addEventListener(SENSORS_CHANGED_EVENT, onSensorsChanged);
    const timer = window.setInterval(pull, 10_000);
    return () => {
      cancelled = true;
      unsubLive();
      window.removeEventListener(SENSORS_CHANGED_EVENT, onSensorsChanged);
      window.clearInterval(timer);
    };
  }, [device, pumpsHydrated]);

  // Drive acid/base hardware from pH setpoint control (convection of reagent).
  useEffect(() => {
    if (!device || !pumpsHydrated) return;
    if (!canOperateDevice(device.role)) return;
    if (!parseBioreactorConfig(device.config).equipment.dosing) return;

    const PH_DEADBAND = 0.08;
    let wantAcid = false;
    let wantBase = false;
    if (doseOn && livePh != null) {
      if (livePh > phSetpoint + PH_DEADBAND) wantAcid = true;
      else if (livePh < phSetpoint - PH_DEADBAND) wantBase = true;
    }

    if (wantAcid === acidVal && wantBase === baseVal) return;

    if (wantAcid !== acidVal) {
      setAcidVal(wantAcid);
      insertSwitchState(
        device.id,
        "switchAcidPump",
        wantAcid,
        user.id,
      ).catch(console.error);
    }
    if (wantBase !== baseVal) {
      setBaseVal(wantBase);
      insertSwitchState(
        device.id,
        "switchBasePump",
        wantBase,
        user.id,
      ).catch(console.error);
    }
  }, [
    acidVal,
    baseVal,
    device,
    doseOn,
    livePh,
    phSetpoint,
    pumpsHydrated,
    user.id,
  ]);

  // Drop utility actuators when their plant source is disconnected.
  useEffect(() => {
    if (!device || !pumpsHydrated || !gateUtilities) return;
    if (!canOperateDevice(device.role)) return;

    if (!hasJacketSupply && jacketOn) {
      setJacketOn(false);
      insertSwitchState(device.id, "switchJacketPump", false, user.id).catch(
        console.error,
      );
      insertSwitchState(device.id, "switchWarmWaterPump", false, user.id).catch(
        () => {},
      );
      insertSwitchState(device.id, "switchColdWaterPump", false, user.id).catch(
        () => {},
      );
    }
    const hasDoseSupply = hasAcidSupply && hasBaseSupply;
    if (!hasDoseSupply && doseOn) {
      setDoseOn(false);
      setAcidVal(false);
      setBaseVal(false);
      insertSwitchState(device.id, "switchDoseControl", false, user.id).catch(
        console.error,
      );
      insertSwitchState(device.id, "switchAcidPump", false, user.id).catch(
        () => {},
      );
      insertSwitchState(device.id, "switchBasePump", false, user.id).catch(
        () => {},
      );
    }
    if (!hasAirSupply && aeratorVal > 0) {
      setAeratorVal(0);
      insertSliderState(device.id, "aerator", 0, user.id).catch(console.error);
    }
  }, [
    aeratorVal,
    device,
    doseOn,
    gateUtilities,
    hasAcidSupply,
    hasAirSupply,
    hasBaseSupply,
    hasJacketSupply,
    jacketOn,
    pumpsHydrated,
    user.id,
  ]);

  if (!device || !pumpsHydrated) return null;

  const readOnly = !canOperateDevice(device.role);
  const config = parseBioreactorConfig(device.config);
  const eq = config.equipment;
  const JACKET_DEADBAND_C = 0.4;
  const PH_DEADBAND = 0.08;
  const jacketDuty = ((): JacketMode => {
    if (!jacketOn) return "idle";
    if (liveTempC == null) return "warm";
    if (liveTempC < tempSetpoint - JACKET_DEADBAND_C) return "warm";
    if (liveTempC > tempSetpoint + JACKET_DEADBAND_C) return "cold";
    return "idle";
  })();
  const jacketMode: JacketMode = eq.thermal_jacket ? jacketDuty : "idle";
  const doseDuty = ((): DoseMode => {
    if (!doseOn) return "idle";
    if (livePh == null) return "idle";
    if (livePh > phSetpoint + PH_DEADBAND) return "acid";
    if (livePh < phSetpoint - PH_DEADBAND) return "base";
    return "idle";
  })();
  const doseMode: DoseMode = eq.dosing ? doseDuty : "idle";

  const atFull = fillUnits >= VESSEL_MAX_FILL_UNITS;
  const atEmpty = fillUnits <= 0;
  const capacityL = tankCapacityLiters(config.volume_m3);
  const transferLiters = parseTransferLiters(capacityL);
  const fillDisabled = readOnly || levelBusy || atFull || transferLiters == null;
  const drainDisabled =
    readOnly || levelBusy || atEmpty || transferLiters == null;
  const levelPercent = fillUnitsToPercent(fillUnits);
  const sensorLevelAlarm = levelPercent <= flowGeom.sensorMinFillPercent;

  const getLiveFillUnits = () => {
    if (isFillHeld || inletFill.isAnimating) return inletFill.getLiveFillUnits();
    if (isDrainHeld || drainAnim.isAnimating) return drainAnim.getLiveFillUnits();
    return fillUnits;
  };
  liveFillUnitsRef.current = getLiveFillUnits;

  const writeSwitch = (name: string) => {
    insertSwitchState(device.id, name, false, user.id).catch((error) =>
      console.log(error),
    );
  };

  const jacketDisabled = readOnly || !hasJacketSupply;
  const doseDisabled = readOnly || !hasAcidSupply || !hasBaseSupply;
  const aeratorNeedsSupply = !hasAirSupply;
  const aeratorDisabled =
    readOnly ||
    aeratorNeedsSupply ||
    levelPercent <= flowGeom.aeratorMinFillPercent;

  const setJacket = (next: boolean) => {
    if (next && jacketDisabled) return;
    setJacketOn(next);
    // Clear legacy warm/cold actuators so they can't fight the unified switch.
    if (!next) {
      writeSwitch("switchWarmWaterPump");
      writeSwitch("switchColdWaterPump");
    }
  };

  const setDose = (next: boolean) => {
    if (next && doseDisabled) return;
    setDoseOn(next);
    // Clear reagent pumps when control stops so hardware can't keep dosing.
    if (!next) {
      setAcidVal(false);
      setBaseVal(false);
      writeSwitch("switchAcidPump");
      writeSwitch("switchBasePump");
    }
  };

  const setTempSetpoint = (value: number) => {
    if (readOnly) return;
    const next = Math.min(50, Math.max(15, value));
    setTempSetpointState(next);
  };

  const setPhSetpoint = (value: number) => {
    if (readOnly) return;
    const next = Math.min(10, Math.max(4, value));
    setPhSetpointState(next);
  };

  return {
    device,
    user,
    readOnly,
    equipment: eq,
    pumps: {
      jacket: jacketOn,
      setJacket,
      jacketDisabled,
      dose: doseOn,
      setDose,
      doseDisabled,
      acid: doseMode === "acid",
      base: doseMode === "base",
      tempSetpoint,
      setTempSetpoint,
      phSetpoint,
      setPhSetpoint,
    },
    rotor: {
      value: rotorVal,
      set: (value) => {
        if (value > 0) rotorLowWarnedRef.current = false;
        setRotorVal(value);
      },
      disabled: readOnly || levelPercent <= flowGeom.rotorMinFillPercent,
    },
    aerator: {
      value: aeratorVal,
      set: (value) => {
        if (value > 0 && aeratorNeedsSupply) return;
        if (value > 0) aeratorLowWarnedRef.current = false;
        setAeratorVal(value);
      },
      disabled: aeratorDisabled,
      needsAirSupply: aeratorNeedsSupply,
    },
    level: {
      fillUnits,
      getLiveFillUnits,
      capacityLiters: capacityL,
      busy: levelBusy,
      transferAmountText,
      onTransferAmountChange,
      onFill: startFill,
      onDrain: startDrain,
      fillDisabled,
      drainDisabled,
      fillActive: isFillHeld || isPipelineFeedPending,
      drainActive: isDrainHeld,
      readOnly,
    },
    /** Live vessel temperature (°C) for jacket HX convection visuals. */
    liveTempC,
    livePh,
    vessel: {
      rotorVal: eq.stirrer ? rotorVal : 0,
      aeratorVal: eq.aerator ? aeratorVal : 0,
      fillUnits,
      inletFill,
      drainAnim,
      jacketMode,
      doseMode,
      equipment: eq,
      fluidMotion: fluidMotionFactors(config.fluid),
      geometry: defaultBioreactorGeometry(),
      vesselShape: config.vessel_shape,
      piping: config.piping,
      ports: config.ports,
      sensorAlarms: {
        temperature: Boolean(eq.sensor_temperature && sensorLevelAlarm),
        ph: Boolean(eq.sensor_ph && sensorLevelAlarm),
      },
    },
  };
}
