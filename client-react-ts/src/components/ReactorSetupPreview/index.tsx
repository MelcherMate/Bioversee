import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BioreactorConfig } from "../../lib/bioreactorGeometry";
import {
  MEMBRANE_ARCHITECTURE_PRESETS,
  type MembraneReactorConfig,
} from "../../lib/membraneReactorConfig";
import BioreactorCard, {
  CARD_HEIGHT,
  CARD_WIDTH,
} from "../Canvas/BioreactorCard";
import type { EquipmentChecklistOption } from "../EquipmentChecklist";
import MembraneReactorCard from "../membrane-bioreactor/MembraneReactorCard";
import {
  PMR_CARD_HEIGHT,
  PMR_CARD_WIDTH,
} from "../membrane-bioreactor/membraneReactorLayout";
import type { DrainVisualState } from "../pressure-vessel/useDrainAnimation";
import "./ReactorSetupPreview.css";

export type PreviewReactorType = "bioreactor" | "membrane_bioreactor";

type ReactorSetupPreviewProps = {
  deviceType: PreviewReactorType;
  bioreactorConfig: BioreactorConfig;
  pmrConfig: MembraneReactorConfig;
  options: EquipmentChecklistOption[];
  highlightedKey: string | null;
  suppressedGhostKey?: string | null;
  onHoverKey: (key: string | null) => void;
  onToggleKey?: (key: string) => void;
  disabled?: boolean;
  /** Lid port picked in the ports editor (highlighted in the drawing). */
  activePort?: number | null;
  /** A port was clicked in the drawing. */
  onPortClick?: (index: number) => void;
};

