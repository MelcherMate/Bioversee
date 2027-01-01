import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CLARIFIER_VARIANT_META,
  syncDosePortInVesselPorts,
  type ProcessVesselConfig,
} from "../../lib/processVesselConfig";
import type { EquipmentChecklistOption } from "../EquipmentChecklist";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";
import type { DrainVisualState } from "../pressure-vessel/useDrainAnimation";
import "../ReactorSetupPreview/ReactorSetupPreview.css";
import ProcessVesselCard from "./ProcessVesselCard";
import { PV_CARD_HEIGHT, PV_CARD_WIDTH } from "./processVesselLayout";

type ProcessVesselSetupPreviewProps = {
  config: ProcessVesselConfig;
  options: EquipmentChecklistOption[];
  highlightedKey: string | null;
  suppressedGhostKey?: string | null;
  onHoverKey: (key: string | null) => void;
  onToggleKey?: (key: string) => void;
  activePort?: number | null;
  onPortClick?: (index: number) => void;
  disabled?: boolean;
};

export default function ProcessVesselSetupPreview({
  config,
  options,
  highlightedKey,
  suppressedGhostKey = null,
  onHoverKey,
  onToggleKey,
  activePort = null,
  onPortClick,
  disabled = false,
}: ProcessVesselSetupPreviewProps) {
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
            : { width: rect.width, height: rect.height }
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isClarifier = config.kind === "clarifier";
  const activeEquipment: Record<string, boolean> = isClarifier
    ? config.clarifier_equipment
    : config.storage_equipment;

  const validKeys = useMemo(
    () => new Set(options.map((opt) => opt.key)),
    [options]
  );

  const enabledCount = useMemo(
    () => options.filter((opt) => Boolean(activeEquipment[opt.key])).length,
    [options, activeEquipment]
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
    [options, safeHighlight]
  );

  const isCurrentlyEnabled = safeHighlight
    ? Boolean(activeEquipment[safeHighlight])
    : false;
  const showGhost = Boolean(
    safeHighlight &&
      !isCurrentlyEnabled &&
      suppressedGhostKey !== safeHighlight
  );
  const spotlightActive = Boolean(
    safeHighlight && (isCurrentlyEnabled || showGhost)
  );

  const effectiveConfig = useMemo<ProcessVesselConfig>(() => {
    if (!showGhost || !safeHighlight) return config;
    if (isClarifier) {
      const nextEq = {
        ...config.clarifier_equipment,
        [safeHighlight]: true,
      };
      const wantDose = nextEq.coagulant_dosing;
      return {
        ...config,
        clarifier_equipment: nextEq,
        ports: syncDosePortInVesselPorts(config.ports, wantDose),
        coagulant_mode:
          safeHighlight === "coagulant_dosing" && config.coagulant_mode === "none"
            ? CLARIFIER_VARIANT_META[config.clarifier_variant].defaultCoagulant === "none"
              ? "ferric_alum"
              : CLARIFIER_VARIANT_META[config.clarifier_variant].defaultCoagulant
            : config.coagulant_mode,
      };
    }
    const nextEq = {
      ...config.storage_equipment,
      [safeHighlight]: true,
    };
    return {
      ...config,
      storage_equipment: nextEq,
      ports: syncDosePortInVesselPorts(config.ports, nextEq.dosing),
    };
  }, [config, isClarifier, showGhost, safeHighlight]);

  const previewFillUnits = isClarifier
    ? Math.round(VESSEL_MAX_FILL_UNITS * 0.86)
    : spotlightActive && safeHighlight === "sight_glass"
      ? Math.round(VESSEL_MAX_FILL_UNITS * 0.68)
      : 0;

  const demoRotorVal =
    spotlightActive && safeHighlight === "agitator" ? 210 : 0;
  const demoCipOn = spotlightActive && safeHighlight === "cip_spray";
  const demoJacketMode =
    spotlightActive && safeHighlight === "thermal_jacket" ? "warm" : "idle";
  const demoCoagDoseOn =
    spotlightActive &&
    (safeHighlight === "coagulant_dosing" || safeHighlight === "dosing");
  const demoRakeOn = isClarifier
    ? spotlightActive
      ? safeHighlight === "scraper_drive" || safeHighlight === "surface_skimmer"
      : true
    : false;
  const demoRakeRpm =
    spotlightActive &&
    (safeHighlight === "scraper_drive" || safeHighlight === "surface_skimmer")
      ? 7
      : 3.5;
  const demoFlocRpm =
    spotlightActive && safeHighlight === "floc_mixer" ? 36 : 22;
  const demoSludgeOpen =
    spotlightActive && safeHighlight === "sludge_blowdown";
  const demoOverflow =
    isClarifier &&
    (spotlightActive ? safeHighlight === "effluent_launder" : true);

  const demoDrainAnim = useMemo<DrainVisualState | undefined>(
    () =>
      spotlightActive &&
      (safeHighlight === "outflow" || safeHighlight === "sludge_blowdown")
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
    [spotlightActive, safeHighlight, previewFillUnits]
  );

  const cropW = 720;
  const cropH = 716;
  const cropCx = PV_CARD_WIDTH / 2;
  const cropCy = 376;
  const scale = Math.max(
    0.22,
    Math.min(
      (viewportSize.width - 12) / cropW,
      (viewportSize.height - 12) / cropH,
      0.56
    )
  );
  const translateX =
    viewportSize.width / 2 -
    PV_CARD_WIDTH / 2 -
    (cropCx - PV_CARD_WIDTH / 2) * scale;
  const translateY =
    viewportSize.height / 2 -
    PV_CARD_HEIGHT / 2 -
    (cropCy - PV_CARD_HEIGHT / 2) * scale;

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
      return `
        ${scope} [data-equip-key]:not(${target}):not(:has(${target})):not(${target} *) {
          opacity: 0.42;
        }
        ${scope} ${target} {
          opacity: 0.78;
          filter: drop-shadow(0 0 9px rgba(14, 165, 233, 0.92)) saturate(1.12);
          animation: reactor-preview-ghost 1.25s ease-in-out infinite;
        }
      `;
    }
    return `
      ${scope} [data-equip-key]:not(${target}):not(:has(${target})):not(${target} *) {
        opacity: 0.34;
      }
      ${scope} ${target} {
        opacity: 1;
        filter: drop-shadow(0 0 9px rgba(14, 165, 233, 0.92)) drop-shadow(0 0 2px rgba(56, 189, 248, 0.95));
      }
    `;
  }, [spotlightActive, safeHighlight, scopeId, showGhost]);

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
        {hoveredOption ? (
          <div
            className={`reactor-preview__status${
              isCurrentlyEnabled ? " is-on" : " is-off"
            }`}
          >
            <span className="reactor-preview__status-name">
              {t(hoveredOption.labelKey)}
            </span>
            <span className="reactor-preview__status-state">
              {isCurrentlyEnabled
                ? t("addDevice.previewEnabled")
                : t("addDevice.previewDisabledGhost")}
            </span>
          </div>
        ) : null}

        <div
          className="reactor-preview__stage"
          style={{ width: PV_CARD_WIDTH, height: PV_CARD_HEIGHT }}
        >
          <ProcessVesselCard
            config={effectiveConfig}
            fillUnits={previewFillUnits}
            drainAnim={demoDrainAnim}
            rotorVal={demoRotorVal}
            cipOn={demoCipOn}
            rakeOn={demoRakeOn}
            rakeRpm={demoRakeRpm}
            flocRpm={demoFlocRpm}
            sludgeValveOpen={demoSludgeOpen}
            sludgeBlanketPct={26}
            jacketMode={demoJacketMode}
            coagDoseOn={demoCoagDoseOn}
            demoOverflow={demoOverflow}
            activePort={activePort}
            portNumbers
            onPortClick={onPortClick}
            translateX={translateX}
            translateY={translateY}
            scale={scale}
          />
        </div>
      </div>

      <p className="reactor-preview__hint">
        {t("addDevice.previewInteractiveHint")}
      </p>
    </div>
  );
}
