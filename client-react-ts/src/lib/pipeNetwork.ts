import {
  forkBranchIds,
  isForkKind,
  isInlineFittingDevice,
  parsePipeFittingConfig,
  type PipeFittingConfig,
} from "./pipeFittings";

/**
 * Which way water crosses a port: "in" = water enters the device there,
 * "out" = water leaves the device into the pipe.
 */
export type PortRole = "in" | "out";

/** A fork splits (stem in, branches out) or joins (branches in, stem out). */
export type ForkMode = "split" | "join";

export type NetworkDevice = {
  id: string;
  type: string;
  name?: string;
  config: Record<string, unknown>;
};

export type NetworkEdge = {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  /** Older pipes win when two pipes disagree on a fitting's direction. */
  createdAt?: string;
};

export type PipeNetworkRoles = {
  /** `${deviceId}::${handleId}` → role, for every port whose direction is known. */
  roles: Map<string, PortRole>;
  forkModes: Map<string, ForkMode>;
  /** True when water runs source → target, false when target → source; absent if unknown. */
  edgeForward: Map<string, boolean>;
  /** Constraints that could not be met (only possible with inconsistent saved pipes). */
  conflicts: number;
};

export function portKey(deviceId: string, handleId: string): string {
  return `${deviceId}::${handleId}`;
}

function opposite(role: PortRole): PortRole {
  return role === "in" ? "out" : "in";
}

/** Fixed direction of a vessel / pump / source / sink port; passive fittings have none. */
export function fixedPortRole(
  device: NetworkDevice | undefined,
  handleId: string
): PortRole | null {
  if (!device) return null;
  if (device.type === "bioreactor" || device.type === "membrane_bioreactor") {
    if (
      handleId === "outlet" ||
      handleId === "permeate" ||
      handleId === "jacket_out"
    ) {
      return "out";
    }
    if (
      handleId === "inlet" ||
      handleId === "jacket_in" ||
      handleId === "air" ||
      handleId === "dose"
    ) {
      return "in";
    }
    return null;
  }
  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    if (
      cfg.kind === "pump" ||
      cfg.kind === "jacket_utility" ||
      cfg.kind === "hot_water_source" ||
      cfg.kind === "cold_water_source"
    ) {
      if (handleId === "outlet") return "out";
      if (handleId === "inlet") return "in";
    }
    if (
      (cfg.kind === "water_source" ||
        cfg.kind === "air_compressor" ||
        cfg.kind === "dose_utility" ||
        cfg.kind === "coagulant_utility" ||
        cfg.kind === "acid_source" ||
        cfg.kind === "base_source") &&
      handleId === "outlet"
    ) {
      return "out";
    }
    if (cfg.kind === "water_sink" && handleId === "inlet") return "in";
    if (cfg.kind === "membrane_cell") {
      if (handleId === "inlet") return "in";
      if (handleId === "outlet" || handleId === "retentate") return "out";
    }
    if (cfg.kind === "storage_tank") {
      if (handleId === "inlet" || handleId === "jacket_in" || handleId === "dose") return "in";
      if (handleId === "outlet" || handleId === "jacket_out") return "out";
    }
    if (cfg.kind === "uv_reactor") {
      if (handleId === "inlet") return "in";
      if (handleId === "outlet") return "out";
    }
    if (cfg.kind === "clarifier") {
      if (handleId === "inlet" || handleId === "jacket_in" || handleId === "dose") return "in";
      if (handleId === "outlet" || handleId === "sludge" || handleId === "jacket_out") return "out";
    }
  }
  return null;
}

const CROSS_PARTNER: Record<string, string> = { n: "s", s: "n", e: "w", w: "e" };

/**
 * Infer flow direction through the plant from directed nozzles (reactors, pumps,
 * sources, sinks). Reducers, valves, and cross axes pass flow straight through;
 * forks either split or join, decided by the first pipe that brings direction.
 */
