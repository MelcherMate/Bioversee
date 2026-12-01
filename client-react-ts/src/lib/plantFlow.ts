import {
  FILL_PIPE_OD,
  OUTFLOW_PIPE_OD,
} from "../components/Canvas/bioreactorLayout";
import { VESSEL_FILL_DRAIN_RATE } from "../components/pressure-vessel/constants";
import {
  FITTING_CANVAS_SCALE,
  fittingHandleOd,
  fittingPassageLength,
  fittingPortIds,
  forkBranchIds,
  forkRunLength,
  isForkKind,
  isInlineFittingDevice,
  parsePipeFittingConfig,
  type PipeFittingConfig,
} from "./pipeFittings";

/**
 * Vessel and fitting drawing px → canvas units: a plant draws its reactors and
 * fittings at this scale, and pipe lengths are measured on the canvas.
 */
export const PLANT_DRAWING_SCALE = FITTING_CANVAS_SCALE;

/** Wide bore carries the baseline drain rate; thin scales with area (OD²). */
export function odVolumetricRate(od: number): number {
  const wide = OUTFLOW_PIPE_OD;
  if (od <= 0 || wide <= 0) return 0;
  return VESSEL_FILL_DRAIN_RATE * (od / wide) ** 2;
}

export type FlowGraphDevice = {
  id: string;
  type: string;
  name?: string;
  config: Record<string, unknown>;
};

export type FlowGraphEdge = {
  id: string;
  sourceDeviceId: string;
  sourceHandle: string;
  targetDeviceId: string;
  targetHandle: string;
};

export type FlowGraph = {
  devices: FlowGraphDevice[];
  edges: FlowGraphEdge[];
  /**
   * Drawn length of each plant pipe in canvas units. Lets the water front move
   * at one speed through short and long pipes alike.
   */
  edgeLengths?: Record<string, number>;
};

type PortRef = { deviceId: string; handleId: string };

type Link = {
  edgeId: string;
  a: PortRef;
  b: PortRef;
  capacity: number;
  od: number;
  /** Bore at each end (a = React Flow source), drawing px. */
  odA: number;
  odB: number;
  /** Drawn pipe length, canvas units. */
  length: number;
};

/**
 * A run of one bore inside a step, in flow order. The same physical run
 * carries the same key on every sink route that crosses it.
 */
export type FlowSection = {
  key: string;
  /** Canvas units along the flow. */
  length: number;
  /** Bore, drawing px. */
  od: number;
};

/**
 * One leg of a sink's route, in flow order: a plant pipe, or the passage
 * through a fitting body from the port water arrives on to the port it leaves by.
 * `sections` split the leg where its bore changes; their lengths add up to `length`.
 */
export type FlowStep =
  | { kind: "edge"; edgeId: string; length: number; sections: FlowSection[] }
  | {
      kind: "fitting";
      deviceId: string;
      from: string;
      to: string;
      length: number;
      sections: FlowSection[];
    };

/** Fallback when a pipe's drawn length is not known (canvas units). */
export const DEFAULT_PIPE_LENGTH = 160;

/**
 * A plant pipe keeps its source-end bore along the run and steps to the
 * target-end bore in a short reducer at the tip (see PipeShape), canvas units.
 */
const PIPE_TIP_LENGTH = 5;

export type FlowSink =
  | {
      kind: "reactor";
      deviceId: string;
      handleId: string;
      /** Live rate (source fill-units/s): 0 while the receiver is full. */
      rate: number;
      /** Steady rate this route carries when nothing downstream is blocked. */
      capacity: number;
      edgeIds: string[];
      steps: FlowStep[];
    }
  | {
      kind: "sprinkle";
      deviceId: string;
      handleId: string;
      rate: number;
      capacity: number;
      edgeIds: string[];
      steps: FlowStep[];
    }
  | {
      kind: "drain";
      deviceId: string;
      handleId: string;
      rate: number;
      capacity: number;
      edgeIds: string[];
      steps: FlowStep[];
    };

export type ResolvedFlow = {
  sourceDeviceId: string;
  totalRate: number;
  sinks: FlowSink[];
  edgeRates: Record<string, number>;
  edgeOd: Record<string, number>;
  /** True when water travels React Flow source → target on that edge. */
  edgeAlongSource: Record<string, boolean>;
  sprinkleOnly: boolean;
};

