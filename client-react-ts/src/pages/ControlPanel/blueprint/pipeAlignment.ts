import type { XYPosition } from "@xyflow/react";
import {
  layoutFromGeometry,
  type PipePortSide,
} from "../../../components/Canvas/bioreactorLayout";
import { layoutMembraneReactor } from "../../../components/membrane-bioreactor/membraneReactorLayout";
import { layoutProcessVessel } from "../../../components/process-vessel/processVesselLayout";
import {
  isProcessVesselDevice,
  parseProcessVesselConfig,
} from "../../../lib/processVesselConfig";
import {
  defaultBioreactorGeometry,
  parseBioreactorConfig,
} from "../../../lib/bioreactorGeometry";
import { parseMembraneReactorConfig } from "../../../lib/membraneReactorConfig";
import type { AccessibleDevice } from "../../../lib/devices";
import {
  fittingDrawSize,
  fittingPortSeats,
  isInlineFittingDevice,
  parsePipeFittingConfig,
  rotateBoxPoint,
} from "../../../lib/pipeFittings";
import type { PipeNetworkRoles } from "../../../lib/pipeNetwork";
import { FITTING_SCALE } from "./PipeFittingNode";
import { PIPE_ROUTE_OFFSET } from "./pipeRoute";
import { REACTOR_SCALE } from "./ReactorNode";

export type LocalPortGeometry = {
  x: number;
  y: number;
  side: PipePortSide;
};

export type NodePortGeometry = {
  width: number;
  height: number;
  ports: Map<string, LocalPortGeometry>;
};

export type AlignableNode = {
  id: string;
  position: XYPosition;
  device: AccessibleDevice;
};

export type AlignableEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

function sideForPoint(x: number, y: number, size: number): PipePortSide {
  const eps = 1.5;
  if (x <= eps) return "left";
  if (x >= size - eps) return "right";
  if (y <= eps) return "top";
  if (y >= size - eps) return "bottom";
  const dx = x - size / 2;
  const dy = y - size / 2;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? "right" : "left";
  }
  return dy >= 0 ? "bottom" : "top";
}

/**
 * Exact node-local port offsets in scaled React Flow canvas coordinates.
 * Matches `ReactorNode` (`PipePortHandle`) and `PipeFittingNode` (`FittingPort`)
 * to sub-pixel precision so aligned pipes have 0.00 px jogs.
 */
