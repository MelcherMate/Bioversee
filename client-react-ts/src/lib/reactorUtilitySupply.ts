/**
 * Which utility sources can reach a bioreactor's jacket / air / dose ports.
 * Controls for jacket / air / acid / base stay disabled until a matching
 * source is piped in.
 */
import {
  fittingPortIds,
  isDoseUtilityKind,
  isInlineFittingDevice,
  isJacketUtilityKind,
  isUtilitySourceKind,
  parsePipeFittingConfig,
  type PipeFittingKind,
} from "./pipeFittings";
import type { NetworkDevice, NetworkEdge } from "./pipeNetwork";

export type ReactorUtilityAvailability = {
  /** Tank + HX (or legacy hot/cold utilities) on the jacket loop. */
  jacket: boolean;
  air: boolean;
  acid: boolean;
  base: boolean;
};

function isReactorType(type: string): boolean {
  return type === "bioreactor" || type === "membrane_bioreactor";
}

export function emptyReactorUtilityAvailability(): ReactorUtilityAvailability {
  return {
    jacket: false,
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

      if (isReactorType(other.type)) continue;

      if (!isInlineFittingDevice(other)) continue;

      const cfg = parsePipeFittingConfig(other.config, other);
      if (cfg.kind === "valve" && cfg.open === false) continue;
      if (isUtilitySourceKind(cfg.kind)) {
        if (cfg.kind === "air_compressor" && cfg.running === false) continue;
        if (
          (isJacketUtilityKind(cfg.kind) || isDoseUtilityKind(cfg.kind)) &&
          cfg.open === false
        ) {
          continue;
        }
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

  let jacket = false;
  for (const kind of jacketKinds) {
    if (isJacketUtilityKind(kind)) {
      jacket = true;
      break;
    }
  }

  let dose = false;
  for (const kind of doseKinds) {
    if (isDoseUtilityKind(kind)) {
      dose = true;
      break;
    }
  }

  return {
    jacket,
    air: airKinds.has("air_compressor"),
    // One dual-tank skid unlocks both acid and base actuators.
    acid: dose,
    base: dose,
  };
}

/** Per-reactor availability map for the whole plant canvas. */
export function buildReactorUtilityMap(
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): Map<string, ReactorUtilityAvailability> {
  const map = new Map<string, ReactorUtilityAvailability>();
  for (const device of devices) {
    if (!isReactorType(device.type)) continue;
    map.set(device.id, reactorUtilityAvailability(device.id, devices, edges));
  }
  return map;
}

/**
 * Jacket utilities that share a pipe path with a reactor, for painting the
 * tank/HX glyph from that reactor's warm/cold duty.
 */
export function jacketUtilitiesLinkedToReactor(
  reactorId: string,
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): string[] {
  const devicesById = new Map(devices.map((d) => [d.id, d]));
  const adj = buildAdjacency(edges);
  const ids = new Set<string>();

  const walk = (startHandle: string) => {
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
        if (!other || isReactorType(other.type)) continue;
        if (!isInlineFittingDevice(other)) continue;
        const cfg = parsePipeFittingConfig(other.config, other);
        if (cfg.kind === "valve" && cfg.open === false) continue;
        if (isJacketUtilityKind(cfg.kind)) {
          ids.add(other.id);
          continue;
        }
        if (isUtilitySourceKind(cfg.kind)) continue;
        for (const portId of fittingPortIds(cfg)) {
          if (portId === link.otherHandle) continue;
          queue.push({ deviceId: other.id, handleId: portId });
        }
      }
    }
  };

  walk("jacket_in");
  walk("jacket_out");
  return [...ids];
}

/**
 * Dose utilities that share a pipe path with a reactor, for painting the
 * dual-tank skid from that reactor's acid/base duty.
 */