function portKey(p: PortRef): string {
  return `${p.deviceId}::${p.handleId}`;
}

/** Key for one passage through a fitting (snapshot fittingProgress / fittingTail). */
export function fittingStepKey(
  deviceId: string,
  from: string,
  to: string
): string {
  return `${deviceId}::${from}>${to}`;
}

/**
 * Water-front timeline in canvas units: each pipe and each passage through a
 * fitting body spans its drawn length, so the front keeps one speed.
 */
export function flowStepSpan(step: FlowStep): number {
  return Math.max(1, step.length);
}

/** Timeline length (canvas units) from the source outlet to this sink. */
export function sinkPathSpan(sink: FlowSink): number {
  return sink.steps.reduce((sum, step) => sum + flowStepSpan(step), 0);
}

export function longestPathSpan(flow: ResolvedFlow): number {
  let max = 0;
  for (const sink of flow.sinks) max = Math.max(max, sinkPathSpan(sink));
  return max;
}

function handleOd(device: FlowGraphDevice | undefined, handleId: string): number {
  if (!device) return FILL_PIPE_OD;
  if (device.type === "bioreactor") {
    if (handleId === "outlet") return OUTFLOW_PIPE_OD;
    if (handleId === "inlet") return FILL_PIPE_OD;
    return FILL_PIPE_OD;
  }
  if (isInlineFittingDevice(device)) {
    return fittingHandleOd(parsePipeFittingConfig(device.config, device), handleId);
  }
  return FILL_PIPE_OD;
}

function formalPorts(config: PipeFittingConfig): string[] {
  return fittingPortIds(config);
}

/**
 * Ports water may leave through after arriving on `arrived`.
 * Cross is non-mixing: only the opposite port (N↔S, E↔W).
 * Closed valves and stopped pumps block downstream flow.
 */
export function fittingExitHandles(
  config: PipeFittingConfig,
  arrived: string,
  discoveredHandles: string[] = []
): string[] {
  const formal = formalPorts(config);
  const all = [...new Set([...formal, ...discoveredHandles])];

  switch (config.kind) {
    case "fork2":
    case "fork3": {
      const branches = forkBranchIds(config);
      if (arrived === "stem") return branches;
      if (branches.includes(arrived)) return ["stem"];
      break;
    }
    case "reducer":
      if (arrived === "wide") return ["thin"];
      if (arrived === "thin") return ["wide"];
      break;
    case "cross": {
      if (arrived === "n") return ["s"];
      if (arrived === "s") return ["n"];
      if (arrived === "e") return ["w"];
      if (arrived === "w") return ["e"];
      break;
    }
    case "valve": {
      if (config.open === false) return [];
      if (arrived === "inlet") return ["outlet"];
      if (arrived === "outlet") return ["inlet"];
      return [];
    }
    case "pump": {
      if (config.running === false) return [];
      if (arrived === "inlet") return ["outlet"];
      return [];
    }
    case "water_source":
    case "water_sink":
      return [];
  }

  if (config.kind === "cross") return [];
  return all.filter((h) => h !== arrived);
}