export function getDevicePortGeometry(
  device: AccessibleDevice
): NodePortGeometry {
  const ports = new Map<string, LocalPortGeometry>();

  if (isProcessVesselDevice(device)) {
    const cfg = parseProcessVesselConfig(device.config);
    const layout = layoutProcessVessel(cfg);
    const width = layout.cardWidth * REACTOR_SCALE;
    const height = layout.cardHeight * REACTOR_SCALE;
    ports.set("inlet", {
      x: layout.ports.inlet.x * REACTOR_SCALE,
      y: layout.ports.inlet.y * REACTOR_SCALE,
      side: layout.ports.inlet.side,
    });
    ports.set("outlet", {
      x: layout.ports.outlet.x * REACTOR_SCALE,
      y: layout.ports.outlet.y * REACTOR_SCALE,
      side: layout.ports.outlet.side,
    });
    if (layout.ports.sludge) {
      ports.set("sludge", {
        x: layout.ports.sludge.x * REACTOR_SCALE,
        y: layout.ports.sludge.y * REACTOR_SCALE,
        side: layout.ports.sludge.side,
      });
    }
    return { width, height, ports };
  }

  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    const size = fittingDrawSize(cfg);
    const width = size * FITTING_SCALE;
    const height = size * FITTING_SCALE;
    for (const seat of fittingPortSeats(cfg)) {
      const pt = rotateBoxPoint(seat.x, seat.y, size, cfg.rotation);
      ports.set(seat.id, {
        x: pt.x * FITTING_SCALE,
        y: pt.y * FITTING_SCALE,
        side: sideForPoint(pt.x, pt.y, size),
      });
    }
    return { width, height, ports };
  }

  if (device.type === "bioreactor") {
    const cfg = parseBioreactorConfig(device.config);
    const layout = layoutFromGeometry(
      defaultBioreactorGeometry(),
      cfg.vessel_shape,
      cfg.piping,
      cfg.ports
    );
    const width = layout.cardWidth * REACTOR_SCALE;
    const height = layout.cardHeight * REACTOR_SCALE;
    ports.set("inlet", {
      x: (layout.wrapperMarginLeft + layout.ports.inlet.x) * REACTOR_SCALE,
      y: (layout.wrapperMarginTop + layout.ports.inlet.y) * REACTOR_SCALE,
      side: layout.ports.inlet.side,
    });
    if (cfg.equipment.outflow) {
      ports.set("outlet", {
        x: (layout.wrapperMarginLeft + layout.ports.outlet.x) * REACTOR_SCALE,
        y: (layout.wrapperMarginTop + layout.ports.outlet.y) * REACTOR_SCALE,
        side: layout.ports.outlet.side,
      });
    }
    return { width, height, ports };
  }

  if (device.type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(device.config);
    const layout = layoutMembraneReactor(cfg.architecture, cfg.piping);
    const width = layout.cardWidth * REACTOR_SCALE;
    const height = layout.cardHeight * REACTOR_SCALE;
    ports.set("inlet", {
      x: layout.ports.inlet.x * REACTOR_SCALE,
      y: layout.ports.inlet.y * REACTOR_SCALE,
      side: layout.ports.inlet.side,
    });
    if (cfg.equipment.outflow) {
      ports.set("outlet", {
        x: layout.ports.outlet.x * REACTOR_SCALE,
        y: layout.ports.outlet.y * REACTOR_SCALE,
        side: layout.ports.outlet.side,
      });
    }
    if (cfg.equipment.permeate_pump) {
      ports.set("permeate", {
        x: layout.ports.permeate.x * REACTOR_SCALE,
        y: layout.ports.permeate.y * REACTOR_SCALE,
        side: layout.ports.permeate.side,
      });
    }
    return { width, height, ports };
  }

  return { width: 160, height: 60, ports };
}

type DirectedLink = {
  edgeId: string;
  upstreamNodeId: string;
  upstreamHandle: string;
  downstreamNodeId: string;
  downstreamHandle: string;
};

function toDirectedLinks(
  edges: AlignableEdge[],
  pipeNetwork: PipeNetworkRoles | null
): DirectedLink[] {
  return edges.map((e) => {
    const forward = pipeNetwork?.edgeForward.get(String(e.id)) !== false;
    const sourceH = e.sourceHandle || "outlet";
    const targetH = e.targetHandle || "inlet";
    return forward
      ? {
          edgeId: String(e.id),
          upstreamNodeId: e.source,
          upstreamHandle: sourceH,
          downstreamNodeId: e.target,
          downstreamHandle: targetH,
        }
      : {
          edgeId: String(e.id),
          upstreamNodeId: e.target,
          upstreamHandle: targetH,
          downstreamNodeId: e.source,
          downstreamHandle: sourceH,
        };
  });
}

function isHorizontalSide(side: PipePortSide): boolean {
  return side === "left" || side === "right";
}

function areOppositeSides(a: PipePortSide, b: PipePortSide): boolean {
  return (
    (a === "left" && b === "right") ||
    (a === "right" && b === "left") ||
    (a === "top" && b === "bottom") ||
    (a === "bottom" && b === "top")
  );
}

/**
 * Compute the aligned position for `movingNode` relative to `anchorNode`
 * across a single port-to-port connection (`anchorHandle` ↔ `movingHandle`).
 */
