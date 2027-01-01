import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  EdgeToolbar,
  useInternalNode,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeProps,
  type InternalNode,
  type Rect,
  type XYPosition,
} from "@xyflow/react";
import { TrashOutline } from "react-ionicons";
import {
  fittingHandleOd,
  isDoseUtilityKind,
  isInlineFittingDevice,
  isInlineSensorDevice,
  isJacketUtilityKind,
  parsePipeFittingConfig,
  type PipeFittingKind,
} from "../../../lib/pipeFittings";
import {
  DOSE_SKID_LEAD_MS,
  DOSE_SLUG_NORM_SPEED,
  fixedMediaOd,
  mediaFamily,
  mediaFromDoseMode,
  mediaFromJacketMode,
  resolvePipeMedia,
  type PipeMedia,
} from "../../../lib/pipeMedia";
import { parseBioreactorConfig } from "../../../lib/bioreactorGeometry";
import { parseMembraneReactorConfig } from "../../../lib/membraneReactorConfig";
import { pipeSizeDrawOd } from "../../../lib/pipeStandards";
import { odVolumetricRate } from "../../../lib/plantFlow";
import type { AccessibleDevice } from "../../../lib/devices";
import type {
  DoseMode,
  JacketMode,
} from "../../../components/Canvas/BioreactorCard";
import { thermalFieldColorStops } from "../../../lib/thermalLoopColor";
import { useBlueprint } from "./BlueprintContext";
import {
  isDutyUtilityMedia,
  useUtilityPipeContent,
} from "./useUtilityPipeContent";

function fittingKindOf(
  device: AccessibleDevice | null | undefined
): PipeFittingKind | null {
  if (!device || !isInlineFittingDevice(device)) return null;
  return parsePipeFittingConfig(device.config, device).kind;
}

/**
 * Flow along the React Flow source→target axis when utility liquid should
 * leave a jacket/dose source and arrive at the reactor port.
 */