function buildLinks(graph: FlowGraph): {
  byId: Map<string, FlowGraphDevice>;
  linksByPort: Map<string, Link[]>;
  handlesByDevice: Map<string, Set<string>>;
} {
  const byId = new Map(graph.devices.map((d) => [d.id, d]));
  const linksByPort = new Map<string, Link[]>();
  const handlesByDevice = new Map<string, Set<string>>();

  const noteHandle = (deviceId: string, handleId: string) => {
    let set = handlesByDevice.get(deviceId);
    if (!set) {
      set = new Set();
      handlesByDevice.set(deviceId, set);
    }
    set.add(handleId);
  };

  const add = (link: Link) => {
    const ka = portKey(link.a);
    const kb = portKey(link.b);
    const la = linksByPort.get(ka) ?? [];
    la.push(link);
    linksByPort.set(ka, la);
    const lb = linksByPort.get(kb) ?? [];
    lb.push(link);
    linksByPort.set(kb, lb);
    noteHandle(link.a.deviceId, link.a.handleId);
    noteHandle(link.b.deviceId, link.b.handleId);
  };

  for (const edge of graph.edges) {
    // Ensure edge endpoints exist even if a node was missing from the device list.
    if (!byId.has(edge.sourceDeviceId)) {
      byId.set(edge.sourceDeviceId, {
        id: edge.sourceDeviceId,
        type: "unknown",
        config: {},
      });
    }
    if (!byId.has(edge.targetDeviceId)) {
      byId.set(edge.targetDeviceId, {
        id: edge.targetDeviceId,
        type: "unknown",
        config: {},
      });
    }
    const aDev = byId.get(edge.sourceDeviceId);
    const bDev = byId.get(edge.targetDeviceId);
    const odA = handleOd(aDev, edge.sourceHandle);
    const odB = handleOd(bDev, edge.targetHandle);
    const od = Math.min(odA, odB);
    const drawn = graph.edgeLengths?.[edge.id];
    add({
      edgeId: edge.id,
      a: { deviceId: edge.sourceDeviceId, handleId: edge.sourceHandle },
      b: { deviceId: edge.targetDeviceId, handleId: edge.targetHandle },
      capacity: odVolumetricRate(od),
      od,
      odA,
      odB,
      length: drawn && drawn > 0 ? drawn : DEFAULT_PIPE_LENGTH,
    });
  }

  return { byId, linksByPort, handlesByDevice };
}

/** Bore sections of a plant pipe in flow order. */
function edgeSections(link: Link, alongSource: boolean): FlowSection[] {
  if (link.odA === link.odB) {
    return [{ key: `e:${link.edgeId}`, length: link.length, od: link.odA }];
  }
  // The reducer sits on the stored-target end, whichever way the water runs.
  const tipLength = Math.min(PIPE_TIP_LENGTH, link.length / 2);
  const run: FlowSection = {
    key: `e:${link.edgeId}:run`,
    length: link.length - tipLength,
    od: link.odA,
  };
  const tip: FlowSection = {
    key: `e:${link.edgeId}:tip`,
    length: tipLength,
    od: link.odB,
  };
  return alongSource ? [run, tip] : [tip, run];
}

/** Bore sections of one passage through a fitting body, in flow order. */
function fittingSections(
  deviceId: string,
  config: PipeFittingConfig,
  from: string,
  to: string,
  length: number
): FlowSection[] {
  const run = (handleId: string, runLength: number): FlowSection => ({
    key: `f:${deviceId}:${handleId}`,
    length: runLength,
    od: fittingHandleOd(config, handleId),
  });
  if (isForkKind(config.kind)) {
    // Each port's run reaches the tee; the stem run is shared by every branch.
    const fromLength = forkRunLength(config, from) * FITTING_CANVAS_SCALE;
    const toLength = forkRunLength(config, to) * FITTING_CANVAS_SCALE;
    if (fromLength > 0 && toLength > 0) {
      return [run(from, fromLength), run(to, toLength)];
    }
  }
  if (config.kind === "reducer") {
    return [run(from, length / 2), run(to, length / 2)];
  }
  // A cross axis (or an unknown passage) keeps one bore straight through.
  return [
    {
      key: `f:${deviceId}:${[from, to].sort().join("-")}`,
      length,
      od: Math.min(
        fittingHandleOd(config, from),
        fittingHandleOd(config, to)
      ),
    },
  ];
}

type BranchResult = {
  capacity: number;
  sinks: Array<Omit<FlowSink, "rate" | "capacity"> & { capacity: number }>;
  edgeCaps: Record<string, number>;
  edgeOd: Record<string, number>;
  /** True = water enters at React Flow source end of the edge. */
  edgeAlongSource: Record<string, boolean>;
};

function emptyBranch(): BranchResult {
  return {
    capacity: 0,
    sinks: [],
    edgeCaps: {},
    edgeOd: {},
    edgeAlongSource: {},
  };
}

