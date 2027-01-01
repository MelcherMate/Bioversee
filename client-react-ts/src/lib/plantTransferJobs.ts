import {
  DRAIN_PIPE_WATER_SPEED,
  fillUnitsToStoredPercent,
  VESSEL_MAX_FILL_UNITS,
} from "../components/pressure-vessel/constants";
import { insertSensorReading, insertSliderState } from "./actuators";
import {
  applySinkBlocks,
  fittingStepKey,
  flowStepSpan,
  liveDrainRateForFront,
  PLANT_DRAWING_SCALE,
  profileAdvanceTail,
  profileHeldVolume,
  profileRateAt,
  resolveDrainFlow,
  resolveSourceFillFlow,
  sinkFlowProfiles,
  type DrainBlockReason,
  type FlowGraph,
  type FlowSink,
  type ResolvedFlow,
  type SinkFlowProfile,
} from "./plantFlow";

const WATER_LEVEL_KEY = "water_level";

/**
 * Water speed in the plant pipes (canvas units/s) when the source does not
 * give its own: the speed of a standard vessel's drain column.
 */
export const DEFAULT_PLANT_PIPE_SPEED =
  DRAIN_PIPE_WATER_SPEED * PLANT_DRAWING_SCALE;

/**
 * Water front / trailing-edge speed in plant pipes. One pace everywhere —
 * the same as a vessel's own outlet and inlet columns — so water does not
 * visibly slow down or speed up where a plant pipe meets a nozzle, valve or
 * sink. Hydraulics still set how many liters per second flow.
 */
function visualPipeSpeed(preferred?: number): number {
  return preferred != null && preferred > DEFAULT_PLANT_PIPE_SPEED
    ? preferred
    : DEFAULT_PLANT_PIPE_SPEED;
}

/** A drain whose outlet never opens is let go after this long (seconds). */
const SOURCE_START_GRACE = 2;
/** How long a finished drain waits for a receiver's level to load (seconds). */
const BASELINE_WAIT = 5;
/** Live receiver level is written at most this often (ms). */
const STREAM_PERSIST_INTERVAL = 280;

export type PlantTransferSnapshot = {
  sourceDeviceId: string;
  remainingUnits: number;
  requestedUnits: number;
  currentSourceUnits: number;
  flow: ResolvedFlow;
  /**
   * Live vessel drain rate (units/s): wide outlet until the front hits a
   * narrower bore, then what that bore carries.
   */
  liveDrainRate: number;
  /** @deprecated Prefer edgeProgress — kept for callers that expect a scalar. */
  pipeFill01: number;
  /** Per-edge leading fill 0..1 along each active path (source → sink). */
  edgeProgress: Record<string, number>;
  /** Per-edge trailing clear 0..1 — water occupies [tail, head] on each edge. */
  edgeTail: Record<string, number>;
  /**
   * Per fitting passage (fittingStepKey): leading fill 0..1 through the body,
   * from the port water arrives on to the port it leaves by.
   */
  fittingProgress: Record<string, number>;
  /** Per fitting passage: trailing clear 0..1 through the body. */
  fittingTail: Record<string, number>;
  /** Optional per-edge liquid color override (e.g. brown clarifier sludge). */
  edgeColor?: Record<string, string>;
  /** Optional per-fitting / passage liquid color override (e.g. brown sludge in valve/pump/sink). */
  fittingColor?: Record<string, string>;
  /** True on edges actively carrying thickened brown sludge flocs. */
  sludgeEdges?: Record<string, boolean>;
  /** True on fittings actively carrying thickened brown sludge flocs. */
  sludgeFittings?: Record<string, boolean>;
  /**
   * Per source vessel still draining: metal outlet primed (water at tip) /
   * cleared (empty). Gates atmosphere spray on a direct open outlet.
   */
  sourceOutlet: Record<string, { primed: boolean; cleared: boolean }>;
  done: boolean;
};

/** Local same-tab notify when plant transfer changes a receiving tank level. */
export type PlantSinkLevelEvent = {
  deviceId: string;
  /** Level the tank is heading for, in its own fill units. */
  units: number;
  capacityL: number;
  /** Plant water is pouring out of the pipe into this tank right now. */
  feeding: boolean;
  /** How fast it arrives, in this tank's fill-units/s (0 when not feeding). */
  rate: number;
  /** Water speed in the plant pipes, canvas units/s. */
  pipeSpeed: number;
};

type SinkLevelListener = (event: PlantSinkLevelEvent) => void;

type SinkLevel = {
  capacityL: number;
  units: number;
  /** False until the tank's level from before the transfer is known. */
  baselined: boolean;
};

type FeedState = "waiting" | "feeding" | "ended";

type Listener = (snap: PlantTransferSnapshot) => void;
type GlobalListener = (snap: PlantTransferSnapshot | null) => void;

type InternalJob = {
  id: number;
  userId: string;
  sourceDeviceId: string;
  sourceHandleId: "outlet" | "sludge";
  plantId: string | null;
  graph: FlowGraph;
  /** Tank size of every reactor this drain may reach. */
  capacities: Map<string, number>;
  /** Stored levels to start from when a reactor is not on screen. */
  fallbackUnits: Map<string, number>;
  /**
   * Source tank size. Fill units are relative to each tank, so the ledger
   * below moves liters and converts per tank.
   */
  sourceCapacityL: number;
  getSourceUnits: () => number;
  /** True once the vessel metal outlet is fully primed. */
  getOutletPrimed: () => boolean;
  /** True once the vessel metal outlet has finished emptying after valve close. */
  getOutletCleared: () => boolean;
  /** Water speed in the pipes, canvas units/s. */
  pipeSpeed: number;
  /** Latched once the vessel outlet is full: the front may enter the pipes. */
  outletPrimed: boolean;
  /** The vessel outlet has been seen running for this drain. */
  outletSeenBusy: boolean;
  /**
   * The vessel is done with this drain and its outlet is empty. The slug in
   * the pipes travels on alone and the vessel is free for its next dose.
   */
  released: boolean;
  /** The vessel's controller went away mid-drain. */
  sourceGone: boolean;
  /** Source fill when the job started (immutable). */
  startSourceUnits: number;
  lastSourceUnits: number;
  targetSourceUnits: number;
  requestedUnits: number;
  flow: ResolvedFlow;
  profiles: SinkFlowProfile[];
  /** How far the water front has traveled from the source outlet (canvas units). */
  front: number;
  /** Trailing edge of each sink's slug along its own route. */
  tails: Map<string, number>;
  /** Whether water is pouring out at each reactor sink. */
  feeds: Map<string, FeedState>;
  /** Liters in the pipes on their way to each sink. */
  inTransit: Map<string, number>;
  /** Liters committed into inTransit (must equal delivered + pending). */
  volumeOut: number;
  /** Liters delivered into reactor sinks (or vented as sprinkle). */
  volumeDelivered: number;
  /** Receivers this drain has poured into. */
  touched: Set<string>;
  /** Liters this drain has poured into each receiver. */
  deliveredTo: Map<string, number>;
  /**
   * Receivers whose stream has ended: the liters poured in and the whole
   * liters they were booked as (tank levels are stored in whole liters).
   */
  settled: Map<string, { exact: number; whole: number }>;
  /** Receiver level at its last full write (slider + sensor reading). */
  finalWrites: Map<string, number>;
  edgeProgress: Record<string, number>;
  edgeTail: Record<string, number>;
  fittingProgress: Record<string, number>;
  fittingTail: Record<string, number>;
  edgeColor: Record<string, string>;
  fittingColor: Record<string, string>;
  sludgeEdges: Record<string, boolean>;
  sludgeFittings: Record<string, boolean>;
  done: boolean;
  listeners: Set<Listener>;
  raf: number;
  lastTime: number;
  /** Seconds since the job started / since it has been waiting on a level. */
  age: number;
  baselineWait: number;
  lastEmittedRate: number;
  isWaterSource?: boolean;
  targetReactorId?: string;
  targetDoseLiters?: number;
  onLiveRate?: (rate: number) => void;
  onBlockedMidDrain?: (reason: DrainBlockReason) => void;
  onSourceReleased?: () => void;
  onComplete?: (snap: PlantTransferSnapshot) => void;
};

