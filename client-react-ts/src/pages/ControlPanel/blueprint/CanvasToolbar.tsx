import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GridOutline } from "react-ionicons";
import { useDialogFit } from "../../../lib/useDialogFit";
import type { CanvasDisplayOptions } from "./BlueprintContext";
import { CANVAS_LAYERS, type CanvasLayer } from "./canvasLayers";

const LAYER_NAME: Record<CanvasLayer, string> = {
  water: "controlPanel.layerWater",
  air: "controlPanel.layerAir",
  thermal: "controlPanel.layerThermal",
};

export const CANVAS_GRID_GAP = 18;

type CanvasToolbarProps = {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  historyBusy: boolean;
  onUndo: () => void;
  onRedo: () => void;
  snapToGrid: boolean;
  onSnapToGridChange: (next: boolean) => void;
  canAlign: boolean;
  alignMode: "node" | "pipe" | "all" | "selection";
  onAlign: () => void;
  canTagSelected: boolean;
  onAssignTagSelected: () => void;
  displayOptions: CanvasDisplayOptions;
  onDisplayOptionsChange: (next: CanvasDisplayOptions) => void;
};

function UndoIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.2 4.2L2.8 7.5L6.2 10.8"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3.2 7.5H9.8C11.9 7.5 13.5 9.1 13.5 11.1C13.5 11.9 13.2 12.6 12.8 13.1"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
      />
    </svg>
  );
}

function RedoIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M9.8 4.2L13.2 7.5L9.8 10.8"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12.8 7.5H6.2C4.1 7.5 2.5 9.1 2.5 11.1C2.5 11.9 2.8 12.6 3.2 13.1"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Crisp Aspen Plus-style block/stream alignment icon (16×16). */
function AlignUpstreamIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="1.5"
        y="4.5"
        width="4"
        height="7"
        rx="1"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect
        x="10.5"
        y="4.5"
        width="4"
        height="7"
        rx="1"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M5.5 8H10.5M8.4 6.1L10.3 8L8.4 9.9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Crisp AutoCAD Plant 3D P&ID tag plate icon (16×16). */
function TagPlateIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="1.5"
        y="3.5"
        width="13"
        height="9"
        rx="1.8"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M5.2 6.2L4.4 9.8M8.1 6.2L7.3 9.8M4.1 7.3H8.5M3.9 8.8H8.3M10.4 6.5H12.1M10.4 9.5H12.1"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Speech-bubble tooltip icon (16×16). */
function TooltipIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.2 2.8H12.8C13.7 2.8 14.4 3.5 14.4 4.4V9.6C14.4 10.5 13.7 11.2 12.8 11.2H8.6L5.6 13.6V11.2H3.2C2.3 11.2 1.6 10.5 1.6 9.6V4.4C1.6 3.5 2.3 2.8 3.2 2.8Z"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path
        d="M8 5.4V5.5M8 7.2V9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function VisibilityEyeIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M1.5 8C2.8 5.1 5.2 3.6 8 3.6C10.8 3.6 13.2 5.1 14.5 8C13.2 10.9 10.8 12.4 8 12.4C5.2 12.4 2.8 10.9 1.5 8Z"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2.1" stroke="currentColor" strokeWidth="1.45" />
    </svg>
  );
}

/**
 * Compact top-center canvas chrome:
 * 1. Back (Undo) & Forward (Redo)
 * 2. Snap to grid toggle
 * 3. Aspen Plus-style Align to upstream (`Ctrl+B`)
 * 4. AutoCAD Plant 3D-style Assign Tag (`#`)
 * 5. Labels & Status Signs visibility menu (Tags / Device Names / On-Open-Off-Closed)
 */
