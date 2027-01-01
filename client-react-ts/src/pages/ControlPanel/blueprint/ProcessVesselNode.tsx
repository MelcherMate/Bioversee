import {
  useEffect,
  useMemo,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  Handle,
  NodeToolbar,
  Position,
  useNodeConnections,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import type { PipePort, PipePortSide } from "../../../components/Canvas/bioreactorLayout";
import ProcessVesselCard from "../../../components/process-vessel/ProcessVesselCard";
import ProcessVesselCharts from "../../../components/process-vessel/ProcessVesselCharts";
import ProcessVesselControls from "../../../components/process-vessel/ProcessVesselControls";
import { layoutProcessVessel } from "../../../components/process-vessel/processVesselLayout";
import { useProcessVesselController } from "../../../components/process-vessel/useProcessVesselController";
import type { PipeDirection } from "../../../lib/bioreactorGeometry";
import { canAdminDevice, updateMyDeviceConfig } from "../../../lib/devices";
import { notifyDevicesChanged } from "../../../lib/onboarding";
import { parsePlantTag } from "../../../lib/plantTags";
import {
  hasProcessVesselCharts,
  parseProcessVesselConfig,
  processVesselPortIds,
  toProcessVesselConfigPatch,
} from "../../../lib/processVesselConfig";
import { useBlueprint } from "./BlueprintContext";
import { REACTOR_SCALE, type ReactorNodeData } from "./ReactorNode";

const SIDE_POSITION: Record<PipePortSide, Position> = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom,
};

const NEXT_DIR: Record<PipeDirection, PipeDirection> = {
  left: "straight",
  straight: "right",
  right: "left",
};

function VesselPortHandle({
  id,
  port,
  connectable,
  title,
}: {
  id: "inlet" | "outlet" | "sludge" | "dose" | "jacket_in" | "jacket_out";
  port: PipePort;
  connectable: boolean;
  title: string;
}) {
  return (
    <Handle
      id={id}
      type="source"
      position={SIDE_POSITION[port.side]}
      isConnectable={connectable}
      isConnectableStart={connectable}
      isConnectableEnd={connectable}
      className={`bp-port nodrag nopan${connectable ? " bp-port--open" : ""}`}
      style={{
        left: port.x * REACTOR_SCALE,
        top: port.y * REACTOR_SCALE,
        transform: "translate(-50%, -50%)",
      }}
      aria-label={connectable ? title : undefined}
      title={connectable ? title : undefined}
    />
  );
}

const stop = (event: SyntheticEvent) => event.stopPropagation();

function DockPortal({
  target,
  children,
}: {
  target: HTMLElement;
  children: ReactNode;
}) {
  return createPortal(
    <div
      className="bp-dock__portal"
      onKeyDown={stop}
      onKeyUp={stop}
      onClick={stop}
      onDoubleClick={stop}
      onMouseDown={stop}
      onPointerDown={stop}
      onContextMenu={stop}
    >
      {children}
    </div>,
    target
  );
}

