import {
  forkBranchIds,
  isForkKind,
  isPipeFittingDeviceType,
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

/** Fixed direction of a reactor nozzle; fittings have none of their own. */
function vesselRole(device: NetworkDevice | undefined, handleId: string): PortRole | null {
  if (device?.type !== "bioreactor") return null;
  if (handleId === "outlet") return "out";
  if (handleId === "inlet") return "in";
  return null;
}

const CROSS_PARTNER: Record<string, string> = { n: "s", s: "n", e: "w", w: "e" };

/**
 * Infer flow direction through the plant from the reactor nozzles.
 * Water leaves a reactor at its outlet and enters at its inlet; a pipe carries
 * it from an "out" port to an "in" port; reducers and cross axes pass it
 * straight through; forks either split or join, decided by the first pipe
 * that brings direction to them. Pipes are applied oldest first.
 */
export function inferPipeNetwork(
  devices: NetworkDevice[],
  edges: NetworkEdge[]
): PipeNetworkRoles {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const configs = new Map<string, PipeFittingConfig>();
  const fittingConfig = (deviceId: string): PipeFittingConfig | null => {
    const device = byId.get(deviceId);
    if (!device || !isPipeFittingDeviceType(device.type)) return null;
    let config = configs.get(deviceId);
    if (!config) {
      config = parsePipeFittingConfig(device.config);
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

      // A pipe carries water from its "out" end to its "in" end.
      for (const { other } of edgesAt.get(key) ?? []) assign(other, opposite(role));

      const config = fittingConfig(deviceId);
      if (!config) continue;
      if (config.kind === "reducer") {
        assign(portKey(deviceId, handleId === "wide" ? "thin" : "wide"), opposite(role));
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

  // Oldest pipe first, so the first connection decides a fork's direction.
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
      const role = vesselRole(byId.get(deviceId), handleId);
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

/**
 * Can a new pipe join these two ports, and which way will water run?
 * `forward` is true when water flows a → b, false for b → a, null while the
 * direction is still open (two fittings that no reactor reaches yet).
 */
export function checkPipeConnection(
  devices: NetworkDevice[],
  edges: NetworkEdge[],
  a: PortRef,
  b: PortRef
): { ok: boolean; forward: boolean | null } {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const before = inferPipeNetwork(devices, edges);
  const roleOf = (p: PortRef) =>
    vesselRole(byId.get(p.deviceId), p.handleId) ??
    before.roles.get(portKey(p.deviceId, p.handleId)) ??
    null;
  const ra = roleOf(a);
  const rb = roleOf(b);
  // Two ends pushing water into each other, or two ends both waiting for it.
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
