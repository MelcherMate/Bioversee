import {
  Background,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  ViewportPortal,
  type IsValidConnection,
  type Node,
  type NodeProps,
  type OnConnect,
  type OnNodeDrag,
  type OnSelectionChangeFunc,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AddOutline } from "react-ionicons";
import AddDevicePanel from "../../../components/AddDevicePanel";
import AssignTagModal from "../../../components/AssignTagModal";
import { hasBioreactorCharts } from "../../../components/bioreactor/BioreactorCharts";
import type {
  DoseMode,
  JacketMode,
} from "../../../components/Canvas/BioreactorCard";
import { TANK_SCALE } from "../../../components/Canvas/bioreactorLayout";
import DeviceContextMenu from "../../../components/DeviceContextMenu";
import DeviceSettingsPanel from "../../../components/DeviceSettingsPanel";
import { hasMembraneReactorCharts } from "../../../components/membrane-bioreactor/MembraneReactorCharts";
import { VESSEL_MAX_FILL_UNITS } from "../../../components/pressure-vessel/constants";
import { ToastStack, useToasts } from "../../../components/Toast";
import {
  isVesselShapeId,
  LEGACY_OUTER_HEIGHT_PX,
  LEGACY_OUTER_WIDTH_PX,
  litersFromM3,
  parseBioreactorConfig,
  toBioreactorConfigPatch,
  type BioreactorPiping,
  type VesselShapeId,
} from "../../../lib/bioreactorGeometry";
import {
  ALARM_RULES,
  type AlarmRule,
} from "../../../../../supabase/functions/_shared/alarmRules.ts";
import {
  getPlantAlarmRules,
  PLANT_ALARM_RULES_CHANGED_EVENT,
} from "../../../lib/alarms";
import { notifyDeviceUpdated } from "../../../lib/deviceEvents";
import {
  canAdminDevice,
  createMyDevice,
  deleteMyDevice,
  listAccessibleDevicesInPlant,
  updateMyDeviceConfig,
  type AccessibleDevice,
  type DeviceType,
} from "../../../lib/devices";
import {
  isMembraneArchitecture,
  parseMembraneReactorConfig,
  toMembraneReactorConfigPatch,
  type MembraneArchitecture,
} from "../../../lib/membraneReactorConfig";
import {
  DEVICES_CHANGED_EVENT,
  notifyDevicesChanged,
} from "../../../lib/onboarding";
import { subscribeOpiNavigation } from "../../../lib/opiNavigation";
import { autoReactorPiping, type PipePeer } from "../../../lib/reactorAutoPiping";
import {
  defaultPipeFittingConfig,
  defaultPipeSensorConfig,
  fittingDisplayNameKey,
  fittingDrawSize,
  isInlineFittingDevice,
  isInlineSensorDevice,
  isPipeFittingKind,
  isSourceOnlyKind,
  mergeFittingPatch,
  parsePipeFittingConfig,
  pipeFittingConfigPatch,
  SENSOR_FITTING_DRAW_SIZE,
  type PipeBore,
  type PipeFittingConfig,
  type PipeFittingTileKind,
} from "../../../lib/pipeFittings";
import {
  isPortSensorKind,
  type PortSensorKind,
} from "../../../lib/reactorPorts";
import {
  mediaFamiliesCompatible,
  mediaFromEndpoint,
} from "../../../lib/pipeMedia";
import {
  checkPipeConnection,
  fixedPortRole,
  inferPipeNetwork,
  type NetworkDevice,
  type NetworkEdge,
} from "../../../lib/pipeNetwork";
import { useOptionalPlantContext } from "../../../lib/PlantContext";
import {
  applyPlantSettingsToProcessVessel,
  defaultReducerSpecForPlant,
} from "../../../lib/plantSettings";
import type { FlowGraph, VesselHydraulicState } from "../../../lib/plantFlow";
import {
  createPlantConnection,
  deletePlantConnection,
  listPlantConnections,
  listPlantLayouts,
  upsertPlantLayout,
} from "../../../lib/plantGraph";
import {
  parsePlantTag,
  toPlantTagPatch,
  type PlantDeviceTag,
} from "../../../lib/plantTags";
import {
  probePlantLevelUnits,
  registerPlantFlowGraph,
} from "../../../lib/plantTransferJobs";
import {
  airCompressorsLinkedToReactor,
  buildReactorUtilityMap,
  doseUtilitiesLinkedToReactor,
  fittingsLinkedToReactorHandles,
  jacketUtilitiesLinkedToReactor,
} from "../../../lib/reactorUtilitySupply";
import { leavePlant } from "../../../lib/sharing";
import type { ThermalLoopDrive } from "../../../lib/thermalLoopColor";
import { buildThermalLoopLayout } from "../../../lib/thermalLoopTopology";
import type { AppUser } from "../../../lib/user";
import DeviceTypeGlyph from "../DeviceTypeGlyph";
import "./Blueprint.css";
import {
  BlueprintContext,
  useBlueprint,
  type BlueprintContextValue,
  type CanvasDisplayOptions,
} from "./BlueprintContext";
import {
  ALL_LAYERS_VISIBLE,
  hiddenLayerClasses,
  layerForFittingConfig,
} from "./canvasLayers";
import CanvasToolbar, { CANVAS_GRID_GAP } from "./CanvasToolbar";
import DeviceLibrary, {
  DEVICE_LIBRARY_MIME,
  type DeviceLibraryPayload,
} from "./DeviceLibrary";
import { PipeSensorSnapGhost } from "./pipeSensorDrop";
import {
  clearActiveLibraryDragPayload,
  findPipeSensorSnapTarget,
  getActiveLibraryDragPayload,
  type PipeSensorSnapTarget,
} from "./pipeSensorDropMath";
import {
  defaultProcessVesselConfig,
  hasProcessVesselCharts,
  isClarifierVariant,
  isProcessVesselDevice,
  isProcessVesselKind,
  isStorageTankVariant,
  parseProcessVesselConfig,
  toProcessVesselConfigPatch,
} from "../../../lib/processVesselConfig";
import { PV_CARD_HEIGHT, PV_CARD_WIDTH } from "../../../components/process-vessel/processVesselLayout";
import MembraneReactorNode from "./MembraneReactorNode";
import ProcessVesselNode from "./ProcessVesselNode";
import {
  alignAllPipelines,
  alignNodeToUpstream,
  alignPipeDownstreamNode,
  alignSelectionToUpstream,
  snapNodePositionToConnectedPorts,
} from "./pipeAlignment";
import PipeEdge, {
  PipeConnectionLine,
  pipeRouteBetween,
  type PipeEdgeType,
} from "./PipeEdge";
import PipeFittingNode, {
  PIPE_SENSOR_DRAG_HANDLE,
  type PipeFittingNodeData,
} from "./PipeFittingNode";
import PipeSprinkle from "./PipeSprinkle";
import ReactorNode, {
  REACTOR_DRAG_HANDLE,
  REACTOR_SCALE,
  type ReactorNodeData,
} from "./ReactorNode";
import ReducerSpecModal, { type ReducerSpecValue } from "./ReducerSpecModal";
import { useEditHistory } from "./useEditHistory";
import { usePlantFlowVisual } from "./usePlantFlowVisual";
import { useThermalLoopFields } from "./useThermalLoopFields";

function PlantFlowOverlay() {
  const snap = usePlantFlowVisual();
  const { displayOptions } = useBlueprint();
  // Open-end spray is process water; it goes with the water layer.
  if (!displayOptions.layers.water) return null;
  return (
    <ViewportPortal>
      <PipeSprinkle snap={snap} />
    </ViewportPortal>
  );
}

/** Approximate reactor node size so a drop centers the vessel on the cursor. */
const DROP_NODE_W = LEGACY_OUTER_WIDTH_PX * TANK_SCALE * REACTOR_SCALE;
const DROP_NODE_H = LEGACY_OUTER_HEIGHT_PX * TANK_SCALE * REACTOR_SCALE + 28;

type PendingDrop =
  | { kind: "bioreactor"; vesselShape: VesselShapeId; x: number; y: number }
  | {
      kind: "membrane_bioreactor";
      architecture: MembraneArchitecture;
      x: number;
      y: number;
    };

function parseLibraryPayload(raw: string): DeviceLibraryPayload | null {
  try {
    const parsed = JSON.parse(raw) as Partial<DeviceLibraryPayload> & {
      kind?: PipeFittingTileKind;
      bore?: PipeBore;
      architecture?: MembraneArchitecture;
    };
    if (parsed.type === "bioreactor" && isVesselShapeId(parsed.vesselShape)) {
      return { type: "bioreactor", vesselShape: parsed.vesselShape };
    }
    if (
      parsed.type === "membrane_bioreactor" &&
      isMembraneArchitecture(parsed.architecture)
    ) {
      return {
        type: "membrane_bioreactor",
        architecture: parsed.architecture,
      };
    }
    if (
      parsed.type === "process_vessel" &&
      isProcessVesselKind(parsed.kind) &&
      (isStorageTankVariant(parsed.variant) || isClarifierVariant(parsed.variant))
    ) {
      return {
        type: "process_vessel",
        kind: parsed.kind,
        variant: parsed.variant,
      };
    }
    if (
      parsed.type === "pipe_fitting" &&
      isPipeFittingKind(parsed.kind) &&
      (parsed.bore === "wide" || parsed.bore === "thin")
    ) {
      return { type: "pipe_fitting", kind: parsed.kind, bore: parsed.bore };
    }
    if (
      parsed.type === "pipe_sensor" &&
      isPortSensorKind(parsed.sensorKind)
    ) {
      return { type: "pipe_sensor", sensorKind: parsed.sensorKind };
    }
    return null;
  } catch {
    return null;
  }
}

function canBePipeSource(device: AccessibleDevice): boolean {
  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    return cfg.kind !== "water_sink";
  }
  if (device.type === "bioreactor") {
    const eq = parseBioreactorConfig(device.config).equipment;
    return eq.outflow || eq.thermal_jacket;
  }
  if (device.type === "membrane_bioreactor") {
    const eq = parseMembraneReactorConfig(device.config).equipment;
    return eq.outflow || eq.permeate_pump || eq.thermal_jacket;
  }
  return false;
}

function canBePipeTarget(device: AccessibleDevice): boolean {
  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    return !isSourceOnlyKind(cfg.kind);
  }
  return device.type === "bioreactor" || device.type === "membrane_bioreactor";
}

function handleBusy(
  edges: PipeEdgeType[],
  nodeId: string,
  handleId: string | null | undefined,
): boolean {
  if (!handleId) return true;
  return edges.some(
    (e) =>
      (e.source === nodeId && e.sourceHandle === handleId) ||
      (e.target === nodeId && e.targetHandle === handleId),
  );
}

/**
 * Drag may start on either end (Loose mode). Stored edges run out → in when a
 * directed unit (reactor, pump, source, sink) is involved.
 */
function normalizePipeConnection(
  source: string,
  target: string,
  sourceHandle: string,
  targetHandle: string,
  getDevice: (id: string) => AccessibleDevice | undefined,
): {
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: string;
} | null {
  const sourceDevice = getDevice(source);
  const targetDevice = getDevice(target);
  if (!sourceDevice || !targetDevice) return null;

  let s = source;
  let t = target;
  let sh = sourceHandle;
  let th = targetHandle;
  let sDev = sourceDevice;
  let tDev = targetDevice;

  const sRole = fixedPortRole(sDev, sh);
  const tRole = fixedPortRole(tDev, th);
  const shouldSwap = sRole === "in" || tRole === "out";
  if (shouldSwap) {
    [s, t, sh, th, sDev, tDev] = [t, s, th, sh, tDev, sDev];
  }

  if (sDev.type === "bioreactor") {
    if (sh !== "outlet" && sh !== "jacket_out") return null;
  }
  if (sDev.type === "membrane_bioreactor") {
    if (sh !== "outlet" && sh !== "permeate" && sh !== "jacket_out")
      return null;
  }
  if (tDev.type === "bioreactor" || tDev.type === "membrane_bioreactor") {
    if (th !== "inlet" && th !== "jacket_in" && th !== "air" && th !== "dose") {
      return null;
    }
  }
  if (fixedPortRole(sDev, sh) === "in") return null;
  if (fixedPortRole(tDev, th) === "out") return null;
  if (!canBePipeSource(sDev) || !canBePipeTarget(tDev)) return null;

  const sourceMedia = mediaFromEndpoint(sDev, sh);
  const targetMedia = mediaFromEndpoint(tDev, th);
  if (
    sourceMedia &&
    targetMedia &&
    !mediaFamiliesCompatible(sourceMedia, targetMedia)
  ) {
    return null;
  }

  return { source: s, target: t, sourceHandle: sh, targetHandle: th };
}

/** Charts dock follows device config so switching units does not flash closed. */
function deviceHasCharts(device: AccessibleDevice): boolean {
  if (device.type === "bioreactor") {
    return hasBioreactorCharts(parseBioreactorConfig(device.config).equipment);
  }
  if (device.type === "membrane_bioreactor") {
    return hasMembraneReactorCharts(
      parseMembraneReactorConfig(device.config).equipment,
    );
  }
  if (isProcessVesselDevice(device)) {
    return hasProcessVesselCharts(parseProcessVesselConfig(device.config));
  }
  if (isInlineSensorDevice(device)) {
    return true;
  }
  return false;
}

type DeviceNodeData = { device: AccessibleDevice };

