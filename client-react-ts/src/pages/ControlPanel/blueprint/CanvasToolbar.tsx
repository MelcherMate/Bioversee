import { GridOutline } from "react-ionicons";
import { useTranslation } from "react-i18next";

export const CANVAS_GRID_GAP = 18;

type CanvasToolbarProps = {
  snapToGrid: boolean;
  onSnapToGridChange: (next: boolean) => void;
  canAlign: boolean;
  alignMode: "node" | "pipe" | "all";
  onAlign: () => void;
  canTagSelected: boolean;
  onAssignTagSelected: () => void;
};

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

/**
 * Compact top-center canvas chrome:
 * 1. Snap to grid toggle
 * 2. Aspen Plus-style Align to upstream (`Ctrl+B`)
 * 3. AutoCAD Plant 3D-style Assign Tag (`#`)
 */
export default function CanvasToolbar({
  snapToGrid,
  onSnapToGridChange,
  canAlign,
  alignMode,
  onAlign,
  canTagSelected,
  onAssignTagSelected,
}: CanvasToolbarProps) {
  const { t } = useTranslation();

  const alignLabel =
    alignMode === "node"
      ? t("controlPanel.alignUpstream")
      : alignMode === "pipe"
        ? t("controlPanel.alignPipe")
        : t("controlPanel.alignAllPipes");

  return (
    <div
      className="bp-canvas-toolbar"
      role="toolbar"
      aria-label={t("controlPanel.canvasToolbar")}
    >
      <div className="bp-canvas-toolbar__group">
        <button
          type="button"
          className={[
            "bp-canvas-toolbar__btn",
            snapToGrid ? "is-active" : "",
          ]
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

        <span className="bp-canvas-toolbar__sep" aria-hidden="true" />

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
      </div>
    </div>
  );
}