function alignPairPosition(
  anchorPos: XYPosition,
  anchorGeom: NodePortGeometry,
  anchorPort: LocalPortGeometry,
  movingPos: XYPosition,
  movingPort: LocalPortGeometry
): { next: XYPosition; alignedAxis: "x" | "y" | "both" | null } {
  const anchorTipX = anchorPos.x + anchorPort.x;
  const anchorTipY = anchorPos.y + anchorPort.y;
  const movingTipX = movingPos.x + movingPort.x;
  const movingTipY = movingPos.y + movingPort.y;
  const minClearance = PIPE_ROUTE_OFFSET * 2 + 12;

  let nextX = movingPos.x;
  let nextY = movingPos.y;
  let alignedAxis: "x" | "y" | "both" | null = null;

  if (areOppositeSides(anchorPort.side, movingPort.side)) {
    if (isHorizontalSide(anchorPort.side)) {
      // Straight horizontal run: match port Y coordinates exactly.
      nextY = anchorTipY - movingPort.y;
      alignedAxis = "y";
      if (
        anchorPort.side === "right" &&
        movingTipX < anchorTipX + minClearance
      ) {
        nextX = anchorTipX + minClearance - movingPort.x;
        alignedAxis = "both";
      } else if (
        anchorPort.side === "left" &&
        movingTipX > anchorTipX - minClearance
      ) {
        nextX = anchorTipX - minClearance - movingPort.x;
        alignedAxis = "both";
      }
    } else {
      // Straight vertical run: match port X coordinates exactly.
      nextX = anchorTipX - movingPort.x;
      alignedAxis = "x";
      if (
        anchorPort.side === "bottom" &&
        movingTipY < anchorTipY + minClearance
      ) {
        nextY = anchorTipY + minClearance - movingPort.y;
        alignedAxis = "both";
      } else if (
        anchorPort.side === "top" &&
        movingTipY > anchorTipY - minClearance
      ) {
        nextY = anchorTipY - minClearance - movingPort.y;
        alignedAxis = "both";
      }
    }
    return { next: { x: nextX, y: nextY }, alignedAxis };
  }

  // Same-side horizontal ports (e.g. Left ↔ Left): align Y if nearly inline, else keep clean clearance.
  if (isHorizontalSide(anchorPort.side) && isHorizontalSide(movingPort.side)) {
    nextY = anchorTipY - movingPort.y;
    return { next: { x: nextX, y: nextY }, alignedAxis: "y" };
  }
  if (!isHorizontalSide(anchorPort.side) && !isHorizontalSide(movingPort.side)) {
    nextX = anchorTipX - movingPort.x;
    return { next: { x: nextX, y: nextY }, alignedAxis: "x" };
  }

  // Perpendicular 90° L-turn (e.g. Pump top discharge → Reactor left inlet):
  // Keep both ports' short lead-outs so `routePipe` forms a crisp single
  // 90° elbow instead of a 3-bend U-dogleg.
  const elbowMargin = PIPE_ROUTE_OFFSET * 2 + 12;

  if (anchorPort.side === "top" && movingTipY > anchorTipY - elbowMargin) {
    nextY = anchorTipY - elbowMargin - movingPort.y;
    alignedAxis = "y";
  } else if (
    anchorPort.side === "bottom" &&
    movingTipY < anchorTipY + elbowMargin
  ) {
    nextY = anchorTipY + elbowMargin - movingPort.y;
    alignedAxis = "y";
  }

  if (movingPort.side === "left" && movingTipX < anchorTipX + elbowMargin) {
    nextX = anchorTipX + elbowMargin - movingPort.x;
    alignedAxis = alignedAxis ? "both" : "x";
  } else if (
    movingPort.side === "right" &&
    movingTipX > anchorTipX - elbowMargin
  ) {
    nextX = anchorTipX - elbowMargin - movingPort.x;
    alignedAxis = alignedAxis ? "both" : "x";
  }

  return { next: { x: nextX, y: nextY }, alignedAxis };
}

/**
 * Aspen Plus "Align Blocks" (`Ctrl+B`) for a single selected unit:
 * Aligns `targetNodeId` to its upstream connected unit(s) so incoming streams
 * run straight without S-bends/jogs. If `targetNodeId` is a pure source with
 * no upstream pipe, falls back to aligning it to its downstream neighbor.
 */