function DeviceFlowNode({ id, data }: NodeProps<Node<DeviceNodeData>>) {
  const { selectedIds, displayOptions } = useBlueprint();
  const selected = selectedIds.includes(id);
  const tag = parsePlantTag(data.device.config);
  const label = displayOptions.showTags && tag ? tag.full : "";
  return (
    <div className={`cp-flow-node ${selected ? "is-selected" : ""}`}>
      <div className="cp-flow-node__btn" title={data.device.name}>
        <span className="cp-flow-node__glyph">
          <DeviceTypeGlyph type={data.device.type} size={22} />
        </span>
        {label && <span className="cp-flow-node__label">{label}</span>}
      </div>
    </div>
  );
}

const nodeTypes = {
  device: DeviceFlowNode,
  reactor: ReactorNode,
  membraneReactor: MembraneReactorNode,
  processVessel: ProcessVesselNode,
  fitting: PipeFittingNode,
};
const edgeTypes = { pipe: PipeEdge };

/** Id prefix for a pipe whose row is still being inserted. */
const PENDING_PIPE = "pending:";

function toPipeEdge(
  id: string,
  source: string,
  target: string,
  sourceHandle = "outlet",
  targetHandle = "inlet",
  createdAt: string = new Date().toISOString(),
): PipeEdgeType {
  return {
    id,
    type: "pipe",
    source,
    target,
    sourceHandle,
    targetHandle,
    deletable: false,
    focusable: false,
    // Oldest pipe decides a fork's direction (lib/pipeNetwork).
    data: { createdAt },
  };
}

function toNetworkDevices(nodes: Node<BlueprintNodeData>[]): NetworkDevice[] {
  return nodes.map((n) => ({
    id: n.data.device.id,
    type: n.data.device.type,
    name: n.data.device.name,
    config: n.data.device.config ?? {},
  }));
}

function toNetworkEdges(edges: PipeEdgeType[]): NetworkEdge[] {
  return edges.map((e) => ({
    id: String(e.id),
    source: e.source,
    sourceHandle: e.sourceHandle || "outlet",
    target: e.target,
    targetHandle: e.targetHandle || "inlet",
    createdAt:
      typeof e.data?.createdAt === "string" ? e.data.createdAt : undefined,
  }));
}

/** Horizontal spacing sized for 2× reactor nodes (≈480 px wide). */
const COLUMN_STEP = 640;

type BlueprintNodeData = ReactorNodeData | DeviceNodeData | PipeFittingNodeData;

function toNode(
  device: AccessibleDevice,
  position: { x: number; y: number },
): Node<BlueprintNodeData> {
  const type = isProcessVesselDevice(device)
    ? "processVessel"
    : isInlineFittingDevice(device)
      ? "fitting"
      : device.type === "bioreactor"
        ? "reactor"
        : device.type === "membrane_bioreactor"
          ? "membraneReactor"
          : "device";
  const expectedDragHandle =
    type === "reactor" || type === "membraneReactor" || type === "processVessel"
      ? REACTOR_DRAG_HANDLE
      : isInlineSensorDevice(device)
        ? PIPE_SENSOR_DRAG_HANDLE
        : undefined;

  return {
    id: device.id,
    type,
    position,
    deletable: false,
    ...(expectedDragHandle ? { dragHandle: expectedDragHandle } : {}),
    data: { device },
  };
}

/** Docks keep their content while sliding out; matches --bv-chrome-ms / --cp-view-ms. */
const DOCK_CLOSE_MS = 600;

type BlueprintInnerProps = {
  plantId: string;
  user: AppUser;
  active?: boolean;
  editing: boolean;
  focusDeviceId?: string | null;
  onFocusConsumed?: () => void;
};

