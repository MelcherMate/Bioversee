import type { InternalNode, XYPosition } from "@xyflow/react";
import { parseBioreactorConfig } from "../../../lib/bioreactorGeometry";
import type { AccessibleDevice } from "../../../lib/devices";
import { parseMembraneReactorConfig } from "../../../lib/membraneReactorConfig";
import {
  fittingDrawSize,
  fittingHandleOd,
  isDoseUtilityKind,
  isInlineFittingDevice,
  isInlineSensorDevice,
  isJacketUtilityKind,
  parsePipeFittingConfig,
  SENSOR_FITTING_DRAW_SIZE,
  type PipeBore,
  type PipeFittingKind,
  type PipeFittingRotation,
  type PipeSensorLineMedia,
} from "../../../lib/pipeFittings";
import {
  fixedMediaOd,
  mediaFamily,
  resolvePipeMedia,
} from "../../../lib/pipeMedia";
import type { PipeNetworkRoles } from "../../../lib/pipeNetwork";
import { pipeSizeDrawOd } from "../../../lib/pipeStandards";
import {
  layerForMediaFamily,
  type CanvasLayerVisibility,
} from "./canvasLayers";
import type { DeviceLibraryPayload } from "./DeviceLibrary";
import { pipeRouteBetween, type PipeEdgeType } from "./PipeEdge";
import { FITTING_SCALE } from "./PipeFittingNode";
import { isPipePort, PORT_PIPE_OD } from "./ReactorNode";

/** Magnetic cursor-to-pipe capture radius in React Flow canvas units. */
export const PIPE_SENSOR_SNAP_RADIUS = 46;

/**
 * Tracks the tile currently being dragged in HTML5 DnD so `onDragOver` on the
 * canvas can preview pipe-snapping (`dataTransfer.getData` is browser-locked
 * until `drop`).
 */
let activeLibraryDragPayload: DeviceLibraryPayload | null = null;

export function setActiveLibraryDragPayload(
  payload: DeviceLibraryPayload | null
): void {
  activeLibraryDragPayload = payload;
}

export function getActiveLibraryDragPayload(): DeviceLibraryPayload | null {
  return activeLibraryDragPayload;
}

export function clearActiveLibraryDragPayload(): void {
  activeLibraryDragPayload = null;
}

