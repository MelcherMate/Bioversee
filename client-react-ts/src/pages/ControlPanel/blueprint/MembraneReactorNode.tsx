import {
  useEffect,
  useMemo,
  useRef,
  useState,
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
import MembraneReactorCard from "../../../components/membrane-bioreactor/MembraneReactorCard";
import MembraneReactorCharts, {
  hasMembraneReactorCharts,
} from "../../../components/membrane-bioreactor/MembraneReactorCharts";
import MembraneReactorControls from "../../../components/membrane-bioreactor/MembraneReactorControls";
import {
  layoutMembraneReactor,
  type MembraneReactorLayout,
} from "../../../components/membrane-bioreactor/membraneReactorLayout";
import { useMembraneReactorController } from "../../../components/membrane-bioreactor/useMembraneReactorController";
import { canAdminDevice } from "../../../lib/devices";
import {
  MEMBRANE_ARCHITECTURE_PRESETS,
  parseMembraneReactorConfig,
} from "../../../lib/membraneReactorConfig";
import { parsePlantTag } from "../../../lib/plantTags";
import { useBlueprint } from "./BlueprintContext";
import PipeDirectionPicker from "./PipeDirectionPicker";
import { REACTOR_SCALE, type PipePortId, type ReactorNodeData } from "./ReactorNode";

const SIDE_POSITION: Record<PipePortSide, Position> = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom,
};

function MembranePortHandle({
  id,
  port,
  connectable,
  title,
}: {
  id: PipePortId | "permeate";
  port: PipePort;
  layout: MembraneReactorLayout;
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

function NameField({ id, name }: { id: string; name: string }) {
  const { t } = useTranslation();
  const { renameDevice, nameFocus } = useBlueprint();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(name);

  useEffect(() => {
    setDraft(name);
  }, [name]);

  useEffect(() => {
    if (nameFocus?.id !== id) return;
    const input = inputRef.current;
    input?.focus();
    input?.select();
  }, [nameFocus, id]);

  const commit = () => {
    const next = draft.trim();
    if (!next || next === name) {
      setDraft(name);
      return;
    }
    renameDevice(id, next);
  };

  return (
    <label
      className="bp-reactor__name is-editable nodrag nopan"
      data-value={draft}
    >
      <input
        ref={inputRef}
        className="bp-reactor__name-input"
        value={draft}
        size={1}
        maxLength={80}
        spellCheck={false}
        aria-label={t("deviceSettings.deviceName")}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setDraft(name);
            requestAnimationFrame(() => inputRef.current?.blur());
          }
        }}
      />
    </label>
  );
}