export default function ProcessVesselNode({
  id,
  data,
}: NodeProps<Node<ReactorNodeData>>) {
  const { t } = useTranslation();
  const {
    user,
    editing,
    selectedId,
    selectedIds,
    dockedId,
    controlsDock,
    chartsDock,
    displayOptions,
    alignNode,
    openAssignTag,
    reportJacketMode,
    reportDoseMode,
  } = useBlueprint();

  const controller = useProcessVesselController(data.device, user);
  const jacketMode = controller?.jacket.mode ?? "idle";
  const doseMode = controller?.dosing.mode ?? "idle";

  useEffect(() => {
    reportJacketMode(id, jacketMode);
  }, [id, jacketMode, reportJacketMode]);

  useEffect(() => {
    reportDoseMode(id, doseMode);
  }, [id, doseMode, reportDoseMode]);
  const config = useMemo(
    () => parseProcessVesselConfig(data.device.config),
    [data.device.config]
  );
  const tag = useMemo(
    () => parsePlantTag(data.device.config),
    [data.device.config]
  );
  const layout = useMemo(() => layoutProcessVessel(config), [config]);

  const width = layout.cardWidth * REACTOR_SCALE;
  const height = layout.cardHeight * REACTOR_SCALE;
  const selected = selectedIds.includes(id);
  const isPrimary = selectedId === id;
  const docked = dockedId === id;
  const canAdmin = canAdminDevice(data.device.role);
  const showTools = editing && isPrimary && canAdmin;
  const charts = hasProcessVesselCharts(config);

  const portIds = processVesselPortIds(config);
  const hasOutlet = portIds.includes("outlet");
  const hasSludge = portIds.includes("sludge");
  const hasDose = portIds.includes("dose");
  const hasJacket = portIds.includes("jacket_in");

  const links = useNodeConnections();
  const portLinked = (portId: string) =>
    links.some(
      (c) =>
        (c.source === id && c.sourceHandle === portId) ||
        (c.target === id && c.targetHandle === portId)
    );

  const inletLinked = portLinked("inlet");
  const outletLinked = portLinked("outlet");
  const sludgeLinked = portLinked("sludge");
  const doseLinked = portLinked("dose");
  const jacketInLinked = portLinked("jacket_in");
  const jacketOutLinked = portLinked("jacket_out");
  const hasAnyPipe =
    inletLinked ||
    outletLinked ||
    sludgeLinked ||
    doseLinked ||
    jacketInLinked ||
    jacketOutLinked;

  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, layout, hasOutlet, hasSludge, hasDose, hasJacket, updateNodeInternals]);

  const cycleNozzle = (nozzle: "inlet" | "outlet" | "sludge") => {
    const cur = config.piping[nozzle];
    const nextDir: PipeDirection =
      config.kind === "clarifier" && nozzle === "outlet"
        ? cur === "left"
          ? "right"
          : "left"
        : NEXT_DIR[cur];
    const next = {
      ...config,
      piping: { ...config.piping, [nozzle]: nextDir },
    };
    void updateMyDeviceConfig(id, toProcessVesselConfigPatch(next)).then(() => {
      notifyDevicesChanged();
    });
  };

  return (
    <div className={`bp-reactor ${selected ? "is-selected" : ""}`}>
      <div className="bp-reactor__stage" style={{ width, height }} aria-hidden>
        <ProcessVesselCard
          config={config}
          fillUnits={controller?.level.fillUnits}
          inletFill={controller?.level.inletFill}
          drainAnim={controller?.level.drainAnim}
          rotorVal={controller?.rotor.value ?? 0}
          cipOn={controller?.cip.on ?? false}
          outletOpen={controller?.outlet.open ?? (config.open !== false)}
          rakeOn={controller?.rake.on ?? true}
          rakeRpm={controller?.rake.rpm ?? 4}
          flocRpm={controller?.floc.rpm ?? 22}
          sludgeValveOpen={controller?.sludge.valveOpen ?? false}
          sludgeBlanketPct={controller?.sludge.blanketPct ?? 24}
          jacketMode={jacketMode}
          doseMode={doseMode}
          coagDoseOn={controller?.dosing.on ?? false}
          fluidMotion={controller?.fluidMotion}
          translateX={-(layout.cardWidth * (1 - REACTOR_SCALE)) / 2}
          translateY={-(layout.cardHeight * (1 - REACTOR_SCALE)) / 2}
          scale={REACTOR_SCALE}
          onMouseDown={() => {}}
        />
        <div className="bp-reactor__ports">
          <VesselPortHandle
            id="inlet"
            port={layout.ports.inlet}
            connectable={editing && !inletLinked}
            title={t("controlPanel.inletPortHint")}
          />
          {hasOutlet ? (
            <VesselPortHandle
              id="outlet"
              port={layout.ports.outlet}
              connectable={editing && !outletLinked}
              title={t("controlPanel.outletPortHint")}
            />
          ) : null}
          {hasSludge && layout.ports.sludge ? (
            <VesselPortHandle
              id="sludge"
              port={layout.ports.sludge}
              connectable={editing && !sludgeLinked}
              title={t("processVessel.sludgePortHint")}
            />
          ) : null}
          {hasDose ? (
            <VesselPortHandle
              id="dose"
              port={layout.ports.dose}
              connectable={editing && !doseLinked}
              title={t("controlPanel.dosePortHint")}
            />
          ) : null}
          {hasJacket ? (
            <>
              <VesselPortHandle
                id="jacket_in"
                port={layout.ports.jacket_in}
                connectable={editing && !jacketInLinked}
                title={t("controlPanel.jacketInPortHint")}
              />
              <VesselPortHandle
                id="jacket_out"
                port={layout.ports.jacket_out}
                connectable={editing && !jacketOutLinked}
                title={t("controlPanel.jacketOutPortHint")}
              />
            </>
          ) : null}
        </div>
      </div>

      {displayOptions.showTags ? (
        tag ? (
          editing && canAdmin ? (
            <button
              type="button"
              className="bp-tag-plate nodrag nopan"
              title={t("tagging.assignTag")}
              onClick={(e) => {
                e.stopPropagation();
                openAssignTag(id);
              }}
            >
              {tag.full}
            </button>
          ) : (
            <span className="bp-tag-plate">{tag.full}</span>
          )
        ) : editing && isPrimary && canAdmin ? (
          <button
            type="button"
            className="bp-tag-plate bp-tag-plate--ghost nodrag nopan"
            onClick={(e) => {
              e.stopPropagation();
              openAssignTag(id);
            }}
          >
            + {t("tagging.tagShort")}
          </button>
        ) : null
      ) : null}

      {displayOptions.showTags && tag?.service ? (
        <span className="bp-reactor__service">{tag.service}</span>
      ) : null}

      <NodeToolbar
        isVisible={showTools}
        position={Position.Top}
        offset={12}
        className="nodrag nopan"
      >
        <div className="bp-reactor__top-tools">
          <button
            type="button"
            className="bp-reactor__tool-btn"
            onClick={() => cycleNozzle("inlet")}
          >
            {t("processVessel.inletNozzle")}: {config.piping.inlet}
          </button>
          {hasOutlet ? (
            <button
              type="button"
              className="bp-reactor__tool-btn"
              onClick={() => cycleNozzle("outlet")}
            >
              {t("processVessel.outletNozzle")}: {config.piping.outlet}
            </button>
          ) : null}
          {hasSludge ? (
            <button
              type="button"
              className="bp-reactor__tool-btn"
              onClick={() => cycleNozzle("sludge")}
            >
              {t("processVessel.sludgeNozzle")}: {config.piping.sludge}
            </button>
          ) : null}
          {hasAnyPipe ? (
            <button
              type="button"
              className="bp-reactor__tool-btn"
              title={`${t("controlPanel.alignUpstream")} (Ctrl+B)`}
              onClick={() => alignNode(id)}
            >
              {t("controlPanel.alignShort")}
            </button>
          ) : null}
        </div>
      </NodeToolbar>

      {docked && controller && controlsDock ? (
        <DockPortal target={controlsDock}>
          <ProcessVesselControls controller={controller} />
        </DockPortal>
      ) : null}
      {docked && controller && chartsDock && charts ? (
        <DockPortal target={chartsDock}>
          <ProcessVesselCharts
            deviceId={controller.device.id}
            config={config}
          />
        </DockPortal>
      ) : null}
    </div>
  );
}