function capacityFromPort(
  byId: Map<string, FlowGraphDevice>,
  linksByPort: Map<string, Link[]>,
  handlesByDevice: Map<string, Set<string>>,
  port: PortRef,
  visitedEdges: Set<string>,
  edgePath: string[],
  stepPath: FlowStep[]
): BranchResult {
  const device = byId.get(port.deviceId);
  if (!device) return emptyBranch();

  if (device.type === "bioreactor" && port.handleId === "inlet") {
    const cap = odVolumetricRate(FILL_PIPE_OD);
    return {
      capacity: cap,
      sinks: [
        {
          kind: "reactor",
          deviceId: port.deviceId,
          handleId: "inlet",
          edgeIds: [...edgePath],
          steps: [...stepPath],
          capacity: cap,
        },
      ],
      edgeCaps: {},
      edgeOd: {},
      edgeAlongSource: {},
    };
  }

  const links = linksByPort.get(portKey(port)) ?? [];
  const openLinks = links.filter((l) => !visitedEdges.has(l.edgeId));

  if (openLinks.length === 0) {
    // Open fitting/reactor-outlet port → atmosphere.
    if (device.type === "bioreactor" && port.handleId === "outlet") {
      const cap = odVolumetricRate(OUTFLOW_PIPE_OD);
      return {
        capacity: cap,
        sinks: [
          {
            kind: "sprinkle",
            deviceId: port.deviceId,
            handleId: "outlet",
            edgeIds: [...edgePath],
            steps: [...stepPath],
            capacity: cap,
          },
        ],
        edgeCaps: {},
        edgeOd: {},
        edgeAlongSource: {},
      };
    }
    if (isInlineFittingDevice(device) || device.type === "unknown") {
      const od = handleOd(device, port.handleId);
      const cap = odVolumetricRate(od);
      if (cap <= 0) return emptyBranch();
      return {
        capacity: cap,
        sinks: [
          {
            kind: "sprinkle",
            deviceId: port.deviceId,
            handleId: port.handleId,
            edgeIds: [...edgePath],
            steps: [...stepPath],
            capacity: cap,
          },
        ],
        edgeCaps: {},
        edgeOd: {},
        edgeAlongSource: {},
      };
    }
    return emptyBranch();
  }

  let totalCap = 0;
  const sinks: BranchResult["sinks"] = [];
  const edgeCaps: Record<string, number> = {};
  const edgeOd: Record<string, number> = {};
  const edgeAlongSource: Record<string, boolean> = {};

  for (const link of openLinks) {
    const alongSource =
      link.a.deviceId === port.deviceId && link.a.handleId === port.handleId;
    const next: PortRef = alongSource ? link.b : link.a;
    const nextVisited = new Set(visitedEdges);
    nextVisited.add(link.edgeId);
    const path = [...edgePath, link.edgeId];
    const steps: FlowStep[] = [
      ...stepPath,
      {
        kind: "edge",
        edgeId: link.edgeId,
        length: link.length,
        sections: edgeSections(link, alongSource),
      },
    ];
    const nextDevice = byId.get(next.deviceId);
    let branch: BranchResult;

    if (!nextDevice) {
      branch = emptyBranch();
    } else if (nextDevice.type === "bioreactor") {
      if (next.handleId === "outlet") {
        // Connected onto another reactor's outlet — no forward sink.
        branch = emptyBranch();
      } else {
        // Inlet (or a mis-labeled fill port) — accept as a fill sink.
        const inletCap = odVolumetricRate(FILL_PIPE_OD);
        const cap = Math.min(link.capacity, inletCap);
        branch = {
          capacity: cap,
          sinks: [
            {
              kind: "reactor",
              deviceId: next.deviceId,
              handleId: next.handleId || "inlet",
              edgeIds: path,
              steps,
              capacity: cap,
            },
          ],
          edgeCaps: { [link.edgeId]: cap },
          edgeOd: { [link.edgeId]: link.od },
          edgeAlongSource: { [link.edgeId]: alongSource },
        };
      }
    } else if (
      isInlineFittingDevice(nextDevice) ||
      nextDevice.type === "unknown"
    ) {
      const config = parsePipeFittingConfig(nextDevice.config, nextDevice);
      if (config.kind === "water_sink") {
        const cap = link.capacity;
        branch = {
          capacity: cap,
          sinks: [
            {
              kind: "drain",
              deviceId: next.deviceId,
              handleId: next.handleId || "inlet",
              edgeIds: path,
              steps,
              capacity: cap,
            },
          ],
          edgeCaps: { [link.edgeId]: cap },
          edgeOd: { [link.edgeId]: link.od },
          edgeAlongSource: { [link.edgeId]: alongSource },
        };
      } else {
      const discovered = [
        ...(handlesByDevice.get(next.deviceId) ?? []),
      ];
      const exits = fittingExitHandles(config, next.handleId, discovered);
      // The front crosses the fitting body before it reaches the exit port.
      const throughFitting = (exit: string): FlowStep[] => {
        const length =
          fittingPassageLength(config, next.handleId, exit) *
          FITTING_CANVAS_SCALE;
        return [
          ...steps,
          {
            kind: "fitting",
            deviceId: next.deviceId,
            from: next.handleId,
            to: exit,
            length,
            sections: fittingSections(
              next.deviceId,
              config,
              next.handleId,
              exit,
              length
            ),
          },
        ];
      };
      const childBranches: BranchResult[] = [];
      for (const exit of exits) {
        childBranches.push(
          capacityFromPort(
            byId,
            linksByPort,
            handlesByDevice,
            { deviceId: next.deviceId, handleId: exit },
            nextVisited,
            path,
            throughFitting(exit)
          )
        );
      }
      // Mis-labeled connections (non-cross / non-shutoff only): try other discovered handles.
      if (
        config.kind !== "cross" &&
        config.kind !== "valve" &&
        config.kind !== "pump" &&
        config.kind !== "water_source" &&
        childBranches.every((b) => b.capacity <= 0) &&
        discovered.length > 0
      ) {
        for (const exit of discovered) {
          if (exit === next.handleId) continue;
          if (exits.includes(exit)) continue;
          childBranches.push(
            capacityFromPort(
              byId,
              linksByPort,
              handlesByDevice,
              { deviceId: next.deviceId, handleId: exit },
              nextVisited,
              path,
              throughFitting(exit)
            )
          );
        }
      }
      const childCap = childBranches.reduce((s, b) => s + b.capacity, 0);
      const cap = Math.min(link.capacity, childCap);
      const scale = childCap > 0 ? cap / childCap : 0;
      const mergedSinks: BranchResult["sinks"] = [];
      const mergedCaps: Record<string, number> = { [link.edgeId]: cap };
      const mergedOd: Record<string, number> = { [link.edgeId]: link.od };
      const mergedAlong: Record<string, boolean> = {
        [link.edgeId]: alongSource,
      };
      for (const child of childBranches) {
        for (const sink of child.sinks) {
          mergedSinks.push({
            ...sink,
            capacity: sink.capacity * scale,
          });
        }
        for (const [id, c] of Object.entries(child.edgeCaps)) {
          mergedCaps[id] = (mergedCaps[id] ?? 0) + c * scale;
        }
        Object.assign(mergedOd, child.edgeOd);
        Object.assign(mergedAlong, child.edgeAlongSource);
      }
      branch = {
        capacity: cap,
        sinks: mergedSinks,
        edgeCaps: mergedCaps,
        edgeOd: mergedOd,
        edgeAlongSource: mergedAlong,
      };
      }
    } else {
      branch = emptyBranch();
    }

    totalCap += branch.capacity;
    sinks.push(...branch.sinks);
    for (const [id, c] of Object.entries(branch.edgeCaps)) {
      edgeCaps[id] = (edgeCaps[id] ?? 0) + c;
    }
    Object.assign(edgeOd, branch.edgeOd);
    Object.assign(edgeAlongSource, branch.edgeAlongSource);
  }

  return { capacity: totalCap, sinks, edgeCaps, edgeOd, edgeAlongSource };
}