function utilityAlongSource(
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
    targetDevice?.type === "membrane_bioreactor" ||
    Boolean(targetDevice && isProcessVesselDevice(targetDevice))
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
    sourceDevice?.type === "membrane_bioreactor" ||
    Boolean(sourceDevice && isProcessVesselDevice(sourceDevice))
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

function isAirEdgeActive(
  media: PipeMedia,
  sourceId: string,
  targetId: string,
  sourceDevice: AccessibleDevice | null | undefined,
  targetDevice: AccessibleDevice | null | undefined,
  reactorAirModes: Map<string, boolean>,
  airCompressorModes: Map<string, boolean>
): boolean {
  if (media !== "air") return false;
  if (sourceDevice?.type === "bioreactor") {
    return Boolean(reactorAirModes.get(sourceId));
  }
  if (targetDevice?.type === "bioreactor") {
    return Boolean(reactorAirModes.get(targetId));
  }
  const sourceKind = fittingKindOf(sourceDevice);
  const targetKind = fittingKindOf(targetDevice);
  if (sourceKind === "air_compressor") {
    return Boolean(airCompressorModes.get(sourceId));
  }
  if (targetKind === "air_compressor") {
    return Boolean(airCompressorModes.get(targetId));
  }
  return Boolean(
    airCompressorModes.get(sourceId) || airCompressorModes.get(targetId)
  );
}

function thermalMediaForEdge(
  base: PipeMedia,
  sourceId: string,
  targetId: string,
  sourceDevice: AccessibleDevice | null | undefined,
  targetDevice: AccessibleDevice | null | undefined,
  reactorJacketModes: Map<string, JacketMode>,
  jacketUtilityModes: Map<string, JacketMode>
): PipeMedia {
  if (mediaFamily(base) !== "thermal") return base;
  if (
    sourceDevice?.type === "bioreactor" ||
    sourceDevice?.type === "membrane_bioreactor" ||
    Boolean(sourceDevice && isProcessVesselDevice(sourceDevice))
  ) {
    return mediaFromJacketMode(reactorJacketModes.get(sourceId));
  }
  if (
    targetDevice?.type === "bioreactor" ||
    targetDevice?.type === "membrane_bioreactor" ||
    Boolean(targetDevice && isProcessVesselDevice(targetDevice))
  ) {
    return mediaFromJacketMode(reactorJacketModes.get(targetId));
  }
  const sourceKind =
    sourceDevice && isInlineFittingDevice(sourceDevice)
      ? parsePipeFittingConfig(sourceDevice.config, sourceDevice).kind
      : null;
  const targetKind =
    targetDevice && isInlineFittingDevice(targetDevice)
      ? parsePipeFittingConfig(targetDevice.config, targetDevice).kind
      : null;
  if (sourceKind && isJacketUtilityKind(sourceKind)) {
    return mediaFromJacketMode(jacketUtilityModes.get(sourceId));
  }
  if (targetKind && isJacketUtilityKind(targetKind)) {
    return mediaFromJacketMode(jacketUtilityModes.get(targetId));
  }
  // Intermediate thermal run — prefer any linked utility paint on either end.
  const fromUtil =
    jacketUtilityModes.get(sourceId) ?? jacketUtilityModes.get(targetId);
  if (fromUtil) return mediaFromJacketMode(fromUtil);
  return base;
}

function doseMediaForEdge(
  base: PipeMedia,
  sourceId: string,
  targetId: string,
  sourceDevice: AccessibleDevice | null | undefined,
  targetDevice: AccessibleDevice | null | undefined,
  reactorDoseModes: Map<string, DoseMode>,
  doseUtilityModes: Map<string, DoseMode>
): PipeMedia {
  if (mediaFamily(base) !== "dose") return base;
  if (
    sourceDevice?.type === "bioreactor" ||
    sourceDevice?.type === "membrane_bioreactor" ||
    Boolean(sourceDevice && isProcessVesselDevice(sourceDevice))
  ) {
    return mediaFromDoseMode(reactorDoseModes.get(sourceId));
  }
  if (
    targetDevice?.type === "bioreactor" ||
    targetDevice?.type === "membrane_bioreactor" ||
    Boolean(targetDevice && isProcessVesselDevice(targetDevice))
  ) {
    return mediaFromDoseMode(reactorDoseModes.get(targetId));
  }
  const sourceKind =
    sourceDevice && isInlineFittingDevice(sourceDevice)
      ? parsePipeFittingConfig(sourceDevice.config, sourceDevice).kind
      : null;
  const targetKind =
    targetDevice && isInlineFittingDevice(targetDevice)
      ? parsePipeFittingConfig(targetDevice.config, targetDevice).kind
      : null;
  if (sourceKind && isDoseUtilityKind(sourceKind)) {
    return mediaFromDoseMode(doseUtilityModes.get(sourceId));
  }
  if (targetKind && isDoseUtilityKind(targetKind)) {
    return mediaFromDoseMode(doseUtilityModes.get(targetId));
  }
  const fromUtil =
    doseUtilityModes.get(sourceId) ?? doseUtilityModes.get(targetId);
  if (fromUtil) return mediaFromDoseMode(fromUtil);
  return base;
}
import {
  isProcessVesselDevice,
  parseProcessVesselConfig,
} from "../../../lib/processVesselConfig";
import { layoutProcessVessel } from "../../../components/process-vessel/processVesselLayout";
import PipeShape from "./PipeShape";
import { routePipe, type PipeRoute } from "./pipeRoute";
import { PORT_PIPE_OD, REACTOR_SCALE, isPipePort } from "./ReactorNode";
import { usePlantFlowVisual } from "./usePlantFlowVisual";
import { layerForMediaFamily } from "./canvasLayers";

/** Edit-mode cue: arrow above the longest run, pointing source → target. */
function PipeFlowArrow({
  at,
  dir,
  offset = 14,
}: {
  at: XYPosition;
  dir: XYPosition;
  offset?: number;
}) {
  const len = Math.hypot(dir.x, dir.y) || 1;
  const ux = dir.x / len;
  const uy = dir.y / len;
  // Prefer the side toward the top of the canvas ("above" the pipe).
  let nx = -uy;
  let ny = ux;
  if (ny > 0.01) {
    nx = -nx;
    ny = -ny;
  }
  const x = at.x + nx * offset;
  const y = at.y + ny * offset;
  const angle = (Math.atan2(uy, ux) * 180) / Math.PI;
  return (
    <g
      className="bp-pipe__flow-arrow"
      transform={`translate(${x} ${y}) rotate(${angle})`}
      aria-hidden
    >
      <path d="M -7 0 H 5 M 0 -4.5 L 8 0 L 0 4.5 Z" />
    </g>
  );
}

export type PipeEdgeType = Edge<Record<string, unknown>, "pipe">;

function isReactorProcessNozzle(
  handleId: string | null | undefined,
  device?: AccessibleDevice | null
): boolean {
  if (!device) return false;
  if (isProcessVesselDevice(device)) {
    return handleId === "inlet" || handleId === "outlet" || handleId === "sludge";
  }
  if (device.type !== "bioreactor" && device.type !== "membrane_bioreactor") {
    return false;
  }
  return (
    handleId === "inlet" ||
    handleId === "outlet" ||
    handleId === "permeate"
  );
}

function portOd(
  handleId: string | null | undefined,
  device?: AccessibleDevice | null
): number {
  if (device && isProcessVesselDevice(device)) {
    // The drawn nozzle's own size (piping spec, or the dose / jacket line).
    const ports = layoutProcessVessel(parseProcessVesselConfig(device.config)).ports;
    const port = handleId ? ports[handleId as keyof typeof ports] : undefined;
    return port?.pipeOd ?? PORT_PIPE_OD.inlet;
  }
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

function nodeBox(node: InternalNode | null | undefined): Rect | null {
  if (!node) return null;
  return {
    ...node.internals.positionAbsolute,
    width: node.measured.width ?? 0,
    height: node.measured.height ?? 0,
  };
}

/**
 * React Flow anchors edges to the Position side of the handle box (bottom of a
 * Bottom handle, etc.). Our ports are centered on the painted tip, so the
 * side-anchor sits a half-box away and the plant pipe never meets the unit.
 * Route from the handle centre (= tip) instead.
 */
function handleTip(
  node: InternalNode | null | undefined,
  handleId: string | null | undefined,
  fallbackX: number,
  fallbackY: number
): XYPosition {
  if (!node || !handleId) return { x: fallbackX, y: fallbackY };
  const bounds = [
    ...(node.internals.handleBounds?.source ?? []),
    ...(node.internals.handleBounds?.target ?? []),
  ];
  const handle = bounds.find((b) => b.id === handleId);
  if (!handle) return { x: fallbackX, y: fallbackY };
  const { x: ax, y: ay } = node.internals.positionAbsolute;
  return {
    x: ax + handle.x + handle.width / 2,
    y: ay + handle.y + handle.height / 2,
  };
}

function handleBound(
  node: InternalNode | null | undefined,
  handleId: string | null | undefined
) {
  if (!node || !handleId) return null;
  return (
    [
      ...(node.internals.handleBounds?.source ?? []),
      ...(node.internals.handleBounds?.target ?? []),
    ].find((b) => b.id === handleId) ?? null
  );
}

/**
 * The same square-turn route PipeEdge draws, from measured nodes only.
 * Null until both handles have been measured.
 */
export function pipeRouteBetween(
  sourceNode: InternalNode | null | undefined,
  sourceHandleId: string | null | undefined,
  targetNode: InternalNode | null | undefined,
  targetHandleId: string | null | undefined
): PipeRoute | null {
  const sourceBound = handleBound(sourceNode, sourceHandleId);
  const targetBound = handleBound(targetNode, targetHandleId);
  if (!sourceBound || !targetBound) return null;
  const sourceTip = handleTip(sourceNode, sourceHandleId, 0, 0);
  const targetTip = handleTip(targetNode, targetHandleId, 0, 0);
  return routePipe(
    { ...sourceTip, position: sourceBound.position, box: nodeBox(sourceNode) },
    { ...targetTip, position: targetBound.position, box: nodeBox(targetNode) }
  );
}

/** Outlet → inlet pipe between two units, routed with square turns. */
export default function PipeEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  sourceHandleId,
  targetHandleId,
}: EdgeProps<PipeEdgeType>) {
  const { t } = useTranslation();
  const {
    editing,
    selectedPipeId,
    removePipe,
    alignPipe,
    pipeNetwork,
    reactorJacketModes,
    jacketUtilityModes,
    thermalLoopLayout,
    thermalLoopFields,
    jacketUtilToReactor,
    reactorDoseModes,
    doseUtilityModes,
    reactorAirModes,
    airCompressorModes,
    sensorDropEdgeId,
    displayOptions,
  } = useBlueprint();
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const sourceBox = nodeBox(sourceNode);
  const targetBox = nodeBox(targetNode);
  const sourceTip = handleTip(sourceNode, sourceHandleId, sourceX, sourceY);
  const targetTip = handleTip(targetNode, targetHandleId, targetX, targetY);
  const route = routePipe(
    { x: sourceTip.x, y: sourceTip.y, position: sourcePosition, box: sourceBox },
    { x: targetTip.x, y: targetTip.y, position: targetPosition, box: targetBox }
  );
  const sourceDevice = (sourceNode?.data as { device?: AccessibleDevice } | undefined)
    ?.device;
  const targetDevice = (targetNode?.data as { device?: AccessibleDevice } | undefined)
    ?.device;
  const media = doseMediaForEdge(
    thermalMediaForEdge(
      resolvePipeMedia(
        sourceDevice,
        sourceHandleId,
        targetDevice,
        targetHandleId
      ),
      source,
      target,
      sourceDevice,
      targetDevice,
      reactorJacketModes,
      jacketUtilityModes
    ),
    source,
    target,
    sourceDevice,
    targetDevice,
    reactorDoseModes,
    doseUtilityModes
  );
  const lockedOd = fixedMediaOd(media);
  const sourceOd = lockedOd ?? portOd(sourceHandleId, sourceDevice);
  const targetOd = lockedOd ?? portOd(targetHandleId, targetDevice);
  const sourceIsReducer =
    Boolean(sourceDevice && isInlineFittingDevice(sourceDevice)) &&
    parsePipeFittingConfig(sourceDevice!.config, sourceDevice).kind === "reducer";
  const targetIsReducer =
    Boolean(targetDevice && isInlineFittingDevice(targetDevice)) &&
    parsePipeFittingConfig(targetDevice!.config, targetDevice).kind === "reducer";
  const sourceIsReactorNozzle = isReactorProcessNozzle(
    sourceHandleId,
    sourceDevice
  );
  const targetIsReactorNozzle = isReactorProcessNozzle(
    targetHandleId,
    targetDevice
  );
  const fallbackOd =
    lockedOd != null
      ? lockedOd
      : sourceIsReducer
        ? sourceOd
        : targetIsReducer
          ? targetOd
          : sourceIsReactorNozzle && !targetIsReactorNozzle
            ? sourceOd
            : targetIsReactorNozzle && !sourceIsReactorNozzle
              ? targetOd
              : Math.min(sourceOd, targetOd);
  const selected = editing && selectedPipeId === id;
  const sensorDropTarget = editing && sensorDropEdgeId === id;
  const hasBend = route.points.length > 2;
  const plantFlow = usePlantFlowVisual();
  const edgeRate = plantFlow?.flow.edgeRates[id] ?? 0;
  const edgeLitersPerSec = plantFlow?.flow.edgeLitersPerSec?.[id] ?? 0;
  const edgeProgress = plantFlow?.edgeProgress[id] ?? 0;
  const edgeTail = plantFlow?.edgeTail[id] ?? 0;
  const blendToInlet = Boolean(
    plantFlow?.flow.sinks.some(
      (sink) =>
        sink.kind === "reactor" &&
        sink.edgeIds.length > 0 &&
        sink.edgeIds[sink.edgeIds.length - 1] === id
    )
  );
  const boreOd = plantFlow?.flow.edgeOd[id] ?? fallbackOd;
  const pipeCap = odVolumetricRate(boreOd);
  const rateFill = pipeCap > 0.01 ? Math.min(2, edgeRate / pipeCap) : 1;
  const edgeColor = plantFlow?.edgeColor?.[id];
  const edgeIsSludge =
    Boolean(plantFlow?.sludgeEdges?.[id]) || media === "sludge";
  const waterFlow =
    plantFlow && edgeProgress - edgeTail > 0.01
      ? {
          progress01: edgeProgress,
          tail01: edgeTail,
          od: boreOd,
          rateFill01: edgeRate > 0.01 ? rateFill : 1,
          flowing: edgeRate > 0.01 || edgeTail > 0.005,
          alongSource: plantFlow.flow.edgeAlongSource[id] !== false,
          blendToInlet: blendToInlet && !edgeIsSludge,
          fluidColor: edgeColor,
          sludgeStream: edgeIsSludge,
        }
      : null;

  const flowForward = pipeNetwork?.edgeForward.get(id);
  const fam = mediaFamily(media);
  const utilityFamily = fam === "thermal" || fam === "dose" || fam === "air";
  const airActive = isAirEdgeActive(
    media,
    source,
    target,
    sourceDevice,
    targetDevice,
    reactorAirModes,
    airCompressorModes
  );
  const dutyMedia =
    media === "air"
      ? airActive
        ? ("air" as const)
        : null
      : isDutyUtilityMedia(media)
        ? media
        : null;
  const utilityContent = useUtilityPipeContent(dutyMedia, utilityFamily, {
    speed: fam === "dose" ? DOSE_SLUG_NORM_SPEED : undefined,
    // Mirror fill: plant waits for skid (tubes→rotor) before leaving the ferrule.
    startDelayMs: fam === "dose" ? DOSE_SKID_LEAD_MS : 0,
    drainDelayMs: fam === "dose" ? DOSE_SKID_LEAD_MS : 0,
    // Quick on/off: keep in-flight liquid moving toward the reactor.
    flushOnStop: fam === "dose",
    // Jacket loop stays charged when the TCU stops; only flow dashes pause.
    retainOnStop: fam === "thermal",
  });
  const alongSource = utilityAlongSource(
    sourceDevice,
    sourceHandleId,
    targetDevice,
    targetHandleId,
    flowForward
  );
  const thermalReactorId =
    fam === "thermal"
      ? thermalLoopLayout.edgeReactorIds.get(id) ??
        (sourceDevice?.type === "bioreactor"
          ? source
          : targetDevice?.type === "bioreactor"
            ? target
            : jacketUtilToReactor.get(source) ??
              jacketUtilToReactor.get(target) ??
              null)
      : null;
  const thermalField =
    thermalReactorId != null
      ? thermalLoopFields.get(thermalReactorId)
      : undefined;
  const thermalSpan =
    fam === "thermal" ? thermalLoopLayout.edgeSpans.get(id) : undefined;
  const thermalColorStops =
    fam === "thermal" && thermalField
      ? thermalFieldColorStops(
          thermalField,
          thermalSpan?.start01 ?? 0,
          thermalSpan?.end01 ?? 1,
          10
        )
      : undefined;
  const utilityFlow =
    utilityContent.paintMedia &&
    utilityContent.head - utilityContent.tail > 0.01
      ? {
          progress01: utilityContent.head,
          tail01: utilityContent.tail,
          od: Math.min(sourceOd, targetOd),
          rateFill01: 1,
          flowing: utilityContent.flowing,
          alongSource,
          blendToInlet: false,
          colorStops: thermalColorStops,
        }
      : null;
  // Process-water plant transfers win; otherwise show jacket/dose/air duty stream.
  const flow = waterFlow ?? utilityFlow;
  // Keep duty color while the slug drains after off / species change.
  const paintMedia =
    utilityFlow && utilityContent.paintMedia
      ? utilityContent.paintMedia
      : media;
  const showRateBadge = Boolean(
    !editing && flow && edgeRate > 0.01 && edgeLitersPerSec > 0.02
  );

  // Pipes on a hidden layer (water / air / thermal) are not drawn at all.
  const layer = layerForMediaFamily(fam);
  const layerHidden = layer != null && !displayOptions.layers[layer];

  const onRemove = (event: MouseEvent) => {
    event.stopPropagation();
    removePipe(id);
  };

  const onAlignPipe = (event: MouseEvent) => {
    event.stopPropagation();
    alignPipe(id);
  };

  if (layerHidden) return null;

  return (
    <>
      <PipeShape
        route={route}
        sourceOd={sourceOd}
        targetOd={targetOd}
        scale={REACTOR_SCALE}
        sourceJoint={false}
        targetJoint={false}
        sourceFlush={isInlineSensorDevice(sourceDevice)}
        targetFlush={isInlineSensorDevice(targetDevice)}
        selected={selected || sensorDropTarget}
        className={sensorDropTarget ? "is-sensor-drop-target" : undefined}
        flow={flow}
        media={paintMedia}
      />
      {showRateBadge ? (
        <g
          className="bp-pipe__rate-badge"
          transform={`translate(${route.label.x} ${route.label.y - 18})`}
          style={{ pointerEvents: "none" }}
        >
          <rect x={-30} y={-10} width={60} height={20} rx={10} />
          <text x={0} y={3.8} textAnchor="middle">
            {edgeLitersPerSec >= 10
              ? `${edgeLitersPerSec.toFixed(1)} L/s`
              : `${edgeLitersPerSec.toFixed(2)} L/s`}
          </text>
        </g>
      ) : null}
      {editing ? (
        <>
          <path
            className="bp-pipe__hit"
            d={route.path}
            strokeWidth={Math.max(sourceOd, targetOd) * REACTOR_SCALE + 10}
          />
          {flowForward !== undefined ? (
            <PipeFlowArrow
              at={route.label}
              dir={
                flowForward
                  ? route.labelDir
                  : { x: -route.labelDir.x, y: -route.labelDir.y }
              }
            />
          ) : null}
        </>
      ) : null}
      <EdgeToolbar
        edgeId={id}
        x={route.label.x}
        y={route.label.y}
        isVisible={selected}
        className="nodrag nopan"
      >
        <div className="bp-pipe-actions">
          {hasBend ? (
            <button
              type="button"
              className="bp-pipe-align"
              onClick={onAlignPipe}
              title={t("controlPanel.alignPipe")}
            >
              {t("controlPanel.alignShort")}
            </button>
          ) : null}
          <button type="button" className="bp-pipe-remove" onClick={onRemove}>
            <TrashOutline color="currentColor" height="14px" width="14px" />
            {t("controlPanel.removePipe")}
          </button>
        </div>
      </EdgeToolbar>
    </>
  );
}