export function doseUtilitiesLinkedToReactor(
  reactorId: string,
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): string[] {
  const devicesById = new Map(devices.map((d) => [d.id, d]));
  const adj = buildAdjacency(edges);
  const ids = new Set<string>();

  const visited = new Set<string>();
  const queue: Array<{ deviceId: string; handleId: string }> = [
    { deviceId: reactorId, handleId: "dose" },
  ];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const key = `${cur.deviceId}::${cur.handleId}`;
    if (visited.has(key)) continue;
    visited.add(key);
    for (const link of adj.get(cur.deviceId) ?? []) {
      if (link.selfHandle !== cur.handleId) continue;
      const other = devicesById.get(link.otherDeviceId);
      if (!other || isReactorType(other.type)) continue;
      if (!isInlineFittingDevice(other)) continue;
      const cfg = parsePipeFittingConfig(other.config, other);
      if (cfg.kind === "valve" && cfg.open === false) continue;
      if (isDoseUtilityKind(cfg.kind)) {
        ids.add(other.id);
        continue;
      }
      if (isUtilitySourceKind(cfg.kind)) continue;
      for (const portId of fittingPortIds(cfg)) {
        if (portId === link.otherHandle) continue;
        queue.push({ deviceId: other.id, handleId: portId });
      }
    }
  }

  return [...ids];
}

/**
 * Air compressors that share an open pipe path with a reactor's `air` port,
 * for animating the compressor and air line from `aeratorVal > 0`.
 */
export function airCompressorsLinkedToReactor(
  reactorId: string,
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): string[] {
  const devicesById = new Map(devices.map((d) => [d.id, d]));
  const adj = buildAdjacency(edges);
  const ids = new Set<string>();

  const visited = new Set<string>();
  const queue: Array<{ deviceId: string; handleId: string }> = [
    { deviceId: reactorId, handleId: "air" },
  ];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const key = `${cur.deviceId}::${cur.handleId}`;
    if (visited.has(key)) continue;
    visited.add(key);
    for (const link of adj.get(cur.deviceId) ?? []) {
      if (link.selfHandle !== cur.handleId) continue;
      const other = devicesById.get(link.otherDeviceId);
      if (!other || isReactorType(other.type)) continue;
      if (!isInlineFittingDevice(other)) continue;
      const cfg = parsePipeFittingConfig(other.config, other);
      if (cfg.kind === "valve" && cfg.open === false) continue;
      if (cfg.kind === "air_compressor") {
        if (cfg.running !== false) ids.add(other.id);
        continue;
      }
      if (isUtilitySourceKind(cfg.kind)) continue;
      for (const portId of fittingPortIds(cfg)) {
        if (portId === link.otherHandle) continue;
        queue.push({ deviceId: other.id, handleId: portId });
      }
    }
  }

  return [...ids];
}

/**
 * Every inline fitting (including passive sensors, valves, tees) reachable
 * along an open utility pipe path from one or more reactor handles. Used so
 * intermediate inline sensors and edges on thermal / air / dose lines inherit
 * the reactor's active utility stream state.
 */
export function fittingsLinkedToReactorHandles(
  reactorId: string,
  startHandles: readonly string[],
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): string[] {
  const devicesById = new Map(devices.map((d) => [d.id, d]));
  const adj = buildAdjacency(edges);
  const ids = new Set<string>();

  for (const startHandle of startHandles) {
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
        if (!other || isReactorType(other.type)) continue;
        if (!isInlineFittingDevice(other)) continue;
        const cfg = parsePipeFittingConfig(other.config, other);
        if (cfg.kind === "valve" && cfg.open === false) continue;
        if (cfg.kind === "air_compressor" && cfg.running === false) continue;
        ids.add(other.id);
        if (isUtilitySourceKind(cfg.kind)) continue;
        for (const portId of fittingPortIds(cfg)) {
          if (portId === link.otherHandle) continue;
          queue.push({ deviceId: other.id, handleId: portId });
        }
      }
    }
  }

  return [...ids];
}
