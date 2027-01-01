import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  VESSEL_SHAPE_OPTIONS,
  vesselShapePreset,
  type VesselShapeId,
} from "../../../lib/bioreactorGeometry";
import {
  MEMBRANE_ARCHITECTURE_OPTIONS,
  MEMBRANE_ARCHITECTURE_PRESETS,
  type MembraneArchitecture,
} from "../../../lib/membraneReactorConfig";
import { DEVICE_TYPE_META } from "../../../lib/deviceIcons";
import { subscribeOpiNavigation } from "../../../lib/opiNavigation";
import {
  PIPE_FITTING_TILES,
  PROCESS_EQUIPMENT_TILES,
  type PipeBore,
  type PipeFittingCatalogItem,
  type PipeFittingTileKind,
} from "../../../lib/pipeFittings";
import {
  PORT_SENSOR_ITEMS,
  PORT_SENSOR_UNITS,
  type PortSensorKind,
  type PortSensorMeta,
} from "../../../lib/reactorPorts";
import {
  CLARIFIER_VARIANTS,
  CLARIFIER_VARIANT_META,
  STORAGE_TANK_VARIANTS,
  STORAGE_VARIANT_META,
  type ClarifierVariant,
  type ProcessVesselKind,
  type StorageTankVariant,
} from "../../../lib/processVesselConfig";
import MembraneLibraryPreview from "../../../components/membrane-bioreactor/MembraneLibraryPreview";
import ProcessVesselLibraryPreview from "../../../components/process-vessel/ProcessVesselLibraryPreview";
import PipeFittingSkeleton from "../../../components/PipeFittingSkeleton";
import { PipeSensorLibraryPreview } from "../../../components/PipeSensorGlyph";
import BioreactorLibraryPreview from "../../../components/VesselShapeSkeleton/BioreactorLibraryPreview";
import { setActiveLibraryDragPayload } from "./pipeSensorDropMath";
import "./DeviceLibrary.css";

export const DEVICE_LIBRARY_MIME = "application/x-bioversee-device";

export type DeviceLibraryPayload =
  | { type: "bioreactor"; vesselShape: VesselShapeId }
  | { type: "membrane_bioreactor"; architecture: MembraneArchitecture }
  | {
      type: "process_vessel";
      kind: ProcessVesselKind;
      variant: StorageTankVariant | ClarifierVariant;
    }
  | { type: "pipe_fitting"; kind: PipeFittingTileKind; bore: PipeBore }
  | { type: "pipe_sensor"; sensorKind: PortSensorKind };

type LibraryCategory = "reactors" | "equipment" | "piping" | "sensors";
type DockMode = "bottom" | "left" | "right" | "free";
type SnapPreview = "left" | "right" | "bottom" | null;

type StoredWindowState = {
  dock: DockMode;
  x: number;
  y: number;
  collapsed: boolean;
};

const STORAGE_KEY = "bv.library.window.v2";
const EDGE_SNAP_PX = 68;
const BOTTOM_SNAP_PX = 54;
const INSET = 12;

function loadWindowState(): StoredWindowState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { dock: "bottom", x: 24, y: 64, collapsed: false };
    const parsed = JSON.parse(raw) as Partial<StoredWindowState>;
    const dock: DockMode =
      parsed.dock === "left" ||
      parsed.dock === "right" ||
      parsed.dock === "free" ||
      parsed.dock === "bottom"
        ? parsed.dock
        : "bottom";
    return {
      dock,
      x: typeof parsed.x === "number" && Number.isFinite(parsed.x) ? parsed.x : 24,
      y: typeof parsed.y === "number" && Number.isFinite(parsed.y) ? parsed.y : 64,
      collapsed: Boolean(parsed.collapsed),
    };
  } catch {
    return { dock: "bottom", x: 24, y: 64, collapsed: false };
  }
}

function saveWindowState(next: StoredWindowState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore private / quota errors */
  }
}

type DeviceLibraryProps = {
  open: boolean;
  onPlacePayload?: (payload: DeviceLibraryPayload) => void;
  onDragEndPayload?: () => void;
};

const stopCanvasEvent = (event: SyntheticEvent) => {
  event.stopPropagation();
};

