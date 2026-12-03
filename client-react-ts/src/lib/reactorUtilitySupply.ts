/**
 * Which utility sources can reach a bioreactor's jacket / air / dose ports.
 * Controls for warm/cold/air/acid/base stay disabled until a matching source
 * is piped in.
 */
import {
  fittingPortIds,
  isInlineFittingDevice,
  isUtilitySourceKind,
  parsePipeFittingConfig,
  type PipeFittingKind,
} from "./pipeFittings";
import type { NetworkDevice, NetworkEdge } from "./pipeNetwork";

export type ReactorUtilityAvailability = {
  hotWater: boolean;
  coldWater: boolean;
  air: boolean;
  acid: boolean;
  base: boolean;
};

export function emptyReactorUtilityAvailability(): ReactorUtilityAvailability {
  return {
    hotWater: false,
    coldWater: false,
    air: false,
    acid: false,
    base: false,
  };
}

type AdjLink = {
  otherDeviceId: string;
  otherHandle: string;
  selfHandle: string;
};

function buildAdjacency(edges: NetworkEdge[]): Map<string, AdjLink[]> {
  const adj = new Map<string, AdjLink[]>();
  const push = (deviceId: string, link: AdjLink) => {
    const list = adj.get(deviceId) ?? [];
    list.push(link);
    adj.set(deviceId, list);
  };
  for (const edge of edges) {
    push(edge.source, {
      otherDeviceId: edge.target,
      otherHandle: edge.targetHandle,
      selfHandle: edge.sourceHandle,
    });
    push(edge.target, {
      otherDeviceId: edge.source,
      otherHandle: edge.sourceHandle,
      selfHandle: edge.targetHandle,
    });
  }
  return adj;
}

/**
 * Undirected walk from a reactor utility nozzle through fittings, collecting
 * utility-source kinds that share a continuous pipe path.
 */
function sourceKindsReachableFrom(
  reactorId: string,
  startHandle: string,
  devicesById: Map<string, NetworkDevice>,
  adj: Map<string, AdjLink[]>
): Set<PipeFittingKind> {
  const found = new Set<PipeFittingKind>();
  const visited = new Set<string>();
  const queue: Array<{ deviceId: string; handleId: string }> = [
    { deviceId: reactorId, handleId: startHandle },
  ];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const key = `${cur.deviceId}::${cur.handleId}`;
    if (visited.has(key)) continue;
    visited.add(key);

    for (const link of adj.get(cur.deviceId) ?? []) {
      if (link.selfHandle !== cur.handleId) continue;
      const other = devicesById.get(link.otherDeviceId);
      if (!other) continue;

      if (other.type === "bioreactor") continue;

      if (!isInlineFittingDevice(other)) continue;

      const cfg = parsePipeFittingConfig(other.config, other);
      if (isUtilitySourceKind(cfg.kind)) {
        found.add(cfg.kind);
        continue;
      }

      for (const portId of fittingPortIds(cfg)) {
        if (portId === link.otherHandle) continue;
        queue.push({ deviceId: other.id, handleId: portId });
      }
    }
  }

  return found;
}

export function reactorUtilityAvailability(
  reactorId: string,
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): ReactorUtilityAvailability {
  const devicesById = new Map(devices.map((d) => [d.id, d]));
  const adj = buildAdjacency(edges);

  const jacketKinds = sourceKindsReachableFrom(
    reactorId,
    "jacket_in",
    devicesById,
    adj
  );
  for (const kind of sourceKindsReachableFrom(
    reactorId,
    "jacket_out",
    devicesById,
    adj
  )) {
    jacketKinds.add(kind);
  }

  const airKinds = sourceKindsReachableFrom(reactorId, "air", devicesById, adj);
  const doseKinds = sourceKindsReachableFrom(
    reactorId,
    "dose",
    devicesById,
    adj
  );

  return {
    hotWater: jacketKinds.has("hot_water_source"),
    coldWater: jacketKinds.has("cold_water_source"),
    air: airKinds.has("air_compressor"),
    acid: doseKinds.has("acid_source"),
    base: doseKinds.has("base_source"),
  };
}

/** Per-reactor availability map for the whole plant canvas. */
export function buildReactorUtilityMap(
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): Map<string, ReactorUtilityAvailability> {
  const map = new Map<string, ReactorUtilityAvailability>();
  for (const device of devices) {
    if (device.type !== "bioreactor") continue;
    map.set(device.id, reactorUtilityAvailability(device.id, devices, edges));
  }
  return map;
}