export function alignNodeToUpstream(
  targetNodeId: string,
  nodes: AlignableNode[],
  edges: AlignableEdge[],
  pipeNetwork: PipeNetworkRoles | null
): Map<string, XYPosition> {
  const moves = new Map<string, XYPosition>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const geomById = new Map(
    nodes.map((n) => [n.id, getDevicePortGeometry(n.device)])
  );
  const targetNode = byId.get(targetNodeId);
  const targetGeom = geomById.get(targetNodeId);
  if (!targetNode || !targetGeom) return moves;

  const directed = toDirectedLinks(edges, pipeNetwork);
  const upstreamLinks = directed.filter(
    (l) => l.downstreamNodeId === targetNodeId
  );
  const downstreamLinks = directed.filter(
    (l) => l.upstreamNodeId === targetNodeId
  );

  // Prefer upstream process connections (Aspen Plus convention); fall back to downstream for pure sources.
  const activeLinks =
    upstreamLinks.length > 0
      ? upstreamLinks.map((l) => ({
          anchorNodeId: l.upstreamNodeId,
          anchorHandle: l.upstreamHandle,
          movingHandle: l.downstreamHandle,
        }))
      : downstreamLinks.map((l) => ({
          anchorNodeId: l.downstreamNodeId,
          anchorHandle: l.downstreamHandle,
          movingHandle: l.upstreamHandle,
        }));

  if (activeLinks.length === 0) return moves;

  // Sort opposite-facing straight connections ahead of perpendicular L-turns.
  const sorted = [...activeLinks].sort((a, b) => {
    const aAnchorPort = geomById.get(a.anchorNodeId)?.ports.get(a.anchorHandle);
    const aMovePort = targetGeom.ports.get(a.movingHandle);
    const bAnchorPort = geomById.get(b.anchorNodeId)?.ports.get(b.anchorHandle);
    const bMovePort = targetGeom.ports.get(b.movingHandle);
    const aStraight =
      aAnchorPort && aMovePort && areOppositeSides(aAnchorPort.side, aMovePort.side)
        ? 0
        : 1;
    const bStraight =
      bAnchorPort && bMovePort && areOppositeSides(bAnchorPort.side, bMovePort.side)
        ? 0
        : 1;
    return aStraight - bStraight;
  });

  let nextX = targetNode.position.x;
  let nextY = targetNode.position.y;
  let lockedX = false;
  let lockedY = false;

  for (const link of sorted) {
    const anchorNode = byId.get(link.anchorNodeId);
    const anchorGeom = geomById.get(link.anchorNodeId);
    const anchorPort = anchorGeom?.ports.get(link.anchorHandle);
    const movingPort = targetGeom.ports.get(link.movingHandle);
    if (!anchorNode || !anchorGeom || !anchorPort || !movingPort) continue;

    const { next, alignedAxis } = alignPairPosition(
      anchorNode.position,
      anchorGeom,
      anchorPort,
      { x: nextX, y: nextY },
      movingPort
    );

    if (!lockedX && (alignedAxis === "x" || alignedAxis === "both")) {
      nextX = next.x;
      lockedX = true;
    }
    if (!lockedY && (alignedAxis === "y" || alignedAxis === "both")) {
      nextY = next.y;
      lockedY = true;
    }
    if (lockedX && lockedY) break;
  }

  if (
    Math.abs(nextX - targetNode.position.x) > 0.05 ||
    Math.abs(nextY - targetNode.position.y) > 0.05
  ) {
    moves.set(targetNodeId, { x: nextX, y: nextY });
  }

  return moves;
}

/**
 * Rigid-body align for a multi-selection: pick the best pipe that crosses
 * into the selection from upstream, align that entry node, then apply the
 * same dx/dy to every selected unit so relative layout stays intact.
 */