export default function ReactorSetupPreview({
  deviceType,
  bioreactorConfig,
  pmrConfig,
  options,
  highlightedKey,
  suppressedGhostKey = null,
  onHoverKey,
  onToggleKey,
  disabled = false,
  activePort = null,
  onPortClick,
}: ReactorSetupPreviewProps) {
  const { t } = useTranslation();
  const scopeId = useId().replace(/:/g, "");
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const lastStageHoverRef = useRef<string | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 380, height: 390 });

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        setViewportSize((prev) =>
          Math.abs(prev.width - rect.width) < 0.5 &&
          Math.abs(prev.height - rect.height) < 0.5
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isPmr = deviceType === "membrane_bioreactor";
  const activeEquipment: Record<string, boolean> = isPmr
    ? pmrConfig.equipment
    : bioreactorConfig.equipment;

  const validKeys = useMemo(
    () => new Set(options.map((opt) => opt.key)),
    [options],
  );

  const enabledCount = useMemo(
    () => options.filter((opt) => Boolean(activeEquipment[opt.key])).length,
    [options, activeEquipment],
  );

  const safeHighlight =
    highlightedKey &&
    validKeys.has(highlightedKey) &&
    /^[a-z0-9_]+$/.test(highlightedKey)
      ? highlightedKey
      : null;

  const hoveredOption = useMemo(
    () =>
      safeHighlight
        ? (options.find((opt) => opt.key === safeHighlight) ?? null)
        : null,
    [options, safeHighlight],
  );

  const isCurrentlyEnabled = safeHighlight
    ? Boolean(activeEquipment[safeHighlight])
    : false;
  const showGhost = Boolean(
    safeHighlight &&
    !isCurrentlyEnabled &&
    suppressedGhostKey !== safeHighlight,
  );
  const spotlightActive = Boolean(
    safeHighlight && (isCurrentlyEnabled || showGhost),
  );

  const effectiveBioEquipment = useMemo(() => {
    if (isPmr || !showGhost || !safeHighlight) {
      return bioreactorConfig.equipment;
    }
    return {
      ...bioreactorConfig.equipment,
      [safeHighlight]: true,
    };
  }, [isPmr, showGhost, safeHighlight, bioreactorConfig.equipment]);

  const effectivePmrEquipment = useMemo(() => {
    if (!isPmr || !showGhost || !safeHighlight) {
      return pmrConfig.equipment;
    }
    const next = {
      ...pmrConfig.equipment,
      [safeHighlight]: true,
    };
    if (safeHighlight === "backwash_valve" || safeHighlight === "sensor_tmp") {
      next.permeate_pump = true;
    }
    return next;
  }, [isPmr, showGhost, safeHighlight, pmrConfig.equipment]);

  const effectiveUvPlacement = useMemo(() => {
    if (
      isPmr &&
      showGhost &&
      safeHighlight === "uv_lamp" &&
      pmrConfig.uv_placement === "none"
    ) {
      return MEMBRANE_ARCHITECTURE_PRESETS[pmrConfig.architecture]
        .defaultUvPlacement;
    }
    return pmrConfig.uv_placement;
  }, [
    isPmr,
    showGhost,
    safeHighlight,
    pmrConfig.uv_placement,
    pmrConfig.architecture,
  ]);

  // The setup preview shows the empty vessel so every fitting inside it
  // (probes, impellers, sparger) stays visible while it is configured.
  const previewFillUnits = 0;

  const demoRotorVal = spotlightActive && safeHighlight === "stirrer" ? 210 : 0;
  const demoAeratorVal =
    spotlightActive && safeHighlight === "aerator" ? 80 : 0;
  const demoJacketMode =
    spotlightActive && safeHighlight === "thermal_jacket" ? "warm" : "idle";
  const demoDoseMode =
    spotlightActive && safeHighlight === "dosing" ? "acid" : "idle";
  const demoDrainAnim = useMemo<DrainVisualState | undefined>(
    () =>
      spotlightActive && safeHighlight === "outflow"
        ? {
            isAnimating: true,
            isLevelFrozen: true,
            frozenFillUnits: previewFillUnits,
            tail: 0,
            head: 2400,
            connectedToNozzle: true,
            outletPrimed: true,
            outletCleared: false,
            liveFillUnits: previewFillUnits,
            getLiveFillUnits: () => previewFillUnits,
          }
        : undefined,
    [spotlightActive, safeHighlight, previewFillUnits],
  );

  const demoUvHighlight =
    spotlightActive &&
    (safeHighlight === "uv_lamp" || safeHighlight === "sensor_uv_irradiance");
  const demoUvOn = demoUvHighlight
    ? true
    : Boolean(effectivePmrEquipment.uv_lamp && effectiveUvPlacement !== "none");
  const demoUvIntensity = demoUvHighlight ? 88 : 52;
  const demoPermeateOn =
    spotlightActive &&
    (safeHighlight === "permeate_pump" || safeHighlight === "sensor_tmp");
  const demoBackwashOn = spotlightActive && safeHighlight === "backwash_valve";

  // Fit the active reactor card inside the measured viewport box.
  const cardWidth = isPmr ? PMR_CARD_WIDTH : CARD_WIDTH;
  const cardHeight = isPmr ? PMR_CARD_HEIGHT : CARD_HEIGHT;
  // Bioreactor crop scales with the card (it was 736 × 856 of the 800 × 933 card).
  const cropW = isPmr ? 736 : CARD_WIDTH * 0.92;
  const cropH = isPmr ? 744 : CARD_HEIGHT * 0.917;
  const cropCx = isPmr ? 404 : CARD_WIDTH / 2;
  const cropCy = isPmr ? 378 : CARD_HEIGHT * 0.461;
  const scale = Math.max(
    0.22,
    Math.min(
      (viewportSize.width - 12) / cropW,
      (viewportSize.height - 12) / cropH,
      0.56,
    ),
  );
  const translateX =
    viewportSize.width / 2 - cardWidth / 2 - (cropCx - cardWidth / 2) * scale;
  const translateY =
    viewportSize.height / 2 -
    cardHeight / 2 -
    (cropCy - cardHeight / 2) * scale;

  const resolveKeyFromTarget = (target: EventTarget | null): string | null => {
    if (!(target instanceof Element)) return null;
    const match = target.closest("[data-equip-key]");
    const key = match?.getAttribute("data-equip-key") ?? null;
    return key && validKeys.has(key) ? key : null;
  };

  const handleStagePointerMove = (event: React.PointerEvent) => {
    const key = resolveKeyFromTarget(event.target);
    if (lastStageHoverRef.current === key) return;
    lastStageHoverRef.current = key;
    onHoverKey(key);
  };

  const handleStagePointerLeave = () => {
    lastStageHoverRef.current = null;
    onHoverKey(null);
  };

  const handleStageClick = (event: React.MouseEvent) => {
    if (disabled) return;
    const portEl =
      event.target instanceof Element
        ? event.target.closest("[data-port]")
        : null;
    if (portEl && onPortClick) {
      event.preventDefault();
      event.stopPropagation();
      onPortClick(Number(portEl.getAttribute("data-port")));
      return;
    }
    if (!onToggleKey) return;
    const key = resolveKeyFromTarget(event.target);
    if (!key) return;
    event.preventDefault();
    event.stopPropagation();
    onToggleKey(key);
  };

  const scopedSpotlightCss = useMemo(() => {
    if (!spotlightActive || !safeHighlight) return null;
    const scope = `[data-preview-scope="${scopeId}"]`;
    const target = `[data-equip-key="${safeHighlight}"]`;
    if (showGhost) {
      const carrierRule =
        (safeHighlight === "backwash_valve" ||
          safeHighlight === "sensor_tmp") &&
        !activeEquipment.permeate_pump
          ? `${scope} [data-equip-key="permeate_pump"] { opacity: 0.78; }`
          : "";
      return `
        ${scope} [data-equip-key]:not(${target}):not(:has(${target})):not(${target} *) {
          opacity: 0.42;
        }
        ${carrierRule}
        ${scope} ${target} {
          opacity: 0.72;
          filter: drop-shadow(0 0 9px rgba(14, 165, 233, 0.92)) saturate(1.12);
          animation: reactor-preview-ghost 1.25s ease-in-out infinite;
        }
      `;
    }
    return `
      ${scope} [data-equip-key]:not(${target}):not(:has(${target})):not(${target} *) {
        opacity: 0.3;
      }
      ${scope} ${target} {
        opacity: 1;
        filter: drop-shadow(0 0 9px rgba(14, 165, 233, 0.92)) drop-shadow(0 0 2px rgba(56, 189, 248, 0.95));
      }
    `;
  }, [
    spotlightActive,
    safeHighlight,
    scopeId,
    showGhost,
    activeEquipment.permeate_pump,
  ]);

  return (
    <div className="reactor-preview" data-preview-scope={scopeId}>
      {scopedSpotlightCss ? <style>{scopedSpotlightCss}</style> : null}

      <div className="reactor-preview__top">
        <div className="reactor-preview__top-title">
          <span className="reactor-preview__live-dot" aria-hidden />
          <span className="reactor-preview__eyebrow">
            {t("addDevice.livePreview")}
          </span>
        </div>
        <span className="reactor-preview__count">
          {t("addDevice.equippedCount", {
            enabled: enabledCount,
            total: options.length,
          })}
        </span>
      </div>

      <div
        ref={viewportRef}
        className={`reactor-preview__viewport${disabled ? " is-disabled" : ""}`}
        onPointerMove={handleStagePointerMove}
        onPointerLeave={handleStagePointerLeave}
        onClick={handleStageClick}
      >
        {/* Spotlight status badge anchored inside top of canvas */}
        {hoveredOption ? (
          <div
            className={`reactor-preview__status${
              isCurrentlyEnabled ? " is-on" : " is-off"
            }`}
          >
            <>
              <span className="reactor-preview__status-name">
                {t(hoveredOption.labelKey)}
              </span>
              <span className="reactor-preview__status-state">
                {isCurrentlyEnabled
                  ? t("addDevice.previewEnabled")
                  : t("addDevice.previewDisabledGhost")}
              </span>
            </>
          </div>
        ) : null}

        <div className="reactor-preview__stage">
          {isPmr ? (
            <MembraneReactorCard
              architecture={pmrConfig.architecture}
              catalystMode={pmrConfig.catalyst_mode}
              uvPlacement={effectiveUvPlacement}
              equipment={effectivePmrEquipment}
              piping={pmrConfig.piping}
              fillUnits={previewFillUnits}
              drainAnim={demoDrainAnim}
              uvOn={demoUvOn}
              uvIntensity={demoUvIntensity}
              permeateOn={demoPermeateOn}
              backwashOn={demoBackwashOn}
              aeratorVal={demoAeratorVal}
              rotorVal={demoRotorVal}
              jacketMode={demoJacketMode}
              doseMode={demoDoseMode}
              translateX={translateX}
              translateY={translateY}
              scale={scale}
            />
          ) : (
            <BioreactorCard
              vesselShape={bioreactorConfig.vessel_shape}
              equipment={effectiveBioEquipment}
              piping={bioreactorConfig.piping}
              ports={bioreactorConfig.ports}
              activePort={activePort}
              portNumbers
              fillUnits={previewFillUnits}
              drainAnim={demoDrainAnim}
              rotorVal={demoRotorVal}
              aeratorVal={demoAeratorVal}
              jacketMode={demoJacketMode}
              doseMode={demoDoseMode}
              translateX={translateX}
              translateY={translateY}
              scale={scale}
              onMouseDown={() => {}}
            />
          )}
        </div>
      </div>
    </div>
  );
}
