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
import {
  Background,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  ViewportPortal,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type IsValidConnection,
  type Node,
  type NodeProps,
  type OnConnect,
  type OnNodeDrag,
  type OnSelectionChangeFunc,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import AddDevicePanel from "../../../components/AddDevicePanel";
import AssignTagModal from "../../../components/AssignTagModal";
import DeviceContextMenu from "../../../components/DeviceContextMenu";
import DeviceSettingsPanel from "../../../components/DeviceSettingsPanel";
import SharePanel from "../../../components/SharePanel";
import { ToastStack, useToasts } from "../../../components/Toast";
import type {
  DoseMode,
  JacketMode,
} from "../../../components/Canvas/BioreactorCard";
import { hasBioreactorCharts } from "../../../components/bioreactor/BioreactorCharts";
import { hasMembraneReactorCharts } from "../../../components/membrane-bioreactor/MembraneReactorCharts";
import {
  isMembraneArchitecture,
  parseMembraneReactorConfig,
  toMembraneReactorConfigPatch,
  type MembraneArchitecture,
} from "../../../lib/membraneReactorConfig";
import {
  canAdminDevice,
  createMyDevice,
  deleteMyDevice,
  listAccessibleDevicesInPlant,
  renameMyDevice,
  updateMyDeviceConfig,
  type AccessibleDevice,
  type DeviceType,
} from "../../../lib/devices";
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
import { VESSEL_MAX_FILL_UNITS } from "../../../components/pressure-vessel/constants";
import { notifyDeviceUpdated } from "../../../lib/deviceEvents";
import {
  DEVICES_CHANGED_EVENT,
  notifyDevicesChanged,
} from "../../../lib/onboarding";
import { useOptionalPlantContext } from "../../../lib/PlantContext";
import { leavePlant } from "../../../lib/sharing";
import {
  createPlantConnection,
  deletePlantConnection,
  listPlantConnections,
  listPlantLayouts,
  upsertPlantLayout,
} from "../../../lib/plantGraph";
import {
  defaultPipeFittingConfig,
  fittingDisplayNameKey,
  fittingDrawSize,
  isInlineFittingDevice,
  isPipeFittingKind,
  isSourceOnlyKind,
  parsePipeFittingConfig,
  pipeFittingConfigPatch,
  type PipeBore,
  type PipeFittingConfig,
  type PipeFittingTileKind,
} from "../../../lib/pipeFittings";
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
import {
  airCompressorsLinkedToReactor,
  buildReactorUtilityMap,
  doseUtilitiesLinkedToReactor,
  jacketUtilitiesLinkedToReactor,
} from "../../../lib/reactorUtilitySupply";
import { buildThermalLoopLayout } from "../../../lib/thermalLoopTopology";
import { useThermalLoopFields } from "./useThermalLoopFields";
import type { ThermalLoopDrive } from "../../../lib/thermalLoopColor";
import {
  parsePlantTag,
  toPlantTagPatch,
  type PlantDeviceTag,
} from "../../../lib/plantTags";
import {
  probePlantLevelUnits,
  registerPlantFlowGraph,
} from "../../../lib/plantTransferJobs";
import type { FlowGraph, VesselHydraulicState } from "../../../lib/plantFlow";
import type { AppUser } from "../../../lib/user";
import DeviceTypeGlyph from "../DeviceTypeGlyph";
import {
  BlueprintContext,
  useBlueprint,
  type BlueprintContextValue,
  type CanvasDisplayOptions,
} from "./BlueprintContext";
import CanvasToolbar, { CANVAS_GRID_GAP, ViewCanvasToolbar } from "./CanvasToolbar";
import {
  ALL_LAYERS_VISIBLE,
  hiddenLayerClasses,
  layerForFittingKind,
} from "./canvasLayers";
import DeviceLibrary, {
  DEVICE_LIBRARY_MIME,
  type DeviceLibraryPayload,
} from "./DeviceLibrary";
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
  type PipeFittingNodeData,
} from "./PipeFittingNode";
import PipeSprinkle from "./PipeSprinkle";
import MembraneReactorNode from "./MembraneReactorNode";
import ReducerSpecModal, { type ReducerSpecValue } from "./ReducerSpecModal";
import ReactorNode, {
  REACTOR_DRAG_HANDLE,
  REACTOR_SCALE,
  type ReactorNodeData,
} from "./ReactorNode";
import { useEditHistory } from "./useEditHistory";
import { usePlantFlowVisual } from "./usePlantFlowVisual";
import ControlSignalLayer from "./ControlSignalLayer";
import PlcNode from "./PlcNode";
import {
  isPlcDevice,
  isPlcLibraryPlatform,
  newPlcConfig,
} from "../../../lib/plcControl";
import {
  defaultControllerConfig,
  parseControllerConfig,
  type ControllerPlatform,
} from "../../../lib/edgeController";
import "./Blueprint.css";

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
const DROP_NODE_W = LEGACY_OUTER_WIDTH_PX * REACTOR_SCALE;
const DROP_NODE_H = LEGACY_OUTER_HEIGHT_PX * REACTOR_SCALE + 28;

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
      parsed.type === "pipe_fitting" &&
      isPipeFittingKind(parsed.kind) &&
      (parsed.bore === "wide" || parsed.bore === "thin")
    ) {
      return { type: "pipe_fitting", kind: parsed.kind, bore: parsed.bore };
    }
    if (parsed.type === "plc" && isPlcLibraryPlatform(parsed.platform)) {
      return { type: "plc", platform: parsed.platform };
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
  handleId: string | null | undefined
): boolean {
  if (!handleId) return true;
  return edges.some(
    (e) =>
      (e.source === nodeId && e.sourceHandle === handleId) ||
      (e.target === nodeId && e.targetHandle === handleId)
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
  getDevice: (id: string) => AccessibleDevice | undefined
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
    if (sh !== "outlet" && sh !== "permeate" && sh !== "jacket_out") return null;
  }
  if (tDev.type === "bioreactor" || tDev.type === "membrane_bioreactor") {
    if (
      th !== "inlet" &&
      th !== "jacket_in" &&
      th !== "air" &&
      th !== "dose"
    ) {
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
      parseMembraneReactorConfig(device.config).equipment
    );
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
  fitting: PipeFittingNode,
  plc: PlcNode,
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
  createdAt: string = new Date().toISOString()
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
  position: { x: number; y: number }
): Node<BlueprintNodeData> {
  const type = isPlcDevice(device)
    ? "plc"
    : isInlineFittingDevice(device)
      ? "fitting"
      : device.type === "bioreactor"
        ? "reactor"
        : device.type === "membrane_bioreactor"
          ? "membraneReactor"
          : "device";
  return {
    id: device.id,
    type,
    position,
    deletable: false,
    // Reactors: painted parts only (chamber / jacket / sensors / pipes).
    ...(type === "reactor" || type === "membraneReactor"
      ? { dragHandle: REACTOR_DRAG_HANDLE }
      : {}),
    data: { device },
  };
}

/** Docks keep their content while sliding out; matches --bv-chrome-ms / --cp-view-ms. */
const DOCK_CLOSE_MS = 600;

type BlueprintInnerProps = {
  plantId: string;
  user: AppUser;
  editing: boolean;
  focusDeviceId?: string | null;
  onFocusConsumed?: () => void;
};

function BlueprintInner({
  plantId,
  user,
  editing,
  focusDeviceId,
  onFocusConsumed,
}: BlueprintInnerProps) {
  const { t } = useTranslation();
  const plantCtx = useOptionalPlantContext();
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
      err instanceof Error ? err.message : String(err)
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
  const [displayOptions, setDisplayOptions] = useState<CanvasDisplayOptions>(() => {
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
            control: layers.control !== false,
          },
        };
      }
    } catch {
      /* ignore */
    }
    return { showTags: true, layers: { ...ALL_LAYERS_VISIBLE } };
  });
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
          upsertPlantLayout({ plantId, deviceId, x: pos.x, y: pos.y })
        )
      );
    },
    [plantId, resolveDeviceId, setNodes]
  );

  const applyConfigDirect = useCallback(
    async (
      rawId: string,
      fullConfig: Record<string, unknown>,
      dbPatch: Record<string, unknown>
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
            : n
        );
      nodesRef.current = apply(nodesRef.current);
      setNodes((nds) => apply(nds));
      await updateMyDeviceConfig(id, dbPatch);
      notifyDeviceUpdated(id);
    },
    [resolveDeviceId, setNodes]
  );

  const setPlcPlatform = useCallback(
    (deviceId: string, platform: ControllerPlatform) => {
      const device = nodesRef.current.find((n) => n.id === deviceId)?.data
        .device;
      if (!device) return;
      const before = device.config ?? {};
      const current = parseControllerConfig(before);
      if (current.platform === platform) return;
      const beforePatch = { controller: current };
      // Platform defaults (modules, protocol); keep the unit's own settings.
      const patch = {
        controller: { ...current, ...defaultControllerConfig(platform) },
      };
      const after = { ...before, ...patch };
      historyRecordRef.current({
        label: device.name,
        undo: () => applyConfigDirect(deviceId, before, beforePatch),
        redo: () => applyConfigDirect(deviceId, after, patch),
      });
      applyConfigDirect(deviceId, after, patch).catch((err: unknown) => {
        const revert = (nds: Node<BlueprintNodeData>[]) =>
          nds.map((n) =>
            n.id === deviceId
              ? {
                  ...n,
                  data: { ...n.data, device: { ...n.data.device, config: before } },
                }
              : n
          );
        nodesRef.current = revert(nodesRef.current);
        setNodes((nds) => revert(nds));
        push(
          "error",
          t("controlPanel.pipingSaveFailed"),
          err instanceof Error ? err.message : String(err)
        );
      });
    },
    [applyConfigDirect, push, setNodes, t]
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
          created.created_at
        ),
      ]);
      return created.id;
    },
    [plantId, resolveDeviceId, setEdges]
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
    [setEdges]
  );

  const [dockedId, setDockedId] = useState<string | null>(null);
  const [controlsDock, setControlsDock] = useState<HTMLElement | null>(null);
  const [chartsDock, setChartsDock] = useState<HTMLElement | null>(null);
  const [pendingDrop, setPendingDrop] = useState<PendingDrop | null>(null);
  const pendingDropRef = useRef<PendingDrop | null>(null);
  pendingDropRef.current = pendingDrop;
  const [pendingReducer, setPendingReducer] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [editReducerId, setEditReducerId] = useState<string | null>(null);
  const droppingFitting = useRef(false);
  const [contextMenu, setContextMenu] = useState<{
    device: AccessibleDevice;
    x: number;
    y: number;
  } | null>(null);
  const [settingsDevice, setSettingsDevice] = useState<AccessibleDevice | null>(
    null,
  );
  const [tagDevice, setTagDevice] = useState<AccessibleDevice | null>(null);
  const [shareDevice, setShareDevice] = useState<AccessibleDevice | null>(null);
  const [reactorJacketModes, setReactorJacketModes] = useState(
    () => new Map<string, JacketMode>()
  );
  const reportJacketMode = useCallback((reactorId: string, mode: JacketMode) => {
    setReactorJacketModes((prev) => {
      if (prev.get(reactorId) === mode) return prev;
      const next = new Map(prev);
      next.set(reactorId, mode);
      return next;
    });
  }, []);
  const [reactorJacketDrives, setReactorJacketDrives] = useState(
    () => new Map<string, ThermalLoopDrive>()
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
    []
  );
  const [reactorDoseModes, setReactorDoseModes] = useState(
    () => new Map<string, DoseMode>()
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
    () => new Map<string, boolean>()
  );
  const reportAirMode = useCallback((reactorId: string, active: boolean) => {
    setReactorAirModes((prev) => {
      if (prev.get(reactorId) === active) return prev;
      const next = new Map(prev);
      next.set(reactorId, active);
      return next;
    });
  }, []);
  const [nameFocus, setNameFocus] = useState<{ id: string; key: number } | null>(
    null,
  );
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
        layouts.map((l) => [l.device_id, { x: l.x, y: l.y }])
      );
      const missing = devices.filter((d) => !layoutByDevice.has(d.id));
      if (missing.length > 0) {
        // Unplaced units line up to the right of what is already on the canvas.
        const placed = [...layoutByDevice.values()];
        const startX =
          placed.length > 0 ? Math.max(...placed.map((p) => p.x)) + COLUMN_STEP : 80;
        const y = placed.length > 0 ? Math.min(...placed.map((p) => p.y)) : 60;
        missing.forEach((d, index) => {
          const p = { x: startX + index * COLUMN_STEP, y };
          layoutByDevice.set(d.id, p);
          void upsertPlantLayout({ plantId, deviceId: d.id, ...p }).catch(() => {});
        });
      }

      setNodes(
        devices.map((d) => toNode(d, layoutByDevice.get(d.id) ?? { x: 80, y: 60 }))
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
            c.created_at
          )
        )
      );
      setSelectedPipeId((current) =>
        current && !pipes.some((c) => c.id === current) ? null : current
      );

      const ids = new Set(devices.map((d) => d.id));
      const previous = knownIds.current;
      knownIds.current = ids;
      const added = previous ? [...ids].filter((id) => !previous.has(id)) : [];
      if (added.length === 1) {
        setSelectedId(added[0]!);
        setSelectedIds([added[0]!]);
        window.setTimeout(() => {
          void fitViewRef.current({ padding: 0.25, maxZoom: 0.9, duration: 500 });
        }, 60);
      }
      setSelectedId((current) => (current && !ids.has(current) ? null : current));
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

  // Keep reactor dragHandle in sync (HMR / older in-memory nodes).
  const reactorsNeedDragHandle = nodes.some(
    (n) =>
      (n.type === "reactor" || n.type === "membraneReactor") &&
      n.dragHandle !== REACTOR_DRAG_HANDLE
  );
  useEffect(() => {
    if (!reactorsNeedDragHandle) return;
    setNodes((nds) =>
      nds.map((n) =>
        (n.type === "reactor" || n.type === "membraneReactor") &&
        n.dragHandle !== REACTOR_DRAG_HANDLE
          ? { ...n, dragHandle: REACTOR_DRAG_HANDLE }
          : n
      )
    );
  }, [reactorsNeedDragHandle, setNodes]);

  useEffect(() => {
    if (!editing) {
      setSelectedPipeId(null);
      setPendingDrop(null);
      setPendingReducer(null);
      setEditReducerId(null);
      setContextMenu(null);
      setSettingsDevice(null);
      setTagDevice(null);
      setShareDevice(null);
      setNameFocus(null);
    }
  }, [editing]);

  const onLibraryDragOver = useCallback((event: ReactDragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, []);

  const placePlcAt = useCallback(
    (platform: ControllerPlatform, flowX: number, flowY: number) => {
      if (droppingFitting.current) return;
      droppingFitting.current = true;
      const dropSpan = fittingDrawSize({ kind: "plc" }) * REACTOR_SCALE;
      const x = flowX - dropSpan / 2;
      const y = flowY - dropSpan / 2;
      const configPatch = newPlcConfig(
        platform,
        nodesRef.current.map((n) => n.data.device)
      );
      const name = t("piping.namePlc");
      // Show the new signal cables right away.
      if (!displayOptions.layers.control) {
        onDisplayOptionsChange({
          ...displayOptions,
          layers: { ...displayOptions.layers, control: true },
        });
      }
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
            err instanceof Error ? err.message : String(err)
          );
        } finally {
          droppingFitting.current = false;
        }
      })();
    },
    [displayOptions, onDisplayOptionsChange, plantId, push, resolveDeviceId, t]
  );

  const placePayloadAt = useCallback(
    (payload: DeviceLibraryPayload, flowX: number, flowY: number) => {
      if (payload.type === "plc") {
        placePlcAt(payload.platform, flowX, flowY);
        return;
      }
      if (payload.type === "pipe_fitting") {
        if (payload.kind === "reducer") {
          const dropSpan =
            fittingDrawSize({ kind: "reducer" }) * REACTOR_SCALE;
          setPendingReducer({
            x: flowX - dropSpan / 2,
            y: flowY - dropSpan / 2,
          });
          return;
        }
        if (droppingFitting.current) return;
        droppingFitting.current = true;
        const dropSpan = fittingDrawSize({ kind: payload.kind }) * REACTOR_SCALE;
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
              err instanceof Error ? err.message : String(err)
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
    [placePlcAt, plantId, push, resolveDeviceId, t]
  );

  const onLibraryDrop = useCallback(
    (event: ReactDragEvent) => {
      if (!editing) return;
      const raw = event.dataTransfer.getData(DEVICE_LIBRARY_MIME);
      const plain = event.dataTransfer.getData("text/plain");
      const plainArch = plain.startsWith("membrane_bioreactor:")
        ? plain.slice("membrane_bioreactor:".length)
        : "";
      const payload =
        parseLibraryPayload(raw) ??
        (isMembraneArchitecture(plainArch)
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
    [editing, placePayloadAt, screenToFlowPosition]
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
    [editing, placePayloadAt, screenToFlowPosition]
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
    [plantId, resolveDeviceId]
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

  const onNodeDragStart: OnNodeDrag = useCallback((_event, _node, dragged) => {
    dragOriginRef.current = new Map(
      dragged.map((n) => [n.id, { x: n.position.x, y: n.position.y }])
    );
  }, []);

  const onNodeDragStop: OnNodeDrag = useCallback(
    async (_event, _node, dragged) => {
      const before = new Map(dragOriginRef.current);
      dragOriginRef.current.clear();
      const after = new Map<string, { x: number; y: number }>();
      for (const n of dragged) {
        const start = before.get(n.id);
        const end = { x: n.position.x, y: n.position.y };
        if (
          start &&
          Math.hypot(end.x - start.x, end.y - start.y) > 0.5
        ) {
          after.set(n.id, end);
        }
      }
      if (editingRef.current && after.size > 0) {
        const beforeMoved = new Map(
          [...after.keys()].map((id) => [id, before.get(id)!] as const)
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
    [applyPositionsDirect, plantId, t]
  );

  const onSelectionChange: OnSelectionChangeFunc = useCallback(
    ({ nodes: selectedNodes }) => {
      const ids = selectedNodes.map((n) => n.id);
      setSelectedIds(ids);
      setSelectedId(ids.length > 0 ? ids[ids.length - 1]! : null);
      if (ids.length > 0) setSelectedPipeId(null);
    },
    []
  );
  const pipingSaves = useRef(new Map<string, number>());
  const nameSaves = useRef(new Map<string, number>());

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
        (e) => e.source && e.target && !String(e.id).startsWith(PENDING_PIPE)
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
          n.data.device.type === "membrane_bioreactor"
        ) {
          const isMembrane = n.data.device.type === "membrane_bioreactor";
          const bioCfg = isMembrane ? null : parseBioreactorConfig(n.data.device.config);
          const pmrCfg = isMembrane ? parseMembraneReactorConfig(n.data.device.config) : null;
          const volumeM3 = isMembrane ? pmrCfg!.volume_m3 : bioCfg!.volume_m3;
          const fluid = isMembrane ? pmrCfg!.fluid : bioCfg!.fluid;
          const capL = Math.max(
            1,
            Math.round(
              volumeM3 != null && volumeM3 > 0
                ? litersFromM3(volumeM3)
                : isMembrane
                  ? 3
                  : 1000
            )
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
          e.targetHandle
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
    (deviceId: string, piping: BioreactorPiping) => {
      const device = nodesRef.current.find((n) => n.id === deviceId)?.data.device;
      if (!device) return;
      const origId = deviceId;
      const isPmr = device.type === "membrane_bioreactor";
      const beforeFull = device.config;
      const beforePatch = isPmr
        ? toMembraneReactorConfigPatch(parseMembraneReactorConfig(device.config))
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
              ? { ...n, data: { ...n.data, device: { ...n.data.device, config } } }
              : n
          )
        );
      const save = (pipingSaves.current.get(deviceId) ?? 0) + 1;
      pipingSaves.current.set(deviceId, save);
      replaceConfig(afterFull);
      if (editingRef.current) {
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
            err instanceof Error ? err.message : String(err)
          );
        });
    },
    [applyConfigDirect, push, setNodes, t]
  );

  const patchDeviceName = useCallback(
    (deviceId: string, name: string) => {
      setNodes((nds) =>
        nds.map((n) =>
          n.id === deviceId
            ? { ...n, data: { ...n.data, device: { ...n.data.device, name } } }
            : n
        )
      );
      setSettingsDevice((current) =>
        current?.id === deviceId ? { ...current, name } : current
      );
      setContextMenu((current) =>
        current?.device.id === deviceId
          ? { ...current, device: { ...current.device, name } }
          : current
      );
    },
    [setNodes]
  );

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
    [editing]
  );

  const renameDevice = useCallback(
    (deviceId: string, name: string) => {
      const device = nodesRef.current.find((n) => n.id === deviceId)?.data.device;
      if (!device || device.name === name) return;
      const origId = deviceId;
      const beforeName = device.name;
      const afterName = name;
      const save = (nameSaves.current.get(deviceId) ?? 0) + 1;
      nameSaves.current.set(deviceId, save);
      patchDeviceName(deviceId, name);
      if (editingRef.current) {
        historyRecordRef.current({
          label: afterName,
          undo: async () => {
            const id = resolveDeviceId(origId);
            patchDeviceName(id, beforeName);
            await renameMyDevice(id, beforeName);
            notifyDevicesChanged();
          },
          redo: async () => {
            const id = resolveDeviceId(origId);
            patchDeviceName(id, afterName);
            await renameMyDevice(id, afterName);
            notifyDevicesChanged();
          },
        });
      }
      renameMyDevice(deviceId, name)
        .then(() => notifyDevicesChanged())
        .catch((err: unknown) => {
          if (nameSaves.current.get(deviceId) !== save) return;
          patchDeviceName(deviceId, device.name);
          push(
            "error",
            t("deviceSettings.couldNotSave"),
            err instanceof Error ? err.message : String(err)
          );
        });
    },
    [patchDeviceName, push, resolveDeviceId, t]
  );

  const onRenameDevice = useCallback((device: AccessibleDevice) => {
    setNameFocus((current) => ({ id: device.id, key: (current?.key ?? 0) + 1 }));
  }, []);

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
            (e.source === origId || e.target === origId)
        )
        .map((e) => ({
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle || "outlet",
          targetHandle: e.targetHandle || "inlet",
        }));

      try {
        await deleteMyDevice(origId);
        setSettingsDevice(null);
        setShareDevice(null);
        setSelectedId((current) => (current === origId ? null : current));
        setSelectedIds((ids) => ids.filter((id) => id !== origId));
        notifyDevicesChanged();

        if (editingRef.current) {
          historyRecordRef.current({
            label: snapName,
            undo: async () => {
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
              notifyDevicesChanged();
            },
            redo: async () => {
              const curId = resolveDeviceId(origId);
              setSelectedId((current) => (current === curId ? null : current));
              setSelectedIds((ids) => ids.filter((id) => id !== curId));
              await deleteMyDevice(curId);
              notifyDevicesChanged();
            },
          });
        }
      } catch (err) {
        push(
          "error",
          t("nav.couldNotDelete"),
          err instanceof Error ? err.message : String(err)
        );
      }
    },
    [plantId, push, resolveDeviceId, t]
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
        setShareDevice(null);
        setSelectedId((current) => (current === device.id ? null : current));
        notifyDevicesChanged();
      } catch (err) {
        push(
          "error",
          t("nav.couldNotLeave"),
          err instanceof Error ? err.message : String(err)
        );
      }
    },
    [plantCtx?.plants, push, t]
  );

  const deviceByNodeId = useCallback(
    (nodeId: string) =>
      nodesRef.current.find((n) => n.id === nodeId)?.data.device,
    []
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
      targetHandle: string
    ) => {
      const devices = toNetworkDevices(nodesRef.current);
      const edges = toNetworkEdges(edgesRef.current);
      const check = checkPipeConnection(
        devices,
        edges,
        { deviceId: source, handleId: sourceHandle },
        { deviceId: target, handleId: targetHandle }
      );
      if (!check.ok) return null;
      const reversed = check.forward === false;
      const normalized = normalizePipeConnection(
        reversed ? target : source,
        reversed ? source : target,
        reversed ? targetHandle : sourceHandle,
        reversed ? sourceHandle : targetHandle,
        deviceByNodeId
      );
      if (!normalized) return null;
      if (
        handleBusy(edgesRef.current, normalized.source, normalized.sourceHandle) ||
        handleBusy(edgesRef.current, normalized.target, normalized.targetHandle)
      ) {
        return null;
      }
      return normalized;
    },
    [deviceByNodeId]
  );

  const isValidConnection: IsValidConnection<PipeEdgeType> = useCallback(
    (connection) => {
      const { source, target, sourceHandle, targetHandle } = connection;
      if (!source || !target || source === target) return false;
      if (!sourceHandle || !targetHandle) return false;
      return planPipe(source, target, sourceHandle, targetHandle) != null;
    },
    [planPipe]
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
              created.created_at
            ),
          ]);
          setSelectedPipeId((current) =>
            current === pendingId ? created.id : current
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
            err instanceof Error ? err.message : String(err)
          );
        });
    },
    [deletePipeDirect, planPipe, plantId, push, recreatePipeDirect, setEdges, t]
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
              : [...eds, edge]
          );
          push(
            "error",
            t("controlPanel.pipeRemoveFailed"),
            err instanceof Error ? err.message : String(err)
          );
        });
    },
    [deletePipeDirect, push, recreatePipeDirect, setEdges, t]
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
      const nextConfig: PipeFittingConfig = { ...previous, ...detail.patch };
      const applyConfig = (
        nds: Node<BlueprintNodeData>[],
        config: Record<string, unknown>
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
            : n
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
            err instanceof Error ? err.message : String(err)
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

  const onEdgeClick = useCallback((_event: ReactMouseEvent, edge: PipeEdgeType) => {
    setSelectedId(null);
    setSelectedIds([]);
    setSelectedPipeId(edge.id);
  }, []);

  // Flow direction through pipes and forks, for arrows and fork chevrons.
  // Units on a hidden layer are hidden; React Flow also hides their pipes.
  const flowNodes = useMemo(() => {
    const { layers } = displayOptions;
    if (layers.water && layers.air && layers.thermal && layers.control) {
      return nodes;
    }
    return nodes.map((node) => {
      const device = node.data.device;
      if (!isInlineFittingDevice(device)) return node;
      const layer = layerForFittingKind(
        parsePipeFittingConfig(device.config, device).kind
      );
      const hidden = layer != null && !layers[layer];
      return hidden === Boolean(node.hidden) ? node : { ...node, hidden };
    });
  }, [nodes, displayOptions]);

  const pipeNetwork = useMemo(
    () => inferPipeNetwork(toNetworkDevices(nodes), toNetworkEdges(edges)),
    [nodes, edges]
  );
  const pipeNetworkRef = useRef(pipeNetwork);
  pipeNetworkRef.current = pipeNetwork;

  const reactorUtilities = useMemo(
    () =>
      buildReactorUtilityMap(toNetworkDevices(nodes), toNetworkEdges(edges)),
    [nodes, edges]
  );

  const jacketUtilityModes = useMemo(() => {
    const devices = toNetworkDevices(nodes);
    const netEdges = toNetworkEdges(edges);
    const map = new Map<string, JacketMode>();
    for (const [reactorId, mode] of reactorJacketModes) {
      for (const utilId of jacketUtilitiesLinkedToReactor(
        reactorId,
        devices,
        netEdges
      )) {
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
      for (const utilId of jacketUtilitiesLinkedToReactor(
        reactorId,
        devices,
        netEdges
      )) {
        if (!map.has(utilId)) map.set(utilId, reactorId);
      }
    }
    return map;
  }, [nodes, edges, reactorJacketModes]);

  const thermalLoopLayout = useMemo(
    () => buildThermalLoopLayout(toNetworkDevices(nodes), toNetworkEdges(edges)),
    [nodes, edges]
  );

  const thermalLoopFields = useThermalLoopFields(reactorJacketDrives);

  const doseUtilityModes = useMemo(() => {
    const devices = toNetworkDevices(nodes);
    const netEdges = toNetworkEdges(edges);
    const map = new Map<string, DoseMode>();
    for (const [reactorId, mode] of reactorDoseModes) {
      for (const utilId of doseUtilitiesLinkedToReactor(
        reactorId,
        devices,
        netEdges
      )) {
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
      for (const utilId of airCompressorsLinkedToReactor(
        reactorId,
        devices,
        netEdges
      )) {
        map.set(utilId, true);
      }
    }
    return map;
  }, [nodes, edges, reactorAirModes]);

  const toAlignableNodes = useCallback(
    (list: Node<BlueprintNodeData>[]) =>
      list.map((n) => ({
        id: n.id,
        position: n.position,
        device: n.data.device,
      })),
    []
  );

  // Magnetic port-to-port snap while dragging so `snapToGrid` never leaves a 6px S-jog.
  // Skip while multi-dragging so peers stay locked to the same delta.
  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      const draggingCount = changes.filter(
        (c) => c.type === "position" && c.dragging && c.position
      ).length;
      if (!editing || edgesRef.current.length === 0 || draggingCount > 1) {
        onNodesChange(changes);
        return;
      }
      const alignNodes = toAlignableNodes(nodesRef.current);
      const nextChanges = changes.map((change) => {
        if (change.type === "position" && change.dragging && change.position) {
          return {
            ...change,
            position: snapNodePositionToConnectedPorts(
              change.id,
              change.position,
              alignNodes,
              edgesRef.current,
              11
            ),
          };
        }
        return change;
      });
      onNodesChange(nextChanges);
    },
    [editing, onNodesChange, toAlignableNodes]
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
        t("controlPanel.alignedDetail", { count: moves.size })
      );
    },
    [applyPositionsDirect, plantId, push, setNodes, t]
  );

  const alignNode = useCallback(
    (deviceId: string) => {
      const moves = alignNodeToUpstream(
        deviceId,
        toAlignableNodes(nodesRef.current),
        edgesRef.current,
        pipeNetworkRef.current
      );
      applyAlignmentMoves(moves);
    },
    [applyAlignmentMoves, toAlignableNodes]
  );

  const alignPipe = useCallback(
    (edgeId: string) => {
      const moves = alignPipeDownstreamNode(
        edgeId,
        toAlignableNodes(nodesRef.current),
        edgesRef.current,
        pipeNetworkRef.current
      );
      applyAlignmentMoves(moves);
    },
    [applyAlignmentMoves, toAlignableNodes]
  );

  const alignSelection = useCallback(
    (ids: string[]) => {
      const moves = alignSelectionToUpstream(
        ids,
        toAlignableNodes(nodesRef.current),
        edgesRef.current,
        pipeNetworkRef.current
      );
      applyAlignmentMoves(moves);
    },
    [applyAlignmentMoves, toAlignableNodes]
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
      pipeNetworkRef.current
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
      const device = nodesRef.current.find((n) => n.id === deviceId)?.data.device;
      if (!device) return;
      const origId = deviceId;
      const beforeFull = device.config;
      const beforePatch = toPlantTagPatch(parsePlantTag(device.config));
      const patch = toPlantTagPatch(tag);
      const nextConfig: Record<string, unknown> = { ...device.config, ...patch };
      const applyConfig = (
        nds: Node<BlueprintNodeData>[],
        cfg: Record<string, unknown>
      ) =>
        nds.map((n) =>
          n.id === deviceId
            ? { ...n, data: { ...n.data, device: { ...n.data.device, config: cfg } } }
            : n
        );
      nodesRef.current = applyConfig(nodesRef.current, nextConfig);
      setNodes((nds) => applyConfig(nds, nextConfig));
      setSettingsDevice((cur) =>
        cur?.id === deviceId ? { ...cur, config: nextConfig } : cur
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
            err instanceof Error ? err.message : String(err)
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
    ]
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
        if ((key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey)) {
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
      renameDevice,
      nameFocus,
      selectedPipeId,
      removePipe,
      alignNode,
      alignPipe,
      openAssignTag,
      setPlcPlatform,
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
      renameDevice,
      nameFocus,
      selectedPipeId,
      removePipe,
      alignNode,
      alignPipe,
      openAssignTag,
      setPlcPlatform,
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
      push,
    ]
  );

  const deviceById = (id: string | null) =>
    nodes.find((n) => n.id === id)?.data.device ?? null;
  const selectedDevice = deviceById(selectedId);
  const selectedHasPipe = Boolean(
    selectedId &&
      edges.some((e) => e.source === selectedId || e.target === selectedId)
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
    selectedDevice && canAdminDevice(selectedDevice.role)
  );

  // Edit mode is layout-only; keep docks closed. While open, switching units
  // only swaps content — open state follows the selection, not a per-unit flag.
  const controlsOpen =
    !editing &&
    Boolean(
      selectedDevice &&
        (selectedDevice.type === "bioreactor" ||
          selectedDevice.type === "membrane_bioreactor")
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
            <ControlSignalLayer />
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
          ) : (
            <ViewCanvasToolbar
              displayOptions={displayOptions}
              onDisplayOptionsChange={onDisplayOptionsChange}
            />
          )}

          {nodes.length === 0 ? (
            <div className="bp-empty">
              <p className="cp-empty__eyebrow">{t("controlPanel.lineEmptyEyebrow")}</p>
              <h2 className="cp-empty__title">{t("controlPanel.lineEmptyTitle")}</h2>
              <p className="cp-empty__body">{t("controlPanel.lineEmptyBody")}</p>
            </div>
          ) : null}

          <DeviceLibrary open={editing} onPlacePayload={onQuickPlacePayload} />

          <AddDevicePanel
            open={Boolean(pendingDrop)}
            plantId={plantId}
            plantDevices={nodes.map((n) => n.data.device)}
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
            plantDevices={nodes.map((n) => n.data.device)}
            open={Boolean(tagDevice)}
            onClose={() => setTagDevice(null)}
            onSave={saveDeviceTag}
          />

          {(() => {
            const editDevice = editReducerId
              ? nodes.find((n) => n.id === editReducerId)?.data.device ?? null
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
                  })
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
                    err instanceof Error ? err.message : String(err)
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
                    : undefined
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
            plantDevices={nodes.map((n) => n.data.device)}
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
                      : n
                  );
                nodesRef.current = applyUpdated(nodesRef.current);
                setNodes(applyUpdated);
                setSettingsDevice(updated);
              }
              notifyDevicesChanged();
            }}
            onRequestDelete={(device) => {
              void onDeleteDevice(device);
            }}
          />

          <SharePanel
            user={user}
            open={Boolean(shareDevice)}
            plantId={shareDevice?.plant_id || plantId}
            onClose={() => setShareDevice(null)}
            onChanged={() => {
              notifyDevicesChanged();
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
              onRename={onRenameDevice}
              onAssignTag={(device) => setTagDevice(device)}
              onAlignUpstream={
                edges.some(
                  (e) =>
                    e.source === contextMenu.device.id ||
                    e.target === contextMenu.device.id
                )
                  ? (device) => alignNode(device.id)
                  : undefined
              }
              onShare={(device) => setShareDevice(device)}
              onDelete={onDeleteDevice}
              onLeave={onLeaveDevice}
            />,
            document.body
          )
        : null}
      {createPortal(<ToastStack toasts={toasts} onDismiss={dismiss} />, document.body)}
    </BlueprintContext.Provider>
  );
}

type BlueprintViewProps = {
  plantId: string | null;
  user: AppUser;
  /** Moving, wiring and adding units is edit-mode only; operating is always allowed. */
  editing: boolean;
  focusDeviceId?: string | null;
  onFocusConsumed?: () => void;
};

export default function BlueprintView({
  plantId,
  user,
  editing,
  focusDeviceId,
  onFocusConsumed,
}: BlueprintViewProps) {
  const { t } = useTranslation();
  if (!plantId) {
    return (
      <div className="cp-empty">
        <p>{t("controlPanel.noPlant")}</p>
      </div>
    );
  }
  return (
    <ReactFlowProvider>
      <BlueprintInner
        plantId={plantId}
        user={user}
        editing={editing}
        focusDeviceId={focusDeviceId}
        onFocusConsumed={onFocusConsumed}
      />
    </ReactFlowProvider>
  );
}