export function resolveDrainFlow(
  graph: FlowGraph,
  sourceDeviceId: string
): ResolvedFlow {
  const { byId, linksByPort, handlesByDevice } = buildLinks(graph);
  const source = byId.get(sourceDeviceId);
  if (!source || source.type !== "bioreactor") {
    return {
      sourceDeviceId,
      totalRate: 0,
      sinks: [],
      edgeRates: {},
      edgeOd: {},
      edgeAlongSource: {},
      sprinkleOnly: true,
    };
  }

  const outlet: PortRef = { deviceId: sourceDeviceId, handleId: "outlet" };
  const branch = capacityFromPort(
    byId,
    linksByPort,
    handlesByDevice,
    outlet,
    new Set(),
    [],
    []
  );

  const outletCap = odVolumetricRate(OUTFLOW_PIPE_OD);
  const totalRate = Math.min(outletCap, branch.capacity);
  const scale = branch.capacity > 0 ? totalRate / branch.capacity : 0;

  const sinks: FlowSink[] = branch.sinks
    .map((s) => ({
      kind: s.kind,
      deviceId: s.deviceId,
      handleId: s.handleId,
      edgeIds: s.edgeIds,
      steps: s.steps,
      rate: s.capacity * scale,
      capacity: s.capacity * scale,
    }))
    .filter((s) => s.rate > 0.001);

  const edgeRates: Record<string, number> = {};
  for (const [id, c] of Object.entries(branch.edgeCaps)) {
    const rate = c * scale;
    if (rate > 0.001) edgeRates[id] = rate;
  }

  const hasReactor = sinks.some((s) => s.kind === "reactor");
  const sprinkleOnly = sinks.length > 0 && !hasReactor;

  return {
    sourceDeviceId,
    totalRate,
    sinks,
    edgeRates,
    edgeOd: { ...branch.edgeOd },
    edgeAlongSource: { ...branch.edgeAlongSource },
    sprinkleOnly,
  };
}

