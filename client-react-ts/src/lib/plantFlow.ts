import {
  FILL_PIPE_OD,
  OUTFLOW_PIPE_OD,
} from "../components/Canvas/bioreactorLayout";
import {
  WATER_SINK_PASSAGE_LEN,
  WATER_SOURCE_STUB_LEN,
} from "../components/process-equipment/geometry";
import {
  VESSEL_FILL_DRAIN_RATE,
  VESSEL_MAX_FILL_UNITS,
} from "../components/pressure-vessel/constants";
import {
  isProcessVesselDevice,
  parseProcessVesselConfig,
} from "./processVesselConfig";
import { layoutProcessVessel } from "../components/process-vessel/processVesselLayout";
import { SLUDGE_LIQUID_COLOR } from "./pipeMedia";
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
  valveOpening01,
  type PipeFittingConfig,
} from "./pipeFittings";
import {
  DEFAULT_WATER_PROPS,
  PX_PER_METER,
  solveRouteHydraulics,
  vesselLiquidColumnHeightM,
  WATER_SOURCE_HEAD_M,
  type HydraulicLegInput,
} from "./plantHydraulics";
import { formatDeviceWithTag } from "./plantTags";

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

export type VesselHydraulicState = {
  /** Current liquid fraction 0..1 in the vessel. */
  fill01: number;
  /** Working tank volume in liters. */
  capacityL: number;
  densityKgM3: number;
  viscosityCp: number;
};

export type DrainBlockReason =
  | "closed_valve"
  | "stopped_pump"
  | "uphill_no_head"
  | "dead_end";