export function alignSelectionToUpstream(
  selectedIds: string[],
  nodes: AlignableNode[],
  edges: AlignableEdge[],
  pipeNetwork: PipeNetworkRoles | null
): Map<string, XYPosition> {
  const moves = new Map<string, XYPosition>();
  if (selectedIds.length < 2) {
    return selectedIds[0]
      ? alignNodeToUpstream(selectedIds[0], nodes, edges, pipeNetwork)
      : moves;
  }

  const selected = new Set(selectedIds);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const geomById = new Map(
    nodes.map((n) => [n.id, getDevicePortGeometry(n.device)])
  );
  const directed = toDirectedLinks(edges, pipeNetwork);

  const inbound = directed.filter(
    (l) =>
      selected.has(l.downstreamNodeId) && !selected.has(l.upstreamNodeId)
  );
  if (inbound.length === 0) return moves;

  const sorted = [...inbound].sort((a, b) => {
    const aAnchor = geomById.get(a.upstreamNodeId)?.ports.get(a.upstreamHandle);
    const aMove = geomById.get(a.downstreamNodeId)?.ports.get(a.downstreamHandle);
    const bAnchor = geomById.get(b.upstreamNodeId)?.ports.get(b.upstreamHandle);
    const bMove = geomById.get(b.downstreamNodeId)?.ports.get(b.downstreamHandle);
    const aStraight =
      aAnchor && aMove && areOppositeSides(aAnchor.side, aMove.side) ? 0 : 1;
    const bStraight =
      bAnchor && bMove && areOppositeSides(bAnchor.side, bMove.side) ? 0 : 1;
    return aStraight - bStraight;
  });

  const entry = sorted[0]!;
  const entryMoves = alignNodeToUpstream(
    entry.downstreamNodeId,
    nodes,
    edges,
    pipeNetwork
  );
  const entryNext = entryMoves.get(entry.downstreamNodeId);
  const entryNode = byId.get(entry.downstreamNodeId);
  if (!entryNext || !entryNode) return moves;

  const dx = entryNext.x - entryNode.position.x;
  const dy = entryNext.y - entryNode.position.y;
  if (Math.abs(dx) <= 0.05 && Math.abs(dy) <= 0.05) return moves;

  for (const id of selectedIds) {
    const node = byId.get(id);
    if (!node) continue;
    moves.set(id, { x: node.position.x + dx, y: node.position.y + dy });
  }
  return moves;
}

/**
 * Align the downstream unit of a specific pipe (`edgeId`) to its upstream unit.
 */
export function alignPipeDownstreamNode(
  edgeId: string,
  nodes: AlignableNode[],
  edges: AlignableEdge[],
  pipeNetwork: PipeNetworkRoles | null
): Map<string, XYPosition> {
  const directed = toDirectedLinks(edges, pipeNetwork);
  const link = directed.find((l) => l.edgeId === String(edgeId));
  if (!link) return new Map();

  const moves = new Map<string, XYPosition>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const anchorNode = byId.get(link.upstreamNodeId);
  const movingNode = byId.get(link.downstreamNodeId);
  if (!anchorNode || !movingNode) return moves;

  const anchorGeom = getDevicePortGeometry(anchorNode.device);
  const movingGeom = getDevicePortGeometry(movingNode.device);
  const anchorPort = anchorGeom.ports.get(link.upstreamHandle);
  const movingPort = movingGeom.ports.get(link.downstreamHandle);
  if (!anchorPort || !movingPort) return moves;

  const { next } = alignPairPosition(
    anchorNode.position,
    anchorGeom,
    anchorPort,
    movingNode.position,
    movingPort
  );
  if (
    Math.abs(next.x - movingNode.position.x) > 0.05 ||
    Math.abs(next.y - movingNode.position.y) > 0.05
  ) {
    moves.set(movingNode.id, next);
  }
  return moves;
}

/**
 * Aspen Plus whole-flowsheet `Align Blocks` (`Ctrl+B` with no selection):
 * Walks connected pipelines in topological order (upstream → downstream) from
 * fixed upstream roots and aligns downstream blocks cleanly along each line.
 */