/** One bore section of a sink's route with this sink's share of the bore. */
export type FlowProfileSection = {
  /** Timeline positions from the source outlet, canvas units. */
  start: number;
  end: number;
  /** This sink's share of the section's capacity, source fill-units/s. */
  capacity: number;
  /** Tightest share from the source outlet up to and including this section. */
  upstream: number;
};

/**
 * A sink's route as bore sections. Water on its way to the sink moves like a
 * plug: the front lays it down at the tightest bore it has entered so far, and
 * it leaves through the tightest bore still ahead of it.
 */
export type SinkFlowProfile = {
  sink: FlowSink;
  /** Timeline length of the route, canvas units. */
  length: number;
  sections: FlowProfileSection[];
  /** Rate once water pours out of the far end. */
  steady: number;
};

export function sinkFlowProfiles(flow: ResolvedFlow): SinkFlowProfile[] {
  // Sinks behind the same section share its bore in proportion to their flow.
  const through = new Map<string, number>();
  for (const sink of flow.sinks) {
    for (const step of sink.steps) {
      for (const section of step.sections) {
        through.set(
          section.key,
          (through.get(section.key) ?? 0) + sink.capacity
        );
      }
    }
  }

  return flow.sinks.map((sink) => {
    const sections: FlowProfileSection[] = [];
    let start = 0;
    let upstream = Infinity;
    for (const step of sink.steps) {
      const span = flowStepSpan(step);
      const drawn = step.sections.reduce((sum, s) => sum + s.length, 0);
      const scale = drawn > 0 ? span / drawn : 0;
      let at = start;
      for (const section of step.sections) {
        const length = section.length * scale;
        if (length <= 0) continue;
        const total = through.get(section.key) ?? 0;
        const share = total > 0 ? sink.capacity / total : 1;
        const capacity = odVolumetricRate(section.od) * share;
        upstream = Math.min(upstream, capacity);
        sections.push({ start: at, end: at + length, capacity, upstream });
        at += length;
      }
      start += span;
    }
    return { sink, length: start, sections, steady: sink.capacity };
  });
}

/** Flow this route takes from the source while the water front is at `front`. */
export function profileRateAt(profile: SinkFlowProfile, front: number): number {
  const { sections, steady } = profile;
  if (sections.length === 0 || front >= profile.length) return steady;
  let rate = sections[0]!.upstream;
  for (const section of sections) {
    // Entering a narrower bore throttles the flow from that moment on.
    if (section.start > front) break;
    rate = section.upstream;
  }
  return Math.max(rate, steady);
}

/** Tightest share between a slug's tail and its front (and the far end once reached). */
export function profileWetCapacity(
  profile: SinkFlowProfile,
  tail: number,
  front: number
): number {
  let capacity = Infinity;
  for (const section of profile.sections) {
    if (section.end <= tail) continue;
    if (section.start > front) break;
    capacity = Math.min(capacity, section.capacity);
  }
  if (front >= profile.length) capacity = Math.min(capacity, profile.steady);
  return Number.isFinite(capacity) ? capacity : profile.steady;
}