function BlueprintInner({
  plantId,
  user,
  active = true,
  editing,
  focusDeviceId,
  onFocusConsumed,
}: BlueprintInnerProps) {
  const { t } = useTranslation();
  const plantCtx = useOptionalPlantContext();
  const activePlantSettings = useMemo(
    () =>
      plantCtx?.plants.find((p) => p.id === plantId)?.settings ??
      plantCtx?.activePlant?.settings ??
      null,
    [plantCtx?.activePlant?.settings, plantCtx?.plants, plantId],
  );
  const activePlantSettingsRef = useRef(activePlantSettings);
  activePlantSettingsRef.current = activePlantSettings;
  const { fitView, screenToFlowPosition, getInternalNode } = useReactFlow();
  const getInternalNodeRef = useRef(getInternalNode);
  getInternalNodeRef.current = getInternalNode;
  const fitViewRef = useRef(fitView);
  fitViewRef.current = fitView;
  const { toasts, push, dismiss } = useToasts();
  const [nodes, setNodes, onNodesChange] = useNodesState<
    Node<BlueprintNodeData>
  >([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<PipeEdgeType>([]);
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  /** Maps original created/deleted deviceIds to their latest re-created UUIDs across Undo/Redo. */
  const idAliasRef = useRef(new Map<string, string>());
  const resolveDeviceId = useCallback((rawId: string): string => {
    let cur = rawId;
    const seen = new Set<string>();
    while (idAliasRef.current.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = idAliasRef.current.get(cur)!;
    }
    return cur;
  }, []);

  const history = useEditHistory(plantId, (err) => {
    push(
      "error",
      t("controlPanel.undoRedoFailed"),
      err instanceof Error ? err.message : String(err),
    );
  });
  const historyRecordRef = useRef(history.record);
  historyRecordRef.current = history.record;

  /** Pending pipes removed before their insert finished. */
  const cancelledPipes = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const [selectedPipeId, setSelectedPipeId] = useState<string | null>(null);
  const [snapToGrid, setSnapToGrid] = useState(() => {
    try {
      return localStorage.getItem("bv.canvas.snapToGrid") !== "0";
    } catch {
      return true;
    }
  });
  const onSnapToGridChange = useCallback((next: boolean) => {
    setSnapToGrid(next);
    try {
      localStorage.setItem("bv.canvas.snapToGrid", next ? "1" : "0");
    } catch {
      /* ignore quota / private mode */
    }
  }, []);
  const [displayOptions, setDisplayOptions] = useState<CanvasDisplayOptions>(
    () => {
      try {
        const raw = localStorage.getItem("bv.canvas.displayOptions");
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<CanvasDisplayOptions>;
          const layers = parsed.layers ?? ALL_LAYERS_VISIBLE;
          return {
            showTags: parsed.showTags !== false,
            layers: {
              water: layers.water !== false,
              air: layers.air !== false,
              thermal: layers.thermal !== false,
            },
            showTooltips: parsed.showTooltips !== false,
          };
        }
      } catch {
        /* ignore */
      }
      return {
        showTags: true,
        layers: { ...ALL_LAYERS_VISIBLE },
        showTooltips: true,
      };
    },
  );
  const onDisplayOptionsChange = useCallback((next: CanvasDisplayOptions) => {
    setDisplayOptions(next);
    try {
      localStorage.setItem("bv.canvas.displayOptions", JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }, []);

  const applyPositionsDirect = useCallback(
    async (posMap: Map<string, { x: number; y: number }>) => {
      const resolved = new Map<string, { x: number; y: number }>();
      for (const [id, pos] of posMap) {
        resolved.set(resolveDeviceId(id), pos);
      }
      const apply = (nds: Node<BlueprintNodeData>[]) =>
        nds.map((n) => {
          const p = resolved.get(n.id);
          return p ? { ...n, position: p } : n;
        });
      nodesRef.current = apply(nodesRef.current);
      setNodes((nds) => apply(nds));
      await Promise.all(
        [...resolved.entries()].map(([deviceId, pos]) =>
          upsertPlantLayout({ plantId, deviceId, x: pos.x, y: pos.y }),
        ),
      );
    },
    [plantId, resolveDeviceId, setNodes],
  );

  const applyConfigDirect = useCallback(
    async (
      rawId: string,
      fullConfig: Record<string, unknown>,
      dbPatch: Record<string, unknown>,
    ) => {
      const id = resolveDeviceId(rawId);
      const apply = (nds: Node<BlueprintNodeData>[]) =>
        nds.map((n) =>
          n.id === id
            ? {
                ...n,
                data: {
                  ...n.data,
                  device: { ...n.data.device, config: fullConfig },
                },
              }
            : n,
        );
      nodesRef.current = apply(nodesRef.current);
      setNodes((nds) => apply(nds));
      await updateMyDeviceConfig(id, dbPatch);
      notifyDeviceUpdated(id);
    },
    [resolveDeviceId, setNodes],
  );

  const recreatePipeDirect = useCallback(
    async (srcOrig: string, tgtOrig: string, srcH: string, tgtH: string) => {
      const src = resolveDeviceId(srcOrig);
      const tgt = resolveDeviceId(tgtOrig);
      const created = await createPlantConnection({
        plantId,
        sourceDeviceId: src,
        targetDeviceId: tgt,
        sourceHandle: srcH,
        targetHandle: tgtH,
      });
      setEdges((eds) => [
        ...eds.filter((e) => e.id !== created.id),
        toPipeEdge(
          created.id,
          src,
          tgt,
          created.source_handle,
          created.target_handle,
          created.created_at,
        ),
      ]);
      return created.id;
    },
    [plantId, resolveDeviceId, setEdges],
  );

  const deletePipeDirect = useCallback(
    async (edgeId: string) => {
      setSelectedPipeId((current) => (current === edgeId ? null : current));
      setEdges((eds) => eds.filter((e) => e.id !== edgeId));
      if (edgeId.startsWith(PENDING_PIPE)) {
        cancelledPipes.current.add(edgeId);
        return;
      }
      await deletePlantConnection(edgeId);
    },
    [setEdges],
  );

  const [dockedId, setDockedId] = useState<string | null>(null);
  const [controlsDock, setControlsDock] = useState<HTMLElement | null>(null);
  const [chartsDock, setChartsDock] = useState<HTMLElement | null>(null);
  const [pendingDrop, setPendingDrop] = useState<PendingDrop | null>(null);
  // Node objects change on drag/selection; the device list only when a device does.
  const plantDevices = useMemo(() => nodes.map((n) => n.data.device), [nodes]);
  const pendingDropRef = useRef<PendingDrop | null>(null);
  pendingDropRef.current = pendingDrop;
  const [pendingReducer, setPendingReducer] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [editReducerId, setEditReducerId] = useState<string | null>(null);
  const droppingFitting = useRef(false);
  const [sensorSnapPreview, setSensorSnapPreview] = useState<{
    snap: PipeSensorSnapTarget;
    sensorKind: PortSensorKind;
  } | null>(null);
  const [alarmRules, setAlarmRules] =
    useState<readonly AlarmRule[]>(ALARM_RULES);

  useEffect(() => {
    let cancelled = false;
    const refreshRules = () => {
      if (!plantId) {
        setAlarmRules(ALARM_RULES);
        return;
      }
      getPlantAlarmRules(plantId)
        .then((next) => {
          if (!cancelled) setAlarmRules(next);
        })
        .catch(() => {
          if (!cancelled) setAlarmRules(ALARM_RULES);
        });
    };
    refreshRules();
    const onRulesChanged = (e: Event) => {
      const pid = (e as CustomEvent<{ plantId?: string }>).detail?.plantId;
      if (!pid || pid === plantId) refreshRules();
    };
    window.addEventListener(PLANT_ALARM_RULES_CHANGED_EVENT, onRulesChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(
        PLANT_ALARM_RULES_CHANGED_EVENT,
        onRulesChanged,
      );
    };
  }, [plantId]);
  const sensorSnapPreviewRef = useRef<{
    snap: PipeSensorSnapTarget;
    sensorKind: PortSensorKind;
  } | null>(null);
  sensorSnapPreviewRef.current = sensorSnapPreview;
  const [contextMenu, setContextMenu] = useState<{
    device: AccessibleDevice;
    x: number;
    y: number;
  } | null>(null);
  const [settingsDevice, setSettingsDevice] = useState<AccessibleDevice | null>(
    null,
  );
  const [tagDevice, setTagDevice] = useState<AccessibleDevice | null>(null);
  const [pendingTagId, setPendingTagId] = useState<string | null>(null);
  /** A tank or clarifier just placed: its settings open (tag, type, modules, nozzles), like a reactor's setup. */
  const [pendingSettingsId, setPendingSettingsId] = useState<string | null>(null);
  const [reactorJacketModes, setReactorJacketModes] = useState(
    () => new Map<string, JacketMode>(),
  );
  const reportJacketMode = useCallback(
    (reactorId: string, mode: JacketMode) => {
      setReactorJacketModes((prev) => {
        if (prev.get(reactorId) === mode) return prev;
        const next = new Map(prev);
        next.set(reactorId, mode);
        return next;
      });
    },
    [],
  );
  const [reactorJacketDrives, setReactorJacketDrives] = useState(
    () => new Map<string, ThermalLoopDrive>(),
  );
  const reportJacketThermal = useCallback(
    (reactorId: string, drive: ThermalLoopDrive) => {
      setReactorJacketDrives((prev) => {
        const cur = prev.get(reactorId);
        if (
          cur &&
          cur.pumpOn === drive.pumpOn &&
          cur.setpointC === drive.setpointC &&
          cur.vesselTempC === drive.vesselTempC
        ) {
          return prev;
        }
        const next = new Map(prev);
        next.set(reactorId, drive);
        return next;
      });
    },
    [],
  );
  const [reactorDoseModes, setReactorDoseModes] = useState(
    () => new Map<string, DoseMode>(),
  );
  const reportDoseMode = useCallback((reactorId: string, mode: DoseMode) => {
    setReactorDoseModes((prev) => {
      if (prev.get(reactorId) === mode) return prev;
      const next = new Map(prev);
      next.set(reactorId, mode);
      return next;
    });
  }, []);
  const [reactorAirModes, setReactorAirModes] = useState(
    () => new Map<string, boolean>(),
  );
  const reportAirMode = useCallback((reactorId: string, active: boolean) => {
    setReactorAirModes((prev) => {
      if (prev.get(reactorId) === active) return prev;
      const next = new Map(prev);
      next.set(reactorId, active);
      return next;
    });
  }, []);
  const knownIds = useRef<Set<string> | null>(null);
  const dragOriginRef = useRef(new Map<string, { x: number; y: number }>());

  // Keep dock content mounted while the panels slide closed (deselect or edit mode).
  useEffect(() => {
    if (!editing && selectedId) {
      setDockedId(selectedId);
      return;
    }
    const timer = window.setTimeout(() => setDockedId(null), DOCK_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [editing, selectedId]);

  // Marquee multi-select is edit-only; keep a single primary when leaving edit.
  useEffect(() => {
    if (editing) return;
    setSelectedIds((ids) => {
      if (ids.length <= 1) return ids;
      return selectedId ? [selectedId] : ids.slice(-1);
    });
  }, [editing, selectedId]);

  const rebuild = useCallback(async () => {
    setLoading(true);
    try {
      const [devices, layouts, connections] = await Promise.all([
        listAccessibleDevicesInPlant(plantId),
        listPlantLayouts(plantId),
        listPlantConnections(plantId),
      ]);

      const layoutByDevice = new Map(
        layouts.map((l) => [l.device_id, { x: l.x, y: l.y }]),
      );
      const missing = devices.filter((d) => !layoutByDevice.has(d.id));
      if (missing.length > 0) {
        // Unplaced units line up to the right of what is already on the canvas.
        const placed = [...layoutByDevice.values()];
        const startX =
          placed.length > 0
            ? Math.max(...placed.map((p) => p.x)) + COLUMN_STEP
            : 80;
        const y = placed.length > 0 ? Math.min(...placed.map((p) => p.y)) : 60;
        missing.forEach((d, index) => {
          const p = { x: startX + index * COLUMN_STEP, y };
          layoutByDevice.set(d.id, p);
          void upsertPlantLayout({ plantId, deviceId: d.id, ...p }).catch(
            () => {},
          );
        });
      }

      setNodes(
        devices.map((d) =>
          toNode(d, layoutByDevice.get(d.id) ?? { x: 80, y: 60 }),
        ),
      );

      const byId = new Map(devices.map((d) => [d.id, d]));
      const pipes = connections.filter((c) => {
        const source = byId.get(c.source_device_id);
        const target = byId.get(c.target_device_id);
        if (!source || !target) return false;
        return canBePipeSource(source) && canBePipeTarget(target);
      });
      setEdges(
        pipes.map((c) =>
          toPipeEdge(
            c.id,
            c.source_device_id,
            c.target_device_id,
            c.source_handle,
            c.target_handle,
            c.created_at,
          ),
        ),
      );
      setSelectedPipeId((current) =>
        current && !pipes.some((c) => c.id === current) ? null : current,
      );

      const ids = new Set(devices.map((d) => d.id));
      const previous = knownIds.current;
      knownIds.current = ids;
      const added = previous ? [...ids].filter((id) => !previous.has(id)) : [];
      if (added.length === 1) {
        setSelectedId(added[0]!);
        setSelectedIds([added[0]!]);
        window.setTimeout(() => {
          void fitViewRef.current({
            padding: 0.25,
            maxZoom: 0.9,
            duration: 500,
          });
        }, 60);
      }
      setSelectedId((current) =>
        current && !ids.has(current) ? null : current,
      );
      setSelectedIds((current) => current.filter((id) => ids.has(id)));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [plantId, setNodes, setEdges]);

  useEffect(() => {
    knownIds.current = null;
    idAliasRef.current.clear();
    dragOriginRef.current.clear();
    setSelectedId(null);
    setSelectedIds([]);
    setSelectedPipeId(null);
  }, [plantId]);

  useEffect(() => {
    if (!focusDeviceId) return;
    const match = nodes.find((n) => n.id === focusDeviceId);
    if (!match) return;
    setSelectedId(focusDeviceId);
    setSelectedIds([focusDeviceId]);
    setSelectedPipeId(null);
    window.setTimeout(() => {
      void fitViewRef.current({
        nodes: [{ id: focusDeviceId }],
        padding: 0.45,
        maxZoom: 0.85,
        duration: 500,
      });
    }, 80);
    onFocusConsumed?.();
  }, [focusDeviceId, nodes, onFocusConsumed]);

  const activeTabRef = useRef(active);
  activeTabRef.current = active;

  useEffect(() => {
    return subscribeOpiNavigation((nav) => {
      if (nav.plant_id && nav.plant_id !== plantId) return;

      if (
        nav.destination === "unit_controls" ||
        nav.destination === "unit_charts"
      ) {
        const targetId =
          nav.device_id ??
          nodesRef.current.find(
            (n) => n.type === "reactor" || n.type === "membraneReactor",
          )?.id ??
          null;
        if (!targetId) return;
        setSettingsDevice(null);
        setTagDevice(null);
        setContextMenu(null);
        setSelectedId(targetId);
        setSelectedIds([targetId]);
        setSelectedPipeId(null);
        setDockedId(targetId);
        window.setTimeout(() => {
          void fitViewRef.current({
            nodes: [{ id: targetId }],
            padding: 0.45,
            maxZoom: 0.85,
            duration: 450,
          });
        }, 120);
        return;
      }

      if (nav.destination === "unit_settings" && activeTabRef.current) {
        const dev = nav.device_id
          ? (nodesRef.current.find((n) => n.id === nav.device_id)?.data
              .device ?? null)
          : (nodesRef.current[0]?.data.device ?? null);
        if (dev) {
          setContextMenu(null);
          setTagDevice(null);
          setSettingsDevice(dev);
        }
      }
    });
  }, [plantId]);

  // Keep painted-only dragHandle in sync (HMR / older in-memory nodes).
  const expectedNodeDragHandle = (n: Node<BlueprintNodeData>) =>
    n.type === "reactor" || n.type === "membraneReactor"
      ? REACTOR_DRAG_HANDLE
      : isInlineSensorDevice(n.data.device)
        ? PIPE_SENSOR_DRAG_HANDLE
        : undefined;

  const nodesNeedDragHandle = nodes.some(
    (n) => n.dragHandle !== expectedNodeDragHandle(n),
  );
  useEffect(() => {
    if (!nodesNeedDragHandle) return;
    setNodes((nds) =>
      nds.map((n) => {
        const expected = expectedNodeDragHandle(n);
        return n.dragHandle !== expected ? { ...n, dragHandle: expected } : n;
      }),
    );
  }, [nodesNeedDragHandle, setNodes]);

  useEffect(() => {
    if (!editing) {
      setSelectedPipeId(null);
      setPendingDrop(null);
      setPendingReducer(null);
      setEditReducerId(null);
      setSensorSnapPreview(null);
      setContextMenu(null);
      setSettingsDevice(null);
      setTagDevice(null);
      setPendingTagId(null);
      setPendingSettingsId(null);
    }
  }, [editing]);

  useEffect(() => {
    if (!pendingTagId) return;
    const dev = nodes.find((n) => n.id === pendingTagId)?.data.device;
    if (!dev) return;
    setTagDevice(dev);
    setPendingTagId(null);
  }, [pendingTagId, nodes]);
  useEffect(() => {
    if (!pendingSettingsId) return;
    const dev = nodes.find((n) => n.id === pendingSettingsId)?.data.device;
    if (!dev) return;
    setSettingsDevice(dev);
    setPendingSettingsId(null);
  }, [pendingSettingsId, nodes]);

  const computeSensorSnap = useCallback(
    (flowX: number, flowY: number, excludeNodeId?: string) =>
      findPipeSensorSnapTarget({
        cursorFlow: { x: flowX, y: flowY },
        edges: edgesRef.current,
        getInternalNode: getInternalNodeRef.current,
        pipeNetwork: pipeNetworkRef.current,
        layers: displayOptions.layers,
        existingNodes: nodesRef.current.map((n) => ({
          id: n.id,
          position: n.position,
          device: n.data.device,
        })),
        excludeNodeId,
      }),
    [displayOptions.layers],
  );

  const onLibraryDragOver = useCallback(
    (event: ReactDragEvent) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      const active = getActiveLibraryDragPayload();
      if (!active || active.type !== "pipe_sensor") {
        if (sensorSnapPreviewRef.current) setSensorSnapPreview(null);
        return;
      }
      const flow = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      const snap = computeSensorSnap(flow.x, flow.y);
      if (!snap) {
        if (sensorSnapPreviewRef.current) setSensorSnapPreview(null);
        return;
      }
      const prev = sensorSnapPreviewRef.current;
      if (
        prev &&
        prev.sensorKind === active.sensorKind &&
        prev.snap.edgeId === snap.edgeId &&
        Math.abs(prev.snap.snapX - snap.snapX) < 0.5 &&
        Math.abs(prev.snap.snapY - snap.snapY) < 0.5
      ) {
        return;
      }
      setSensorSnapPreview({ snap, sensorKind: active.sensorKind });
    },
    [computeSensorSnap, screenToFlowPosition],
  );

  const onLibraryDragLeave = useCallback((event: ReactDragEvent) => {
    const related = event.relatedTarget as globalThis.Node | null;
    if (related && event.currentTarget.contains(related)) return;
    if (sensorSnapPreviewRef.current) setSensorSnapPreview(null);
  }, []);

  const spliceNewSensorIntoPipe = useCallback(
    (sensorKind: PortSensorKind, snap: PipeSensorSnapTarget) => {
      if (droppingFitting.current) return;
      const targetEdge = edgesRef.current.find(
        (e) => String(e.id) === snap.edgeId,
      );
      if (!targetEdge) return;

      droppingFitting.current = true;
      const origEdgeId = String(targetEdge.id);
      const origSrc = targetEdge.source;
      const origTgt = targetEdge.target;
      const origSrcH = targetEdge.sourceHandle || "outlet";
      const origTgtH = targetEdge.targetHandle || "inlet";
      const firstSensorH = snap.alongSource ? "inlet" : "outlet";
      const secondSensorH = snap.alongSource ? "outlet" : "inlet";

      const config = defaultPipeSensorConfig(sensorKind, {
        bore: snap.bore,
        rotation: snap.rotation,
        flip: snap.flip,
        lineOd: snap.lineOd,
        lineMedia: snap.lineMedia,
      });
      const configPatch = pipeFittingConfigPatch(config);
      const name = t(fittingDisplayNameKey(config));
      const { nodeX: x, nodeY: y } = snap;
      const state = { restoredEdgeId: origEdgeId };

      void (async () => {
        try {
          const deviceId = await createMyDevice({
            type: "pipe_fitting",
            name,
            plantId,
          });
          await updateMyDeviceConfig(deviceId, configPatch);
          await upsertPlantLayout({ plantId, deviceId, x, y });

          // Replace original pipe with the two inline-spliced halves.
          await deletePlantConnection(origEdgeId);
          await Promise.all([
            createPlantConnection({
              plantId,
              sourceDeviceId: origSrc,
              targetDeviceId: deviceId,
              sourceHandle: origSrcH,
              targetHandle: firstSensorH,
            }),
            createPlantConnection({
              plantId,
              sourceDeviceId: deviceId,
              targetDeviceId: origTgt,
              sourceHandle: secondSensorH,
              targetHandle: origTgtH,
            }),
          ]);

          // Keep camera steady while selecting the newly spliced pipe sensor.
          knownIds.current?.add(deviceId);
          setSelectedId(deviceId);
          setSelectedIds([deviceId]);
          setSelectedPipeId(null);
          notifyDevicesChanged();
          setPendingTagId(deviceId);

          historyRecordRef.current({
            label: name,
            undo: async () => {
              const curId = resolveDeviceId(deviceId);
              setSelectedId((c) => (c === curId ? null : c));
              setSelectedIds((ids) => ids.filter((id) => id !== curId));
              await deleteMyDevice(curId);
              const restored = await createPlantConnection({
                plantId,
                sourceDeviceId: resolveDeviceId(origSrc),
                targetDeviceId: resolveDeviceId(origTgt),
                sourceHandle: origSrcH,
                targetHandle: origTgtH,
              });
              state.restoredEdgeId = restored.id;
              notifyDevicesChanged();
            },
            redo: async () => {
              await deletePlantConnection(state.restoredEdgeId).catch(() => {});
              const newId = await createMyDevice({
                type: "pipe_fitting",
                name,
                plantId,
              });
              idAliasRef.current.set(deviceId, newId);
              await updateMyDeviceConfig(newId, configPatch);
              await upsertPlantLayout({ plantId, deviceId: newId, x, y });
              await Promise.all([
                createPlantConnection({
                  plantId,
                  sourceDeviceId: resolveDeviceId(origSrc),
                  targetDeviceId: newId,
                  sourceHandle: origSrcH,
                  targetHandle: firstSensorH,
                }),
                createPlantConnection({
                  plantId,
                  sourceDeviceId: newId,
                  targetDeviceId: resolveDeviceId(origTgt),
                  sourceHandle: secondSensorH,
                  targetHandle: origTgtH,
                }),
              ]);
              knownIds.current?.add(newId);
              notifyDevicesChanged();
            },
          });
        } catch (err) {
          push(
            "error",
            t("piping.placeFailed"),
            err instanceof Error ? err.message : String(err),
          );
        } finally {
          droppingFitting.current = false;
        }
      })();
    },
    [plantId, push, resolveDeviceId, t],
  );

  const placePayloadAt = useCallback(
    (payload: DeviceLibraryPayload, flowX: number, flowY: number) => {
      if (payload.type === "pipe_sensor") {
        const snap = computeSensorSnap(flowX, flowY);
        if (snap) {
          spliceNewSensorIntoPipe(payload.sensorKind, snap);
          return;
        }
        if (droppingFitting.current) return;
        droppingFitting.current = true;
        const dropSpan = SENSOR_FITTING_DRAW_SIZE * REACTOR_SCALE;
        const x = flowX - dropSpan / 2;
        const y = flowY - dropSpan / 2;
        const config = defaultPipeSensorConfig(payload.sensorKind);
        const configPatch = pipeFittingConfigPatch(config);
        const name = t(fittingDisplayNameKey(config));
        void (async () => {
          try {
            const deviceId = await createMyDevice({
              type: "pipe_fitting",
              name,
              plantId,
            });
            await updateMyDeviceConfig(deviceId, configPatch);
            await upsertPlantLayout({ plantId, deviceId, x, y });
            knownIds.current?.add(deviceId);
            setSelectedId(deviceId);
            setSelectedIds([deviceId]);
            notifyDevicesChanged();
            setPendingTagId(deviceId);
            historyRecordRef.current({
              label: name,
              undo: async () => {
                const curId = resolveDeviceId(deviceId);
                setSelectedId((c) => (c === curId ? null : c));
                setSelectedIds((ids) => ids.filter((id) => id !== curId));
                await deleteMyDevice(curId);
                notifyDevicesChanged();
              },
              redo: async () => {
                const newId = await createMyDevice({
                  type: "pipe_fitting",
                  name,
                  plantId,
                });
                idAliasRef.current.set(deviceId, newId);
                await updateMyDeviceConfig(newId, configPatch);
                await upsertPlantLayout({ plantId, deviceId: newId, x, y });
                knownIds.current?.add(newId);
                notifyDevicesChanged();
              },
            });
          } catch (err) {
            push(
              "error",
              t("piping.placeFailed"),
              err instanceof Error ? err.message : String(err),
            );
          } finally {
            droppingFitting.current = false;
          }
        })();
        return;
      }

      if (payload.type === "pipe_fitting") {
        if (payload.kind === "reducer") {
          const dropSpan = fittingDrawSize({ kind: "reducer" }) * REACTOR_SCALE;
          setPendingReducer({
            x: flowX - dropSpan / 2,
            y: flowY - dropSpan / 2,
          });
          return;
        }
        if (droppingFitting.current) return;
        droppingFitting.current = true;
        const dropSpan =
          fittingDrawSize({ kind: payload.kind }) * REACTOR_SCALE;
        const x = flowX - dropSpan / 2;
        const y = flowY - dropSpan / 2;
        const config = defaultPipeFittingConfig(payload.kind, payload.bore);
        const configPatch = pipeFittingConfigPatch(config);
        const name = t(fittingDisplayNameKey(config));
        void (async () => {
          try {
            const deviceId = await createMyDevice({
              type: "pipe_fitting",
              name,
              plantId,
            });
            await updateMyDeviceConfig(deviceId, configPatch);
            await upsertPlantLayout({ plantId, deviceId, x, y });
            notifyDevicesChanged();
            setPendingTagId(deviceId);
            historyRecordRef.current({
              label: name,
              undo: async () => {
                const curId = resolveDeviceId(deviceId);
                setSelectedId((c) => (c === curId ? null : c));
                setSelectedIds((ids) => ids.filter((id) => id !== curId));
                await deleteMyDevice(curId);
                notifyDevicesChanged();
              },
              redo: async () => {
                const newId = await createMyDevice({
                  type: "pipe_fitting",
                  name,
                  plantId,
                });
                idAliasRef.current.set(deviceId, newId);
                await updateMyDeviceConfig(newId, configPatch);
                await upsertPlantLayout({ plantId, deviceId: newId, x, y });
                notifyDevicesChanged();
              },
            });
          } catch (err) {
            push(
              "error",
              t("piping.placeFailed"),
              err instanceof Error ? err.message : String(err),
            );
          } finally {
            droppingFitting.current = false;
          }
        })();
        return;
      }

      if (payload.type === "process_vessel") {
        if (droppingFitting.current) return;
        droppingFitting.current = true;
        const x = flowX - (PV_CARD_WIDTH * REACTOR_SCALE) / 2;
        const y = flowY - (PV_CARD_HEIGHT * REACTOR_SCALE) / 2;
        const pvCfg = applyPlantSettingsToProcessVessel(
          defaultProcessVesselConfig(payload.kind, payload.variant),
          activePlantSettingsRef.current,
        );
        const configPatch = toProcessVesselConfigPatch(pvCfg);
        const name = t(
          payload.kind === "clarifier"
            ? "piping.nameClarifier"
            : "piping.nameStorageTank",
        );
        void (async () => {
          try {
            const deviceId = await createMyDevice({
              type: "pipe_fitting",
              name,
              plantId,
            });
            await updateMyDeviceConfig(deviceId, configPatch);
            await upsertPlantLayout({ plantId, deviceId, x, y });
            notifyDevicesChanged();
            setPendingSettingsId(deviceId);
            historyRecordRef.current({
              label: name,
              undo: async () => {
                const curId = resolveDeviceId(deviceId);
                setSelectedId((c) => (c === curId ? null : c));
                setSelectedIds((ids) => ids.filter((id) => id !== curId));
                await deleteMyDevice(curId);
                notifyDevicesChanged();
              },
              redo: async () => {
                const newId = await createMyDevice({
                  type: "pipe_fitting",
                  name,
                  plantId,
                });
                idAliasRef.current.set(deviceId, newId);
                await updateMyDeviceConfig(newId, configPatch);
                await upsertPlantLayout({ plantId, deviceId: newId, x, y });
                notifyDevicesChanged();
              },
            });
          } catch (err) {
            push(
              "error",
              t("piping.placeFailed"),
              err instanceof Error ? err.message : String(err),
            );
          } finally {
            droppingFitting.current = false;
          }
        })();
        return;
      }

      if (payload.type === "membrane_bioreactor") {
        setPendingDrop({
          kind: "membrane_bioreactor",
          architecture: payload.architecture,
          x: flowX - DROP_NODE_W / 2,
          y: flowY - DROP_NODE_H / 2,
        });
        return;
      }

      setPendingDrop({
        kind: "bioreactor",
        vesselShape: payload.vesselShape,
        x: flowX - DROP_NODE_W / 2,
        y: flowY - DROP_NODE_H / 2,
      });
    },
    [
      computeSensorSnap,
      plantId,
      push,
      resolveDeviceId,
      spliceNewSensorIntoPipe,
      t,
    ],
  );

  const onLibraryDrop = useCallback(
    (event: ReactDragEvent) => {
      clearActiveLibraryDragPayload();
      setSensorSnapPreview(null);
      if (!editing) return;
      const raw = event.dataTransfer.getData(DEVICE_LIBRARY_MIME);
      const plain = event.dataTransfer.getData("text/plain");
      const plainArch = plain.startsWith("membrane_bioreactor:")
        ? plain.slice("membrane_bioreactor:".length)
        : "";
      const plainSensor = plain.startsWith("pipe_sensor:")
        ? plain.slice("pipe_sensor:".length)
        : "";
      const payload =
        parseLibraryPayload(raw) ??
        (isPortSensorKind(plainSensor)
          ? { type: "pipe_sensor" as const, sensorKind: plainSensor }
          : isMembraneArchitecture(plainArch)
            ? { type: "membrane_bioreactor" as const, architecture: plainArch }
            : isVesselShapeId(plain)
              ? { type: "bioreactor" as const, vesselShape: plain }
              : null);
      if (!payload) return;
      event.preventDefault();
      const flow = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      placePayloadAt(payload, flow.x, flow.y);
    },
    [editing, placePayloadAt, screenToFlowPosition],
  );

  const onQuickPlacePayload = useCallback(
    (payload: DeviceLibraryPayload) => {
      if (!editing) return;
      const flow = screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2 - 40,
      });
      placePayloadAt(payload, flow.x, flow.y);
    },
    [editing, placePayloadAt, screenToFlowPosition],
  );

  const onAddDeviceCreated = useCallback(
    async (deviceId: string, deviceType: DeviceType) => {
      const drop = pendingDropRef.current;
      const x = drop?.x ?? 80;
      const y = drop?.y ?? 60;
      if (drop) {
        try {
          await upsertPlantLayout({
            plantId,
            deviceId,
            x,
            y,
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
      setPendingDrop(null);
      notifyDevicesChanged();

      try {
        const all = await listAccessibleDevicesInPlant(plantId);
        const created = all.find((d) => d.id === deviceId);
        if (created) {
          const snapName = created.name;
          const snapConfig = { ...created.config };
          historyRecordRef.current({
            label: snapName,
            undo: async () => {
              const curId = resolveDeviceId(deviceId);
              setSelectedId((c) => (c === curId ? null : c));
              setSelectedIds((ids) => ids.filter((id) => id !== curId));
              await deleteMyDevice(curId);
              notifyDevicesChanged();
            },
            redo: async () => {
              const newId = await createMyDevice({
                type: deviceType,
                name: snapName,
                plantId,
              });
              idAliasRef.current.set(deviceId, newId);
              if (Object.keys(snapConfig).length > 0) {
                await updateMyDeviceConfig(newId, snapConfig);
              }
              await upsertPlantLayout({ plantId, deviceId: newId, x, y });
              notifyDevicesChanged();
            },
          });
        }
      } catch {
        /* ignore snapshot fetch error */
      }
    },
    [plantId, resolveDeviceId],
  );

  useEffect(() => {
    void rebuild();
    const onDevicesChanged = () => {
      void rebuild();
    };
    window.addEventListener(DEVICES_CHANGED_EVENT, onDevicesChanged);
    return () => {
      window.removeEventListener(DEVICES_CHANGED_EVENT, onDevicesChanged);
    };
  }, [rebuild]);

  const toAlignableNodes = useCallback(
    (list: Node<BlueprintNodeData>[]) =>
      list.map((n) => ({
        id: n.id,
        position: n.position,
        device: n.data.device,
      })),
    [],
  );

  const onNodeDragStart: OnNodeDrag = useCallback((_event, _node, dragged) => {
    dragOriginRef.current = new Map(
      dragged.map((n) => [n.id, { x: n.position.x, y: n.position.y }]),
    );
  }, []);

  const onNodeDrag: OnNodeDrag = useCallback(
    (_event, node, dragged) => {
      if (!editingRef.current || dragged.length !== 1) {
        if (sensorSnapPreviewRef.current) setSensorSnapPreview(null);
        return;
      }
      const dev = (node.data as BlueprintNodeData | undefined)?.device;
      if (!dev || !isInlineSensorDevice(dev)) {
        if (sensorSnapPreviewRef.current) setSensorSnapPreview(null);
        return;
      }
      const hasAnyEdge = edgesRef.current.some(
        (e) => e.source === node.id || e.target === node.id,
      );
      if (hasAnyEdge) {
        if (sensorSnapPreviewRef.current) setSensorSnapPreview(null);
        return;
      }
      const halfSpan = (SENSOR_FITTING_DRAW_SIZE * REACTOR_SCALE) / 2;
      const snap = computeSensorSnap(
        node.position.x + halfSpan,
        node.position.y + halfSpan,
        node.id,
      );
      if (!snap) {
        if (sensorSnapPreviewRef.current) setSensorSnapPreview(null);
        return;
      }
      const cfg = parsePipeFittingConfig(dev.config, dev);
      const sk = cfg.sensorKind ?? "temperature";
      const prev = sensorSnapPreviewRef.current;
      if (
        prev &&
        prev.sensorKind === sk &&
        prev.snap.edgeId === snap.edgeId &&
        Math.abs(prev.snap.snapX - snap.snapX) < 0.5 &&
        Math.abs(prev.snap.snapY - snap.snapY) < 0.5
      ) {
        return;
      }
      setSensorSnapPreview({ snap, sensorKind: sk });
    },
    [computeSensorSnap],
  );

  const onNodeDragStop: OnNodeDrag = useCallback(
    async (_event, node, dragged) => {
      const before = new Map(dragOriginRef.current);
      dragOriginRef.current.clear();
      const activeSnap = sensorSnapPreviewRef.current;
      if (activeSnap) setSensorSnapPreview(null);

      // Dragging an unconnected inline sensor node onto a pipe splices it inline!
      const singleDev =
        dragged.length === 1
          ? (node.data as BlueprintNodeData | undefined)?.device
          : undefined;
      if (
        editingRef.current &&
        activeSnap &&
        singleDev &&
        isInlineSensorDevice(singleDev) &&
        !edgesRef.current.some(
          (e) => e.source === node.id || e.target === node.id,
        )
      ) {
        const targetEdge = edgesRef.current.find(
          (e) => String(e.id) === activeSnap.snap.edgeId,
        );
        if (targetEdge) {
          const snap = activeSnap.snap;
          const origEdgeId = String(targetEdge.id);
          const origSrc = targetEdge.source;
          const origTgt = targetEdge.target;
          const origSrcH = targetEdge.sourceHandle || "outlet";
          const origTgtH = targetEdge.targetHandle || "inlet";
          const firstSensorH = snap.alongSource ? "inlet" : "outlet";
          const secondSensorH = snap.alongSource ? "outlet" : "inlet";
          const startPos = before.get(node.id) ?? { ...node.position };
          const prevFullCfg = { ...singleDev.config };
          const prevCfg = parsePipeFittingConfig(singleDev.config, singleDev);
          const prevPatch = pipeFittingConfigPatch(prevCfg);
          const nextCfg = mergeFittingPatch(prevCfg, {
            bore: snap.bore,
            rotation: snap.rotation,
            flip: snap.flip,
            lineOd: snap.lineOd,
            lineMedia: snap.lineMedia,
          });
          const nextPatch = pipeFittingConfigPatch(nextCfg);
          const nextFullCfg = { ...singleDev.config, ...nextPatch };
          const state = {
            restoredEdgeId: origEdgeId,
            halfAId: "",
            halfBId: "",
          };

          try {
            await applyPositionsDirect(
              new Map([[node.id, { x: snap.nodeX, y: snap.nodeY }]]),
            );
            await applyConfigDirect(node.id, nextFullCfg, nextPatch);
            await deletePipeDirect(origEdgeId);
            const [halfA, halfB] = await Promise.all([
              recreatePipeDirect(origSrc, node.id, origSrcH, firstSensorH),
              recreatePipeDirect(node.id, origTgt, secondSensorH, origTgtH),
            ]);
            state.halfAId = halfA;
            state.halfBId = halfB;
            historyRecordRef.current({
              label: singleDev.name,
              undo: async () => {
                await Promise.all([
                  deletePipeDirect(state.halfAId).catch(() => {}),
                  deletePipeDirect(state.halfBId).catch(() => {}),
                ]);
                await applyPositionsDirect(new Map([[node.id, startPos]]));
                await applyConfigDirect(node.id, prevFullCfg, prevPatch);
                state.restoredEdgeId = await recreatePipeDirect(
                  origSrc,
                  origTgt,
                  origSrcH,
                  origTgtH,
                );
              },
              redo: async () => {
                await deletePipeDirect(state.restoredEdgeId).catch(() => {});
                await applyPositionsDirect(
                  new Map([[node.id, { x: snap.nodeX, y: snap.nodeY }]]),
                );
                await applyConfigDirect(node.id, nextFullCfg, nextPatch);
                const [rA, rB] = await Promise.all([
                  recreatePipeDirect(origSrc, node.id, origSrcH, firstSensorH),
                  recreatePipeDirect(node.id, origTgt, secondSensorH, origTgtH),
                ]);
                state.halfAId = rA;
                state.halfBId = rB;
              },
            });
            return;
          } catch (err) {
            push(
              "error",
              t("piping.placeFailed"),
              err instanceof Error ? err.message : String(err),
            );
          }
        }
      }

      const after = new Map<string, { x: number; y: number }>();
      const alignNodes = toAlignableNodes(nodesRef.current);
      for (const n of dragged) {
        const start = before.get(n.id);
        let end = { x: n.position.x, y: n.position.y };
        if (editingRef.current && dragged.length === 1) {
          end = snapNodePositionToConnectedPorts(
            n.id,
            end,
            alignNodes,
            edgesRef.current,
            11,
          );
        }
        if (
          Math.hypot(end.x - n.position.x, end.y - n.position.y) > 0.05
        ) {
          void applyPositionsDirect(new Map([[n.id, end]]));
        }
        if (start && Math.hypot(end.x - start.x, end.y - start.y) > 0.5) {
          after.set(n.id, end);
        }
      }
      if (editingRef.current && after.size > 0) {
        const beforeMoved = new Map(
          [...after.keys()].map((id) => [id, before.get(id)!] as const),
        );
        const label =
          after.size === 1
            ? (nodesRef.current.find((n) => n.id === [...after.keys()][0])?.data
                .device.name ?? [...after.keys()][0]!)
            : t("controlPanel.moveSelection", { count: after.size });
        historyRecordRef.current({
          label,
          undo: () => applyPositionsDirect(beforeMoved),
          redo: () => applyPositionsDirect(after),
        });
      }
      for (const [deviceId, pos] of after) {
        try {
          await upsertPlantLayout({
            plantId,
            deviceId,
            x: pos.x,
            y: pos.y,
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [
      applyConfigDirect,
      applyPositionsDirect,
      deletePipeDirect,
      plantId,
      push,
      recreatePipeDirect,
      t,
      toAlignableNodes,
    ],
  );

  const onSelectionChange: OnSelectionChangeFunc = useCallback(
    ({ nodes: selectedNodes }) => {
      const ids = selectedNodes.map((n) => n.id);
      setSelectedIds(ids);
      setSelectedId(ids.length > 0 ? ids[ids.length - 1]! : null);
      if (ids.length > 0) setSelectedPipeId(null);
    },
    [],
  );
  const pipingSaves = useRef(new Map<string, number>());

  // Live plant graph with real canvas elevations, bends, tank levels & fluid viscosity.
  useEffect(() => {
    const provider = (): FlowGraph => {
      const devices = nodesRef.current.map((n) => ({
        id: n.data.device.id,
        type: n.data.device.type,
        name: n.data.device.name,
        config: n.data.device.config ?? {},
      }));
      const live = edgesRef.current.filter(
        (e) => e.source && e.target && !String(e.id).startsWith(PENDING_PIPE),
      );
      const edges = live.map((e) => ({
        id: String(e.id),
        sourceDeviceId: e.source,
        sourceHandle: e.sourceHandle || "outlet",
        targetDeviceId: e.target,
        targetHandle: e.targetHandle || "inlet",
      }));

      const edgeLengths: Record<string, number> = {};
      const edgeBends: Record<string, number> = {};
      const portPositions: Record<string, { x: number; y: number }> = {};
      const vesselStates: Record<string, VesselHydraulicState> = {};

      const getNode = getInternalNodeRef.current;

      for (const n of nodesRef.current) {
        const internal = getNode(n.id);
        if (internal) {
          const { x: ax, y: ay } = internal.internals.positionAbsolute;
          const allHandles = [
            ...(internal.internals.handleBounds?.source ?? []),
            ...(internal.internals.handleBounds?.target ?? []),
          ];
          for (const h of allHandles) {
            if (!h.id) continue;
            portPositions[`${n.id}::${h.id}`] = {
              x: ax + h.x + h.width / 2,
              y: ay + h.y + h.height / 2,
            };
          }
        }

        if (
          n.data.device.type === "bioreactor" ||
          n.data.device.type === "membrane_bioreactor" ||
          isProcessVesselDevice(n.data.device)
        ) {
          const isPv = isProcessVesselDevice(n.data.device);
          const isMembrane = n.data.device.type === "membrane_bioreactor";
          const pvCfg = isPv
            ? parseProcessVesselConfig(n.data.device.config)
            : null;
          const bioCfg =
            isMembrane || isPv
              ? null
              : parseBioreactorConfig(n.data.device.config);
          const pmrCfg = isMembrane
            ? parseMembraneReactorConfig(n.data.device.config)
            : null;
          const volumeM3 = isPv
            ? pvCfg!.volume_m3
            : isMembrane
              ? pmrCfg!.volume_m3
              : bioCfg!.volume_m3;
          const fluid = isPv
            ? pvCfg!.fluid
            : isMembrane
              ? pmrCfg!.fluid
              : bioCfg!.fluid;
          const capL = Math.max(
            1,
            Math.round(
              volumeM3 != null && volumeM3 > 0
                ? litersFromM3(volumeM3)
                : isMembrane
                  ? 3
                  : 1000,
            ),
          );
          const probed = probePlantLevelUnits(n.id);
          const fill01 =
            probed != null
              ? Math.min(1, Math.max(0, probed / VESSEL_MAX_FILL_UNITS))
              : 0.5;
          vesselStates[n.id] = {
            fill01,
            capacityL: capL,
            densityKgM3: fluid.density_kg_m3 || 998,
            viscosityCp: fluid.viscosity_cP || 1,
          };
        }
      }

      for (const e of live) {
        const route = pipeRouteBetween(
          getNode(e.source),
          e.sourceHandle,
          getNode(e.target),
          e.targetHandle,
        );
        if (route && route.length > 0) {
          edgeLengths[String(e.id)] = route.length;
          edgeBends[String(e.id)] = Math.max(0, route.points.length - 2);
        }
      }

      return {
        devices,
        edges,
        edgeLengths,
        edgeBends,
        portPositions,
        vesselStates,
      };
    };
    return registerPlantFlowGraph(plantId, provider);
  }, [plantId]);

  const setPiping = useCallback(
    (deviceId: string, piping: BioreactorPiping, opts?: { history?: boolean }) => {
      const device = nodesRef.current.find((n) => n.id === deviceId)?.data
        .device;
      if (!device) return;
      const origId = deviceId;
      const isPmr = device.type === "membrane_bioreactor";
      const beforeFull = device.config;
      const beforePatch = isPmr
        ? toMembraneReactorConfigPatch(
            parseMembraneReactorConfig(device.config),
          )
        : toBioreactorConfigPatch(parseBioreactorConfig(device.config));
      const patch = isPmr
        ? toMembraneReactorConfigPatch({
            ...parseMembraneReactorConfig(device.config),
            piping,
          })
        : toBioreactorConfigPatch({
            ...parseBioreactorConfig(device.config),
            piping,
          });
      const afterFull = { ...device.config, ...patch };
      const replaceConfig = (config: Record<string, unknown>) =>
        setNodes((nds) =>
          nds.map((n) =>
            n.id === deviceId
              ? {
                  ...n,
                  data: { ...n.data, device: { ...n.data.device, config } },
                }
              : n,
          ),
        );
      const save = (pipingSaves.current.get(deviceId) ?? 0) + 1;
      pipingSaves.current.set(deviceId, save);
      replaceConfig(afterFull);
      if (editingRef.current && opts?.history !== false) {
        historyRecordRef.current({
          label: device.name,
          undo: () => applyConfigDirect(origId, beforeFull, beforePatch),
          redo: () => applyConfigDirect(origId, afterFull, patch),
        });
      }
      updateMyDeviceConfig(deviceId, patch)
        .then(() => notifyDeviceUpdated(deviceId))
        .catch((err: unknown) => {
          if (pipingSaves.current.get(deviceId) !== save) return;
          replaceConfig(device.config);
          push(
            "error",
            t("controlPanel.pipingSaveFailed"),
            err instanceof Error ? err.message : String(err),
          );
        });
    },
    [applyConfigDirect, push, setNodes, t],
  );

  // Reactor nozzles (feed inlet, bottom outlet, lid dose inlet) point wherever their pipe
  // runs with the fewest corners. Re-checked whenever units settle or pipes change.
  useEffect(() => {
    if (nodes.some((n) => n.dragging)) return;
    const timer = window.setTimeout(() => {
      const list = nodesRef.current;
      const byId = new Map(list.map((n) => [n.id, n]));
      const boxOf = (n: Node<BlueprintNodeData>) => ({
        x: n.position.x,
        y: n.position.y,
        w: n.measured?.width ?? n.width ?? 144,
        h: n.measured?.height ?? n.height ?? 144,
      });
      for (const n of list) {
        const device = n.data.device;
        if (device.type !== "bioreactor" && device.type !== "membrane_bioreactor") continue;
        if (!canAdminDevice(device.role)) continue;
        const peers: PipePeer[] = [];
        for (const e of edgesRef.current) {
          const mine = e.source === n.id ? e.sourceHandle : e.target === n.id ? e.targetHandle : null;
          if (mine !== "inlet" && mine !== "outlet" && mine !== "dose") continue;
          const other = byId.get(e.source === n.id ? e.target : e.source);
          if (other) peers.push({ handle: mine, box: boxOf(other) });
        }
        if (!peers.length) continue;
        const next = autoReactorPiping(device.type, device.config, n.position, peers);
        if (next) setPiping(n.id, next, { history: false });
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [nodes, edges, setPiping]);
  const onNodeContextMenu = useCallback(
    (event: ReactMouseEvent, node: Node<BlueprintNodeData>) => {
      if (!editing) return;
      event.preventDefault();
      if (!selectedIdsRef.current.includes(node.id)) {
        setSelectedId(node.id);
        setSelectedIds([node.id]);
      }
      setSelectedPipeId(null);
      setContextMenu({
        device: node.data.device,
        x: event.clientX,
        y: event.clientY,
      });
    },
    [editing],
  );

  const onDeleteDevice = useCallback(
    async (device: AccessibleDevice) => {
      const ok = window.confirm(t("nav.deleteConfirm", { name: device.name }));
      if (!ok) return;
      const origId = device.id;
      const node = nodesRef.current.find((n) => n.id === origId);
      const pos = node ? { ...node.position } : { x: 80, y: 60 };
      const snapType = device.type;
      const snapName = device.name;
      const snapConfig = { ...device.config };
      const incidentPipes = edgesRef.current
        .filter(
          (e) =>
            !String(e.id).startsWith(PENDING_PIPE) &&
            (e.source === origId || e.target === origId),
        )
        .map((e) => ({
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle || "outlet",
          targetHandle: e.targetHandle || "inlet",
        }));

      // When deleting an inline pipe sensor spliced between two pipes, heal the
      // host pipe automatically so the pipeline stays connected.
      let healSpec: {
        source: string;
        target: string;
        sourceHandle: string;
        targetHandle: string;
      } | null = null;
      if (isInlineSensorDevice(device) && incidentPipes.length === 2) {
        const [p1, p2] = incidentPipes;
        if (p1 && p2) {
          const end1 =
            p1.source === origId
              ? { id: p1.target, handle: p1.targetHandle, asSource: false }
              : { id: p1.source, handle: p1.sourceHandle, asSource: true };
          const end2 =
            p2.source === origId
              ? { id: p2.target, handle: p2.targetHandle, asSource: false }
              : { id: p2.source, handle: p2.sourceHandle, asSource: true };
          if (end1.id !== end2.id) {
            if (end1.asSource && !end2.asSource) {
              healSpec = {
                source: end1.id,
                sourceHandle: end1.handle,
                target: end2.id,
                targetHandle: end2.handle,
              };
            } else if (end2.asSource && !end1.asSource) {
              healSpec = {
                source: end2.id,
                sourceHandle: end2.handle,
                target: end1.id,
                targetHandle: end1.handle,
              };
            }
          }
        }
      }
      const healState = { edgeId: "" };

      try {
        await deleteMyDevice(origId);
        if (healSpec) {
          const healed = await createPlantConnection({
            plantId,
            sourceDeviceId: healSpec.source,
            targetDeviceId: healSpec.target,
            sourceHandle: healSpec.sourceHandle,
            targetHandle: healSpec.targetHandle,
          }).catch(() => null);
          if (healed) healState.edgeId = healed.id;
        }
        setSettingsDevice(null);
        setSelectedId((current) => (current === origId ? null : current));
        setSelectedIds((ids) => ids.filter((id) => id !== origId));
        notifyDevicesChanged();

        if (editingRef.current) {
          historyRecordRef.current({
            label: snapName,
            undo: async () => {
              if (healState.edgeId) {
                await deletePlantConnection(healState.edgeId).catch(() => {});
                healState.edgeId = "";
              }
              const newId = await createMyDevice({
                type: snapType,
                name: snapName,
                plantId,
              });
              idAliasRef.current.set(origId, newId);
              if (Object.keys(snapConfig).length > 0) {
                await updateMyDeviceConfig(newId, snapConfig);
              }
              await upsertPlantLayout({
                plantId,
                deviceId: newId,
                x: pos.x,
                y: pos.y,
              });
              for (const p of incidentPipes) {
                await createPlantConnection({
                  plantId,
                  sourceDeviceId: resolveDeviceId(p.source),
                  targetDeviceId: resolveDeviceId(p.target),
                  sourceHandle: p.sourceHandle,
                  targetHandle: p.targetHandle,
                }).catch(() => {});
              }
              knownIds.current?.add(newId);
              notifyDevicesChanged();
            },
            redo: async () => {
              const curId = resolveDeviceId(origId);
              setSelectedId((current) => (current === curId ? null : current));
              setSelectedIds((ids) => ids.filter((id) => id !== curId));
              await deleteMyDevice(curId);
              if (healSpec) {
                const healed = await createPlantConnection({
                  plantId,
                  sourceDeviceId: resolveDeviceId(healSpec.source),
                  targetDeviceId: resolveDeviceId(healSpec.target),
                  sourceHandle: healSpec.sourceHandle,
                  targetHandle: healSpec.targetHandle,
                }).catch(() => null);
                if (healed) healState.edgeId = healed.id;
              }
              notifyDevicesChanged();
            },
          });
        }
      } catch (err) {
        push(
          "error",
          t("nav.couldNotDelete"),
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [plantId, push, resolveDeviceId, t],
  );

  const onLeaveDevice = useCallback(
    async (device: AccessibleDevice) => {
      const plantName =
        plantCtx?.plants.find((p) => p.id === device.plant_id)?.name ??
        device.name;
      const ok = window.confirm(t("nav.leaveConfirm", { name: plantName }));
      if (!ok) return;
      try {
        if (!device.plant_id) throw new Error(t("nav.couldNotLeave"));
        await leavePlant(device.plant_id);
        setSettingsDevice(null);
        setSelectedId((current) => (current === device.id ? null : current));
        notifyDevicesChanged();
      } catch (err) {
        push(
          "error",
          t("nav.couldNotLeave"),
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [plantCtx?.plants, push, t],
  );

  const deviceByNodeId = useCallback(
    (nodeId: string) =>
      nodesRef.current.find((n) => n.id === nodeId)?.data.device,
    [],
  );

  /**
   * Each open pipe end takes one pipe; drag either direction. The stored pipe
   * runs the way water will flow: a reactor outlet or a fitting port already
   * sending water out is the source. Two ends that both push water out (or
   * both take it in) cannot be joined — e.g. a second drain on a fork branch
   * once a drain feeds its stem.
   */
  const planPipe = useCallback(
    (
      source: string,
      target: string,
      sourceHandle: string,
      targetHandle: string,
    ) => {
      const devices = toNetworkDevices(nodesRef.current);
      const edges = toNetworkEdges(edgesRef.current);
      const check = checkPipeConnection(
        devices,
        edges,
        { deviceId: source, handleId: sourceHandle },
        { deviceId: target, handleId: targetHandle },
      );
      if (!check.ok) return null;
      const reversed = check.forward === false;
      const normalized = normalizePipeConnection(
        reversed ? target : source,
        reversed ? source : target,
        reversed ? targetHandle : sourceHandle,
        reversed ? sourceHandle : targetHandle,
        deviceByNodeId,
      );
      if (!normalized) return null;
      if (
        handleBusy(
          edgesRef.current,
          normalized.source,
          normalized.sourceHandle,
        ) ||
        handleBusy(edgesRef.current, normalized.target, normalized.targetHandle)
      ) {
        return null;
      }
      return normalized;
    },
    [deviceByNodeId],
  );

  const isValidConnection: IsValidConnection<PipeEdgeType> = useCallback(
    (connection) => {
      const { source, target, sourceHandle, targetHandle } = connection;
      if (!source || !target || source === target) return false;
      if (!sourceHandle || !targetHandle) return false;
      return planPipe(source, target, sourceHandle, targetHandle) != null;
    },
    [planPipe],
  );

  const onConnect: OnConnect = useCallback(
    ({ source, target, sourceHandle, targetHandle }) => {
      if (!source || !target || !sourceHandle || !targetHandle) return;
      if (source === target) return;
      const normalized = planPipe(source, target, sourceHandle, targetHandle);
      if (!normalized) return;
      const {
        source: src,
        target: tgt,
        sourceHandle: srcH,
        targetHandle: tgtH,
      } = normalized;
      const pendingId = `${PENDING_PIPE}${src}:${srcH}:${tgt}:${tgtH}`;
      const state = { edgeId: pendingId };
      setEdges((eds) => [...eds, toPipeEdge(pendingId, src, tgt, srcH, tgtH)]);
      createPlantConnection({
        plantId,
        sourceDeviceId: src,
        targetDeviceId: tgt,
        sourceHandle: srcH,
        targetHandle: tgtH,
      })
        .then((created) => {
          if (cancelledPipes.current.delete(pendingId)) {
            void deletePlantConnection(created.id).catch(() => {});
            return;
          }
          state.edgeId = created.id;
          // A reload during the insert may already list the new row.
          setEdges((eds) => [
            ...eds.filter((e) => e.id !== pendingId && e.id !== created.id),
            toPipeEdge(
              created.id,
              src,
              tgt,
              created.source_handle,
              created.target_handle,
              created.created_at,
            ),
          ]);
          setSelectedPipeId((current) =>
            current === pendingId ? created.id : current,
          );
          if (editingRef.current) {
            historyRecordRef.current({
              label: t("piping.section"),
              undo: async () => {
                await deletePipeDirect(state.edgeId);
              },
              redo: async () => {
                state.edgeId = await recreatePipeDirect(src, tgt, srcH, tgtH);
              },
            });
          }
        })
        .catch((err: unknown) => {
          cancelledPipes.current.delete(pendingId);
          setEdges((eds) => eds.filter((e) => e.id !== pendingId));
          push(
            "error",
            t("controlPanel.pipeConnectFailed"),
            err instanceof Error ? err.message : String(err),
          );
        });
    },
    [
      deletePipeDirect,
      planPipe,
      plantId,
      push,
      recreatePipeDirect,
      setEdges,
      t,
    ],
  );

  const removePipe = useCallback(
    (edgeId: string) => {
      const edge = edgesRef.current.find((e) => e.id === edgeId);
      if (!edge) return;
      const src = edge.source;
      const tgt = edge.target;
      const srcH = edge.sourceHandle || "outlet";
      const tgtH = edge.targetHandle || "inlet";
      const state = { edgeId };

      setSelectedPipeId((current) => (current === edgeId ? null : current));
      setEdges((eds) => eds.filter((e) => e.id !== edgeId));
      if (edgeId.startsWith(PENDING_PIPE)) {
        cancelledPipes.current.add(edgeId);
        return;
      }
      deletePlantConnection(edgeId)
        .then(() => {
          if (editingRef.current) {
            historyRecordRef.current({
              label: t("controlPanel.removePipe"),
              undo: async () => {
                state.edgeId = await recreatePipeDirect(src, tgt, srcH, tgtH);
              },
              redo: async () => {
                await deletePipeDirect(state.edgeId);
              },
            });
          }
        })
        .catch((err: unknown) => {
          // Put it back unless one of its ends has been re-piped meanwhile.
          setEdges((eds) =>
            handleBusy(eds, edge.source, edge.sourceHandle) ||
            handleBusy(eds, edge.target, edge.targetHandle)
              ? eds
              : [...eds, edge],
          );
          push(
            "error",
            t("controlPanel.pipeRemoveFailed"),
            err instanceof Error ? err.message : String(err),
          );
        });
    },
    [deletePipeDirect, push, recreatePipeDirect, setEdges, t],
  );

  useEffect(() => {
    const onPatchFitting = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          deviceId: string;
          patch: Partial<PipeFittingConfig>;
        }>
      ).detail;
      if (!detail?.deviceId || !detail.patch) return;
      const device = nodesRef.current.find((n) => n.id === detail.deviceId)
        ?.data.device;
      if (!device || !isInlineFittingDevice(device)) return;
      const origId = detail.deviceId;
      const beforeFull = device.config;
      const previous = parsePipeFittingConfig(device.config, device);
      const beforePatch = pipeFittingConfigPatch(previous);
      const nextConfig: PipeFittingConfig = mergeFittingPatch(
        previous,
        detail.patch,
      );
      const applyConfig = (
        nds: Node<BlueprintNodeData>[],
        config: Record<string, unknown>,
      ) =>
        nds.map((n) =>
          n.id === detail.deviceId
            ? {
                ...n,
                data: {
                  ...n.data,
                  device: { ...n.data.device, config },
                },
              }
            : n,
        );
      const replaceConfig = (config: Record<string, unknown>) => {
        nodesRef.current = applyConfig(nodesRef.current, config);
        setNodes((nds) => applyConfig(nds, config));
      };
      const patch = pipeFittingConfigPatch(nextConfig);
      const afterFull = { ...device.config, ...patch };
      replaceConfig(afterFull);
      if (editingRef.current) {
        historyRecordRef.current({
          label: device.name,
          undo: () => applyConfigDirect(origId, beforeFull, beforePatch),
          redo: () => applyConfigDirect(origId, afterFull, patch),
        });
      }
      updateMyDeviceConfig(detail.deviceId, patch)
        .then(() => notifyDeviceUpdated(detail.deviceId))
        .catch((err: unknown) => {
          replaceConfig(device.config);
          push(
            "error",
            t("controlPanel.pipingSaveFailed"),
            err instanceof Error ? err.message : String(err),
          );
        });
    };
    window.addEventListener("bp-patch-fitting", onPatchFitting);
    const onEditReducer = (event: Event) => {
      const detail = (event as CustomEvent<{ deviceId?: string }>).detail;
      if (detail?.deviceId) setEditReducerId(detail.deviceId);
    };
    window.addEventListener("bp-edit-reducer", onEditReducer);
    return () => {
      window.removeEventListener("bp-patch-fitting", onPatchFitting);
      window.removeEventListener("bp-edit-reducer", onEditReducer);
    };
  }, [applyConfigDirect, push, setNodes, t]);

  const onEdgeClick = useCallback(
    (_event: ReactMouseEvent, edge: PipeEdgeType) => {
      setSelectedId(null);
      setSelectedIds([]);
      setSelectedPipeId(edge.id);
    },
    [],
  );

  // Flow direction through pipes and forks, for arrows and fork chevrons.
  // Units on a hidden layer are hidden; React Flow also hides their pipes.
  const flowNodes = useMemo(() => {
    const { layers } = displayOptions;
    if (layers.water && layers.air && layers.thermal) return nodes;
    return nodes.map((node) => {
      const device = node.data.device;
      if (!isInlineFittingDevice(device)) return node;
      const layer = layerForFittingConfig(
        parsePipeFittingConfig(device.config, device),
      );
      const hidden = layer != null && !layers[layer];
      return hidden === Boolean(node.hidden) ? node : { ...node, hidden };
    });
  }, [nodes, displayOptions]);

  const pipeNetwork = useMemo(
    () => inferPipeNetwork(toNetworkDevices(nodes), toNetworkEdges(edges)),
    [nodes, edges],
  );
  const pipeNetworkRef = useRef(pipeNetwork);
  pipeNetworkRef.current = pipeNetwork;

  const reactorUtilities = useMemo(
    () =>
      buildReactorUtilityMap(toNetworkDevices(nodes), toNetworkEdges(edges)),
    [nodes, edges],
  );

  const jacketUtilityModes = useMemo(() => {
    const devices = toNetworkDevices(nodes);
    const netEdges = toNetworkEdges(edges);
    const map = new Map<string, JacketMode>();
    for (const [reactorId, mode] of reactorJacketModes) {
      const linked = [
        ...jacketUtilitiesLinkedToReactor(reactorId, devices, netEdges),
        ...fittingsLinkedToReactorHandles(
          reactorId,
          ["jacket_in", "jacket_out"],
          devices,
          netEdges,
        ),
      ];
      for (const utilId of linked) {
        const prev = map.get(utilId);
        if (!prev || prev === "idle" || mode !== "idle") {
          map.set(utilId, mode);
        }
      }
    }
    return map;
  }, [nodes, edges, reactorJacketModes]);

  const jacketUtilToReactor = useMemo(() => {
    const devices = toNetworkDevices(nodes);
    const netEdges = toNetworkEdges(edges);
    const map = new Map<string, string>();
    for (const [reactorId] of reactorJacketModes) {
      const linked = [
        ...jacketUtilitiesLinkedToReactor(reactorId, devices, netEdges),
        ...fittingsLinkedToReactorHandles(
          reactorId,
          ["jacket_in", "jacket_out"],
          devices,
          netEdges,
        ),
      ];
      for (const utilId of linked) {
        if (!map.has(utilId)) map.set(utilId, reactorId);
      }
    }
    return map;
  }, [nodes, edges, reactorJacketModes]);

  const thermalLoopLayout = useMemo(
    () =>
      buildThermalLoopLayout(toNetworkDevices(nodes), toNetworkEdges(edges)),
    [nodes, edges],
  );

  const thermalLoopFields = useThermalLoopFields(reactorJacketDrives);

  const doseUtilityModes = useMemo(() => {
    const devices = toNetworkDevices(nodes);
    const netEdges = toNetworkEdges(edges);
    const map = new Map<string, DoseMode>();
    for (const [reactorId, mode] of reactorDoseModes) {
      const linked = [
        ...doseUtilitiesLinkedToReactor(reactorId, devices, netEdges),
        ...fittingsLinkedToReactorHandles(
          reactorId,
          ["dose"],
          devices,
          netEdges,
        ),
      ];
      for (const utilId of linked) {
        const prev = map.get(utilId);
        if (!prev || prev === "idle" || mode !== "idle") {
          map.set(utilId, mode);
        }
      }
    }
    return map;
  }, [nodes, edges, reactorDoseModes]);

  const airCompressorModes = useMemo(() => {
    const devices = toNetworkDevices(nodes);
    const netEdges = toNetworkEdges(edges);
    const map = new Map<string, boolean>();
    for (const [reactorId, active] of reactorAirModes) {
      if (!active) continue;
      const linked = [
        ...airCompressorsLinkedToReactor(reactorId, devices, netEdges),
        ...fittingsLinkedToReactorHandles(
          reactorId,
          ["air"],
          devices,
          netEdges,
        ),
      ];
      for (const utilId of linked) {
        map.set(utilId, true);
      }
    }
    return map;
  }, [nodes, edges, reactorAirModes]);

  // Magnetic port-to-port snap while dragging so `snapToGrid` never leaves a 6px S-jog.
  // Skip while multi-dragging so peers stay locked to the same delta.
  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      const movingCount = changes.filter(
        (c) => c.type === "position" && c.position,
      ).length;
      if (!editing || edgesRef.current.length === 0 || movingCount > 1) {
        onNodesChange(changes);
        return;
      }
      const alignNodes = toAlignableNodes(nodesRef.current);
      const nextChanges = changes.map((change) => {
        // Align on the release frame too. Grid snap runs first, and leaving
        // that position in place drops a connected port a few px off the pipe.
        if (change.type === "position" && change.position) {
          return {
            ...change,
            position: snapNodePositionToConnectedPorts(
              change.id,
              change.position,
              alignNodes,
              edgesRef.current,
              11,
            ),
          };
        }
        return change;
      });
      onNodesChange(nextChanges);
    },
    [editing, onNodesChange, toAlignableNodes],
  );

  const applyAlignmentMoves = useCallback(
    (moves: Map<string, { x: number; y: number }>) => {
      if (moves.size === 0) {
        push("info", t("controlPanel.alreadyAligned"));
        return;
      }
      const beforeMap = new Map<string, { x: number; y: number }>();
      const afterMap = new Map<string, { x: number; y: number }>();
      for (const [id, nextPos] of moves) {
        const cur = nodesRef.current.find((n) => n.id === id);
        if (cur) {
          beforeMap.set(id, { ...cur.position });
          afterMap.set(id, { ...nextPos });
        }
      }
      const apply = (nds: Node<BlueprintNodeData>[]) =>
        nds.map((n) => {
          const nextPos = moves.get(n.id);
          return nextPos ? { ...n, position: nextPos } : n;
        });
      nodesRef.current = apply(nodesRef.current);
      setNodes((nds) => apply(nds));
      for (const [deviceId, pos] of moves) {
        void upsertPlantLayout({
          plantId,
          deviceId,
          x: pos.x,
          y: pos.y,
        }).catch((err: unknown) => {
          setError(err instanceof Error ? err.message : String(err));
        });
      }
      if (editingRef.current && beforeMap.size > 0) {
        historyRecordRef.current({
          label: t("controlPanel.alignShort"),
          undo: () => applyPositionsDirect(beforeMap),
          redo: () => applyPositionsDirect(afterMap),
        });
      }
      push(
        "success",
        t("controlPanel.alignedTitle"),
        t("controlPanel.alignedDetail", { count: moves.size }),
      );
    },
    [applyPositionsDirect, plantId, push, setNodes, t],
  );

  const alignNode = useCallback(
    (deviceId: string) => {
      const moves = alignNodeToUpstream(
        deviceId,
        toAlignableNodes(nodesRef.current),
        edgesRef.current,
        pipeNetworkRef.current,
      );
      applyAlignmentMoves(moves);
    },
    [applyAlignmentMoves, toAlignableNodes],
  );

  const alignPipe = useCallback(
    (edgeId: string) => {
      const moves = alignPipeDownstreamNode(
        edgeId,
        toAlignableNodes(nodesRef.current),
        edgesRef.current,
        pipeNetworkRef.current,
      );
      applyAlignmentMoves(moves);
    },
    [applyAlignmentMoves, toAlignableNodes],
  );

  const alignSelection = useCallback(
    (ids: string[]) => {
      const moves = alignSelectionToUpstream(
        ids,
        toAlignableNodes(nodesRef.current),
        edgesRef.current,
        pipeNetworkRef.current,
      );
      applyAlignmentMoves(moves);
    },
    [applyAlignmentMoves, toAlignableNodes],
  );

  const onToolbarAlign = useCallback(() => {
    if (selectedIdsRef.current.length > 1) {
      alignSelection(selectedIdsRef.current);
      return;
    }
    if (selectedId) {
      alignNode(selectedId);
      return;
    }
    if (selectedPipeId) {
      alignPipe(selectedPipeId);
      return;
    }
    const moves = alignAllPipelines(
      toAlignableNodes(nodesRef.current),
      edgesRef.current,
      pipeNetworkRef.current,
    );
    applyAlignmentMoves(moves);
  }, [
    alignNode,
    alignPipe,
    alignSelection,
    applyAlignmentMoves,
    selectedId,
    selectedPipeId,
    toAlignableNodes,
  ]);

  const openAssignTag = useCallback((deviceId: string) => {
    const dev = nodesRef.current.find((n) => n.id === deviceId)?.data.device;
    if (dev) setTagDevice(dev);
  }, []);

  const saveDeviceTag = useCallback(
    (deviceId: string, tag: PlantDeviceTag | null) => {
      const device = nodesRef.current.find((n) => n.id === deviceId)?.data
        .device;
      if (!device) return;
      const origId = deviceId;
      const beforeFull = device.config;
      const beforePatch = toPlantTagPatch(parsePlantTag(device.config));
      const patch = toPlantTagPatch(tag);
      const nextConfig: Record<string, unknown> = {
        ...device.config,
        ...patch,
      };
      const applyConfig = (
        nds: Node<BlueprintNodeData>[],
        cfg: Record<string, unknown>,
      ) =>
        nds.map((n) =>
          n.id === deviceId
            ? {
                ...n,
                data: { ...n.data, device: { ...n.data.device, config: cfg } },
              }
            : n,
        );
      nodesRef.current = applyConfig(nodesRef.current, nextConfig);
      setNodes((nds) => applyConfig(nds, nextConfig));
      setSettingsDevice((cur) =>
        cur?.id === deviceId ? { ...cur, config: nextConfig } : cur,
      );
      if (tag && !displayOptions.showTags) {
        onDisplayOptionsChange({ ...displayOptions, showTags: true });
      }
      if (editingRef.current) {
        historyRecordRef.current({
          label: tag ? tag.full : t("tagging.clearTag"),
          undo: async () => {
            await applyConfigDirect(origId, beforeFull, beforePatch);
            notifyDevicesChanged();
          },
          redo: async () => {
            await applyConfigDirect(origId, nextConfig, patch);
            notifyDevicesChanged();
          },
        });
      }
      updateMyDeviceConfig(deviceId, patch)
        .then(() => {
          notifyDeviceUpdated(deviceId);
          notifyDevicesChanged();
        })
        .catch((err: unknown) => {
          nodesRef.current = applyConfig(nodesRef.current, device.config);
          setNodes((nds) => applyConfig(nds, device.config));
          push(
            "error",
            t("deviceSettings.couldNotSave"),
            err instanceof Error ? err.message : String(err),
          );
        });
    },
    [
      applyConfigDirect,
      displayOptions,
      onDisplayOptionsChange,
      push,
      setNodes,
      t,
    ],
  );

  // Keyboard shortcuts: Ctrl+Z / Cmd+Z (Undo), Ctrl+Y / Cmd+Shift+Z (Redo),
  // Ctrl+B / Cmd+B (Aspen Plus Align Blocks), Delete (remove pipe), Escape.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select, [contenteditable]")
      ) {
        return;
      }
      if (editing && (event.ctrlKey || event.metaKey)) {
        const key = event.key.toLowerCase();
        if (key === "z" && !event.shiftKey) {
          event.preventDefault();
          void history.undo();
          return;
        }
        if (
          (key === "z" && event.shiftKey) ||
          (key === "y" && !event.shiftKey)
        ) {
          event.preventDefault();
          void history.redo();
          return;
        }
        if (key === "b" && !event.shiftKey) {
          if (edgesRef.current.length > 0) {
            event.preventDefault();
            onToolbarAlign();
          }
          return;
        }
      }
      if (
        event.key === "Escape" &&
        (selectedId || selectedIds.length > 0 || selectedPipeId)
      ) {
        setSelectedId(null);
        setSelectedIds([]);
        setSelectedPipeId(null);
      } else if (
        selectedPipeId &&
        (event.key === "Delete" || event.key === "Backspace")
      ) {
        event.preventDefault();
        removePipe(selectedPipeId);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [
    editing,
    history,
    onToolbarAlign,
    removePipe,
    selectedId,
    selectedIds.length,
    selectedPipeId,
  ]);

  const context = useMemo<BlueprintContextValue>(
    () => ({
      user,
      editing,
      selectedId,
      selectedIds,
      dockedId,
      controlsDock,
      chartsDock,
      displayOptions,
      setPiping,
      selectedPipeId,
      removePipe,
      alignNode,
      alignPipe,
      openAssignTag,
      pipeNetwork,
      reactorUtilities,
      reactorJacketModes,
      reportJacketMode,
      reportJacketThermal,
      jacketUtilityModes,
      thermalLoopLayout,
      thermalLoopFields,
      jacketUtilToReactor,
      reactorDoseModes,
      reportDoseMode,
      doseUtilityModes,
      reactorAirModes,
      reportAirMode,
      airCompressorModes,
      sensorDropEdgeId: sensorSnapPreview?.snap.edgeId ?? null,
      alarmRules,
      push,
    }),
    [
      user,
      editing,
      selectedId,
      selectedIds,
      dockedId,
      controlsDock,
      chartsDock,
      displayOptions,
      setPiping,
      selectedPipeId,
      removePipe,
      alignNode,
      alignPipe,
      openAssignTag,
      pipeNetwork,
      reactorUtilities,
      reactorJacketModes,
      reportJacketMode,
      reportJacketThermal,
      jacketUtilityModes,
      thermalLoopLayout,
      thermalLoopFields,
      jacketUtilToReactor,
      reactorDoseModes,
      reportDoseMode,
      doseUtilityModes,
      reactorAirModes,
      reportAirMode,
      airCompressorModes,
      sensorSnapPreview?.snap.edgeId,
      alarmRules,
      push,
    ],
  );

  const deviceById = (id: string | null) =>
    nodes.find((n) => n.id === id)?.data.device ?? null;
  const selectedDevice = deviceById(selectedId);
  const selectedHasPipe = Boolean(
    selectedId &&
    edges.some((e) => e.source === selectedId || e.target === selectedId),
  );
  const selectionHasInboundPipe = useMemo(() => {
    if (selectedIds.length < 2) return false;
    const selected = new Set(selectedIds);
    return edges.some((e) => {
      const aIn = selected.has(e.source);
      const bIn = selected.has(e.target);
      return aIn !== bIn;
    });
  }, [edges, selectedIds]);
  const canAlign =
    selectedIds.length > 1
      ? selectionHasInboundPipe
      : selectedId
        ? selectedHasPipe
        : selectedPipeId
          ? true
          : edges.length > 0;
  const alignMode: "node" | "pipe" | "all" | "selection" =
    selectedIds.length > 1
      ? "selection"
      : selectedId
        ? "node"
        : selectedPipeId
          ? "pipe"
          : "all";
  const canTagSelected = Boolean(
    selectedDevice && canAdminDevice(selectedDevice.role),
  );

  // Edit mode is layout-only; keep docks closed. While open, switching units
  // only swaps content — open state follows the selection, not a per-unit flag.
  const controlsOpen =
    !editing &&
    Boolean(
      selectedDevice &&
      (selectedDevice.type === "bioreactor" ||
        selectedDevice.type === "membrane_bioreactor" ||
        isProcessVesselDevice(selectedDevice)),
    );
  const chartsOpen =
    !editing && Boolean(selectedDevice && deviceHasCharts(selectedDevice));

  if (loading && nodes.length === 0) {
    return (
      <div className="cp-empty">
        <p>{t("common.loading")}</p>
      </div>
    );
  }

  return (
    <BlueprintContext.Provider value={context}>
      <div className="cp-line">
        {error && <p className="cp-line__error">{error}</p>}
        <div
          data-tour="blueprint-workspace"
          className={[
            "cp-line__canvas",
            editing ? "is-editing" : "",
            ...hiddenLayerClasses(displayOptions.layers),
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <ReactFlow
            nodes={flowNodes}
            edges={edges}
            onNodesChange={handleNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStart={onNodeDragStart}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            onSelectionChange={onSelectionChange}
            onNodeClick={(_event, node) => {
              setSelectedPipeId(null);
              setContextMenu(null);
              // Edit mode: React Flow selection + onSelectionChange own the set.
              if (!editing) {
                setSelectedId(node.id);
                setSelectedIds([node.id]);
              }
            }}
            onNodeContextMenu={editing ? onNodeContextMenu : undefined}
            onEdgeClick={editing ? onEdgeClick : undefined}
            onPaneClick={() => {
              setSelectedId(null);
              setSelectedIds([]);
              setSelectedPipeId(null);
              setContextMenu(null);
            }}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            connectionMode={ConnectionMode.Loose}
            connectOnClick={editing}
            onDragOver={editing ? onLibraryDragOver : undefined}
            onDragLeave={editing ? onLibraryDragLeave : undefined}
            onDrop={editing ? onLibraryDrop : undefined}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            connectionLineComponent={PipeConnectionLine}
            connectionRadius={36}
            nodesDraggable={editing}
            nodesConnectable={editing}
            edgesFocusable={false}
            elementsSelectable={editing}
            selectionOnDrag={editing}
            selectionKeyCode={editing ? "Shift" : null}
            selectionMode={SelectionMode.Partial}
            multiSelectionKeyCode={editing ? "Shift" : null}
            deleteKeyCode={null}
            snapToGrid={snapToGrid}
            snapGrid={[CANVAS_GRID_GAP, CANVAS_GRID_GAP]}
            fitView
            fitViewOptions={{ padding: 0.22, maxZoom: 0.85 }}
            minZoom={0.1}
            proOptions={{ hideAttribution: true }}
          >
            <Background
              gap={CANVAS_GRID_GAP}
              size={editing && snapToGrid ? 1.25 : 1}
              color={
                editing && snapToGrid
                  ? "color-mix(in srgb, var(--bv-border) 85%, var(--bv-accent))"
                  : "var(--bv-border)"
              }
            />
            <PlantFlowOverlay />
            {editing && sensorSnapPreview ? (
              <ViewportPortal>
                <PipeSensorSnapGhost
                  snap={sensorSnapPreview.snap}
                  sensorKind={sensorSnapPreview.sensorKind}
                />
              </ViewportPortal>
            ) : null}
          </ReactFlow>

          {editing ? (
            <CanvasToolbar
              canUndo={history.canUndo}
              canRedo={history.canRedo}
              undoLabel={history.undoLabel}
              redoLabel={history.redoLabel}
              historyBusy={history.busy}
              onUndo={() => {
                void history.undo();
              }}
              onRedo={() => {
                void history.redo();
              }}
              snapToGrid={snapToGrid}
              onSnapToGridChange={onSnapToGridChange}
              canAlign={canAlign}
              alignMode={alignMode}
              onAlign={onToolbarAlign}
              canTagSelected={canTagSelected}
              onAssignTagSelected={() => {
                if (selectedId) openAssignTag(selectedId);
              }}
              displayOptions={displayOptions}
              onDisplayOptionsChange={onDisplayOptionsChange}
            />
          ) : null}

          {nodes.length === 0 ? (
            <div className="bp-empty">
              <p className="cp-empty__eyebrow">
                {t("controlPanel.lineEmptyEyebrow")}
              </p>
              <h2 className="cp-empty__title">
                {t("controlPanel.lineEmptyTitle")}
              </h2>
              <p className="cp-empty__body">
                {t("controlPanel.lineEmptyBody")}
              </p>
            </div>
          ) : null}

          <DeviceLibrary
            open={editing}
            onPlacePayload={onQuickPlacePayload}
            onDragEndPayload={() => setSensorSnapPreview(null)}
          />

          <AddDevicePanel
            open={Boolean(pendingDrop)}
            plantId={plantId}
            plantDevices={plantDevices}
            defaultType={
              pendingDrop?.kind === "membrane_bioreactor"
                ? "membrane_bioreactor"
                : "bioreactor"
            }
            initialVesselShape={
              pendingDrop?.kind === "bioreactor"
                ? pendingDrop.vesselShape
                : undefined
            }
            initialMembraneArchitecture={
              pendingDrop?.kind === "membrane_bioreactor"
                ? pendingDrop.architecture
                : undefined
            }
            onClose={() => setPendingDrop(null)}
            onCreated={onAddDeviceCreated}
          />

          <AssignTagModal
            device={tagDevice}
            plantDevices={plantDevices}
            open={Boolean(tagDevice)}
            onClose={() => setTagDevice(null)}
            onSave={saveDeviceTag}
          />

          {(() => {
            const editDevice = editReducerId
              ? (nodes.find((n) => n.id === editReducerId)?.data.device ?? null)
              : null;
            const editCfg = editDevice
              ? parsePipeFittingConfig(editDevice.config, editDevice)
              : null;
            const open = Boolean(pendingReducer || (editDevice && editCfg));
            const handleSave = (spec: ReducerSpecValue) => {
              if (editDevice) {
                window.dispatchEvent(
                  new CustomEvent("bp-patch-fitting", {
                    detail: { deviceId: editDevice.id, patch: spec },
                  }),
                );
                setEditReducerId(null);
                return;
              }
              if (!pendingReducer || droppingFitting.current) return;
              const { x, y } = pendingReducer;
              setPendingReducer(null);
              droppingFitting.current = true;
              const config: PipeFittingConfig = {
                ...defaultPipeFittingConfig("reducer", "wide"),
                ...spec,
              };
              const configPatch = pipeFittingConfigPatch(config);
              const name = t(fittingDisplayNameKey(config));
              void (async () => {
                try {
                  const deviceId = await createMyDevice({
                    type: "pipe_fitting",
                    name,
                    plantId,
                  });
                  await updateMyDeviceConfig(deviceId, configPatch);
                  await upsertPlantLayout({ plantId, deviceId, x, y });
                  notifyDevicesChanged();
                  setPendingTagId(deviceId);
                  historyRecordRef.current({
                    label: name,
                    undo: async () => {
                      const curId = resolveDeviceId(deviceId);
                      setSelectedId((c) => (c === curId ? null : c));
                      setSelectedIds((ids) => ids.filter((id) => id !== curId));
                      await deleteMyDevice(curId);
                      notifyDevicesChanged();
                    },
                    redo: async () => {
                      const newId = await createMyDevice({
                        type: "pipe_fitting",
                        name,
                        plantId,
                      });
                      idAliasRef.current.set(deviceId, newId);
                      await updateMyDeviceConfig(newId, configPatch);
                      await upsertPlantLayout({
                        plantId,
                        deviceId: newId,
                        x,
                        y,
                      });
                      notifyDevicesChanged();
                    },
                  });
                } catch (err) {
                  push(
                    "error",
                    t("piping.placeFailed"),
                    err instanceof Error ? err.message : String(err),
                  );
                } finally {
                  droppingFitting.current = false;
                }
              })();
            };
            return (
              <ReducerSpecModal
                open={open}
                mode={editDevice ? "edit" : "create"}
                initialSpec={
                  editCfg
                    ? {
                        standard: editCfg.standard,
                        largeSize: editCfg.largeSize,
                        smallSize: editCfg.smallSize,
                        reducerType: editCfg.reducerType,
                      }
                    : defaultReducerSpecForPlant(activePlantSettings)
                }
                onClose={() => {
                  setPendingReducer(null);
                  setEditReducerId(null);
                }}
                onSave={handleSave}
              />
            );
          })()}

          <DeviceSettingsPanel
            device={settingsDevice}
            open={Boolean(settingsDevice)}
            plantDevices={plantDevices}
            onClose={() => setSettingsDevice(null)}
            onRenamed={async () => {
              if (!settingsDevice) return;
              const devices = await listAccessibleDevicesInPlant(plantId);
              const updated = devices.find((d) => d.id === settingsDevice.id);
              if (updated) {
                const applyUpdated = (nds: Node<BlueprintNodeData>[]) =>
                  nds.map((n) =>
                    n.id === updated.id
                      ? { ...n, data: { ...n.data, device: updated } }
                      : n,
                  );
                nodesRef.current = applyUpdated(nodesRef.current);
                setNodes(applyUpdated);
                // The panel closes itself right after saving, before this
                // reload returns. Refresh it only while it is still open;
                // setting it unconditionally opened the closed panel again.
                setSettingsDevice((cur) =>
                  cur?.id === updated.id ? updated : cur,
                );
              }
              notifyDevicesChanged();
            }}
            onRequestDelete={(device) => {
              void onDeleteDevice(device);
            }}
          />

          <div
            className={`bp-dock bp-dock--controls ${controlsOpen ? "is-open" : ""}`}
            aria-label={t("controlPanel.unitControls")}
            aria-hidden={!controlsOpen}
          >
            <div className="bp-dock__body" ref={setControlsDock} />
          </div>

          <div
            className={`bp-dock bp-dock--charts ${chartsOpen ? "is-open" : ""}`}
            aria-label={t("controlPanel.unitCharts")}
            aria-hidden={!chartsOpen}
          >
            <div className="bp-dock__body" ref={setChartsDock} />
          </div>
        </div>
      </div>
      {contextMenu
        ? createPortal(
            <DeviceContextMenu
              device={contextMenu.device}
              x={contextMenu.x}
              y={contextMenu.y}
              onClose={() => setContextMenu(null)}
              onSettings={(device) => setSettingsDevice(device)}
              onAssignTag={(device) => setTagDevice(device)}
              onAlignUpstream={
                edges.some(
                  (e) =>
                    e.source === contextMenu.device.id ||
                    e.target === contextMenu.device.id,
                )
                  ? (device) => alignNode(device.id)
                  : undefined
              }
              onDelete={onDeleteDevice}
              onLeave={onLeaveDevice}
            />,
            document.body,
          )
        : null}
      {createPortal(
        <ToastStack toasts={toasts} onDismiss={dismiss} />,
        document.body,
      )}
    </BlueprintContext.Provider>
  );
}

type BlueprintViewProps = {
  plantId: string | null;
  user: AppUser;
  active?: boolean;
  /** Moving, wiring and adding units is edit-mode only; operating is always allowed. */
  editing: boolean;
  focusDeviceId?: string | null;
  onFocusConsumed?: () => void;
  onOpenCreatePlant?: () => void;
};

export default function BlueprintView({
  plantId,
  user,
  active = true,
  editing,
  focusDeviceId,
  onFocusConsumed,
  onOpenCreatePlant,
}: BlueprintViewProps) {
  const { t } = useTranslation();
  if (!plantId) {
    return (
      <div className="cp-empty">
        <p>{t("controlPanel.noPlant")}</p>
        {onOpenCreatePlant ? (
          <button
            type="button"
            className="cp-btn cp-btn--primary"
            onClick={onOpenCreatePlant}
          >
            <AddOutline color="currentColor" height="16px" width="16px" />
            <span>{t("controlPanel.addPlant")}</span>
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <ReactFlowProvider>
      <BlueprintInner
        plantId={plantId}
        user={user}
        active={active}
        editing={editing}
        focusDeviceId={focusDeviceId}
        onFocusConsumed={onFocusConsumed}
      />
    </ReactFlowProvider>
  );
}