export function inferPipeNetwork(
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): PipeNetworkRoles {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const configs = new Map<string, PipeFittingConfig>();
  const fittingConfig = (deviceId: string): PipeFittingConfig | null => {
    const device = byId.get(deviceId);
    if (!device || !isInlineFittingDevice(device)) return null;
    let config = configs.get(deviceId);
    if (!config) {
      config = parsePipeFittingConfig(device.config, device);
      configs.set(deviceId, config);
    }
    return config;
  };

  const edgesAt = new Map<string, Array<{ edge: NetworkEdge; other: string }>>();
  const link = (from: string, other: string, edge: NetworkEdge) => {
    const list = edgesAt.get(from) ?? [];
    list.push({ edge, other });
    edgesAt.set(from, list);
  };
  for (const edge of edges) {
    const a = portKey(edge.source, edge.sourceHandle);
    const b = portKey(edge.target, edge.targetHandle);
    link(a, b, edge);
    link(b, a, edge);
  }

  const roles = new Map<string, PortRole>();
  const forkModes = new Map<string, ForkMode>();
  let conflicts = 0;
  const queue: string[] = [];

  const assign = (key: string, role: PortRole) => {
    const known = roles.get(key);
    if (known) {
      if (known !== role) conflicts++;
      return;
    }
    roles.set(key, role);
    queue.push(key);
  };

  const propagate = () => {
    while (queue.length > 0) {
      const key = queue.shift()!;
      const role = roles.get(key)!;
      const split = key.lastIndexOf("::");
      const deviceId = key.slice(0, split);
      const handleId = key.slice(split + 2);

      for (const { other } of edgesAt.get(key) ?? []) assign(other, opposite(role));

      const config = fittingConfig(deviceId);
      if (!config) continue;
      if (config.kind === "reducer") {
        assign(portKey(deviceId, handleId === "wide" ? "thin" : "wide"), opposite(role));
      } else if (config.kind === "valve" || config.kind === "sensor" || config.kind === "storage_tank" || config.kind === "uv_reactor") {
        if (handleId === "inlet" || handleId === "outlet") {
          assign(
            portKey(deviceId, handleId === "inlet" ? "outlet" : "inlet"),
            opposite(role)
          );
        }
      } else if (config.kind === "pump") {
        if (handleId === "inlet" && role === "in") {
          assign(portKey(deviceId, "outlet"), "out");
        } else if (handleId === "outlet" && role === "out") {
          assign(portKey(deviceId, "inlet"), "in");
        }
      } else if (config.kind === "membrane_cell") {
        if (handleId === "inlet" && role === "in") {
          assign(portKey(deviceId, "outlet"), "out");
          assign(portKey(deviceId, "retentate"), "out");
        } else if (
          (handleId === "outlet" || handleId === "retentate") &&
          role === "out"
        ) {
          assign(portKey(deviceId, "inlet"), "in");
        }
      } else if (config.kind === "clarifier") {
        if (handleId === "inlet" && role === "in") {
          assign(portKey(deviceId, "outlet"), "out");
          assign(portKey(deviceId, "sludge"), "out");
        } else if (
          (handleId === "outlet" || handleId === "sludge") &&
          role === "out"
        ) {
          assign(portKey(deviceId, "inlet"), "in");
        }
      } else if (config.kind === "cross") {
        const partner = CROSS_PARTNER[handleId];
        if (partner) assign(portKey(deviceId, partner), opposite(role));
      } else if (isForkKind(config.kind)) {
        const branches = forkBranchIds(config);
        if (handleId === "stem") {
          if (!forkModes.has(deviceId)) {
            forkModes.set(deviceId, role === "in" ? "split" : "join");
          }
          for (const branch of branches) assign(portKey(deviceId, branch), opposite(role));
        } else if (branches.includes(handleId)) {
          if (!forkModes.has(deviceId)) {
            forkModes.set(deviceId, role === "in" ? "join" : "split");
          }
          assign(portKey(deviceId, "stem"), opposite(role));
          for (const branch of branches) assign(portKey(deviceId, branch), role);
        }
      }
    }
  };

  const ordered = edges
    .map((edge, index) => ({ edge, index }))
    .sort((x, y) => {
      const a = x.edge.createdAt ?? "";
      const b = y.edge.createdAt ?? "";
      if (a && b && a !== b) return a < b ? -1 : 1;
      if (a && !b) return -1;
      if (!a && b) return 1;
      return x.index - y.index;
    });
  for (const { edge } of ordered) {
    for (const [deviceId, handleId] of [
      [edge.source, edge.sourceHandle],
      [edge.target, edge.targetHandle],
    ] as const) {
      const role = fixedPortRole(byId.get(deviceId), handleId);
      if (role) assign(portKey(deviceId, handleId), role);
    }
    propagate();
  }

  const edgeForward = new Map<string, boolean>();
  for (const edge of edges) {
    const rs = roles.get(portKey(edge.source, edge.sourceHandle));
    const rt = roles.get(portKey(edge.target, edge.targetHandle));
    if (rs === "out" || rt === "in") edgeForward.set(edge.id, true);
    else if (rs === "in" || rt === "out") edgeForward.set(edge.id, false);
  }

  return { roles, forkModes, edgeForward, conflicts };
}

export type PortRef = { deviceId: string; handleId: string };

export function checkPipeConnection(
  devices: NetworkDevice[],
  edges: NetworkEdge[],
  a: PortRef,
  b: PortRef
): { ok: boolean; forward: boolean | null } {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const before = inferPipeNetwork(devices, edges);
  const roleOf = (p: PortRef) =>
    fixedPortRole(byId.get(p.deviceId), p.handleId) ??
    before.roles.get(portKey(p.deviceId, p.handleId)) ??
    null;
  const ra = roleOf(a);
  const rb = roleOf(b);
  if (ra && rb && ra === rb) return { ok: false, forward: null };

  const candidate: NetworkEdge = {
    id: "__candidate__",
    source: a.deviceId,
    sourceHandle: a.handleId,
    target: b.deviceId,
    targetHandle: b.handleId,
  };
  const after = inferPipeNetwork(devices, [...edges, candidate]);
  if (after.conflicts > before.conflicts) return { ok: false, forward: null };
  const forward = after.edgeForward.get(candidate.id);
  return { ok: true, forward: forward ?? null };
}
