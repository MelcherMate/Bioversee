import { useMemo, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { Node, NodeProps } from "@xyflow/react";
import { PlcGlyph } from "../../../components/process-equipment/PlcGlyph";
import { canAdminDevice } from "../../../lib/devices";
import { parseControllerConfig } from "../../../lib/edgeController";
import { fittingDrawSize } from "../../../lib/pipeFittings";
import { parsePlantTag } from "../../../lib/plantTags";
import { PLC_LIBRARY_PLATFORMS } from "../../../lib/plcControl";
import { useBlueprint } from "./BlueprintContext";
import { FITTING_SCALE, type PipeFittingNodeData } from "./PipeFittingNode";
import "./PlcNode.css";

/**
 * Plant PLC cabinet on the planning board. It has no pipe ports; the
 * Control system layer draws its signal cables to every unit it controls.
 */
export default function PlcNode({ id, data }: NodeProps<Node<PipeFittingNodeData>>) {
  const { t } = useTranslation();
  const {
    editing,
    selectedId,
    selectedIds,
    displayOptions,
    openAssignTag,
    setPlcPlatform,
  } = useBlueprint();
  const controller = useMemo(
    () => parseControllerConfig(data.device.config),
    [data.device.config]
  );
  const tag = useMemo(
    () => parsePlantTag(data.device.config),
    [data.device.config]
  );
  const size = fittingDrawSize({ kind: "plc" });
  const half = size / 2;
  const selected = selectedIds.includes(id);
  const isPrimary = selectedId === id;
  const canAdmin = canAdminDevice(data.device.role);
  const showTools = editing && isPrimary && canAdmin;

  const onAssignTag = (event: MouseEvent) => {
    event.stopPropagation();
    openAssignTag(id);
  };

  return (
    <div
      className={[
        "bp-fitting",
        "is-kind-plc",
        editing ? "is-editing" : "",
        selected ? "is-selected" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ width: size * FITTING_SCALE, height: size * FITTING_SCALE }}
    >
      <svg
        className="bp-fitting__svg"
        width={size * FITTING_SCALE}
        height={size * FITTING_SCALE}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
      >
        <g transform={`translate(${half} ${half})`}>
          <PlcGlyph platform={controller.platform} modules={controller.modules} />
        </g>
      </svg>

      <div className="bp-fitting__footer">
        {displayOptions.showTags && tag ? (
          editing && canAdmin ? (
            <button
              type="button"
              className="bp-tag-plate nodrag nopan"
              title={t("tagging.assignTag")}
              onClick={onAssignTag}
            >
              {tag.full}
            </button>
          ) : (
            <span className="bp-tag-plate">{tag.full}</span>
          )
        ) : null}

        {showTools ? (
          <div className="bp-fitting__tools nodrag nopan">
            <div
              className="bp-plc__platforms"
              role="group"
              aria-label={t("piping.plcPlatform")}
            >
              {PLC_LIBRARY_PLATFORMS.map((item) => {
                const active = controller.platform === item.platform;
                return (
                  <button
                    key={item.platform}
                    type="button"
                    className={`bp-plc__platform${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    title={t(item.labelKey)}
                    onClick={(event) => {
                      event.stopPropagation();
                      setPlcPlatform(id, item.platform);
                    }}
                  >
                    {t(item.shortKey)}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="bp-fitting__rotate"
              onClick={onAssignTag}
              title={t("tagging.assignTag")}
              aria-label={t("tagging.assignTag")}
            >
              #
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