/**
 * All ports are RF `source` handles so either end can start a drag. Preview
 * polarity follows vessel seats (outlet → inlet), not the handle type.
 */
function previewForward(
  fromId: string | null | undefined,
  fromDevice: AccessibleDevice | undefined,
  toId: string | null | undefined,
  toDevice: AccessibleDevice | undefined,
  snapped: boolean
): boolean {
  if (fromDevice?.type === "bioreactor") {
    return fromId === "outlet" || fromId === "jacket_out";
  }
  if (snapped && toDevice?.type === "bioreactor") {
    return (
      toId === "inlet" ||
      toId === "jacket_in" ||
      toId === "air" ||
      toId === "dose"
    );
  }
  return true;
}

/** Drag preview: the same pipe, gaining its reducer once it snaps onto a matching end. */
export function PipeConnectionLine({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
  fromHandle,
  toHandle,
  fromNode,
  toNode,
  connectionStatus,
}: ConnectionLineComponentProps) {
  const snapped = connectionStatus === "valid" && toHandle !== null;
  const fromDevice = (fromNode?.data as { device?: AccessibleDevice } | undefined)
    ?.device;
  const toDevice = (toNode?.data as { device?: AccessibleDevice } | undefined)
    ?.device;
  const forward = previewForward(
    fromHandle.id,
    fromDevice,
    toHandle?.id,
    toDevice,
    snapped
  );
  const media = resolvePipeMedia(
    forward ? fromDevice : toDevice,
    forward ? fromHandle.id : toHandle?.id,
    forward ? toDevice : fromDevice,
    forward ? toHandle?.id : fromHandle.id
  );
  const lockedOd = fixedMediaOd(media);
  const fromOd = lockedOd ?? portOd(fromHandle.id, fromDevice);
  const toOd =
    lockedOd ??
    (snapped && toHandle ? portOd(toHandle.id, toDevice) : fromOd);
  const fromTip = handleTip(fromNode, fromHandle.id, fromX, fromY);
  const toTip = snapped
    ? handleTip(toNode, toHandle?.id, toX, toY)
    : { x: toX, y: toY };
  const from = {
    x: fromTip.x,
    y: fromTip.y,
    position: fromPosition,
    box: nodeBox(fromNode),
  };
  const to = {
    x: toTip.x,
    y: toTip.y,
    position: toPosition,
    box: snapped ? nodeBox(toNode) : null,
  };
  // Route outlet → inlet like the saved pipe, whichever end the drag started at.
  const route = forward ? routePipe(from, to) : routePipe(to, from);

  return (
    <PipeShape
      route={route}
      sourceOd={forward ? fromOd : toOd}
      targetOd={forward ? toOd : fromOd}
      scale={REACTOR_SCALE}
      // Preview matches saved pipes: no extra flange, tip overlap only.
      sourceJoint={false}
      targetJoint={false}
      sourceFlush={isInlineSensorDevice(forward ? fromDevice : toDevice)}
      targetFlush={
        snapped && isInlineSensorDevice(forward ? toDevice : fromDevice)
      }
      className={connectionStatus === "invalid" ? "is-invalid" : "is-preview"}
      media={media}
    />
  );
}