export type PipeSensorSnapTarget = {
  edgeId: string;
  /** Snapped pipe centerline point in React Flow canvas coordinates. */
  snapX: number;
  snapY: number;
  /** Top-left React Flow node position for the 72×72 inline sensor node. */
  nodeX: number;
  nodeY: number;
  /** Auto-aligned orientation so `inlet → outlet` follows pipe flow and transmitter stays upright. */
  rotation: PipeFittingRotation;
  flip: boolean;
  /** True when fluid runs `edge.source → edge.target`. */
  alongSource: boolean;
  /** Host pipe bore & media so the inline sensor barrel blends seamlessly. */
  bore: PipeBore;
  lineOd: number;
  lineMedia: PipeSensorLineMedia;
  distance: number;
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function fittingKindOf(
  device: AccessibleDevice | null | undefined
): PipeFittingKind | null {
  if (!device || !isInlineFittingDevice(device)) return null;
  return parsePipeFittingConfig(device.config, device).kind;
}

function endpointAlongSource(
  sourceDevice: AccessibleDevice | null | undefined,
  sourceHandle: string | null | undefined,
  targetDevice: AccessibleDevice | null | undefined,
  targetHandle: string | null | undefined,
  networkForward: boolean | undefined
): boolean {
  const sourceKind = fittingKindOf(sourceDevice);
  const targetKind = fittingKindOf(targetDevice);
  if (
    sourceKind &&
    (isDoseUtilityKind(sourceKind) || sourceKind === "air_compressor")
  ) {
    return true;
  }
  if (
    targetKind &&
    (isDoseUtilityKind(targetKind) || targetKind === "air_compressor")
  ) {
    return false;
  }
  if (sourceKind && isJacketUtilityKind(sourceKind)) {
    return sourceHandle !== "inlet";
  }
  if (targetKind && isJacketUtilityKind(targetKind)) {
    return targetHandle === "inlet";
  }
  if (
    targetDevice?.type === "bioreactor" ||
    targetDevice?.type === "membrane_bioreactor"
  ) {
    if (
      targetHandle === "jacket_in" ||
      targetHandle === "dose" ||
      targetHandle === "air"
    ) {
      return true;
    }
    if (targetHandle === "jacket_out") return false;
  }
  if (
    sourceDevice?.type === "bioreactor" ||
    sourceDevice?.type === "membrane_bioreactor"
  ) {
    if (
      sourceHandle === "jacket_in" ||
      sourceHandle === "dose" ||
      sourceHandle === "air"
    ) {
      return false;
    }
    if (sourceHandle === "jacket_out") return true;
  }
  return networkForward !== false;
}

function endpointPortOd(
  handleId: string | null | undefined,
  device?: AccessibleDevice | null
): number {
  if (device && isInlineFittingDevice(device)) {
    return fittingHandleOd(
      parsePipeFittingConfig(device.config, device),
      handleId
    );
  }
  if (device?.type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(device.config);
    if (handleId === "inlet") {
      return pipeSizeDrawOd(
        cfg.piping.standard,
        cfg.piping.inletSize,
        PORT_PIPE_OD.inlet
      );
    }
    if (handleId === "outlet") {
      return pipeSizeDrawOd(
        cfg.piping.standard,
        cfg.piping.outletSize,
        PORT_PIPE_OD.outlet
      );
    }
    if (handleId === "permeate") {
      return pipeSizeDrawOd(
        cfg.piping.standard,
        cfg.piping.permeateSize,
        PORT_PIPE_OD.inlet
      );
    }
  }
  if (device?.type === "bioreactor") {
    const cfg = parseBioreactorConfig(device.config);
    if (handleId === "inlet") {
      return pipeSizeDrawOd(
        cfg.piping.standard,
        cfg.piping.inletSize,
        PORT_PIPE_OD.inlet
      );
    }
    if (handleId === "outlet") {
      return pipeSizeDrawOd(
        cfg.piping.standard,
        cfg.piping.outletSize,
        PORT_PIPE_OD.outlet
      );
    }
  }
  if (handleId === "permeate") return PORT_PIPE_OD.inlet;
  return isPipePort(handleId) ? PORT_PIPE_OD[handleId] : PORT_PIPE_OD.outlet;
}

function lineMediaFromResolved(
  media: ReturnType<typeof resolvePipeMedia>
): PipeSensorLineMedia {
  const fam = mediaFamily(media);
  if (fam === "air") return "air";
  if (fam === "dose") return "dose";
  if (fam === "thermal") return "thermal";
  if (media === "permeate") return "permeate";
  return "water";
}

/**
 * Projects `cursorFlow` onto every visible plant pipe segment and returns the
 * closest magnetic inline mounting spot, auto-oriented to the segment axis and
 * flow direction.
 */
export function findPipeSensorSnapTarget(params: {
  cursorFlow: XYPosition;
  edges: PipeEdgeType[];
  getInternalNode: (id: string) => InternalNode | undefined;
  pipeNetwork: PipeNetworkRoles | null;
  layers: CanvasLayerVisibility;
  existingNodes?: Array<{
    id: string;
    position: XYPosition;
    device: AccessibleDevice;
  }>;
  excludeNodeId?: string;
  snapRadius?: number;
}): PipeSensorSnapTarget | null {
  const {
    cursorFlow,
    edges,
    getInternalNode,
    pipeNetwork,
    layers,
    existingNodes = [],
    excludeNodeId,
    snapRadius = PIPE_SENSOR_SNAP_RADIUS,
  } = params;

  const span = SENSOR_FITTING_DRAW_SIZE * FITTING_SCALE;
  const halfSpan = span / 2;
  let best: PipeSensorSnapTarget | null = null;

  for (const edge of edges) {
    const edgeId = String(edge.id);
    if (!edge.source || !edge.target || edgeId.startsWith("pending:")) {
      continue;
    }
    if (
      excludeNodeId &&
      (edge.source === excludeNodeId || edge.target === excludeNodeId)
    ) {
      continue;
    }

    const sourceNode = getInternalNode(edge.source);
    const targetNode = getInternalNode(edge.target);
    const route = pipeRouteBetween(
      sourceNode,
      edge.sourceHandle,
      targetNode,
      edge.targetHandle
    );
    if (!route || route.points.length < 2) continue;

    const sourceDevice = (
      sourceNode?.data as { device?: AccessibleDevice } | undefined
    )?.device;
    const targetDevice = (
      targetNode?.data as { device?: AccessibleDevice } | undefined
    )?.device;

    const media = resolvePipeMedia(
      sourceDevice,
      edge.sourceHandle,
      targetDevice,
      edge.targetHandle
    );
    const fam = mediaFamily(media);
    const layer = layerForMediaFamily(fam);
    if (layer != null && !layers[layer]) continue;

    const lockedOd = fixedMediaOd(media);
    const sourceOd = lockedOd ?? endpointPortOd(edge.sourceHandle, sourceDevice);
    const targetOd = lockedOd ?? endpointPortOd(edge.targetHandle, targetDevice);
    const lineOd = lockedOd ?? Math.min(sourceOd, targetOd);
    const bore: PipeBore = lineOd >= 22 ? "wide" : "thin";
    const lineMedia = lineMediaFromResolved(media);
    const alongSource = endpointAlongSource(
      sourceDevice,
      edge.sourceHandle,
      targetDevice,
      edge.targetHandle,
      pipeNetwork?.edgeForward.get(edgeId)
    );

    for (let i = 0; i < route.points.length - 1; i += 1) {
      const a = route.points[i]!;
      const b = route.points[i + 1]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const segLen = Math.hypot(dx, dy);
      if (segLen < 24) continue;

      const tRaw =
        ((cursorFlow.x - a.x) * dx + (cursorFlow.y - a.y) * dy) /
        (segLen * segLen);
      const tHit = clamp(tRaw, 0, 1);
      const hitX = a.x + tHit * dx;
      const hitY = a.y + tHit * dy;
      const distance = Math.hypot(cursorFlow.x - hitX, cursorFlow.y - hitY);
      if (distance > snapRadius) continue;

      const margin = Math.min(20, segLen / 2);
      const tMount =
        segLen > 2 * margin
          ? clamp(tRaw, margin / segLen, 1 - margin / segLen)
          : 0.5;
      const snapX = a.x + tMount * dx;
      const snapY = a.y + tMount * dy;

      const collides = existingNodes.some((n) => {
        if (n.id === excludeNodeId) return false;
        if (n.id === edge.source || n.id === edge.target) return false;
        const otherIsSensor = isInlineSensorDevice(n.device);
        const nSpan =
          n.device.type === "pipe_fitting"
            ? fittingDrawSize(
                parsePipeFittingConfig(n.device.config, n.device)
              ) * FITTING_SCALE
            : span;
        const cx = n.position.x + nSpan / 2;
        const cy = n.position.y + nSpan / 2;
        const minClearance = otherIsSensor ? 24 : halfSpan * 1.05;
        return Math.hypot(cx - snapX, cy - snapY) < minClearance;
      });
      if (collides) continue;

      const fx = alongSource ? dx : -dx;
      const fy = alongSource ? dy : -dy;
      const horizontal = Math.abs(dx) >= Math.abs(dy);
      const rotation: PipeFittingRotation = horizontal ? 0 : 90;
      const flip = horizontal ? fx < 0 : fy < 0;

      if (!best || distance < best.distance) {
        best = {
          edgeId,
          snapX,
          snapY,
          nodeX: Math.round((snapX - halfSpan) * 100) / 100,
          nodeY: Math.round((snapY - halfSpan) * 100) / 100,
          rotation,
          flip,
          alongSource,
          bore,
          lineOd,
          lineMedia,
          distance,
        };
      }
    }
  }

  return best;
}