/**
 * Source fill-units held between `tail` and `front`, for a front that moved at
 * `speed` (canvas units/s) while the source poured at the route's rate.
 */
export function profileHeldVolume(
  profile: SinkFlowProfile,
  tail: number,
  front: number,
  speed: number
): number {
  if (!(speed > 0)) return 0;
  const reach = Math.min(front, profile.length);
  let volume = 0;
  for (const section of profile.sections) {
    const from = Math.max(section.start, tail);
    const to = Math.min(section.end, reach);
    if (to > from) volume += (to - from) * Math.max(section.upstream, profile.steady);
  }
  return volume / speed;
}

/**
 * Speed of the trailing edge at `tail` as a share of the front speed: a wide
 * run that feeds a tighter bore empties slower than the water moves in it.
 */
export function profileTailFactor(
  profile: SinkFlowProfile,
  tail: number,
  front: number
): number {
  const { sections } = profile;
  if (sections.length === 0) return 1;
  let at = sections[sections.length - 1]!;
  for (const section of sections) {
    if (tail < section.end) {
      at = section;
      break;
    }
  }
  const laid = Math.max(at.upstream, profile.steady);
  if (!(laid > 0)) return 1;
  const leaving = Math.max(
    profileWetCapacity(profile, tail, front),
    profile.steady
  );
  return Math.min(1, Math.max(0.15, leaving / laid));
}

/** Move a slug's trailing edge for `seconds`; it never passes the front or the far end. */
export function profileAdvanceTail(
  profile: SinkFlowProfile,
  tail: number,
  front: number,
  speed: number,
  seconds: number
): number {
  const reach = Math.min(front, profile.length);
  let at = tail;
  let left = seconds;
  // Step section by section: the tail changes speed where the bore does.
  for (let guard = 0; guard < 32 && left > 1e-6 && at < reach; guard++) {
    const section = profile.sections.find((s) => at < s.end);
    const limit = Math.min(reach, section ? section.end : reach);
    const velocity = speed * profileTailFactor(profile, at, front);
    if (!(velocity > 0)) break;
    const needed = (limit - at) / velocity;
    if (needed >= left) {
      at += velocity * left;
      left = 0;
    } else {
      at = limit;
      left -= needed;
    }
  }
  return Math.min(reach, Math.max(tail, at));
}

/**
 * Vessel drain rate while the water front is at `front` on the sinkPathSpan
 * timeline. The source pours at its outlet capacity until the front enters a
 * narrower bore, then only as fast as that bore (each branch its own) carries.
 */
export function liveDrainRateForFront(
  flow: ResolvedFlow,
  front: number,
  profiles: SinkFlowProfile[] = sinkFlowProfiles(flow)
): number {
  const outletCap = odVolumetricRate(OUTFLOW_PIPE_OD);
  if (profiles.length === 0) return outletCap;
  // A full receiver takes nothing; with every receiver full the drain keeps
  // its pipe rate so the dose still completes.
  const open = profiles.filter((p) => p.sink.rate >= 0.01);
  const pool = open.length > 0 ? open : profiles;
  const total = pool.reduce((sum, p) => sum + profileRateAt(p, front), 0);
  return Math.min(outletCap, Math.max(1, total));
}

/**
 * A full receiving tank cannot take more water. We used to rewrite it as a
 * "sprinkle" on the inlet handle — that sprayed out the top of the fill pipe.
 * Instead: keep the reactor sink but zero its rate so delivery stops. Atmosphere
 * spray stays reserved for true open pipe ends (fittings), never tank nozzles.
 */
export function applySinkBlocks(
  flow: ResolvedFlow,
  blockedReactorIds: Set<string>
): ResolvedFlow {
  if (blockedReactorIds.size === 0) return flow;

  const sinks: FlowSink[] = flow.sinks.map((s) => {
    if (s.kind === "reactor" && blockedReactorIds.has(s.deviceId)) {
      return { ...s, rate: 0 };
    }
    return s;
  });

  const totalRate = sinks.reduce((sum, s) => sum + s.rate, 0);
  return {
    ...flow,
    sinks,
    totalRate,
    sprinkleOnly:
      totalRate < 0.01 &&
      sinks.some((s) => s.kind === "sprinkle" && s.rate >= 0.01),
  };
}