export default function CanvasToolbar({
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  historyBusy,
  onUndo,
  onRedo,
  snapToGrid,
  onSnapToGridChange,
  canAlign,
  alignMode,
  onAlign,
  canTagSelected,
  onAssignTagSelected,
  displayOptions,
  onDisplayOptionsChange,
}: CanvasToolbarProps) {
  const { t } = useTranslation();
  const labelsFitRef = useDialogFit();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        menuWrapRef.current &&
        event.target instanceof Node &&
        !menuWrapRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const alignLabel =
    alignMode === "selection"
      ? t("controlPanel.alignSelection")
      : alignMode === "node"
        ? t("controlPanel.alignUpstream")
        : alignMode === "pipe"
          ? t("controlPanel.alignPipe")
          : t("controlPanel.alignAllPipes");

  const undoTitle = undoLabel
    ? `${t("controlPanel.undoAction", { action: undoLabel })} (Ctrl+Z)`
    : `${t("controlPanel.undo")} (Ctrl+Z)`;
  const redoTitle = redoLabel
    ? `${t("controlPanel.redoAction", { action: redoLabel })} (Ctrl+Y)`
    : `${t("controlPanel.redo")} (Ctrl+Y)`;

  const visibleLayers = CANVAS_LAYERS.filter(
    (layer) => displayOptions.layers[layer],
  ).length;
  const allLayersOn = visibleLayers === CANVAS_LAYERS.length;
  const anyHidden = !displayOptions.showTags || !allLayersOn;
  const setLayer = (layer: CanvasLayer, on: boolean) =>
    onDisplayOptionsChange({
      ...displayOptions,
      layers: { ...displayOptions.layers, [layer]: on },
    });
  const setAllLayers = (on: boolean) =>
    onDisplayOptionsChange({
      ...displayOptions,
      layers: { water: on, air: on, thermal: on },
    });

  return (
    <div
      className="bp-canvas-toolbar"
      role="toolbar"
      aria-label={t("controlPanel.canvasToolbar")}
    >
      <div className="bp-canvas-toolbar__group">
        <button
          type="button"
          className="bp-canvas-toolbar__btn"
          disabled={!canUndo || historyBusy}
          aria-label={undoTitle}
          title={undoTitle}
          onClick={onUndo}
        >
          <span className="bp-canvas-toolbar__icon" aria-hidden="true">
            <UndoIcon />
          </span>
        </button>

        <button
          type="button"
          className="bp-canvas-toolbar__btn"
          disabled={!canRedo || historyBusy}
          aria-label={redoTitle}
          title={redoTitle}
          onClick={onRedo}
        >
          <span className="bp-canvas-toolbar__icon" aria-hidden="true">
            <RedoIcon />
          </span>
        </button>

        <span className="bp-canvas-toolbar__sep" aria-hidden="true" />

        <button
          type="button"
          className={["bp-canvas-toolbar__btn", snapToGrid ? "is-active" : ""]
            .filter(Boolean)
            .join(" ")}
          aria-pressed={snapToGrid}
          aria-label={t("controlPanel.snapToGrid")}
          title={t("controlPanel.snapToGrid")}
          onClick={() => onSnapToGridChange(!snapToGrid)}
        >
          <span className="bp-canvas-toolbar__icon" aria-hidden="true">
            <GridOutline color="currentColor" height="16px" width="16px" />
          </span>
        </button>

        <button
          type="button"
          className="bp-canvas-toolbar__btn bp-canvas-toolbar__btn--labeled"
          disabled={!canAlign}
          aria-label={alignLabel}
          title={`${alignLabel} (Ctrl+B)`}
          onClick={onAlign}
        >
          <span className="bp-canvas-toolbar__icon" aria-hidden="true">
            <AlignUpstreamIcon />
          </span>
          <span className="bp-canvas-toolbar__text">
            {alignMode === "all"
              ? t("controlPanel.alignAllShort")
              : alignMode === "selection"
                ? t("controlPanel.alignSelectionShort")
                : t("controlPanel.alignShort")}
          </span>
        </button>

        <button
          type="button"
          className="bp-canvas-toolbar__btn bp-canvas-toolbar__btn--labeled"
          disabled={!canTagSelected}
          aria-label={t("tagging.assignTag")}
          title={
            canTagSelected
              ? t("tagging.assignTag")
              : t("tagging.selectUnitToTag")
          }
          onClick={onAssignTagSelected}
        >
          <span className="bp-canvas-toolbar__icon" aria-hidden="true">
            <TagPlateIcon />
          </span>
          <span className="bp-canvas-toolbar__text">
            {t("tagging.tagShort")}
          </span>
        </button>

        <button
          type="button"
          className={[
            "bp-canvas-toolbar__btn",
            "bp-canvas-toolbar__btn--labeled",
            displayOptions.showTooltips ? "is-active" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          aria-pressed={displayOptions.showTooltips}
          aria-label={t("controlPanel.tooltipsToggle")}
          title={t("controlPanel.tooltipsToggle")}
          onClick={() =>
            onDisplayOptionsChange({
              ...displayOptions,
              showTooltips: !displayOptions.showTooltips,
            })
          }
        >
          <span className="bp-canvas-toolbar__icon" aria-hidden="true">
            <TooltipIcon />
          </span>
          <span className="bp-canvas-toolbar__text">
            {t("controlPanel.tooltipsShort")}
          </span>
        </button>

        <span className="bp-canvas-toolbar__sep" aria-hidden="true" />

        <div className="bp-canvas-toolbar__menu-wrap" ref={menuWrapRef}>
          <button
            type="button"
            className={[
              "bp-canvas-toolbar__btn",
              "bp-canvas-toolbar__btn--labeled",
              menuOpen || anyHidden ? "is-active" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            aria-expanded={menuOpen}
            aria-haspopup="dialog"
            aria-label={t("controlPanel.labelsMenu")}
            title={t("controlPanel.labelsMenu")}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="bp-canvas-toolbar__icon" aria-hidden="true">
              <VisibilityEyeIcon />
            </span>
            <span className="bp-canvas-toolbar__text">
              {t("controlPanel.labelsShort")}
            </span>
            {anyHidden ? (
              <span className="bp-canvas-toolbar__dot" aria-hidden="true" />
            ) : null}
          </button>

          {menuOpen ? (
            <div
              className="bp-labels-popover bv-popover"
              ref={labelsFitRef}
              role="dialog"
              aria-label={t("controlPanel.labelsMenu")}
            >
              <p className="bp-labels-popover__title">
                {t("controlPanel.labelsMenuTitle")}
              </p>

              <label className="bp-labels-popover__row">
                <span className="bp-labels-popover__name">
                  {t("controlPanel.toggleShowTags")}
                </span>
                <input
                  type="checkbox"
                  className="bp-labels-popover__switch"
                  checked={displayOptions.showTags}
                  onChange={(e) =>
                    onDisplayOptionsChange({
                      ...displayOptions,
                      showTags: e.target.checked,
                    })
                  }
                />
              </label>

              <p className="bp-labels-popover__section">
                {t("controlPanel.layersTitle")}
              </p>

              <label className="bp-labels-popover__row">
                <span className="bp-labels-popover__name">
                  {t("controlPanel.layerAll")}
                </span>
                <input
                  type="checkbox"
                  className="bp-labels-popover__switch"
                  checked={allLayersOn}
                  ref={(el) => {
                    // Mixed state when only some layers are on.
                    if (el)
                      el.indeterminate = visibleLayers > 0 && !allLayersOn;
                  }}
                  onChange={() => setAllLayers(!allLayersOn)}
                />
              </label>

              {CANVAS_LAYERS.map((layer) => (
                <label key={layer} className="bp-labels-popover__row">
                  <span className="bp-labels-popover__name">
                    {t(LAYER_NAME[layer])}
                  </span>
                  <input
                    type="checkbox"
                    className="bp-labels-popover__switch"
                    checked={displayOptions.layers[layer]}
                    onChange={(e) => setLayer(layer, e.target.checked)}
                  />
                </label>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