const jobs = new Map<number, InternalJob>();
/** The drain each source vessel is still pouring into. */
const attachedJobs = new Map<string, InternalJob>();
let nextJobId = 1;
const globalListeners = new Set<GlobalListener>();
const sinkLevelListeners = new Map<string, Set<SinkLevelListener>>();
/** Level each receiver is heading for, shared by every drain that feeds it. */
const sharedSinkLevels = new Map<string, SinkLevel>();
/** Total units delivered into each receiver while it is being fed. */
const sharedSinkDelivered = new Map<string, number>();
/** Streams pouring into each receiver right now, by job id. */
const sinkFeeders = new Map<
  string,
  Map<number, { rate: number; pipeSpeed: number }>
>();
/** When each receiver's live level was last written (frame clock, ms). */
const lastStreamPersistAt = new Map<string, number>();
/** Live tank level (fill units) of the reactors that are on screen. */
const levelProbes = new Map<string, () => number>();
/** Mounted reactor drain triggers so downstream Fill can pull from an upstream reactor. */
const peerDrainTriggers = new Map<string, (liters: number) => boolean>();

function clampUnits(value: number) {
  return Math.min(VESSEL_MAX_FILL_UNITS, Math.max(0, value));
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

/** Fill units are a share of one tank: 426 units is 1000 L or 500 L alike. */
function unitsToLiters(units: number, capacityL: number): number {
  return (units / VESSEL_MAX_FILL_UNITS) * capacityL;
}

function litersToUnits(liters: number, capacityL: number): number {
  return capacityL > 0 ? (liters / capacityL) * VESSEL_MAX_FILL_UNITS : 0;
}

function sinkKey(sink: FlowSink): string {
  return `${sink.kind}:${sink.deviceId}:${sink.handleId}`;
}

function longestRoute(job: InternalJob): number {
  return job.profiles.reduce((max, p) => Math.max(max, p.length), 0);
}

/**
 * A mounted reactor reports its own level, so a drain into it starts from what
 * is on screen instead of a stored value that may lag behind.
 */
export function registerPlantLevelProbe(
  deviceId: string,
  probe: () => number
): () => void {
  levelProbes.set(deviceId, probe);
  return () => {
    if (levelProbes.get(deviceId) === probe) levelProbes.delete(deviceId);
  };
}

export function hasPlantLevelProbe(deviceId: string): boolean {
  return levelProbes.has(deviceId);
}

export function probePlantLevelUnits(deviceId: string): number | null {
  const probe = levelProbes.get(deviceId);
  return probe ? clampUnits(probe()) : null;
}

/**
 * A receiver changed its own level (it started a drain of its own): the level
 * plant deliveries build on moves by the same amount.
 */
export function shiftPlantSinkLevel(deviceId: string, deltaUnits: number): void {
  const level = sharedSinkLevels.get(deviceId);
  if (level) level.units = clampUnits(level.units + deltaUnits);
}

/** Shared level of a receiver, created the first time a drain reaches for it. */
function levelFor(job: InternalJob, deviceId: string): SinkLevel | null {
  const existing = sharedSinkLevels.get(deviceId);
  if (existing) return existing;
  const capacityL = job.capacities.get(deviceId);
  if (capacityL == null) return null;
  const probe = levelProbes.get(deviceId);
  const known = probe ? probe() : job.fallbackUnits.get(deviceId);
  const level: SinkLevel = {
    capacityL,
    units: clampUnits(known ?? 0),
    baselined: known != null,
  };
  sharedSinkLevels.set(deviceId, level);
  sharedSinkDelivered.set(deviceId, 0);
  return level;
}

/** Forget receivers no running drain is heading for. */
function pruneSharedSinks() {
  const live = new Set<string>();
  for (const job of jobs.values()) {
    for (const sink of job.flow.sinks) {
      if (sink.kind === "reactor") live.add(sink.deviceId);
    }
    for (const id of job.touched) live.add(id);
  }
  for (const id of [...sharedSinkLevels.keys()]) {
    if (live.has(id)) continue;
    sharedSinkLevels.delete(id);
    sharedSinkDelivered.delete(id);
    lastStreamPersistAt.delete(id);
  }
}

function sourceUnitsOf(job: InternalJob): number {
  return job.released || job.sourceGone
    ? job.lastSourceUnits
    : job.getSourceUnits();
}

/**
 * Merge every active drain into one pipe visual so multi-source flows join on
 * shared edges instead of flickering between single-job snapshots.
 */
function mergeVisualSnapshot(): PlantTransferSnapshot | null {
  const active: InternalJob[] = [];
  for (const job of jobs.values()) {
    if (!job.done) active.push(job);
  }
  if (active.length === 0) return null;
  if (active.length === 1) return toSnapshot(active[0]!);

  const edgeProgress: Record<string, number> = {};
  const edgeTail: Record<string, number> = {};
  const fittingProgress: Record<string, number> = {};
  const fittingTail: Record<string, number> = {};
  const edgeColor: Record<string, string> = {};
  const fittingColor: Record<string, string> = {};
  const sludgeEdges: Record<string, boolean> = {};
  const sludgeFittings: Record<string, boolean> = {};
  const edgeRates: Record<string, number> = {};
  const edgeLitersPerSec: Record<string, number> = {};
  const edgeOd: Record<string, number> = {};
  const edgeAlongSource: Record<string, boolean> = {};
  const sinks: FlowSink[] = [];
  let totalRate = 0;
  let remainingUnits = 0;
  let requestedUnits = 0;
  let currentSourceUnits = 0;
  let sprinkleOnly = true;

  const mergeSpans = (
    heads: Record<string, number>,
    tails: Record<string, number>,
    jobHeads: Record<string, number>,
    jobTails: Record<string, number>
  ) => {
    for (const [id, head] of Object.entries(jobHeads)) {
      const tail = jobTails[id] ?? 0;
      if (head - tail < 0.01) continue;
      heads[id] = Math.max(heads[id] ?? 0, head);
      tails[id] = Math.min(tails[id] ?? 1, tail);
    }
  };

  const sourceOutlet: Record<string, { primed: boolean; cleared: boolean }> =
    {};

  for (const job of active) {
    const sourceUnits = sourceUnitsOf(job);
    if (!job.released) {
      remainingUnits += Math.max(0, sourceUnits - job.targetSourceUnits);
      sourceOutlet[job.sourceDeviceId] = outletOf(job);
    }
    requestedUnits += job.requestedUnits;
    currentSourceUnits += sourceUnits;
    totalRate += job.flow.totalRate;
    if (!job.flow.sprinkleOnly) sprinkleOnly = false;
    for (const sink of job.flow.sinks) sinks.push(sink);

    for (const [id, rate] of Object.entries(job.flow.edgeRates)) {
      edgeRates[id] = (edgeRates[id] ?? 0) + rate;
    }
    for (const [id, ls] of Object.entries(job.flow.edgeLitersPerSec ?? {})) {
      edgeLitersPerSec[id] = (edgeLitersPerSec[id] ?? 0) + ls;
    }
    for (const [id, od] of Object.entries(job.flow.edgeOd)) {
      edgeOd[id] = Math.max(edgeOd[id] ?? 0, od);
    }
    for (const [id, along] of Object.entries(job.flow.edgeAlongSource)) {
      if (edgeAlongSource[id] === undefined) edgeAlongSource[id] = along;
    }
    mergeSpans(edgeProgress, edgeTail, job.edgeProgress, job.edgeTail);
    mergeSpans(
      fittingProgress,
      fittingTail,
      job.fittingProgress,
      job.fittingTail
    );
    Object.assign(edgeColor, job.edgeColor);
    Object.assign(fittingColor, job.fittingColor);
    Object.assign(sludgeEdges, job.sludgeEdges);
    Object.assign(sludgeFittings, job.sludgeFittings);
  }

  const frontLike = Math.max(
    ...active.map((j) => j.front / Math.max(1, longestRoute(j))),
    0
  );

  const liveDrainRate = Math.min(
    ...active.map((j) => liveDrainRateForFront(j.flow, j.front, j.profiles))
  );

  return {
    sourceDeviceId: active.map((j) => j.sourceDeviceId).join("+"),
    remainingUnits,
    requestedUnits,
    currentSourceUnits,
    flow: {
      sourceDeviceId: active[0]!.sourceDeviceId,
      totalRate,
      sinks,
      edgeRates,
      edgeLitersPerSec,
      edgeOd,
      edgeAlongSource,
      sprinkleOnly,
    },
    liveDrainRate,
    pipeFill01: Math.min(1, frontLike),
    edgeProgress,
    edgeTail,
    fittingProgress,
    fittingTail,
    edgeColor,
    fittingColor,
    sludgeEdges,
    sludgeFittings,
    sourceOutlet,
    done: false,
  };
}

function broadcastVisual() {
  const snap = mergeVisualSnapshot();
  for (const listener of globalListeners) listener(snap);
}

function outletOf(job: InternalJob): { primed: boolean; cleared: boolean } {
  if (job.released || job.sourceGone) return { primed: false, cleared: true };
  return { primed: job.getOutletPrimed(), cleared: job.getOutletCleared() };
}

/**
 * Local 0..1 fill of each pipe and fitting passage. Steps follow each other,
 * so water only enters a pipe once the fitting body before it is full. A pipe
 * shared by several sinks stays wet until the last of their slugs has left.
 */
function updateSpans(job: InternalJob) {
  const edgeProgress: Record<string, number> = {};
  const edgeTail: Record<string, number> = {};
  const fittingProgress: Record<string, number> = {};
  const fittingTail: Record<string, number> = {};
  const edgeColor: Record<string, string> = {};
  const fittingColor: Record<string, string> = {};
  const sludgeEdges: Record<string, boolean> = {};
  const sludgeFittings: Record<string, boolean> = {};
  const fluidColor = job.flow.fluidColor;
  const isSludge = Boolean(job.flow.isSludge);

  for (const { sink } of job.profiles) {
    const tail = job.tails.get(sinkKey(sink)) ?? 0;
    let start = 0;
    for (const step of sink.steps) {
      const span = flowStepSpan(step);
      const head01 = clamp01((job.front - start) / span);
      const tail01 = clamp01((tail - start) / span);
      const isEdge = step.kind === "edge";
      const key = isEdge
        ? step.edgeId
        : fittingStepKey(step.deviceId, step.from, step.to);
      const heads = isEdge ? edgeProgress : fittingProgress;
      const tails = isEdge ? edgeTail : fittingTail;
      heads[key] = Math.max(heads[key] ?? 0, head01);
      tails[key] = Math.min(tails[key] ?? 1, tail01);
      if (head01 - tail01 >= 0.01) {
        if (fluidColor) {
          if (isEdge) {
            edgeColor[key] = fluidColor;
          } else {
            fittingColor[key] = fluidColor;
            fittingColor[step.deviceId] = fluidColor;
          }
        }
        if (isSludge) {
          if (isEdge) {
            sludgeEdges[key] = true;
          } else {
            sludgeFittings[key] = true;
            sludgeFittings[step.deviceId] = true;
          }
        }
      }
      start += span;
    }
  }
  job.edgeProgress = edgeProgress;
  job.edgeTail = edgeTail;
  job.fittingProgress = fittingProgress;
  job.fittingTail = fittingTail;
  job.edgeColor = edgeColor;
  job.fittingColor = fittingColor;
  job.sludgeEdges = sludgeEdges;
  job.sludgeFittings = sludgeFittings;
}

function toSnapshot(job: InternalJob): PlantTransferSnapshot {
  const sourceUnits = sourceUnitsOf(job);
  const longest = Math.max(1, longestRoute(job));
  return {
    sourceDeviceId: job.sourceDeviceId,
    remainingUnits: job.released
      ? 0
      : Math.max(0, sourceUnits - job.targetSourceUnits),
    requestedUnits: job.requestedUnits,
    currentSourceUnits: sourceUnits,
    flow: job.flow,
    liveDrainRate: liveDrainRateForFront(job.flow, job.front, job.profiles),
    pipeFill01: Math.min(1, job.front / longest),
    edgeProgress: job.edgeProgress,
    edgeTail: job.edgeTail,
    fittingProgress: job.fittingProgress,
    fittingTail: job.fittingTail,
    edgeColor: job.edgeColor,
    fittingColor: job.fittingColor,
    sludgeEdges: job.sludgeEdges,
    sludgeFittings: job.sludgeFittings,
    sourceOutlet: job.released
      ? {}
      : { [job.sourceDeviceId]: outletOf(job) },
    done: job.done,
  };
}

function emitSinkLevel(deviceId: string) {
  const listeners = sinkLevelListeners.get(deviceId);
  if (!listeners) return;
  const level = sharedSinkLevels.get(deviceId);
  if (!level) return;
  const feeders = sinkFeeders.get(deviceId);
  let rate = 0;
  let pipeSpeed = 0;
  if (feeders) {
    for (const feeder of feeders.values()) {
      rate += feeder.rate;
      pipeSpeed = Math.max(pipeSpeed, feeder.pipeSpeed);
    }
  }
  const event: PlantSinkLevelEvent = {
    deviceId,
    units: level.units,
    capacityL: level.capacityL,
    feeding: Boolean(feeders && feeders.size > 0),
    rate,
    pipeSpeed: pipeSpeed > 0 ? pipeSpeed : DEFAULT_PLANT_PIPE_SPEED,
  };
  for (const listener of listeners) listener(event);
}

/** Same-tab: receiving reactors animate fill when plant water arrives. */
export function subscribePlantSinkLevel(
  deviceId: string,
  listener: SinkLevelListener
): () => void {
  let set = sinkLevelListeners.get(deviceId);
  if (!set) {
    set = new Set();
    sinkLevelListeners.set(deviceId, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0) sinkLevelListeners.delete(deviceId);
  };
}

function notify(job: InternalJob) {
  const snap = toSnapshot(job);
  for (const listener of job.listeners) listener(snap);
  broadcastVisual();
}

function persistSink(job: InternalJob, deviceId: string, final: boolean) {
  const level = sharedSinkLevels.get(deviceId);
  // Never write a level that was built on an unknown starting point.
  if (!level || !level.baselined) return;
  const percent = fillUnitsToStoredPercent(level.units, level.capacityL);
  insertSliderState(deviceId, WATER_LEVEL_KEY, percent, job.userId).catch(
    console.error
  );
  if (final) {
    insertSensorReading(deviceId, WATER_LEVEL_KEY, percent, job.userId).catch(
      console.error
    );
    job.finalWrites.set(deviceId, level.units);
  }
  lastStreamPersistAt.set(deviceId, job.lastTime);
}

function maybeStreamPersist(job: InternalJob, deviceId: string) {
  const last = lastStreamPersistAt.get(deviceId);
  if (last != null && Math.abs(job.lastTime - last) < STREAM_PERSIST_INTERVAL) {
    return;
  }
  persistSink(job, deviceId, false);
}

/** Write a receiver's settled level once, unless it has not moved since. */
function persistFinal(job: InternalJob, deviceId: string) {
  const level = sharedSinkLevels.get(deviceId);
  if (!level) return;
  const written = job.finalWrites.get(deviceId);
  if (written != null && Math.abs(written - level.units) < 1e-6) return;
  persistSink(job, deviceId, true);
}

/** Pour `liters` into a reactor sink; returns the liters that fit. */
function deliverToSink(job: InternalJob, sink: FlowSink, liters: number) {
  if (liters <= 0 || sink.kind !== "reactor") return 0;
  const level = levelFor(job, sink.deviceId);
  // Hold the water in the pipes until the tank's own level is known.
  if (!level || !level.baselined) return 0;
  // 213 units out of a 1000 L tank is 500 L, which is 426 units in a 500 L tank.
  const capacityL =
    level.capacityL > 0 ? level.capacityL : job.sourceCapacityL;
  const room = VESSEL_MAX_FILL_UNITS - level.units;
  const add = Math.min(room, litersToUnits(liters, capacityL));
  if (add <= 0) return 0;
  level.units = clampUnits(level.units + add);
  sharedSinkDelivered.set(
    sink.deviceId,
    (sharedSinkDelivered.get(sink.deviceId) ?? 0) + add
  );
  job.touched.add(sink.deviceId);
  const addedLiters = unitsToLiters(add, capacityL);
  job.volumeDelivered += addedLiters;
  job.deliveredTo.set(
    sink.deviceId,
    (job.deliveredTo.get(sink.deviceId) ?? 0) + addedLiters
  );
  return addedLiters;
}

/**
 * A receiver's stream has ended: book what this drain poured into it as whole
 * liters, the way tank levels are stored. The fraction rounded away here is
 * carried to the drain's other receivers, so a fork hands out exactly the
 * liters that left the source (100 L through a 1→3 fork is 34 + 33 + 33).
 */
function settleSink(job: InternalJob, deviceId: string) {
  const level = sharedSinkLevels.get(deviceId);
  const exact = job.deliveredTo.get(deviceId) ?? 0;
  if (!level || exact <= 0) return;
  let carry = 0;
  for (const [id, other] of job.settled) {
    if (id !== deviceId) carry += other.exact - other.whole;
  }
  const previous = job.settled.get(deviceId);
  const applied = previous ? previous.whole - previous.exact : 0;
  const whole = Math.max(0, Math.round(exact + carry));
  const delta = whole - exact - applied;
  if (Math.abs(delta) > 1e-9) {
    const capacityL =
      level.capacityL > 0 ? level.capacityL : job.sourceCapacityL;
    const before = level.units;
    level.units = clampUnits(before + litersToUnits(delta, capacityL));
    sharedSinkDelivered.set(
      deviceId,
      (sharedSinkDelivered.get(deviceId) ?? 0) + level.units - before
    );
  }
  job.settled.set(deviceId, { exact, whole });
}

function setFeeder(job: InternalJob, deviceId: string, rate: number) {
  let feeders = sinkFeeders.get(deviceId);
  if (!feeders) {
    feeders = new Map();
    sinkFeeders.set(deviceId, feeders);
  }
  feeders.set(job.id, { rate, pipeSpeed: job.pipeSpeed });
}

/** Returns true when this job was pouring into the receiver. */
function clearFeeder(job: InternalJob, deviceId: string): boolean {
  const feeders = sinkFeeders.get(deviceId);
  if (!feeders || !feeders.delete(job.id)) return false;
  if (feeders.size === 0) sinkFeeders.delete(deviceId);
  return true;
}

/** The vessel is done with this drain; the water in the pipes travels on alone. */
function releaseSource(job: InternalJob) {
  if (job.released) return;
  job.released = true;
  if (attachedJobs.get(job.sourceDeviceId) === job) {
    attachedJobs.delete(job.sourceDeviceId);
  }
  if (!job.sourceGone) job.onSourceReleased?.();
}

/** Water that just left the source: split it between the routes as they flow. */
/**
 * A metered source dose keeps its pipes full until the receivers have no more
 * left to take than they will take while the trailing edge runs the route.
 * Then the line empties in order and the last liter lands as the tail
 * reaches the inlet — no short slug racing through empty pipes.
 */
function doseLineCanEmpty(job: InternalJob): boolean {
  if (job.targetDoseLiters == null) return true;
  const litersPerSourceUnit = unitsToLiters(1, job.sourceCapacityL);
  const speed = job.pipeSpeed > 0 ? job.pipeSpeed : DEFAULT_PLANT_PIPE_SPEED;
  let drainWhileTailRuns = 0;
  for (const profile of job.profiles) {
    if (profile.sink.kind !== "reactor" || profile.sink.rate < 0.01) continue;
    drainWhileTailRuns +=
      profile.steady * litersPerSourceUnit * (profile.length / speed);
  }
  let undelivered = 0;
  for (const v of job.inTransit.values()) undelivered += v;
  return undelivered <= drainWhileTailRuns + 1e-6;
}

function pourIntoPipes(job: InternalJob, liters: number) {
  if (liters <= 0 || job.profiles.length === 0) return;
  // A full receiver takes nothing while another route is open.
  const open = job.profiles.filter((p) => p.sink.rate >= 0.01);
  const pool = open.length > 0 ? open : job.profiles;
  const weights = pool.map((p) => Math.max(profileRateAt(p, job.front), 0.01));
  const total = weights.reduce((sum, w) => sum + w, 0);
  pool.forEach((profile, index) => {
    const share = (liters * weights[index]!) / total;
    const key = sinkKey(profile.sink);
    job.inTransit.set(key, (job.inTransit.get(key) ?? 0) + share);
    job.volumeOut += share;
  });
}

function finish(job: InternalJob) {
  if (job.done) return;

  // Whatever is still in the pipes lands in the sink it was heading for.
  for (const sink of job.flow.sinks) {
    const key = sinkKey(sink);
    const pending = job.inTransit.get(key) ?? 0;
    if (pending <= 0) continue;
    if (sink.kind === "reactor") {
      const got = deliverToSink(job, sink, pending);
      job.inTransit.set(key, Math.max(0, pending - got));
    } else {
      // Atmosphere: vent the rest.
      job.volumeDelivered += pending;
      job.inTransit.set(key, 0);
    }
  }
  // Precision: every liter that left the source must land in a reactor sink
  // (merger accumulation) unless the receiver is truly full. Prefer the actual
  // tank delta over the tick ledger so no frame-timing race can leak liters.
  // Water bound for a sink that is no longer piped counts as missing too.
  let pendingLeft = 0;
  for (const sink of job.flow.sinks) {
    pendingLeft += job.inTransit.get(sinkKey(sink)) ?? 0;
  }
  const endUnits = clampUnits(sourceUnitsOf(job));
  const drained = unitsToLiters(
    Math.max(0, job.startSourceUnits - endUnits),
    job.sourceCapacityL
  );
  const shortfall = Math.max(
    0,
    Math.max(drained, job.volumeOut) - job.volumeDelivered - pendingLeft
  );
  if (shortfall > 0.001) {
    // Split the remainder like the live flow so a fork stays even.
    const reactors = job.flow.sinks.filter((s) => s.kind === "reactor");
    const open = reactors.filter((s) => s.rate >= 0.01);
    const targets = open.length > 0 ? open : reactors;
    const weight = (s: FlowSink) => Math.max(s.rate, 0.01);
    const total = targets.reduce((sum, s) => sum + weight(s), 0);
    for (const sink of targets) {
      deliverToSink(job, sink, (shortfall * weight(sink)) / total);
    }
  }
  // Anything still queued with nowhere to go (full tank) is dropped here.
  for (const key of job.inTransit.keys()) job.inTransit.set(key, 0);

  // Close this job's streams, then tell each receiver where it ended up.
  const receivers = new Set(job.touched);
  for (const [deviceId, feeders] of [...sinkFeeders]) {
    if (feeders.has(job.id)) receivers.add(deviceId);
  }
  for (const deviceId of receivers) {
    clearFeeder(job, deviceId);
    if (job.touched.has(deviceId)) settleSink(job, deviceId);
    emitSinkLevel(deviceId);
    if (job.touched.has(deviceId)) persistFinal(job, deviceId);
  }

  job.done = true;
  job.edgeProgress = {};
  job.edgeTail = {};
  job.fittingProgress = {};
  job.fittingTail = {};
  job.edgeColor = {};
  job.fittingColor = {};
  job.sludgeEdges = {};
  job.sludgeFittings = {};
  releaseSource(job);
  const snap = toSnapshot(job);
  for (const listener of job.listeners) listener(snap);
  job.onComplete?.(snap);
  if (job.raf) cancelAnimationFrame(job.raf);
  jobs.delete(job.id);
  pruneSharedSinks();
  broadcastVisual();
}

function refreshFlow(job: InternalJob) {
  const live = job.plantId ? getPlantFlowGraph(job.plantId) : null;
  if (live) job.graph = live;

  const fill01 = job.isWaterSource
    ? 1
    : clamp01(job.lastSourceUnits / VESSEL_MAX_FILL_UNITS);
  const base = job.targetReactorId
    ? resolveSourceFillFlow(
        job.graph,
        job.sourceDeviceId,
        job.targetReactorId,
        fill01
      )
    : resolveDrainFlow(
        job.graph,
        job.sourceDeviceId,
        fill01,
        job.sourceHandleId
      );
  const blocked = new Set<string>();
  for (const sink of base.sinks) {
    if (sink.kind !== "reactor") continue;
    const level = levelFor(job, sink.deviceId);
    if (
      level &&
      level.baselined &&
      level.units >= VESSEL_MAX_FILL_UNITS - 0.05
    ) {
      blocked.add(sink.deviceId);
    }
  }
  job.flow = applySinkBlocks(base, blocked);
  job.profiles = sinkFlowProfiles(job.flow);
}

/** A receiver's level is still loading while its water waits in the pipes. */
function awaitingBaseline(job: InternalJob): boolean {
  for (const sink of job.flow.sinks) {
    if (sink.kind !== "reactor") continue;
    if ((job.inTransit.get(sinkKey(sink)) ?? 0) <= 0.05) continue;
    const level = sharedSinkLevels.get(sink.deviceId);
    if (level && !level.baselined) return true;
  }
  return false;
}

function tick(job: InternalJob, now: number) {
  if (!jobs.has(job.id)) return;

  if (!job.lastTime) job.lastTime = now;
  const dt = Math.min(0.05, Math.max(0, (now - job.lastTime) / 1000));
  job.lastTime = now;
  job.age += dt;

  refreshFlow(job);
  const profiles = job.profiles;
  const longest = longestRoute(job);

  // --- Source vessel or pressurized Water Source ----------------------------
  if (!job.released) {
    if (job.isWaterSource) {
      if (
        job.sourceGone ||
        (job.flow.sinks.length === 0 && job.flow.blockedReason)
      ) {
        if (!job.sourceGone && job.flow.blockedReason) {
          job.onBlockedMidDrain?.(job.flow.blockedReason);
        }
        releaseSource(job);
      } else if (job.targetDoseLiters != null) {
        const remaining = Math.max(0, job.targetDoseLiters - job.volumeOut);
        if (job.flow.totalRate <= 0.005) {
          releaseSource(job);
        } else if (remaining <= 1e-6) {
          // Whole dose metered out: keep the line full until the receiver
          // has so little left to take that it empties as the tail arrives.
          if (doseLineCanEmpty(job)) releaseSource(job);
        } else {
          job.outletPrimed = true;
          job.outletSeenBusy = true;
          // Meter at the rate the receivers take it: the line then holds
          // exactly the water that is still on its way.
          const open = profiles.filter((p) => p.sink.rate >= 0.01);
          const steady = (open.length > 0 ? open : profiles).reduce(
            (sum, p) => sum + p.steady,
            0
          );
          const doseRate =
            steady > 0.01
              ? steady
              : liveDrainRateForFront(job.flow, job.front, profiles);
          const stepLiters = Math.min(
            remaining,
            unitsToLiters(doseRate * dt, job.sourceCapacityL)
          );
          if (stepLiters > 0) {
            pourIntoPipes(job, stepLiters);
            job.lastSourceUnits = Math.max(
              0,
              job.startSourceUnits -
                litersToUnits(job.volumeOut, job.sourceCapacityL)
            );
          }
          if (
            job.volumeOut >= job.targetDoseLiters - 1e-6 &&
            doseLineCanEmpty(job)
          ) {
            releaseSource(job);
          }
        }
      } else if (job.flow.totalRate > 0.01) {
        job.outletPrimed = true;
        job.outletSeenBusy = true;
        const liveRate = liveDrainRateForFront(job.flow, job.front, profiles);
        const pouredLiters = unitsToLiters(liveRate * dt, job.sourceCapacityL);
        if (pouredLiters > 0) pourIntoPipes(job, pouredLiters);
      }
    } else {
      // Mid-drain line shutoff: if a downstream valve closed, a pump stopped,
      // or gravity head reached equilibrium, stop draining the source tank now.
      if (job.flow.sinks.length === 0 && job.flow.blockedReason) {
        job.onBlockedMidDrain?.(job.flow.blockedReason);
        releaseSource(job);
      } else {
        const gone = job.sourceGone;
        const sourceUnits = gone
          ? job.lastSourceUnits
          : clampUnits(job.getSourceUnits());
        const cleared = gone || job.getOutletCleared();
        if (!cleared) job.outletSeenBusy = true;

        const lost = Math.max(0, job.lastSourceUnits - sourceUnits);
        job.lastSourceUnits = sourceUnits;
        if (lost > 0) pourIntoPipes(job, unitsToLiters(lost, job.sourceCapacityL));

        if (lost > 0 || (!gone && job.getOutletPrimed())) job.outletPrimed = true;

        const idleAfterRun = job.outletSeenBusy && cleared;
        const neverStarted = !job.outletSeenBusy && job.age > SOURCE_START_GRACE;
        if (gone || idleAfterRun || neverStarted) releaseSource(job);
      }
    }
  }

  // --- Water front: hydraulic speed through every pipe and fitting ----------
  if (job.outletPrimed && (profiles.length > 0 || job.released)) {
    job.front = Math.min(longest, job.front + job.pipeSpeed * dt);
  }

  // --- Trailing edges: each route empties toward its own sink ---------------
  if (job.released) {
    for (const profile of profiles) {
      const key = sinkKey(profile.sink);
      job.tails.set(
        key,
        profileAdvanceTail(
          profile,
          job.tails.get(key) ?? 0,
          job.front,
          job.pipeSpeed,
          dt
        )
      );
    }
  }

  // --- Deliveries -----------------------------------------------------------
  const litersPerSourceUnit = unitsToLiters(1, job.sourceCapacityL);
  for (const profile of profiles) {
    const sink = profile.sink;
    const key = sinkKey(sink);
    if (!job.outletPrimed || job.front < profile.length - 1e-6) continue;

    const tail = job.tails.get(key) ?? 0;
    const drained = job.released && tail >= profile.length - 1e-6;
    const pending = job.inTransit.get(key) ?? 0;
    const nominal = profile.steady * litersPerSourceUnit;
    const held =
      profileHeldVolume(profile, tail, job.front, job.pipeSpeed) *
      litersPerSourceUnit;
    // Once the source lets go, the water still in the line pours in evenly
    // until the trailing edge reaches this inlet — no catch-up jump at the end.
    const tailSecondsLeft = Math.max(
      0,
      (profile.length - tail) / (job.pipeSpeed > 0 ? job.pipeSpeed : DEFAULT_PLANT_PIPE_SPEED)
    );
    const outflow = job.released
      ? pending / Math.max(dt, tailSecondsLeft)
      : job.targetDoseLiters != null
        ? nominal
        : held > 1e-9
          ? Math.min((pending / held) * nominal, nominal * 4)
          : nominal;
    const give = drained || held <= 1e-9 ? pending : Math.min(pending, outflow * dt);

    if (sink.kind === "sprinkle" || sink.kind === "drain") {
      if (give > 0) {
        job.volumeDelivered += give;
        job.inTransit.set(key, Math.max(0, pending - give));
      }
      continue;
    }

    const blocked = sink.rate < 0.01;
    let got = 0;
    if (!blocked && give > 0) {
      got = deliverToSink(job, sink, give);
      if (got > 0) job.inTransit.set(key, Math.max(0, pending - got));
    }

    if (!drained && !blocked) {
      const level = sharedSinkLevels.get(sink.deviceId);
      const capacityL =
        level && level.capacityL > 0 ? level.capacityL : job.sourceCapacityL;
      setFeeder(job, sink.deviceId, litersToUnits(outflow, capacityL));
      job.feeds.set(key, "feeding");
      emitSinkLevel(sink.deviceId);
      if (got > 0) maybeStreamPersist(job, sink.deviceId);
    } else if (job.feeds.get(key) !== "ended") {
      job.feeds.set(key, "ended");
      clearFeeder(job, sink.deviceId);
      const poured = job.touched.has(sink.deviceId);
      if (poured) settleSink(job, sink.deviceId);
      emitSinkLevel(sink.deviceId);
      if (poured) persistFinal(job, sink.deviceId);
    }
  }

  updateSpans(job);

  if (!job.released && !job.isWaterSource) {
    const liveRate = liveDrainRateForFront(job.flow, job.front, profiles);
    if (Math.abs(liveRate - job.lastEmittedRate) > 0.05) {
      job.lastEmittedRate = liveRate;
      job.onLiveRate?.(liveRate);
    }
  }

  notify(job);

  if (job.released) {
    const nothingSent = job.volumeOut <= 0;
    const frontDone = job.front >= longest - 0.01;
    const tailsDone = profiles.every(
      (p) => (job.tails.get(sinkKey(p.sink)) ?? 0) >= p.length - 0.01
    );
    if (nothingSent || (frontDone && tailsDone)) {
      if (awaitingBaseline(job) && job.baselineWait < BASELINE_WAIT) {
        job.baselineWait += dt;
      } else {
        finish(job);
        return;
      }
    }
  }

  job.raf = requestAnimationFrame((t) => tick(job, t));
}

export type StartPlantDrainInput = {
  sourceDeviceId: string;
  /** Source vessel port ("outlet" by default, or "sludge" for clarifier underflow). */
  sourceHandleId?: "outlet" | "sludge";
  userId: string;
  plantId?: string | null;
  graph: FlowGraph;
  /** Source tank capacity: receivers are filled in liters, not fill units. */
  sourceCapacityL: number;
  sinkLevels: Record<string, { capacityL: number; units?: number }>;
  getSourceUnits: () => number;
  getOutletPrimed?: () => boolean;
  getOutletCleared?: () => boolean;
  pipeSpeed?: number;
  startUnits: number;
  targetUnits: number;
  requestedUnits: number;
  onLiveRate?: (rate: number) => void;
  /** Fired if a downstream valve closes, pump stops, or gravity head zeroes mid-drain. */
  onBlockedMidDrain?: (reason: DrainBlockReason) => void;
  onSourceReleased?: () => void;
  onComplete?: (snap: PlantTransferSnapshot) => void;
};

export function startPlantDrainTransfer(
  input: StartPlantDrainInput
): ResolvedFlow {
  const previous = attachedJobs.get(input.sourceDeviceId);
  if (previous) finish(previous);

  const sourceHandleId = input.sourceHandleId ?? "outlet";
  const initialFill01 = clamp01(input.startUnits / VESSEL_MAX_FILL_UNITS);
  const flow = resolveDrainFlow(
    input.graph,
    input.sourceDeviceId,
    initialFill01,
    sourceHandleId
  );
  if (flow.totalRate <= 0.01 && flow.sinks.length === 0) {
    return flow;
  }

  const capacities = new Map<string, number>();
  const fallbackUnits = new Map<string, number>();
  for (const [id, level] of Object.entries(input.sinkLevels)) {
    capacities.set(id, level.capacityL);
    if (level.units != null) fallbackUnits.set(id, level.units);
    const shared = sharedSinkLevels.get(id);
    if (shared && level.capacityL > 0) shared.capacityL = level.capacityL;
  }

  const pipeSpeed = visualPipeSpeed(input.pipeSpeed);
  const profiles = sinkFlowProfiles(flow);
  const job: InternalJob = {
    id: nextJobId++,
    userId: input.userId,
    sourceDeviceId: input.sourceDeviceId,
    sourceHandleId,
    plantId: input.plantId ?? null,
    graph: input.graph,
    capacities,
    fallbackUnits,
    sourceCapacityL: input.sourceCapacityL,
    getSourceUnits: input.getSourceUnits,
    getOutletPrimed: input.getOutletPrimed ?? (() => true),
    getOutletCleared: input.getOutletCleared ?? (() => true),
    pipeSpeed,
    outletPrimed: false,
    outletSeenBusy: false,
    released: false,
    sourceGone: false,
    startSourceUnits: clampUnits(input.startUnits),
    lastSourceUnits: clampUnits(input.startUnits),
    targetSourceUnits: input.targetUnits,
    requestedUnits: input.requestedUnits,
    flow,
    profiles,
    front: 0,
    tails: new Map(),
    feeds: new Map(),
    inTransit: new Map(),
    volumeOut: 0,
    volumeDelivered: 0,
    touched: new Set(),
    deliveredTo: new Map(),
    settled: new Map(),
    finalWrites: new Map(),
    edgeProgress: {},
    edgeTail: {},
    fittingProgress: {},
    fittingTail: {},
    edgeColor: {},
    fittingColor: {},
    sludgeEdges: {},
    sludgeFittings: {},
    done: false,
    listeners: new Set(),
    raf: 0,
    lastTime: 0,
    age: 0,
    baselineWait: 0,
    lastEmittedRate: liveDrainRateForFront(flow, 0, profiles),
    onLiveRate: input.onLiveRate,
    onBlockedMidDrain: input.onBlockedMidDrain,
    onSourceReleased: input.onSourceReleased,
    onComplete: input.onComplete,
  };
  jobs.set(job.id, job);
  attachedJobs.set(job.sourceDeviceId, job);
  for (const sink of flow.sinks) {
    if (sink.kind === "reactor") levelFor(job, sink.deviceId);
  }
  input.onLiveRate?.(job.lastEmittedRate);
  notify(job);
  job.raf = requestAnimationFrame((t) => tick(job, t));
  return flow;
}

/**
 * Start or keep running a continuous pressurized utility supply from an open
 * `water_source` node into connected downstream vessels/drains.
 */
export function startWaterSourceSupply(input: {
  sourceDeviceId: string;
  userId: string;
  plantId: string;
  graph: FlowGraph;
  sinkLevels: Record<string, { capacityL: number; units?: number }>;
}): void {
  const existing = attachedJobs.get(input.sourceDeviceId);
  if (existing && !existing.released) return;
  if (existing) finish(existing);

  const flow = resolveDrainFlow(input.graph, input.sourceDeviceId, 1);
  const capacities = new Map<string, number>();
  const fallbackUnits = new Map<string, number>();
  for (const [id, level] of Object.entries(input.sinkLevels)) {
    capacities.set(id, level.capacityL);
    if (level.units != null) fallbackUnits.set(id, level.units);
    const shared = sharedSinkLevels.get(id);
    if (shared && level.capacityL > 0) shared.capacityL = level.capacityL;
  }

  const pipeSpeed = visualPipeSpeed();
  const profiles = sinkFlowProfiles(flow);
  const job: InternalJob = {
    id: nextJobId++,
    userId: input.userId,
    sourceDeviceId: input.sourceDeviceId,
    sourceHandleId: "outlet",
    plantId: input.plantId,
    graph: input.graph,
    capacities,
    fallbackUnits,
    sourceCapacityL: 1000,
    getSourceUnits: () => VESSEL_MAX_FILL_UNITS,
    getOutletPrimed: () => true,
    getOutletCleared: () => true,
    pipeSpeed,
    outletPrimed: flow.totalRate > 0.01,
    outletSeenBusy: flow.totalRate > 0.01,
    released: false,
    sourceGone: false,
    startSourceUnits: VESSEL_MAX_FILL_UNITS,
    lastSourceUnits: VESSEL_MAX_FILL_UNITS,
    targetSourceUnits: 0,
    requestedUnits: VESSEL_MAX_FILL_UNITS,
    flow,
    profiles,
    front: 0,
    tails: new Map(),
    feeds: new Map(),
    inTransit: new Map(),
    volumeOut: 0,
    volumeDelivered: 0,
    touched: new Set(),
    deliveredTo: new Map(),
    settled: new Map(),
    finalWrites: new Map(),
    edgeProgress: {},
    edgeTail: {},
    fittingProgress: {},
    fittingTail: {},
    edgeColor: {},
    fittingColor: {},
    sludgeEdges: {},
    sludgeFittings: {},
    done: false,
    listeners: new Set(),
    raf: 0,
    lastTime: 0,
    age: 0,
    baselineWait: 0,
    lastEmittedRate: 0,
    isWaterSource: true,
  };
  jobs.set(job.id, job);
  attachedJobs.set(job.sourceDeviceId, job);
  for (const sink of flow.sinks) {
    if (sink.kind === "reactor") levelFor(job, sink.deviceId);
  }
  notify(job);
  job.raf = requestAnimationFrame((t) => tick(job, t));
}

export function stopWaterSourceSupply(sourceDeviceId: string): void {
  const job = attachedJobs.get(sourceDeviceId);
  if (job && !job.released) releaseSource(job);
}

/**
 * Meter a specific dose (`requestedLiters`) out of a pressurized `water_source`
 * along the pipeline route feeding `targetReactorId`. Water starts at the
 * `water_source` standpipe, travels through every pipe and fitting in sequence,
 * and only begins filling `targetReactorId`'s inlet once the front arrives.
 */
export function startPlantSourceDoseTransfer(input: {
  sourceDeviceId: string;
  targetReactorId: string;
  requestedLiters: number;
  userId: string;
  plantId: string | null;
  graph: FlowGraph;
  sinkLevels: Record<string, { capacityL: number; units?: number }>;
  onBlockedMidDrain?: (reason: DrainBlockReason) => void;
  onComplete?: (snap: PlantTransferSnapshot) => void;
}): ResolvedFlow {
  for (const existing of [...jobs.values()]) {
    if (
      !existing.done &&
      existing.sourceDeviceId === input.sourceDeviceId &&
      existing.targetReactorId === input.targetReactorId
    ) {
      finish(existing);
    }
  }

  const flow = resolveSourceFillFlow(
    input.graph,
    input.sourceDeviceId,
    input.targetReactorId,
    1
  );
  if (flow.totalRate <= 0.01 && flow.sinks.length === 0) {
    return flow;
  }

  const capacities = new Map<string, number>();
  const fallbackUnits = new Map<string, number>();
  for (const [id, level] of Object.entries(input.sinkLevels)) {
    capacities.set(id, level.capacityL);
    if (level.units != null) fallbackUnits.set(id, level.units);
    const shared = sharedSinkLevels.get(id);
    if (shared && level.capacityL > 0) shared.capacityL = level.capacityL;
  }

  const pipeSpeed = visualPipeSpeed();
  const profiles = sinkFlowProfiles(flow);
  const sourceCapacityL = 1000;
  const doseUnits = clampUnits(
    litersToUnits(input.requestedLiters, sourceCapacityL)
  );
  const job: InternalJob = {
    id: nextJobId++,
    userId: input.userId,
    sourceDeviceId: input.sourceDeviceId,
    sourceHandleId: "outlet",
    plantId: input.plantId,
    graph: input.graph,
    capacities,
    fallbackUnits,
    sourceCapacityL,
    getSourceUnits: () => job.lastSourceUnits,
    getOutletPrimed: () => true,
    getOutletCleared: () => true,
    pipeSpeed,
    outletPrimed: true,
    outletSeenBusy: true,
    released: false,
    sourceGone: false,
    startSourceUnits: doseUnits,
    lastSourceUnits: doseUnits,
    targetSourceUnits: 0,
    requestedUnits: doseUnits,
    flow,
    profiles,
    front: 0,
    tails: new Map(),
    feeds: new Map(),
    inTransit: new Map(),
    volumeOut: 0,
    volumeDelivered: 0,
    touched: new Set(),
    deliveredTo: new Map(),
    settled: new Map(),
    finalWrites: new Map(),
    edgeProgress: {},
    edgeTail: {},
    fittingProgress: {},
    fittingTail: {},
    edgeColor: {},
    fittingColor: {},
    sludgeEdges: {},
    sludgeFittings: {},
    done: false,
    listeners: new Set(),
    raf: 0,
    lastTime: 0,
    age: 0,
    baselineWait: 0,
    lastEmittedRate: liveDrainRateForFront(flow, 0, profiles),
    isWaterSource: true,
    targetReactorId: input.targetReactorId,
    targetDoseLiters: input.requestedLiters,
    onBlockedMidDrain: input.onBlockedMidDrain,
    onComplete: input.onComplete,
  };
  jobs.set(job.id, job);
  for (const sink of flow.sinks) {
    if (sink.kind === "reactor") levelFor(job, sink.deviceId);
  }
  notify(job);
  job.raf = requestAnimationFrame((t) => tick(job, t));
  return flow;
}

export function registerPlantPeerDrainTrigger(
  deviceId: string,
  trigger: (liters: number) => boolean
): () => void {
  peerDrainTriggers.set(deviceId, trigger);
  return () => {
    if (peerDrainTriggers.get(deviceId) === trigger) {
      peerDrainTriggers.delete(deviceId);
    }
  };
}

export function triggerPlantPeerDrain(
  deviceId: string,
  liters: number
): boolean {
  const trigger = peerDrainTriggers.get(deviceId);
  return trigger ? trigger(liters) : false;
}

export function cancelPlantDrainTransfer(sourceDeviceId: string): void {
  const job = attachedJobs.get(sourceDeviceId);
  if (job) finish(job);
}

/**
 * The source vessel went away mid-drain (its view closed). It stops feeding
 * the pipes; the water already in them still travels to the receivers.
 */
export function releasePlantDrainSource(sourceDeviceId: string): void {
  const job = attachedJobs.get(sourceDeviceId);
  if (job) job.sourceGone = true;
}

/** Stored tank levels for receivers that are not on screen (job already running). */
export function patchPlantDrainSinkLevels(
  sourceDeviceId: string,
  sinkLevels: Record<string, { capacityL: number; units: number }>
): void {
  for (const [id, level] of Object.entries(sinkLevels)) {
    const fetched = clampUnits(level.units);
    for (const job of jobs.values()) {
      if (job.sourceDeviceId !== sourceDeviceId) continue;
      if (!job.fallbackUnits.has(id)) job.fallbackUnits.set(id, fetched);
      if (level.capacityL > 0) job.capacities.set(id, level.capacityL);
    }
    const shared = sharedSinkLevels.get(id);
    if (!shared) continue;
    if (level.capacityL > 0) shared.capacityL = level.capacityL;
    // Nothing is poured before the baseline is known, so it can be set as is.
    if (!shared.baselined) {
      shared.units = fetched;
      shared.baselined = true;
    }
  }
}

export function getPlantDrainTransfer(
  sourceDeviceId: string
): PlantTransferSnapshot | null {
  const job = attachedJobs.get(sourceDeviceId);
  return job ? toSnapshot(job) : null;
}

export function hasPlantDrainTransfer(sourceDeviceId: string): boolean {
  return attachedJobs.has(sourceDeviceId);
}

/** The device is draining into the plant, or plant water is on its way to it. */
export function isDeviceInPlantDrain(deviceId: string): boolean {
  for (const job of jobs.values()) {
    if (!job.released && job.sourceDeviceId === deviceId) return true;
    if (
      job.flow.sinks.some(
        (s) => s.kind === "reactor" && s.deviceId === deviceId
      )
    ) {
      return true;
    }
  }
  return false;
}

export function subscribePlantDrainTransfer(
  sourceDeviceId: string,
  listener: Listener
): () => void {
  const job = attachedJobs.get(sourceDeviceId);
  if (!job) return () => {};
  job.listeners.add(listener);
  listener(toSnapshot(job));
  return () => {
    job.listeners.delete(listener);
  };
}

export function subscribePlantFlowVisuals(
  listener: GlobalListener
): () => void {
  globalListeners.add(listener);
  listener(mergeVisualSnapshot());
  return () => {
    globalListeners.delete(listener);
  };
}

export function getActivePlantFlowVisual(): PlantTransferSnapshot | null {
  return mergeVisualSnapshot();
}

/** Debug: shared receiver fill + liters delivered this multi-drain session. */
export function getSharedPlantSinkDebug(): Record<
  string,
  { units: number; capacityL: number; deliveredUnits: number }
> {
  const out: Record<
    string,
    { units: number; capacityL: number; deliveredUnits: number }
  > = {};
  for (const [id, level] of sharedSinkLevels) {
    out[id] = {
      units: level.units,
      capacityL: level.capacityL,
      deliveredUnits: sharedSinkDelivered.get(id) ?? 0,
    };
  }
  return out;
}

if (typeof window !== "undefined") {
  const w = window as unknown as {
    __plantJobs?: () => string[];
    __plantSinks?: () => ReturnType<typeof getSharedPlantSinkDebug>;
  };
  w.__plantJobs = () => [...jobs.values()].map((job) => job.sourceDeviceId);
  w.__plantSinks = getSharedPlantSinkDebug;
}


type GraphProvider = () => FlowGraph | null;
const graphProviders = new Map<string, GraphProvider>();

export function registerPlantFlowGraph(
  plantId: string,
  provider: GraphProvider
): () => void {
  graphProviders.set(plantId, provider);
  return () => {
    if (graphProviders.get(plantId) === provider) {
      graphProviders.delete(plantId);
    }
  };
}

export function getPlantFlowGraph(
  plantId: string | null | undefined
): FlowGraph | null {
  if (!plantId) return null;
  return graphProviders.get(plantId)?.() ?? null;
}