export function alignAllPipelines(
  nodes: AlignableNode[],
  edges: AlignableEdge[],
  pipeNetwork: PipeNetworkRoles | null
): Map<string, XYPosition> {
  const moves = new Map<string, XYPosition>();
  if (edges.length === 0 || nodes.length === 0) return moves;

  const directed = toDirectedLinks(edges, pipeNetwork);
  const inDegree = new Map<string, number>();
  const connected = new Set<string>();
  const adj = new Map<string, string[]>();

  for (const link of directed) {
    connected.add(link.upstreamNodeId);
    connected.add(link.downstreamNodeId);
    inDegree.set(link.upstreamNodeId, inDegree.get(link.upstreamNodeId) ?? 0);
    inDegree.set(
      link.downstreamNodeId,
      (inDegree.get(link.downstreamNodeId) ?? 0) + 1
    );
    const list = adj.get(link.upstreamNodeId) ?? [];
    list.push(link.downstreamNodeId);
    adj.set(link.upstreamNodeId, list);
  }

  // Topological order from upstream roots (`inDegree === 0`).
  const queue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }
  const visited = new Set<string>(queue);
  const order: string[] = [...queue];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nxt of adj.get(cur) ?? []) {
      const rem = (inDegree.get(nxt) ?? 1) - 1;
      inDegree.set(nxt, rem);
      if (rem <= 0 && !visited.has(nxt)) {
        visited.add(nxt);
        order.push(nxt);
        queue.push(nxt);
      }
    }
  }
  // Include any remaining cycle nodes deterministically.
  for (const id of connected) {
    if (!visited.has(id)) order.push(id);
  }

  const workingNodes = nodes.map((n) => ({
    ...n,
    position: { ...n.position },
  }));
  const workingById = new Map(workingNodes.map((n) => [n.id, n]));

  // Roots stay anchored; align every downstream node in sequence.
  const roots = new Set(
    [...connected].filter(
      (id) => !directed.some((l) => l.downstreamNodeId === id)
    )
  );

  for (const nodeId of order) {
    if (roots.has(nodeId)) continue;
    const stepMoves = alignNodeToUpstream(
      nodeId,
      workingNodes,
      edges,
      pipeNetwork
    );
    const updated = stepMoves.get(nodeId);
    if (updated) {
      const wn = workingById.get(nodeId);
      if (wn) wn.position = updated;
      moves.set(nodeId, updated);
    }
  }

  return moves;
}

/**
 * Magnetic port-to-port snap while dragging: when a dragged unit's connected
 * port comes within `thresholdPx` of collinearity with its neighbor's opposite
 * port, snap that axis to exact 0.00 px port alignment (overriding the coarse
 * 18 px node-corner grid that would otherwise create a small dogleg).
 */
export function snapNodePositionToConnectedPorts(
  draggedNodeId: string,
  proposedPosition: XYPosition,
  nodes: AlignableNode[],
  edges: AlignableEdge[],
  thresholdPx = 11
): XYPosition {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const dragged = byId.get(draggedNodeId);
  if (!dragged) return proposedPosition;

  const draggedGeom = getDevicePortGeometry(dragged.device);
  let bestDx: number | null = null;
  let bestDy: number | null = null;

  for (const edge of edges) {
    if (edge.source !== draggedNodeId && edge.target !== draggedNodeId) continue;
    const isSource = edge.source === draggedNodeId;
    const myHandle = isSource
      ? edge.sourceHandle || "outlet"
      : edge.targetHandle || "inlet";
    const peerId = isSource ? edge.target : edge.source;
    const peerHandle = isSource
      ? edge.targetHandle || "inlet"
      : edge.sourceHandle || "outlet";

    const peer = byId.get(peerId);
    if (!peer) continue;
    const peerGeom = getDevicePortGeometry(peer.device);
    const myPort = draggedGeom.ports.get(myHandle);
    const peerPort = peerGeom.ports.get(peerHandle);
    if (!myPort || !peerPort) continue;

    if (!areOppositeSides(myPort.side, peerPort.side)) continue;

    const myTipX = proposedPosition.x + myPort.x;
    const myTipY = proposedPosition.y + myPort.y;
    const peerTipX = peer.position.x + peerPort.x;
    const peerTipY = peer.position.y + peerPort.y;

    if (isHorizontalSide(myPort.side)) {
      const dy = peerTipY - myTipY;
      if (
        Math.abs(dy) <= thresholdPx &&
        (bestDy === null || Math.abs(dy) < Math.abs(bestDy))
      ) {
        bestDy = dy;
      }
    } else {
      const dx = peerTipX - myTipX;
      if (
        Math.abs(dx) <= thresholdPx &&
        (bestDx === null || Math.abs(dx) < Math.abs(bestDx))
      ) {
        bestDx = dx;
      }
    }
  }

  return {
    x: bestDx !== null ? proposedPosition.x + bestDx : proposedPosition.x,
    y: bestDy !== null ? proposedPosition.y + bestDy : proposedPosition.y,
  };
}