export default function MembraneReactorNode({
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
    setPiping,
    nameFocus,
    alignNode,
    openAssignTag,
    reactorUtilities,
  } = useBlueprint();

  const utilitySupply = reactorUtilities.get(id);
  const controller = useMembraneReactorController(
    data.device,
    user,
    utilitySupply
  );

  const config = useMemo(
    () => parseMembraneReactorConfig(data.device.config),
    [data.device.config]
  );
  const tag = useMemo(
    () => parsePlantTag(data.device.config),
    [data.device.config]
  );
  const hasInternalMembrane =
    MEMBRANE_ARCHITECTURE_PRESETS[config.architecture].hasInternalMembrane;
  const piping = config.piping;
  const layout = useMemo(
    () => layoutMembraneReactor(config.architecture, piping),
    [config.architecture, piping]
  );

  const width = layout.cardWidth * REACTOR_SCALE;
  const height = layout.cardHeight * REACTOR_SCALE;
  const selected = selectedIds.includes(id);
  const isPrimary = selectedId === id;
  const docked = dockedId === id;
  const canAdmin = canAdminDevice(data.device.role);
  const showPiping = editing && isPrimary && canAdmin;
  // Names are not drawn on the canvas; the field only appears to rename.
  const showName = nameFocus?.id === id;
  const charts = controller ? hasMembraneReactorCharts(config.equipment) : false;

  const links = useNodeConnections();
  const portLinked = (portId: string) =>
    links.some(
      (c) =>
        (c.source === id && c.sourceHandle === portId) ||
        (c.target === id && c.targetHandle === portId)
    );

  const inletLinked = portLinked("inlet");
  const outletLinked = portLinked("outlet");
  const permeateLinked = portLinked("permeate");
  const jacketInLinked = portLinked("jacket_in");
  const jacketOutLinked = portLinked("jacket_out");
  const airLinked = portLinked("air");
  const doseLinked = portLinked("dose");
  const hasAnyPipe =
    inletLinked ||
    outletLinked ||
    permeateLinked ||
    jacketInLinked ||
    jacketOutLinked ||
    airLinked ||
    doseLinked;

  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, layout, config.equipment, hasInternalMembrane, updateNodeInternals]);

  return (
    <div className={`bp-reactor ${selected ? "is-selected" : ""}`}>
      <div className="bp-reactor__stage" style={{ width, height }} aria-hidden>
        {controller ? (
          <MembraneReactorCard
            {...controller.vesselProps}
            translateX={-(layout.cardWidth * (1 - REACTOR_SCALE)) / 2}
            translateY={-(layout.cardHeight * (1 - REACTOR_SCALE)) / 2}
            scale={REACTOR_SCALE}
            onMouseDown={() => {}}
          />
        ) : (
          <span className="bp-reactor__loading">{t("common.loading")}</span>
        )}
        <div className="bp-reactor__ports">
          <MembranePortHandle
            id="inlet"
            port={layout.ports.inlet}
            layout={layout}
            connectable={editing && !inletLinked}
            title={t("controlPanel.inletPortHint")}
          />
          {config.equipment.outflow ? (
            <MembranePortHandle
              id="outlet"
              port={layout.ports.outlet}
              layout={layout}
              connectable={editing && !outletLinked}
              title={t("controlPanel.outletPortHint")}
            />
          ) : null}
          {hasInternalMembrane && config.equipment.permeate_pump ? (
            <MembranePortHandle
              id="permeate"
              port={layout.ports.permeate}
              layout={layout}
              connectable={editing && !permeateLinked}
              title={t("controlPanel.permeatePortHint")}
            />
          ) : null}
          {config.equipment.thermal_jacket ? (
            <>
              <MembranePortHandle
                id="jacket_in"
                port={layout.ports.jacket_in}
                layout={layout}
                connectable={editing && !jacketInLinked}
                title={t("controlPanel.jacketInPortHint")}
              />
              <MembranePortHandle
                id="jacket_out"
                port={layout.ports.jacket_out}
                layout={layout}
                connectable={editing && !jacketOutLinked}
                title={t("controlPanel.jacketOutPortHint")}
              />
            </>
          ) : null}
          {config.equipment.aerator ? (
            <MembranePortHandle
              id="air"
              port={layout.ports.air}
              layout={layout}
              connectable={editing && !airLinked}
              title={t("controlPanel.airPortHint")}
            />
          ) : null}
          {config.equipment.dosing ? (
            <MembranePortHandle
              id="dose"
              port={layout.ports.dose}
              layout={layout}
              connectable={editing && !doseLinked}
              title={t("controlPanel.dosePortHint")}
            />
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

      {showName ? (
        editing && canAdmin ? (
          <NameField id={id} name={data.device.name} />
        ) : (
          <span className="bp-reactor__name">{data.device.name}</span>
        )
      ) : null}
      {displayOptions.showTags && tag?.service ? (
        <span className="bp-reactor__service">{tag.service}</span>
      ) : null}

      <NodeToolbar
        isVisible={showPiping}
        position={Position.Top}
        offset={12}
        className="nodrag nopan"
      >
        <div className="bp-reactor__top-tools">
          <PipeDirectionPicker
            end="inlet"
            value={piping.inlet}
            onChange={(inlet) => setPiping(id, { ...piping, inlet })}
          />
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
      {config.equipment.outflow ? (
        <NodeToolbar
          isVisible={showPiping}
          position={Position.Bottom}
          offset={12}
          className="nodrag nopan"
        >
          <PipeDirectionPicker
            end="outlet"
            value={piping.outlet}
            onChange={(outlet) => setPiping(id, { ...piping, outlet })}
          />
        </NodeToolbar>
      ) : null}

      {docked && controller && controlsDock ? (
        <DockPortal target={controlsDock}>
          <MembraneReactorControls controller={controller} />
        </DockPortal>
      ) : null}
      {docked && controller && chartsDock && charts ? (
        <DockPortal target={chartsDock}>
          <MembraneReactorCharts
            deviceId={controller.device.id}
            equipment={config.equipment}
          />
        </DockPortal>
      ) : null}
    </div>
  );
}