function DockIcon({ side }: { side: "left" | "bottom" | "right" }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <rect
        x="1.25"
        y="2"
        width="11.5"
        height="10"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      {side === "left" ? (
        <rect x="2.4" y="3.2" width="3.4" height="7.6" rx="0.8" fill="currentColor" />
      ) : null}
      {side === "right" ? (
        <rect x="8.2" y="3.2" width="3.4" height="7.6" rx="0.8" fill="currentColor" />
      ) : null}
      {side === "bottom" ? (
        <rect x="2.6" y="8.1" width="8.8" height="2.7" rx="0.8" fill="currentColor" />
      ) : null}
    </svg>
  );
}

function DeviceLibrary({
  open,
  onPlacePayload,
  onDragEndPayload,
}: DeviceLibraryProps) {
  const { t } = useTranslation();
  const bioreactorMeta = DEVICE_TYPE_META.bioreactor;
  const membraneMeta = DEVICE_TYPE_META.membrane_bioreactor;
  const [win, setWin] = useState<StoredWindowState>(loadWindowState);
  const [category, setCategory] = useState<LibraryCategory>("reactors");
  const [draggingWindow, setDraggingWindow] = useState(false);
  const [snapPreview, setSnapPreview] = useState<SnapPreview>(null);

  const windowRef = useRef<HTMLElement>(null);
  const dragSession = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    offsetX: number;
    offsetY: number;
    winW: number;
    winH: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    saveWindowState(win);
  }, [win]);

  useEffect(() => {
    return subscribeOpiNavigation((nav) => {
      if (nav.destination !== "plant_view") return;
      if (
        nav.target === "device_library" ||
        nav.target?.startsWith("library_")
      ) {
        setWin((prev) => (prev.collapsed ? { ...prev, collapsed: false } : prev));
        if (nav.target === "library_reactors") setCategory("reactors");
        else if (nav.target === "library_equipment") setCategory("equipment");
        else if (nav.target === "library_piping") setCategory("piping");
        else if (nav.target === "library_sensors") setCategory("sensors");
      }
    });
  }, []);

  const interactive = open && !win.collapsed;
  const isSideLayout = win.dock === "left" || win.dock === "right";

  const clampFreePos = useCallback((x: number, y: number, w: number, h: number) => {
    const parent = windowRef.current?.offsetParent as HTMLElement | null;
    const pw = parent?.clientWidth ?? window.innerWidth;
    const ph = parent?.clientHeight ?? window.innerHeight;
    const maxX = Math.max(INSET, pw - Math.min(w, pw - INSET * 2) - INSET);
    const maxY = Math.max(INSET, ph - Math.min(h, 52) - INSET);
    return {
      x: Math.min(maxX, Math.max(INSET, Math.round(x))),
      y: Math.min(maxY, Math.max(INSET, Math.round(y))),
    };
  }, []);

  const onHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    event.stopPropagation();

    const el = windowRef.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent) return;

    const elRect = el.getBoundingClientRect();
    dragSession.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      offsetX: event.clientX - elRect.left,
      offsetY: event.clientY - elRect.top,
      winW: elRect.width,
      winH: elRect.height,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onHeaderPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragSession.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.stopPropagation();

    const dx = event.clientX - session.startClientX;
    const dy = event.clientY - session.startClientY;
    if (!session.moved && Math.hypot(dx, dy) < 5) return;

    const parent = windowRef.current?.offsetParent as HTMLElement | null;
    if (!parent) return;
    const parentRect = parent.getBoundingClientRect();

    if (!session.moved) {
      session.moved = true;
      setDraggingWindow(true);
      // Keep grab anchor proportional if detaching from wide bottom bar.
      const maxDetachW = 460;
      if (session.offsetX > maxDetachW - 40) {
        session.offsetX = Math.min(session.offsetX, maxDetachW / 2);
      }
    }

    const relCursorX = event.clientX - parentRect.left;
    const relCursorY = event.clientY - parentRect.top;

    let nextSnap: SnapPreview = null;
    if (relCursorX <= EDGE_SNAP_PX) {
      nextSnap = "left";
    } else if (parentRect.width - relCursorX <= EDGE_SNAP_PX) {
      nextSnap = "right";
    } else if (
      parentRect.height - relCursorY <= BOTTOM_SNAP_PX &&
      Math.abs(relCursorX - parentRect.width / 2) < parentRect.width * 0.28
    ) {
      nextSnap = "bottom";
    }
    setSnapPreview(nextSnap);

    const nextPos = clampFreePos(
      relCursorX - session.offsetX,
      relCursorY - session.offsetY,
      Math.min(session.winW, 480),
      session.winH
    );
    setWin((prev) => ({
      ...prev,
      dock: "free",
      x: nextPos.x,
      y: nextPos.y,
    }));
  };

  const finishHeaderDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragSession.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const chosenSnap = snapPreview;
    dragSession.current = null;
    setDraggingWindow(false);
    setSnapPreview(null);

    if (session.moved && chosenSnap) {
      setWin((prev) => ({
        ...prev,
        dock: chosenSnap,
        collapsed: false,
      }));
    }
  };

  const setDock = (dock: DockMode) => {
    setWin((prev) => ({
      ...prev,
      dock,
      collapsed: false,
    }));
  };

  const toggleCollapsed = () => {
    setWin((prev) => ({ ...prev, collapsed: !prev.collapsed }));
  };

  const onBioreactorDragStart = (
    event: DragEvent<HTMLButtonElement>,
    vesselShape: VesselShapeId
  ) => {
    const payload: DeviceLibraryPayload = {
      type: "bioreactor",
      vesselShape,
    };
    setActiveLibraryDragPayload(payload);
    event.dataTransfer.setData(DEVICE_LIBRARY_MIME, JSON.stringify(payload));
    event.dataTransfer.setData("text/plain", vesselShape);
    event.dataTransfer.effectAllowed = "copy";
    event.currentTarget.classList.add("is-dragging");
  };

  const onMembraneDragStart = (
    event: DragEvent<HTMLButtonElement>,
    architecture: MembraneArchitecture
  ) => {
    const payload: DeviceLibraryPayload = {
      type: "membrane_bioreactor",
      architecture,
    };
    setActiveLibraryDragPayload(payload);
    event.dataTransfer.setData(DEVICE_LIBRARY_MIME, JSON.stringify(payload));
    event.dataTransfer.setData("text/plain", `membrane_bioreactor:${architecture}`);
    event.dataTransfer.effectAllowed = "copy";
    event.currentTarget.classList.add("is-dragging");
  };

  const onFittingDragStart = (
    event: DragEvent<HTMLButtonElement>,
    kind: PipeFittingTileKind
  ) => {
    const bore: PipeBore = "wide";
    const payload: DeviceLibraryPayload = {
      type: "pipe_fitting",
      kind,
      bore,
    };
    setActiveLibraryDragPayload(payload);
    event.dataTransfer.setData(DEVICE_LIBRARY_MIME, JSON.stringify(payload));
    event.dataTransfer.setData("text/plain", `pipe_fitting:${kind}:${bore}`);
    event.dataTransfer.effectAllowed = "copy";
    event.currentTarget.classList.add("is-dragging");
  };

  const onSensorDragStart = (
    event: DragEvent<HTMLButtonElement>,
    sensorKind: PortSensorKind
  ) => {
    const payload: DeviceLibraryPayload = {
      type: "pipe_sensor",
      sensorKind,
    };
    setActiveLibraryDragPayload(payload);
    event.dataTransfer.setData(DEVICE_LIBRARY_MIME, JSON.stringify(payload));
    event.dataTransfer.setData("text/plain", `pipe_sensor:${sensorKind}`);
    event.dataTransfer.effectAllowed = "copy";
    event.currentTarget.classList.add("is-dragging");
  };

  const onTileDragEnd = (event: DragEvent<HTMLButtonElement>) => {
    event.currentTarget.classList.remove("is-dragging");
    setActiveLibraryDragPayload(null);
    onDragEndPayload?.();
  };

  const renderFittingTiles = (items: PipeFittingCatalogItem[]) => (
    <div className="bp-library__tiles" role="list">
      {items.map((tile, index) => (
        <button
          key={tile.kind}
          type="button"
          role="listitem"
          className="bp-library__tile"
          style={{ "--bp-tile-i": index } as CSSProperties}
          draggable={interactive}
          tabIndex={interactive ? 0 : -1}
          onDragStart={(event) => onFittingDragStart(event, tile.kind)}
          onDragEnd={onTileDragEnd}
          onClick={() =>
            onPlacePayload?.({
              type: "pipe_fitting",
              kind: tile.kind,
              bore: "wide",
            })
          }
          aria-label={t(tile.labelKey)}
          title={t(tile.hintKey)}
        >
          <span className="bp-library__tile-figure">
            <PipeFittingSkeleton
              kind={tile.kind}
              bore="wide"
              height={68}
            />
          </span>
          <span className="bp-library__tile-name">{t(tile.labelKey)}</span>
        </button>
      ))}
    </div>
  );

  const renderSensorGroup = (items: PortSensorMeta[], startIndex: number) =>
    items.map((item, idx) => {
      const unit = PORT_SENSOR_UNITS[item.kind].unit;
      return (
        <button
          key={item.kind}
          type="button"
          role="listitem"
          className="bp-library__tile bp-library__tile--sensor"
          style={{ "--bp-tile-i": startIndex + idx } as CSSProperties}
          draggable={interactive}
          tabIndex={interactive ? 0 : -1}
          onDragStart={(event) => onSensorDragStart(event, item.kind)}
          onDragEnd={onTileDragEnd}
          onClick={() =>
            onPlacePayload?.({
              type: "pipe_sensor",
              sensorKind: item.kind,
            })
          }
          aria-label={t(item.labelKey)}
          title={t("piping.pipeSensorDropHint", { sensor: t(item.labelKey) })}
        >
          <span className="bp-library__tile-figure">
            <PipeSensorLibraryPreview sensorKind={item.kind} height={66} />
          </span>
          <span className="bp-library__tile-name">{t(item.labelKey)}</span>
          <span className="bp-library__tile-meta">
            {item.short}
            {unit ? ` · ${unit}` : ""}
          </span>
        </button>
      );
    });

  const probeSensors = PORT_SENSOR_ITEMS.filter((m) => m.mount === "probe");
  const pressureAndLevelSensors = PORT_SENSOR_ITEMS.filter(
    (m) => m.mount !== "probe"
  );

  const freeStyle: CSSProperties | undefined =
    win.dock === "free"
      ? {
          left: `${win.x}px`,
          top: `${win.y}px`,
        }
      : undefined;

  return (
    <>
      {open && snapPreview ? (
        <div
          className={`bp-library-snap is-${snapPreview}`}
          aria-hidden="true"
        />
      ) : null}

      <aside
        ref={windowRef}
        style={freeStyle}
        onWheel={stopCanvasEvent}
        onPointerDown={stopCanvasEvent}
        className={[
          "bp-library",
          `is-dock-${win.dock}`,
          isSideLayout ? "is-vertical" : "is-horizontal",
          open ? "is-open" : "",
          win.collapsed ? "is-collapsed" : "",
          draggingWindow ? "is-dragging-window" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        aria-label={t("controlPanel.deviceLibrary")}
        aria-hidden={!open}
      >
        <div className="bp-library__window" data-tour="device-library">
          {/* Desktop window titlebar — drag anywhere on this bar or snap to sides */}
          <div
            className="bp-library__titlebar"
            onPointerDown={onHeaderPointerDown}
            onPointerMove={onHeaderPointerMove}
            onPointerUp={finishHeaderDrag}
            onPointerCancel={finishHeaderDrag}
            onDoubleClick={toggleCollapsed}
          >
            <div className="bp-library__title-wrap">
              <span className="bp-library__grip" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
              <span className="bp-library__title">
                {t("controlPanel.deviceLibrary")}
              </span>
            </div>

            <div className="bp-library__win-actions">
              <button
                type="button"
                className={`bp-library__win-btn ${win.dock === "left" ? "is-active" : ""}`}
                onClick={() => setDock("left")}
                title={t("piping.dockLeft")}
                aria-label={t("piping.dockLeft")}
                tabIndex={open ? 0 : -1}
              >
                <DockIcon side="left" />
              </button>
              <button
                type="button"
                className={`bp-library__win-btn ${win.dock === "bottom" ? "is-active" : ""}`}
                onClick={() => setDock("bottom")}
                title={t("piping.dockBottom")}
                aria-label={t("piping.dockBottom")}
                tabIndex={open ? 0 : -1}
              >
                <DockIcon side="bottom" />
              </button>
              <button
                type="button"
                className={`bp-library__win-btn ${win.dock === "right" ? "is-active" : ""}`}
                onClick={() => setDock("right")}
                title={t("piping.dockRight")}
                aria-label={t("piping.dockRight")}
                tabIndex={open ? 0 : -1}
              >
                <DockIcon side="right" />
              </button>
              <span className="bp-library__win-sep" aria-hidden="true" />
              <button
                type="button"
                className="bp-library__win-btn"
                onClick={toggleCollapsed}
                aria-expanded={open && !win.collapsed}
                title={
                  win.collapsed
                    ? t("controlPanel.showDeviceLibrary")
                    : t("controlPanel.hideDeviceLibrary")
                }
                aria-label={
                  win.collapsed
                    ? t("controlPanel.showDeviceLibrary")
                    : t("controlPanel.hideDeviceLibrary")
                }
                tabIndex={open ? 0 : -1}
              >
                {win.collapsed ? "+" : "—"}
              </button>
            </div>
          </div>

          {!win.collapsed ? (
            <div className="bp-library__body" id="bp-library-panel">
              <div className="bp-library__toolbar">
                <div
                  className="bp-library__tabs"
                  role="tablist"
                  aria-label={t("controlPanel.deviceTypes")}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === "reactors"}
                    className={`bp-library__tab ${category === "reactors" ? "is-active" : ""}`}
                    tabIndex={interactive ? 0 : -1}
                    onClick={() => setCategory("reactors")}
                  >
                    {t("controlPanel.reactorsSection")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === "equipment"}
                    className={`bp-library__tab ${category === "equipment" ? "is-active" : ""}`}
                    tabIndex={interactive ? 0 : -1}
                    onClick={() => setCategory("equipment")}
                  >
                    {t("piping.equipmentSection")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === "piping"}
                    className={`bp-library__tab ${category === "piping" ? "is-active" : ""}`}
                    tabIndex={interactive ? 0 : -1}
                    onClick={() => setCategory("piping")}
                  >
                    {t("piping.section")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === "sensors"}
                    className={`bp-library__tab ${category === "sensors" ? "is-active" : ""}`}
                    tabIndex={interactive ? 0 : -1}
                    onClick={() => setCategory("sensors")}
                  >
                    {t("piping.sensorsSection")}
                  </button>
                </div>
              </div>

              <div className="bp-library__stage">
                {category === "reactors" ? (
                  <div className="bp-library__tiles" role="list">
                    <p className="bp-library__group-label" role="presentation">
                      {t(bioreactorMeta.labelKey)}
                    </p>
                    {VESSEL_SHAPE_OPTIONS.map((shapeId, index) => {
                      const preset = vesselShapePreset(shapeId);
                      return (
                        <button
                          key={`br-${shapeId}`}
                          type="button"
                          role="listitem"
                          className="bp-library__tile"
                          style={{ "--bp-tile-i": index } as CSSProperties}
                          draggable={interactive}
                          tabIndex={interactive ? 0 : -1}
                          onDragStart={(event) =>
                            onBioreactorDragStart(event, shapeId)
                          }
                          onDragEnd={onTileDragEnd}
                          onClick={() =>
                            onPlacePayload?.({
                              type: "bioreactor",
                              vesselShape: shapeId,
                            })
                          }
                          aria-label={`${t(bioreactorMeta.labelKey)} · ${t(preset.labelKey)}`}
                          title={t(preset.hintKey)}
                        >
                          <span className="bp-library__tile-figure">
                            <BioreactorLibraryPreview shape={shapeId} height={68} />
                          </span>
                          <span className="bp-library__tile-name">
                            {t(preset.labelKey)}
                          </span>
                        </button>
                      );
                    })}
                    <p className="bp-library__group-label" role="presentation">
                      {t(membraneMeta.labelKey)}
                    </p>
                    {MEMBRANE_ARCHITECTURE_OPTIONS.map((archId, index) => {
                      const preset = MEMBRANE_ARCHITECTURE_PRESETS[archId];
                      return (
                        <button
                          key={`mbr-${archId}`}
                          type="button"
                          role="listitem"
                          className="bp-library__tile"
                          style={
                            {
                              "--bp-tile-i":
                                VESSEL_SHAPE_OPTIONS.length + index,
                            } as CSSProperties
                          }
                          draggable={interactive}
                          tabIndex={interactive ? 0 : -1}
                          onDragStart={(event) =>
                            onMembraneDragStart(event, archId)
                          }
                          onDragEnd={onTileDragEnd}
                          onClick={() =>
                            onPlacePayload?.({
                              type: "membrane_bioreactor",
                              architecture: archId,
                            })
                          }
                          aria-label={`${t(membraneMeta.labelKey)} · ${t(preset.labelKey)}`}
                          title={t(preset.hintKey)}
                        >
                          <span className="bp-library__tile-figure">
                            <MembraneLibraryPreview
                              architecture={archId}
                              height={68}
                            />
                          </span>
                          <span className="bp-library__tile-name">
                            {t(preset.labelKey)}
                          </span>
                        </button>
                      );
                    })}
                    <p className="bp-library__group-label" role="presentation">
                      {t("piping.storageTank")}
                    </p>
                    {STORAGE_TANK_VARIANTS.map((variant, index) => {
                      const preset = STORAGE_VARIANT_META[variant];
                      const payload: DeviceLibraryPayload = {
                        type: "process_vessel",
                        kind: "storage_tank",
                        variant,
                      };
                      return (
                        <button
                          key={`st-${variant}`}
                          type="button"
                          role="listitem"
                          className="bp-library__tile"
                          style={
                            {
                              "--bp-tile-i":
                                VESSEL_SHAPE_OPTIONS.length +
                                MEMBRANE_ARCHITECTURE_OPTIONS.length +
                                index,
                            } as CSSProperties
                          }
                          draggable={interactive}
                          tabIndex={interactive ? 0 : -1}
                          onDragStart={(event) => {
                            setActiveLibraryDragPayload(payload);
                            event.dataTransfer.effectAllowed = "copy";
                            event.dataTransfer.setData(
                              DEVICE_LIBRARY_MIME,
                              JSON.stringify(payload)
                            );
                          }}
                          onDragEnd={onTileDragEnd}
                          onClick={() => onPlacePayload?.(payload)}
                          aria-label={`${t("piping.storageTank")} · ${t(preset.labelKey)}`}
                          title={t(preset.hintKey)}
                        >
                          <span className="bp-library__tile-figure">
                            <ProcessVesselLibraryPreview
                              kind="storage_tank"
                              variant={variant}
                              height={68}
                            />
                          </span>
                          <span className="bp-library__tile-name">
                            {t(preset.labelKey)}
                          </span>
                        </button>
                      );
                    })}
                    <p className="bp-library__group-label" role="presentation">
                      {t("piping.clarifier")}
                    </p>
                    {CLARIFIER_VARIANTS.map((variant, index) => {
                      const preset = CLARIFIER_VARIANT_META[variant];
                      const payload: DeviceLibraryPayload = {
                        type: "process_vessel",
                        kind: "clarifier",
                        variant,
                      };
                      return (
                        <button
                          key={`cl-${variant}`}
                          type="button"
                          role="listitem"
                          className="bp-library__tile"
                          style={
                            {
                              "--bp-tile-i":
                                VESSEL_SHAPE_OPTIONS.length +
                                MEMBRANE_ARCHITECTURE_OPTIONS.length +
                                STORAGE_TANK_VARIANTS.length +
                                index,
                            } as CSSProperties
                          }
                          draggable={interactive}
                          tabIndex={interactive ? 0 : -1}
                          onDragStart={(event) => {
                            setActiveLibraryDragPayload(payload);
                            event.dataTransfer.effectAllowed = "copy";
                            event.dataTransfer.setData(
                              DEVICE_LIBRARY_MIME,
                              JSON.stringify(payload)
                            );
                          }}
                          onDragEnd={onTileDragEnd}
                          onClick={() => onPlacePayload?.(payload)}
                          aria-label={`${t("piping.clarifier")} · ${t(preset.labelKey)}`}
                          title={t(preset.hintKey)}
                        >
                          <span className="bp-library__tile-figure">
                            <ProcessVesselLibraryPreview
                              kind="clarifier"
                              variant={variant}
                              height={68}
                            />
                          </span>
                          <span className="bp-library__tile-name">
                            {t(preset.labelKey)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : category === "equipment" ? (
                  renderFittingTiles(PROCESS_EQUIPMENT_TILES)
                ) : category === "piping" ? (
                  renderFittingTiles(PIPE_FITTING_TILES)
                ) : (
                  <div className="bp-library__tiles" role="list">
                    <p className="bp-library__drop-banner" role="note">
                      {t("piping.pipeSensorBanner")}
                    </p>
                    <p className="bp-library__group-label" role="presentation">
                      {t("ports.group.probe")}
                    </p>
                    {renderSensorGroup(probeSensors, 0)}
                    <p className="bp-library__group-label" role="presentation">
                      {t("piping.sensorsPressureLevelGroup")}
                    </p>
                    {renderSensorGroup(
                      pressureAndLevelSensors,
                      probeSensors.length
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}

export default DeviceLibrary;