export type FlowGraph = {
  devices: FlowGraphDevice[];
  edges: FlowGraphEdge[];
  /**
   * Drawn length of each plant pipe in canvas units. Lets the water front move
   * at one speed through short and long pipes alike.
   */
  edgeLengths?: Record<string, number>;
  /** Number of 90° elbows along each drawn pipe edge. */
  edgeBends?: Record<string, number>;
  /** Canvas position of `${deviceId}::${handleId}` for hydrostatic elevation Δz. */
  portPositions?: Record<string, { x: number; y: number }>;
  /** Live vessel fill & fluid physical properties keyed by device id. */
  vesselStates?: Record<string, VesselHydraulicState>;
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
  /** Source port handle ("outlet" or clarifier bottom "sludge"). */
  sourceHandleId?: "outlet" | "sludge";
  /** Optional liquid color override (e.g. brown sludge underflow). */
  fluidColor?: string;
  /** True when the stream carries thickened brown sludge flocs. */
  isSludge?: boolean;
  totalRate: number;
  sinks: FlowSink[];
  edgeRates: Record<string, number>;
  /** Physical volumetric flow rate (L/s) on each active pipe edge. */
  edgeLitersPerSec?: Record<string, number>;
  /** Characteristic hydraulic velocity in canvas units/s for front/slug motion. */
  pipeSpeedPxPerS?: number;
  /** Non-null when a piped outlet cannot flow (closed valve, stopped pump, uphill). */
  blockedReason?: DrainBlockReason | null;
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
  if (isProcessVesselDevice(device)) {
    const ports = layoutProcessVessel(parseProcessVesselConfig(device.config)).ports;
    const port = ports[handleId as keyof typeof ports];
    return port?.pipeOd ?? (handleId === "inlet" ? FILL_PIPE_OD : OUTFLOW_PIPE_OD);
  }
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
    case "valve":
    case "storage_tank": {
      if (config.open === false) return [];
      if (arrived === "inlet") return ["outlet"];
      if (arrived === "outlet") return ["inlet"];
      return [];
    }
    case "sensor":
    case "uv_reactor": {
      if (arrived === "inlet") return ["outlet"];
      if (arrived === "outlet") return ["inlet"];
      return [];
    }
    case "clarifier": {
      if (config.open === false) return [];
      if (arrived === "inlet") return ["outlet", "sludge"];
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

  const isVessel = device.type === "bioreactor" || isProcessVesselDevice(device);
  if (isVessel && port.handleId === "inlet") {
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
    if (isVessel && (port.handleId === "outlet" || port.handleId === "sludge")) {
      const cap = odVolumetricRate(handleOd(device, port.handleId));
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
    } else if (nextDevice.type === "bioreactor" || isProcessVesselDevice(nextDevice)) {
      if (next.handleId === "outlet" || next.handleId === "sludge") {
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
        const sinkOd = fittingHandleOd(config, next.handleId || "inlet");
        const stubLen = WATER_SINK_PASSAGE_LEN * FITTING_CANVAS_SCALE;
        const sinkSteps: FlowStep[] = [
          ...steps,
          {
            kind: "fitting",
            deviceId: next.deviceId,
            from: next.handleId || "inlet",
            to: "sump",
            length: stubLen,
            sections: [
              {
                key: `f:${next.deviceId}:inlet-sump`,
                length: stubLen,
                od: sinkOd,
              },
            ],
          },
        ];
        branch = {
          capacity: cap,
          sinks: [
            {
              kind: "drain",
              deviceId: next.deviceId,
              handleId: next.handleId || "inlet",
              edgeIds: path,
              steps: sinkSteps,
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

function isWaterSourceDevice(device: FlowGraphDevice | undefined): boolean {
  if (!device || !isInlineFittingDevice(device)) return false;
  return parsePipeFittingConfig(device.config, device).kind === "water_source";
}

function detectShutEquipmentAlongGraph(
  byId: Map<string, FlowGraphDevice>,
  linksByPort: Map<string, Link[]>,
  handlesByDevice: Map<string, Set<string>>,
  startPort: PortRef
): DrainBlockReason {
  const visitedPorts = new Set<string>();
  const queue: PortRef[] = [startPort];
  let sawClosedValve = false;
  let sawStoppedPump = false;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const pk = portKey(cur);
    if (visitedPorts.has(pk)) continue;
    visitedPorts.add(pk);

    for (const link of linksByPort.get(pk) ?? []) {
      const next =
        link.a.deviceId === cur.deviceId && link.a.handleId === cur.handleId
          ? link.b
          : link.a;
      const dev = byId.get(next.deviceId);
      if (!dev || !isInlineFittingDevice(dev)) continue;
      const cfg = parsePipeFittingConfig(dev.config, dev);
      if (cfg.kind === "valve" && cfg.open === false) {
        sawClosedValve = true;
        continue;
      }
      if (cfg.kind === "pump" && cfg.running === false) {
        sawStoppedPump = true;
        continue;
      }
      for (const h of [
        ...fittingPortIds(cfg),
        ...(handlesByDevice.get(next.deviceId) ?? []),
      ]) {
        if (h !== next.handleId) {
          queue.push({ deviceId: next.deviceId, handleId: h });
        }
      }
    }
  }

  if (sawClosedValve) return "closed_valve";
  if (sawStoppedPump) return "stopped_pump";
  return "dead_end";
}

export function resolveDrainFlow(
  graph: FlowGraph,
  sourceDeviceId: string,
  overrideSourceFill01?: number,
  sourceHandleId: "outlet" | "sludge" = "outlet"
): ResolvedFlow {
  const { byId, linksByPort, handlesByDevice } = buildLinks(graph);
  const source = byId.get(sourceDeviceId);
  const isSourceUnit = isWaterSourceDevice(source);
  const isSludge = sourceHandleId === "sludge";
  const fluidColor = isSludge ? SLUDGE_LIQUID_COLOR : undefined;

  if (!source || (source.type !== "bioreactor" && !isProcessVesselDevice(source) && !isSourceUnit)) {
    return {
      sourceDeviceId,
      sourceHandleId,
      fluidColor,
      isSludge,
      totalRate: 0,
      sinks: [],
      edgeRates: {},
      edgeOd: {},
      edgeAlongSource: {},
      sprinkleOnly: true,
    };
  }

  if (isSourceUnit) {
    const srcCfg = parsePipeFittingConfig(source.config, source);
    if (srcCfg.open === false) {
      return {
        sourceDeviceId,
        sourceHandleId: "outlet",
        totalRate: 0,
        sinks: [],
        edgeRates: {},
        edgeOd: {},
        edgeAlongSource: {},
        blockedReason: "closed_valve",
        sprinkleOnly: false,
      };
    }
  }

  const activeHandle = isSourceUnit ? "outlet" : sourceHandleId;
  const outlet: PortRef = { deviceId: sourceDeviceId, handleId: activeHandle };
  const outletLinks = linksByPort.get(portKey(outlet)) ?? [];
  const outletPiped = outletLinks.length > 0;

  const initialSteps: FlowStep[] = isSourceUnit
    ? (() => {
        const srcCfg = parsePipeFittingConfig(source.config, source);
        const od = fittingHandleOd(srcCfg, "outlet");
        const stubLen = WATER_SOURCE_STUB_LEN * FITTING_CANVAS_SCALE;
        return [
          {
            kind: "fitting" as const,
            deviceId: sourceDeviceId,
            from: "column",
            to: "outlet",
            length: stubLen,
            sections: [
              {
                key: `f:${sourceDeviceId}:column-outlet`,
                length: stubLen,
                od,
              },
            ],
          },
        ];
      })()
    : [];

  const branch = capacityFromPort(
    byId,
    linksByPort,
    handlesByDevice,
    outlet,
    new Set(),
    [],
    initialSteps
  );

  const hasHydraulics = Boolean(graph.portPositions || graph.vesselStates);

  // Baseline geometric mode (used by bare unit tests without canvas layout).
  if (!hasHydraulics) {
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
      sourceHandleId: activeHandle,
      fluidColor,
      isSludge,
      totalRate,
      sinks,
      edgeRates,
      blockedReason:
        sinks.length === 0 && outletPiped
          ? detectShutEquipmentAlongGraph(
              byId,
              linksByPort,
              handlesByDevice,
              outlet
            )
          : null,
      edgeOd: { ...branch.edgeOd },
      edgeAlongSource: { ...branch.edgeAlongSource },
      sprinkleOnly,
    };
  }

  // --- Full physical hydraulics (Bernoulli + Darcy–Weisbach + Poiseuille) ---
  const vState = graph.vesselStates?.[sourceDeviceId];
  const sourceCapL = Math.max(50, vState?.capacityL ?? 1000);
  const fill01 = Math.min(
    1,
    Math.max(0, overrideSourceFill01 ?? vState?.fill01 ?? 1)
  );
  const fluid = vState
    ? { densityKgM3: vState.densityKgM3, viscosityCp: vState.viscosityCp }
    : DEFAULT_WATER_PROPS;
  const sourceOutletPos =
    graph.portPositions?.[`${sourceDeviceId}::${activeHandle}`];

  let sawUphillNoHead = false;
  const solvedRoutes = branch.sinks.map((rawSink) => {
    const sinkPos =
      graph.portPositions?.[`${rawSink.deviceId}::${rawSink.handleId}`];
    const deltaZM =
      sourceOutletPos && sinkPos
        ? (sinkPos.y - sourceOutletPos.y) / PX_PER_METER
        : 0;
    const baseHeadM = isSourceUnit
      ? WATER_SOURCE_HEAD_M
      : vesselLiquidColumnHeightM(sourceCapL) * Math.max(0.03, fill01);
    const staticHeadM = baseHeadM + deltaZM;

    let runningPumps = 0;
    const legs: HydraulicLegInput[] = [];
    for (const step of rawSink.steps) {
      if (step.kind === "edge") {
        const elbows = graph.edgeBends?.[step.edgeId] ?? 0;
        step.sections.forEach((sec, idx) => {
          legs.push({
            lengthPx: sec.length,
            od: sec.od,
            elbows: idx === 0 ? elbows : 0,
          });
        });
      } else {
        const fitDev = byId.get(step.deviceId);
        const fitCfg = fitDev
          ? parsePipeFittingConfig(fitDev.config, fitDev)
          : null;
        if (fitCfg?.kind === "pump" && fitCfg.running !== false) {
          runningPumps += 1;
        }
        step.sections.forEach((sec, idx) => {
          legs.push({
            lengthPx: sec.length,
            od: sec.od,
            fittingKind: idx === 0 ? fitCfg?.kind : undefined,
            ...(idx === 0 && fitCfg?.kind === "valve"
              ? { valveOpening01: valveOpening01(fitCfg) }
              : {}),
          });
        });
      }
    }
    if (legs.length === 0) {
      legs.push({ lengthPx: 60, od: OUTFLOW_PIPE_OD });
    }

    const hyd = solveRouteHydraulics({
      staticHeadM,
      runningPumps,
      fluid,
      legs,
    });
    if (hyd.netHeadM <= 1e-4) sawUphillNoHead = true;

    const unitsPerSec =
      (hyd.simLitersPerSec / sourceCapL) * VESSEL_MAX_FILL_UNITS;

    return {
      rawSink,
      hyd,
      unitsPerSec,
    };
  });

  // Shared trunk throttling: when N branches share the first pipe, cap total
  // flow to 1.35× the strongest single branch unless separate trunks feed them.
  const rawSumUnits = solvedRoutes.reduce((s, r) => s + r.unitsPerSec, 0);
  const maxSingleUnits = solvedRoutes.reduce(
    (m, r) => Math.max(m, r.unitsPerSec),
    0
  );
  const trunkCap =
    solvedRoutes.length > 1 ? maxSingleUnits * 1.35 : rawSumUnits;
  const shareScale =
    rawSumUnits > trunkCap && rawSumUnits > 0 ? trunkCap / rawSumUnits : 1;

  const sinks: FlowSink[] = [];
  const edgeRates: Record<string, number> = {};
  const edgeLitersPerSec: Record<string, number> = {};
  let weightedSpeed = 0;

  for (const r of solvedRoutes) {
    const rate = r.unitsPerSec * shareScale;
    const realLS = r.hyd.realLitersPerSec * shareScale;
    if (rate <= 0.005) continue;

    sinks.push({
      kind: r.rawSink.kind,
      deviceId: r.rawSink.deviceId,
      handleId: r.rawSink.handleId,
      edgeIds: r.rawSink.edgeIds,
      steps: r.rawSink.steps,
      rate,
      capacity: rate,
    });

    for (const edgeId of r.rawSink.edgeIds) {
      edgeRates[edgeId] = (edgeRates[edgeId] ?? 0) + rate;
      edgeLitersPerSec[edgeId] = (edgeLitersPerSec[edgeId] ?? 0) + realLS;
    }
    weightedSpeed += r.hyd.pipeSpeedPxPerS * rate;
  }

  const totalRate = sinks.reduce((s, sink) => s + sink.rate, 0);
  const pipeSpeedPxPerS =
    totalRate > 0 ? weightedSpeed / totalRate : undefined;

  let blockedReason: DrainBlockReason | null = null;
  if (sinks.length === 0 && outletPiped) {
    blockedReason = sawUphillNoHead
      ? "uphill_no_head"
      : detectShutEquipmentAlongGraph(
          byId,
          linksByPort,
          handlesByDevice,
          outlet
        );
  }

  const hasReactor = sinks.some((s) => s.kind === "reactor");
  const hasDrainSump = sinks.some((s) => s.kind === "drain");
  const sprinkleOnly = sinks.length > 0 && !hasReactor && !hasDrainSump;

  return {
    sourceDeviceId,
    sourceHandleId: activeHandle,
    fluidColor,
    isSludge,
    totalRate,
    sinks,
    edgeRates,
    edgeLitersPerSec,
    pipeSpeedPxPerS,
    blockedReason,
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

export type SinkFlowProfile = {
  sink: FlowSink;
  /** Timeline length of the route, canvas units. */
  length: number;
  sections: FlowProfileSection[];
  /** Rate once water pours out of the far end. */
  steady: number;
};

export function sinkFlowProfiles(flow: ResolvedFlow): SinkFlowProfile[] {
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

  const isHydraulic = flow.pipeSpeedPxPerS != null;

  return flow.sinks.map((sink) => {
    const sections: FlowProfileSection[] = [];
    let start = 0;
    let minGeom = Infinity;
    for (const step of sink.steps) {
      for (const section of step.sections) {
        const total = through.get(section.key) ?? 0;
        const share = total > 0 ? sink.capacity / total : 1;
        minGeom = Math.min(minGeom, odVolumetricRate(section.od) * share);
      }
    }
    const hydFactor =
      isHydraulic && Number.isFinite(minGeom) && minGeom > 0.01
        ? sink.capacity / minGeom
        : 1;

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
        const capacity = odVolumetricRate(section.od) * share * hydFactor;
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
  for (let guard = 0; guard < 32 && left > 1e-6 && at < reach; guard++) {
    const section = profile.sections.find((s) => at < s.end);
    const limit = Math.min(reach, section ? section.end : reach);
    // Water leaves the line at the speed it arrived — the same pace as the
    // vessel's own outlet and inlet pipes — instead of creeping out.
    const velocity = speed;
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

export function liveDrainRateForFront(
  flow: ResolvedFlow,
  front: number,
  profiles: SinkFlowProfile[] = sinkFlowProfiles(flow)
): number {
  if (profiles.length === 0) {
    return flow.blockedReason ? 0 : odVolumetricRate(OUTFLOW_PIPE_OD);
  }
  const open = profiles.filter((p) => p.sink.rate >= 0.01);
  const pool = open.length > 0 ? open : profiles;
  const total = pool.reduce((sum, p) => sum + profileRateAt(p, front), 0);
  const maxCap = Math.max(
    odVolumetricRate(OUTFLOW_PIPE_OD),
    flow.totalRate * 1.35
  );
  return Math.min(maxCap, Math.max(0.4, total));
}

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

/**
 * Resolve flow from `sourceDeviceId` (`water_source` or upstream `bioreactor`)
 * specifically along the pipeline route(s) feeding `targetReactorId::inlet`.
 */
export function resolveSourceFillFlow(
  graph: FlowGraph,
  sourceDeviceId: string,
  targetReactorId: string,
  overrideSourceFill01?: number
): ResolvedFlow {
  const srcDev = graph.devices.find((d) => d.id === sourceDeviceId);
  const srcIsClarifier =
    Boolean(srcDev && isProcessVesselDevice(srcDev)) &&
    parseProcessVesselConfig(srcDev!.config).kind === "clarifier";
  const primaryHandle: "outlet" | "sludge" = srcIsClarifier
    ? "sludge"
    : "outlet";
  let base = resolveDrainFlow(
    graph,
    sourceDeviceId,
    overrideSourceFill01,
    primaryHandle
  );
  let matching = base.sinks.filter(
    (s) => s.kind === "reactor" && s.deviceId === targetReactorId
  );
  if (matching.length === 0 && srcIsClarifier) {
    const alt = resolveDrainFlow(
      graph,
      sourceDeviceId,
      overrideSourceFill01,
      "outlet"
    );
    const altMatching = alt.sinks.filter(
      (s) => s.kind === "reactor" && s.deviceId === targetReactorId
    );
    if (altMatching.length > 0) {
      base = alt;
      matching = altMatching;
    }
  }
  if (matching.length === 0) {
    return {
      sourceDeviceId,
      sourceHandleId: base.sourceHandleId,
      fluidColor: base.fluidColor,
      isSludge: base.isSludge,
      totalRate: 0,
      sinks: [],
      edgeRates: {},
      edgeLitersPerSec: {},
      pipeSpeedPxPerS: base.pipeSpeedPxPerS,
      blockedReason: base.blockedReason ?? "dead_end",
      edgeOd: base.edgeOd,
      edgeAlongSource: base.edgeAlongSource,
      sprinkleOnly: false,
    };
  }

  const baseSum = base.sinks.reduce((s, k) => s + k.rate, 0) || 1;
  const matchSum = matching.reduce((s, k) => s + k.rate, 0);
  const ratio = matchSum > 0 ? matchSum / baseSum : 1;
  const usedEdges = new Set<string>();
  for (const s of matching) {
    for (const eid of s.edgeIds) usedEdges.add(eid);
  }

  const edgeRates: Record<string, number> = {};
  const edgeLitersPerSec: Record<string, number> = {};
  for (const eid of usedEdges) {
    if (base.edgeRates[eid] != null) {
      edgeRates[eid] = base.edgeRates[eid]! * ratio;
    }
    if (base.edgeLitersPerSec?.[eid] != null) {
      edgeLitersPerSec[eid] = base.edgeLitersPerSec[eid]! * ratio;
    }
  }

  return {
    sourceDeviceId,
    sourceHandleId: base.sourceHandleId,
    fluidColor: base.fluidColor,
    isSludge: base.isSludge,
    totalRate: matchSum,
    sinks: matching,
    edgeRates,
    edgeLitersPerSec,
    pipeSpeedPxPerS: base.pipeSpeedPxPerS,
    blockedReason: null,
    edgeOd: base.edgeOd,
    edgeAlongSource: base.edgeAlongSource,
    sprinkleOnly: false,
  };
}

export type EquipmentFixItem = {
  deviceId: string;
  name: string;
  kind: "valve" | "pump" | "water_source";
  patch: Partial<PipeFittingConfig>;
};

function buildUnlockedGraph(graph: FlowGraph): FlowGraph {
  return {
    ...graph,
    devices: graph.devices.map((d) => {
      if (!isInlineFittingDevice(d)) return d;
      const cfg = parsePipeFittingConfig(d.config, d);
      if (
        (cfg.kind === "valve" || cfg.kind === "water_source") &&
        cfg.open === false
      ) {
        return {
          ...d,
          config: {
            ...d.config,
            open: true,
            ...(cfg.kind === "valve" ? { position: 100 } : {}),
          },
        };
      }
      if (cfg.kind === "pump" && cfg.running === false) {
        return { ...d, config: { ...d.config, running: true } };
      }
      return d;
    }),
  };
}

function collectFixesAlongSinks(
  originalGraph: FlowGraph,
  sourceDeviceId: string,
  sinks: FlowSink[]
): EquipmentFixItem[] {
  const byId = new Map(originalGraph.devices.map((d) => [d.id, d]));
  const seen = new Set<string>();
  const fixes: EquipmentFixItem[] = [];

  const maybeAdd = (deviceId: string) => {
    if (seen.has(deviceId)) return;
    const dev = byId.get(deviceId);
    if (!dev || !isInlineFittingDevice(dev)) return;
    const cfg = parsePipeFittingConfig(dev.config, dev);
    const fallbackName =
      cfg.kind === "valve"
        ? "Control valve"
        : cfg.kind === "water_source"
          ? "Water source"
          : "Water pump";
    const displayName = formatDeviceWithTag({
      ...dev,
      name: dev.name || fallbackName,
    });
    if (
      (cfg.kind === "valve" || cfg.kind === "water_source") &&
      cfg.open === false
    ) {
      seen.add(deviceId);
      fixes.push({
        deviceId,
        name: displayName,
        kind: cfg.kind,
        patch: { open: true },
      });
    } else if (cfg.kind === "pump" && cfg.running === false) {
      seen.add(deviceId);
      fixes.push({
        deviceId,
        name: displayName,
        kind: "pump",
        patch: { running: true },
      });
    }
  };

  maybeAdd(sourceDeviceId);
  for (const sink of sinks) {
    for (const step of sink.steps) {
      if (step.kind === "fitting") maybeAdd(step.deviceId);
    }
  }
  return fixes;
}

export type DrainPlan =
  | { status: "unpiped" }
  | { status: "ready"; flow: ResolvedFlow }
  | {
      status: "needs_fix";
      fixes: EquipmentFixItem[];
      reason: DrainBlockReason;
    }
  | { status: "blocked"; reason: DrainBlockReason };

export function planDownstreamDrain(
  graph: FlowGraph | null | undefined,
  sourceDeviceId: string,
  sourceFill01: number,
  sourceHandleId: "outlet" | "sludge" = "outlet"
): DrainPlan {
  if (!graph || graph.edges.length === 0) return { status: "unpiped" };
  const outletPiped = graph.edges.some(
    (e) =>
      (e.sourceDeviceId === sourceDeviceId && e.sourceHandle === sourceHandleId) ||
      (e.targetDeviceId === sourceDeviceId && e.targetHandle === sourceHandleId)
  );
  if (!outletPiped) return { status: "unpiped" };

  const ready = resolveDrainFlow(
    graph,
    sourceDeviceId,
    sourceFill01,
    sourceHandleId
  );
  if (ready.totalRate > 0.01 || ready.sinks.length > 0) {
    return { status: "ready", flow: ready };
  }

  const unlocked = resolveDrainFlow(
    buildUnlockedGraph(graph),
    sourceDeviceId,
    sourceFill01,
    sourceHandleId
  );
  if (unlocked.totalRate > 0.01 && unlocked.sinks.length > 0) {
    const fixes = collectFixesAlongSinks(
      graph,
      sourceDeviceId,
      unlocked.sinks
    );
    if (fixes.length > 0) {
      return {
        status: "needs_fix",
        fixes,
        reason: ready.blockedReason ?? "closed_valve",
      };
    }
  }

  return {
    status: "blocked",
    reason: unlocked.blockedReason ?? ready.blockedReason ?? "dead_end",
  };
}

export type FillBlockReason =
  | DrainBlockReason
  | "no_source"
  | "upstream_empty";

export type UpstreamFillPlan =
  | { status: "unpiped" }
  | {
      status: "ready";
      sourceDeviceId: string;
      sourceKind: "water_source" | "bioreactor";
      flow: ResolvedFlow;
    }
  | {
      status: "needs_fix";
      sourceDeviceId: string;
      sourceKind: "water_source" | "bioreactor";
      fixes: EquipmentFixItem[];
      reason: FillBlockReason;
    }
  | { status: "blocked"; reason: FillBlockReason };

/**
 * Find the upstream source (`water_source` preferred, then `bioreactor`) that
 * feeds `targetReactorId::inlet` along the plant pipeline.
 */
export function planUpstreamFill(
  graph: FlowGraph | null | undefined,
  targetReactorId: string
): UpstreamFillPlan {
  if (!graph || graph.edges.length === 0) return { status: "unpiped" };
  const inletPiped = graph.edges.some(
    (e) =>
      (e.sourceDeviceId === targetReactorId && e.sourceHandle === "inlet") ||
      (e.targetDeviceId === targetReactorId && e.targetHandle === "inlet")
  );
  if (!inletPiped) return { status: "unpiped" };

  const waterSources = graph.devices.filter((d) => isWaterSourceDevice(d));
  const peerReactors = graph.devices.filter(
    (d) => (d.type === "bioreactor" || isProcessVesselDevice(d)) && d.id !== targetReactorId
  );
  const candidates: Array<{
    id: string;
    kind: "water_source" | "bioreactor";
  }> = [
    ...waterSources.map((d) => ({ id: d.id, kind: "water_source" as const })),
    ...peerReactors.map((d) => ({ id: d.id, kind: "bioreactor" as const })),
  ];

  let sawEmptyReactor = false;
  let sawUphill = false;

  // 1. Check for an immediately ready open supply path.
  for (const cand of candidates) {
    if (cand.kind === "bioreactor") {
      const st = graph.vesselStates?.[cand.id];
      if (st && st.fill01 <= 0.005) {
        const dryCheck = resolveSourceFillFlow(
          graph,
          cand.id,
          targetReactorId,
          0.5
        );
        if (dryCheck.sinks.length > 0) sawEmptyReactor = true;
        continue;
      }
    }
    const flow = resolveSourceFillFlow(graph, cand.id, targetReactorId);
    if (flow.totalRate > 0.01 && flow.sinks.length > 0) {
      return {
        status: "ready",
        sourceDeviceId: cand.id,
        sourceKind: cand.kind,
        flow,
      };
    }
    if (flow.blockedReason === "uphill_no_head") sawUphill = true;
  }

  // 2. Check if opening closed valves / sources or starting stopped pumps unlocks a path.
  const unlockedGraph = buildUnlockedGraph(graph);
  for (const cand of candidates) {
    if (cand.kind === "bioreactor") {
      const st = graph.vesselStates?.[cand.id];
      if (st && st.fill01 <= 0.005) continue;
    }
    const unlocked = resolveSourceFillFlow(
      unlockedGraph,
      cand.id,
      targetReactorId
    );
    if (unlocked.totalRate > 0.01 && unlocked.sinks.length > 0) {
      const fixes = collectFixesAlongSinks(graph, cand.id, unlocked.sinks);
      if (fixes.length > 0) {
        const hasPumpFix = fixes.some((f) => f.kind === "pump");
        return {
          status: "needs_fix",
          sourceDeviceId: cand.id,
          sourceKind: cand.kind,
          fixes,
          reason: hasPumpFix ? "stopped_pump" : "closed_valve",
        };
      }
    }
    if (unlocked.blockedReason === "uphill_no_head") sawUphill = true;
  }

  if (sawEmptyReactor) return { status: "blocked", reason: "upstream_empty" };
  if (sawUphill) return { status: "blocked", reason: "uphill_no_head" };
  return { status: "blocked", reason: "no_source" };
}
