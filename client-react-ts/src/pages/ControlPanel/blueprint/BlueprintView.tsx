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
  ViewportPortal,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type IsValidConnection,
  type Node,
  type NodeProps,
  type OnConnect,
  type OnNodeDrag,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import AddDevicePanel from "../../../components/AddDevicePanel";
import AssignTagModal from "../../../components/AssignTagModal";
import DeviceContextMenu from "../../../components/DeviceContextMenu";
import DeviceSettingsPanel from "../../../components/DeviceSettingsPanel";
import SharePanel from "../../../components/SharePanel";
import { ToastStack, useToasts } from "../../../components/Toast";
import { hasBioreactorCharts } from "../../../components/bioreactor/BioreactorCharts";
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
  parsePipeFittingConfig,
  pipeFittingConfigPatch,
  type PipeBore,
  type PipeFittingConfig,
  type PipeFittingTileKind,
} from "../../../lib/pipeFittings";
import {
  checkPipeConnection,
  fixedPortRole,
  inferPipeNetwork,
  type NetworkDevice,
  type NetworkEdge,
} from "../../../lib/pipeNetwork";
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
} from "./BlueprintContext";
import CanvasToolbar, { CANVAS_GRID_GAP } from "./CanvasToolbar";
import DeviceLibrary, {
  DEVICE_LIBRARY_MIME,
  type DeviceLibraryPayload,
} from "./DeviceLibrary";
import {
  alignAllPipelines,
  alignNodeToUpstream,
  alignPipeDownstreamNode,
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
import ReactorNode, {
  REACTOR_DRAG_HANDLE,
  REACTOR_SCALE,
  type ReactorNodeData,
} from "./ReactorNode";
import { usePlantFlowVisual } from "./usePlantFlowVisual";
import "./Blueprint.css";

function PlantFlowOverlay() {
  const snap = usePlantFlowVisual();
  return (
    <ViewportPortal>
      <PipeSprinkle snap={snap} />
    </ViewportPortal>
  );
}

/** Approximate reactor node size so a drop centers the vessel on the cursor. */
const DROP_NODE_W = LEGACY_OUTER_WIDTH_PX * REACTOR_SCALE;
const DROP_NODE_H = LEGACY_OUTER_HEIGHT_PX * REACTOR_SCALE + 28;

type PendingDrop = {
  vesselShape: VesselShapeId;
  x: number;
  y: number;
};

function parseLibraryPayload(raw: string): DeviceLibraryPayload | null {
  try {
    const parsed = JSON.parse(raw) as Partial<DeviceLibraryPayload> & {
      kind?: PipeFittingTileKind;
      bore?: PipeBore;
    };
    if (parsed.type === "bioreactor" && isVesselShapeId(parsed.vesselShape)) {
      return { type: "bioreactor", vesselShape: parsed.vesselShape };
    }
    if (
      parsed.type === "pipe_fitting" &&
      isPipeFittingKind(parsed.kind) &&
      (parsed.bore === "wide" || parsed.bore === "thin")
    ) {
      return { type: "pipe_fitting", kind: parsed.kind, bore: parsed.bore };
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
    return parseBioreactorConfig(device.config).equipment.outflow;
  }
  return false;
}

function canBePipeTarget(device: AccessibleDevice): boolean {
  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    return cfg.kind !== "water_source";
  }
  return device.type === "bioreactor";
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

  if (sDev.type === "bioreactor" && sh !== "outlet") return null;
  if (tDev.type === "bioreactor" && th !== "inlet") return null;
  if (fixedPortRole(sDev, sh) === "in") return null;
  if (fixedPortRole(tDev, th) === "out") return null;
  if (!canBePipeSource(sDev) || !canBePipeTarget(tDev)) return null;

  return { source: s, target: t, sourceHandle: sh, targetHandle: th };
}

/** Charts dock follows device config so switching units does not flash closed. */
function deviceHasCharts(device: AccessibleDevice): boolean {
  if (device.type !== "bioreactor") return false;
  return hasBioreactorCharts(parseBioreactorConfig(device.config).equipment);
}

type DeviceNodeData = { device: AccessibleDevice };

function DeviceFlowNode({ id, data }: NodeProps<Node<DeviceNodeData>>) {
  const selected = useBlueprint().selectedId === id;
  const tag = parsePlantTag(data.device.config);
  return (
    <div className={`cp-flow-node ${selected ? "is-selected" : ""}`}>
      <div className="cp-flow-node__btn" title={data.device.name}>
        <span className="cp-flow-node__glyph">
          <DeviceTypeGlyph type={data.device.type} size={22} />
        </span>
        <span className="cp-flow-node__label">
          {tag ? `${tag.full} · ${data.device.name}` : data.device.name}
        </span>
      </div>
    </div>
  );
}

const nodeTypes = {
  device: DeviceFlowNode,
  reactor: ReactorNode,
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
  const type = isInlineFittingDevice(device)
    ? "fitting"
    : device.type === "bioreactor"
      ? "reactor"
      : "device";
  return {
    id: device.id,
    type,
    position,
    deletable: false,
    // Reactors: painted parts only (chamber / jacket / sensors / pipes).
    ...(type === "reactor" ? { dragHandle: REACTOR_DRAG_HANDLE } : {}),
    data: { device },
  };
}

/** Docks keep their content while sliding out; matches --bv-chrome-ms / --cp-view-ms. */
const DOCK_CLOSE_MS = 600;

type BlueprintInnerProps = {
  plantId: string;
  user: AppUser;
  editing: boolean;
};

function BlueprintInner({ plantId, user, editing }: BlueprintInnerProps) {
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
  /** Pending pipes removed before their insert finished. */
  const cancelledPipes = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
  const [dockedId, setDockedId] = useState<string | null>(null);
  const [controlsDock, setControlsDock] = useState<HTMLElement | null>(null);
  const [chartsDock, setChartsDock] = useState<HTMLElement | null>(null);
  const [pendingDrop, setPendingDrop] = useState<PendingDrop | null>(null);
  const pendingDropRef = useRef<PendingDrop | null>(null);
  pendingDropRef.current = pendingDrop;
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
  const [nameFocus, setNameFocus] = useState<{ id: string; key: number } | null>(
    null,
  );
  const knownIds = useRef<Set<string> | null>(null);

  // Keep dock content mounted while the panels slide closed (deselect or edit mode).
  useEffect(() => {
    if (!editing && selectedId) {
      setDockedId(selectedId);
      return;
    }
    const timer = window.setTimeout(() => setDockedId(null), DOCK_CLOSE_MS);
    return () => window.clearTimeout(timer);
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
        window.setTimeout(() => {
          void fitViewRef.current({ padding: 0.25, maxZoom: 0.9, duration: 500 });
        }, 60);
      }
      setSelectedId((current) => (current && !ids.has(current) ? null : current));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [plantId, setNodes, setEdges]);

  useEffect(() => {
    knownIds.current = null;
    setSelectedId(null);
    setSelectedPipeId(null);
  }, [plantId]);

  // Keep reactor dragHandle in sync (HMR / older in-memory nodes).
  const reactorsNeedDragHandle = nodes.some(
    (n) => n.type === "reactor" && n.dragHandle !== REACTOR_DRAG_HANDLE
  );
  useEffect(() => {
    if (!reactorsNeedDragHandle) return;
    setNodes((nds) =>
      nds.map((n) =>
        n.type === "reactor" && n.dragHandle !== REACTOR_DRAG_HANDLE
          ? { ...n, dragHandle: REACTOR_DRAG_HANDLE }
          : n
      )
    );
  }, [reactorsNeedDragHandle, setNodes]);

  useEffect(() => {
    if (!editing) {
      setSelectedPipeId(null);
      setPendingDrop(null);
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

  const placePayloadAt = useCallback(
    (payload: DeviceLibraryPayload, flowX: number, flowY: number) => {
      if (payload.type === "pipe_fitting") {
        if (droppingFitting.current) return;
        droppingFitting.current = true;
        const dropSpan = fittingDrawSize({ kind: payload.kind }) * REACTOR_SCALE;
        const x = flowX - dropSpan / 2;
        const y = flowY - dropSpan / 2;
        const config = defaultPipeFittingConfig(payload.kind, payload.bore);
        const name = t(fittingDisplayNameKey(config));
        void (async () => {
          try {
            const deviceId = await createMyDevice({
              type: "pipe_fitting",
              name,
              plantId,
            });
            await updateMyDeviceConfig(deviceId, pipeFittingConfigPatch(config));
            await upsertPlantLayout({ plantId, deviceId, x, y });
            notifyDevicesChanged();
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

      setPendingDrop({
        vesselShape: payload.vesselShape,
        x: flowX - DROP_NODE_W / 2,
        y: flowY - DROP_NODE_H / 2,
      });
    },
    [plantId, push, t]
  );

  const onLibraryDrop = useCallback(
    (event: ReactDragEvent) => {
      if (!editing) return;
      const raw = event.dataTransfer.getData(DEVICE_LIBRARY_MIME);
      const plain = event.dataTransfer.getData("text/plain");
      const payload =
        parseLibraryPayload(raw) ??
        (isVesselShapeId(plain)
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
    async (deviceId: string, _deviceType: DeviceType) => {
      void _deviceType;
      const drop = pendingDropRef.current;
      if (drop) {
        try {
          await upsertPlantLayout({
            plantId,
            deviceId,
            x: drop.x,
            y: drop.y,
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
      setPendingDrop(null);
      notifyDevicesChanged();
    },
    [plantId]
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

  const onNodeDragStop: OnNodeDrag = useCallback(
    async (_event, node) => {
      try {
        await upsertPlantLayout({
          plantId,
          deviceId: node.id,
          x: node.position.x,
          y: node.position.y,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [plantId]
  );

  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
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

        if (n.data.device.type === "bioreactor") {
          const cfg = parseBioreactorConfig(n.data.device.config);
          const capL = Math.max(
            50,
            Math.round(
              cfg.volume_m3 != null && cfg.volume_m3 > 0
                ? litersFromM3(cfg.volume_m3)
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
            densityKgM3: cfg.fluid.density_kg_m3 || 998,
            viscosityCp: cfg.fluid.viscosity_cP || 1,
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
      const patch = toBioreactorConfigPatch({
        ...parseBioreactorConfig(device.config),
        piping,
      });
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
      replaceConfig({ ...device.config, ...patch });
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
    [push, setNodes, t]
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
      setSelectedId(node.id);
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
      const save = (nameSaves.current.get(deviceId) ?? 0) + 1;
      nameSaves.current.set(deviceId, save);
      patchDeviceName(deviceId, name);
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
    [patchDeviceName, push, t]
  );

  const onRenameDevice = useCallback((device: AccessibleDevice) => {
    setNameFocus((current) => ({ id: device.id, key: (current?.key ?? 0) + 1 }));
  }, []);

  const onDeleteDevice = useCallback(
    async (device: AccessibleDevice) => {
      const ok = window.confirm(t("nav.deleteConfirm", { name: device.name }));
      if (!ok) return;
      try {
        await deleteMyDevice(device.id);
        setSettingsDevice(null);
        setShareDevice(null);
        setSelectedId((current) => (current === device.id ? null : current));
        notifyDevicesChanged();
      } catch (err) {
        push(
          "error",
          t("nav.couldNotDelete"),
          err instanceof Error ? err.message : String(err)
        );
      }
    },
    [push, t]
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
    [planPipe, plantId, push, setEdges, t]
  );

  const removePipe = useCallback(
    (edgeId: string) => {
      const edge = edgesRef.current.find((e) => e.id === edgeId);
      if (!edge) return;
      setSelectedPipeId((current) => (current === edgeId ? null : current));
      setEdges((eds) => eds.filter((e) => e.id !== edgeId));
      if (edgeId.startsWith(PENDING_PIPE)) {
        cancelledPipes.current.add(edgeId);
        return;
      }
      deletePlantConnection(edgeId).catch((err: unknown) => {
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
    [push, setEdges, t]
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
      const previous = parsePipeFittingConfig(device.config, device);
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
      replaceConfig({ ...device.config, ...patch });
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
    return () => window.removeEventListener("bp-patch-fitting", onPatchFitting);
  }, [push, setNodes, t]);

  const onEdgeClick = useCallback((_event: ReactMouseEvent, edge: PipeEdgeType) => {
    setSelectedId(null);
    setSelectedPipeId(edge.id);
  }, []);

  // Flow direction through pipes and forks, for arrows and fork chevrons.
  const pipeNetwork = useMemo(
    () => inferPipeNetwork(toNetworkDevices(nodes), toNetworkEdges(edges)),
    [nodes, edges]
  );
  const pipeNetworkRef = useRef(pipeNetwork);
  pipeNetworkRef.current = pipeNetwork;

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
  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      if (!editing || edgesRef.current.length === 0) {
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
      push(
        "success",
        t("controlPanel.alignedTitle"),
        t("controlPanel.alignedDetail", { count: moves.size })
      );
    },
    [plantId, push, setNodes, t]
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

  const onToolbarAlign = useCallback(() => {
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
    [push, setNodes, t]
  );

  // Keyboard shortcuts: Escape clears selection, Delete removes selected pipe,
  // and Ctrl+B / Cmd+B triggers Aspen Plus-style Align Blocks in edit mode.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select, [contenteditable]")
      ) {
        return;
      }
      if (
        editing &&
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === "b"
      ) {
        if (edgesRef.current.length > 0) {
          event.preventDefault();
          onToolbarAlign();
        }
        return;
      }
      if (event.key === "Escape" && (selectedId || selectedPipeId)) {
        setSelectedId(null);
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
  }, [editing, onToolbarAlign, removePipe, selectedId, selectedPipeId]);

  const context = useMemo<BlueprintContextValue>(
    () => ({
      user,
      editing,
      selectedId,
      dockedId,
      controlsDock,
      chartsDock,
      setPiping,
      renameDevice,
      nameFocus,
      selectedPipeId,
      removePipe,
      alignNode,
      alignPipe,
      openAssignTag,
      pipeNetwork,
      push,
    }),
    [
      user,
      editing,
      selectedId,
      dockedId,
      controlsDock,
      chartsDock,
      setPiping,
      renameDevice,
      nameFocus,
      selectedPipeId,
      removePipe,
      alignNode,
      alignPipe,
      openAssignTag,
      pipeNetwork,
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
  const canAlign = selectedId
    ? selectedHasPipe
    : selectedPipeId
      ? true
      : edges.length > 0;
  const alignMode: "node" | "pipe" | "all" = selectedId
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
    Boolean(selectedDevice && selectedDevice.type === "bioreactor");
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
          className={["cp-line__canvas", editing ? "is-editing" : ""]
            .filter(Boolean)
            .join(" ")}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={handleNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(_event, node) => {
              setSelectedId(node.id);
              setSelectedPipeId(null);
              setContextMenu(null);
            }}
            onNodeContextMenu={editing ? onNodeContextMenu : undefined}
            onEdgeClick={editing ? onEdgeClick : undefined}
            onPaneClick={() => {
              setSelectedId(null);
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
            elementsSelectable={false}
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
          </ReactFlow>

          {editing ? (
            <CanvasToolbar
              snapToGrid={snapToGrid}
              onSnapToGridChange={onSnapToGridChange}
              canAlign={canAlign}
              alignMode={alignMode}
              onAlign={onToolbarAlign}
              canTagSelected={canTagSelected}
              onAssignTagSelected={() => {
                if (selectedId) openAssignTag(selectedId);
              }}
            />
          ) : null}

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
            initialVesselShape={pendingDrop?.vesselShape}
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

          <DeviceSettingsPanel
            device={settingsDevice}
            open={Boolean(settingsDevice)}
            onClose={() => setSettingsDevice(null)}
            onRenamed={async () => {
              if (!settingsDevice) return;
              const devices = await listAccessibleDevicesInPlant(plantId);
              const updated = devices.find((d) => d.id === settingsDevice.id);
              if (updated) {
                patchDeviceName(updated.id, updated.name);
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
};

export default function BlueprintView({ plantId, user, editing }: BlueprintViewProps) {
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
      <BlueprintInner plantId={plantId} user={user} editing={editing} />
    </ReactFlowProvider>
  );
}
