import {
  fittingPortIds,
  isInlineFittingDevice,
  isJacketUtilityKind,
  parsePipeFittingConfig,
} from "./pipeFittings";
import type { NetworkDevice, NetworkEdge } from "./pipeNetwork";

export type ThermalLoopSpan = {
  /** Upstream station (HX outlet = 0). */
  start01: number;
  /** Downstream station (HX return ≈ 1). */
  end01: number;
};

export type ThermalLoopLayout = {
  /** Plant pipe spans along the circulation loop. */
  edgeSpans: Map<string, ThermalLoopSpan>;
  /** Which reactor jacket loop owns each thermal plant edge. */
  edgeReactorIds: Map<string, string>;
  /** Vessel jacket U spans (jacket_in → jacket_out). */
  reactorSpans: Map<string, ThermalLoopSpan>;
  /** HX/TCU outlet stub, then return/inlet stub. */
  utilSpans: Map<
    string,
    { outlet: ThermalLoopSpan; inlet: ThermalLoopSpan }
  >;
};

type Link = {
  edgeId: string;
  selfHandle: string;
  otherDeviceId: string;
  otherHandle: string;
};

function buildAdjacency(edges: NetworkEdge[]) {
  const adj = new Map<string, Link[]>();
  const add = (deviceId: string, link: Link) => {
    const list = adj.get(deviceId);
    if (list) list.push(link);
    else adj.set(deviceId, [link]);
  };
  for (const edge of edges) {
    add(edge.source, {
      edgeId: edge.id,
      selfHandle: edge.sourceHandle,
      otherDeviceId: edge.target,
      otherHandle: edge.targetHandle,
    });
    add(edge.target, {
      edgeId: edge.id,
      selfHandle: edge.targetHandle,
      otherDeviceId: edge.source,
      otherHandle: edge.sourceHandle,
    });
  }
  return adj;
}

type Hop =
  | { kind: "edge"; edgeId: string }
  | { kind: "reactor"; reactorId: string };

/**
 * Walk jacket utility outlet → supply pipes → vessel U → return pipes → inlet.
 * Spans are normalized 0→1 so a single color front can travel with the flow.
 */
export function buildThermalLoopLayout(
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): ThermalLoopLayout {
  const devicesById = new Map(devices.map((d) => [d.id, d]));
  const adj = buildAdjacency(edges);
  const edgeSpans = new Map<string, ThermalLoopSpan>();
  const edgeReactorIds = new Map<string, string>();
  const reactorSpans = new Map<string, ThermalLoopSpan>();
  const utilSpans = new Map<
    string,
    { outlet: ThermalLoopSpan; inlet: ThermalLoopSpan }
  >();

  for (const device of devices) {
    if (!isInlineFittingDevice(device)) continue;
    const cfg = parsePipeFittingConfig(device.config, device);
    if (!isJacketUtilityKind(cfg.kind)) continue;

    const hops: Hop[] = [];
    const visitedEdges = new Set<string>();
    const visitedReactors = new Set<string>();
    let loopReactorId: string | null = null;

    const walk = (
      deviceId: string,
      handleId: string,
      depth: number
    ): boolean => {
      if (depth > 48) return false;
      for (const link of adj.get(deviceId) ?? []) {
        if (link.selfHandle !== handleId) continue;
        if (visitedEdges.has(link.edgeId)) continue;
        visitedEdges.add(link.edgeId);
        hops.push({ kind: "edge", edgeId: link.edgeId });

        const other = devicesById.get(link.otherDeviceId);
        if (!other) continue;

        if (other.type === "bioreactor") {
          if (
            link.otherHandle === "jacket_in" &&
            !visitedReactors.has(other.id)
          ) {
            visitedReactors.add(other.id);
            loopReactorId = other.id;
            hops.push({ kind: "reactor", reactorId: other.id });
            // Continue from the vessel return nozzle.
            if (walk(other.id, "jacket_out", depth + 1)) return true;
          }
          continue;
        }

        if (!isInlineFittingDevice(other)) continue;
        const otherCfg = parsePipeFittingConfig(other.config, other);
        if (otherCfg.kind === "valve" && otherCfg.open === false) continue;

        if (isJacketUtilityKind(otherCfg.kind)) {
          return link.otherHandle === "inlet" || link.otherHandle === "outlet";
        }

        for (const portId of fittingPortIds(otherCfg)) {
          if (portId === link.otherHandle) continue;
          if (walk(other.id, portId, depth + 1)) return true;
        }
      }
      return false;
    };

    walk(device.id, "outlet", 0);

    const outletSpan: ThermalLoopSpan = { start01: 0, end01: 0.06 };
    const inletSpan: ThermalLoopSpan = { start01: 0.94, end01: 1 };
    const midStart = outletSpan.end01;
    const midEnd = inletSpan.start01;
    const midSpan = Math.max(0.01, midEnd - midStart);
    const weight = hops.length > 0 ? midSpan / hops.length : midSpan;

    let cursor = midStart;
    for (const hop of hops) {
      const start01 = cursor;
      const end01 = cursor + weight;
      cursor = end01;
      if (hop.kind === "edge") {
        edgeSpans.set(hop.edgeId, { start01, end01 });
        if (loopReactorId) edgeReactorIds.set(hop.edgeId, loopReactorId);
      } else {
        reactorSpans.set(hop.reactorId, { start01, end01 });
      }
    }

    utilSpans.set(device.id, { outlet: outletSpan, inlet: inletSpan });
  }

  // Reactors with a jacket but no linked TCU walk: paint as a local 0→1 loop.
  for (const device of devices) {
    if (device.type !== "bioreactor") continue;
    if (reactorSpans.has(device.id)) continue;
    reactorSpans.set(device.id, { start01: 0, end01: 1 });
  }

  return { edgeSpans, edgeReactorIds, reactorSpans, utilSpans };
}
