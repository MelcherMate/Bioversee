import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowBackOutline,
  ArrowForwardOutline,
  CheckmarkOutline,
  CloseOutline,
  PlayOutline,
} from "react-ionicons";
import { listAccessibleDevicesInPlant } from "../../lib/devices";
import { DEVICES_CHANGED_EVENT } from "../../lib/onboarding";
import { isInlineFittingDevice } from "../../lib/pipeFittings";
import {
  loadLocalTutorialProgress,
  persistTutorialProgress,
  syncTutorialProgressFromCloud,
  type TutorialProgress,
  type TutorialStageId,
} from "../../lib/tutorial";
import type { DashboardSection } from "./Overview";
import "./DashboardTutorial.css";

type ControlTab = "overview" | "blueprint";

type PreferredSide = "bottom" | "top" | "right" | "left" | "inside-top-left";

type StepId =
  | "plant-create"
  | "plant-name"
  | "canvas-add-unit"
  | "canvas-piping"
  | "plc-setup"
  | "alarm-limits"
  | "alarm-routing";

type StepDef = {
  id: StepId;
  stage: TutorialStageId;
  selectors: string[];
  titleKey: string;
  bodyKey: string;
  hintKey?: string;
  preferredSide: PreferredSide;
  pad?: number;
  radius?: number;
};

const STAGES: readonly { id: TutorialStageId; num: number; labelKey: string }[] =
  [
    { id: "plant", num: 1, labelKey: "tutorial.stage.plant" },
    { id: "canvas", num: 2, labelKey: "tutorial.stage.canvas" },
    { id: "plc", num: 3, labelKey: "tutorial.stage.plc" },
    { id: "alarms", num: 4, labelKey: "tutorial.stage.alarms" },
  ];

const SEQUENCE_STEPS: readonly StepDef[] = [
  {
    id: "plant-create",
    stage: "plant",
    selectors: ['[data-tour="new-plant"]'],
    titleKey: "tutorial.seq.plantCreate.title",
    bodyKey: "tutorial.seq.plantCreate.body",
    hintKey: "tutorial.seq.plantCreate.hint",
    preferredSide: "right",
    pad: 6,
    radius: 11,
  },
  {
    id: "plant-name",
    stage: "plant",
    selectors: [
      '[data-tour="plant-rename-input"]',
      '[data-tour="active-plant-item"]',
    ],
    titleKey: "tutorial.seq.plantName.title",
    bodyKey: "tutorial.seq.plantName.body",
    hintKey: "tutorial.seq.plantName.hint",
    preferredSide: "right",
    pad: 5,
    radius: 13,
  },
  {
    id: "canvas-add-unit",
    stage: "canvas",
    selectors: ['[data-tour="device-library"]'],
    titleKey: "tutorial.seq.canvasAddUnit.title",
    bodyKey: "tutorial.seq.canvasAddUnit.body",
    hintKey: "tutorial.seq.canvasAddUnit.hint",
    preferredSide: "top",
    pad: 6,
    radius: 18,
  },
  {
    id: "canvas-piping",
    stage: "canvas",
    selectors: ['[data-tour="blueprint-workspace"]'],
    titleKey: "tutorial.seq.canvasPiping.title",
    bodyKey: "tutorial.seq.canvasPiping.body",
    preferredSide: "inside-top-left",
    pad: 4,
    radius: 18,
  },
  {
    id: "plc-setup",
    stage: "plc",
    selectors: ['[data-tour="plc-panel"]'],
    titleKey: "tutorial.seq.plcSetup.title",
    bodyKey: "tutorial.seq.plcSetup.body",
    hintKey: "tutorial.seq.plcSetup.hint",
    preferredSide: "top",
    pad: 6,
    radius: 18,
  },
  {
    id: "alarm-limits",
    stage: "alarms",
    selectors: ['[data-tour="limits-sliders"]'],
    titleKey: "tutorial.seq.alarmLimits.title",
    bodyKey: "tutorial.seq.alarmLimits.body",
    hintKey: "tutorial.seq.alarmLimits.hint",
    preferredSide: "right",
    pad: 6,
    radius: 18,
  },
  {
    id: "alarm-routing",
    stage: "alarms",
    selectors: ['[data-tour="alarms-routing"]'],
    titleKey: "tutorial.seq.alarmRouting.title",
    bodyKey: "tutorial.seq.alarmRouting.body",
    preferredSide: "left",
    pad: 6,
    radius: 18,
  },
];

const FIRST_STEP_OF_STAGE: Record<TutorialStageId, number> = {
  plant: 0,
  canvas: 2,
  plc: 4,
  alarms: 5,
};

type SpotlightBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
};

function findVisibleTarget(selectors: readonly string[]): HTMLElement | null {
  if (typeof document === "undefined") return null;
  for (const sel of selectors) {
    const nodes = document.querySelectorAll<HTMLElement>(sel);
    for (const el of nodes) {
      if (el.getAttribute("aria-hidden") === "true") continue;
      const style = window.getComputedStyle(el);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        Number(style.opacity) === 0
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width > 2 && rect.height > 2) {
        return el;
      }
    }
  }
  return null;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function computeCoachmarkPosition(
  box: SpotlightBox | null,
  preferred: PreferredSide,
  cardWidth: number,
  cardHeight: number,
): { left: number; top: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const margin = 16;
  const gap = 14;

  if (!box) {
    return {
      left: Math.max(margin, Math.round((vw - cardWidth) / 2)),
      top: Math.max(margin, Math.round((vh - cardHeight) / 2)),
    };
  }

  if (preferred === "inside-top-left") {
    return {
      left: Math.round(
        clamp(box.x + 16, margin, Math.max(margin, vw - cardWidth - margin)),
      ),
      top: Math.round(
        clamp(box.y + 16, margin, Math.max(margin, vh - cardHeight - margin)),
      ),
    };
  }

  const roomBottom = vh - (box.y + box.height) - margin;
  const roomTop = box.y - margin;
  const roomRight = vw - (box.x + box.width) - margin;
  const roomLeft = box.x - margin;

  const fits = {
    bottom: roomBottom >= cardHeight + gap,
    top: roomTop >= cardHeight + gap,
    right: roomRight >= cardWidth + gap,
    left: roomLeft >= cardWidth + gap,
  };

  const order: ("bottom" | "top" | "right" | "left")[] = [
    preferred,
    "bottom",
    "top",
    "right",
    "left",
  ];
  const fitted = order.find((side) => fits[side]);

  if (!fitted) {
    // Target spans most of the viewport: dock cleanly at bottom-right inside
    // the viewport so top-left cards and top-right header buttons stay clear.
    return {
      left: Math.max(margin, vw - cardWidth - 24),
      top: Math.max(margin, vh - cardHeight - 24),
    };
  }

  let left = box.x;
  let top = box.y;

  if (fitted === "bottom") {
    top = box.y + box.height + gap;
    left = box.x + box.width / 2 - cardWidth / 2;
  } else if (fitted === "top") {
    top = box.y - cardHeight - gap;
    left = box.x + box.width / 2 - cardWidth / 2;
  } else if (fitted === "right") {
    left = box.x + box.width + gap;
    top = box.y + Math.min(28, Math.max(0, (box.height - cardHeight) / 2));
  } else {
    left = box.x - cardWidth - gap;
    top = box.y + Math.min(28, Math.max(0, (box.height - cardHeight) / 2));
  }

  return {
    left: Math.round(
      clamp(left, margin, Math.max(margin, vw - cardWidth - margin)),
    ),
    top: Math.round(
      clamp(top, margin, Math.max(margin, vh - cardHeight - margin)),
    ),
  };
}

export type DashboardTutorialProps = {
  userId: string;
  plantsLoading: boolean;
  plantCount: number;
  activePlantId: string | null;
  tab: ControlTab;
  editing: boolean;
  section: DashboardSection;
  active: boolean;
  onActiveChange: (active: boolean) => void;
  setTab: (next: ControlTab) => void;
  setEditing: (next: boolean) => void;
  setSection: (next: DashboardSection) => void;
};

export default function DashboardTutorial({
  userId,
  plantsLoading,
  plantCount,
  activePlantId,
  tab,
  editing,
  section,
  active,
  onActiveChange,
  setTab,
  setEditing,
  setSection,
}: DashboardTutorialProps) {
  const { t } = useTranslation();
  const hasPlant = Boolean(activePlantId);

  const [progress, setProgress] = useState<TutorialProgress>(() =>
    loadLocalTutorialProgress(userId),
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [spotlight, setSpotlight] = useState<SpotlightBox | null>(null);
  const [cardSize, setCardSize] = useState({ width: 356, height: 224 });
  const [unitCount, setUnitCount] = useState(0);
  const [isRenamingPlant, setIsRenamingPlant] = useState(false);
  const [openHelperModal, setOpenHelperModal] = useState<
    "plant-setup" | "add-device" | "plc-wizard" | null
  >(null);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const enteredStepRef = useRef<StepId | null>(null);
  const stepBaselineRef = useRef<{
    plants: number;
    units: number;
    sawPlantSetup: boolean;
    sawRenameInput: boolean;
    sawPlcWizard: boolean;
  }>({
    plants: 0,
    units: 0,
    sawPlantSetup: false,
    sawRenameInput: false,
    sawPlcWizard: false,
  });

  // Sync tutorial progress from localStorage + cloud.
  useEffect(() => {
    setProgress(loadLocalTutorialProgress(userId));
    let cancelled = false;
    void syncTutorialProgressFromCloud(userId).then((merged) => {
      if (!cancelled) setProgress(merged);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const updateProgress = useCallback(
    (updater: (prev: TutorialProgress) => TutorialProgress) => {
      setProgress((prev) => {
        const next = updater(prev);
        persistTutorialProgress(userId, next);
        return next;
      });
    },
    [userId],
  );

  // Track process unit count in the active plant so adding a reactor on the
  // canvas automatically advances Step 3 -> Step 4.
  const refreshPlantUnits = useCallback(() => {
    if (!activePlantId) {
      setUnitCount(0);
      return;
    }
    void listAccessibleDevicesInPlant(activePlantId)
      .then((list) => {
        setUnitCount(list.filter((d) => !isInlineFittingDevice(d)).length);
      })
      .catch(() => {
        /* keep previous count */
      });
  }, [activePlantId]);

  useEffect(() => {
    refreshPlantUnits();
    window.addEventListener(DEVICES_CHANGED_EVENT, refreshPlantUnits);
    return () => {
      window.removeEventListener(DEVICES_CHANGED_EVENT, refreshPlantUnits);
    };
  }, [refreshPlantUnits]);

  // Auto-launch the guided setup sequence for brand-new users with 0 plants.
  useEffect(() => {
    if (plantsLoading || active) return;
    if (progress.dismissed || progress.completed || progress.autoLaunched) {
      return;
    }
    if (plantCount === 0) {
      updateProgress((prev) => ({ ...prev, autoLaunched: true }));
      enteredStepRef.current = null;
      setStepIndex(0);
      onActiveChange(true);
    }
  }, [
    active,
    onActiveChange,
    plantCount,
    plantsLoading,
    progress.autoLaunched,
    progress.completed,
    progress.dismissed,
    updateProgress,
  ]);

  // Reset step pointer cleanly whenever the user starts the tutorial.
  const prevActiveRef = useRef(active);
  useEffect(() => {
    if (active && !prevActiveRef.current) {
      enteredStepRef.current = null;
      setStepIndex(0);
    }
    prevActiveRef.current = active;
  }, [active]);

  const safeStepIndex = Math.min(
    Math.max(0, stepIndex),
    SEQUENCE_STEPS.length - 1,
  );
  const currentStep = SEQUENCE_STEPS[safeStepIndex]!;

  const skipTutorial = useCallback(() => {
    enteredStepRef.current = null;
    onActiveChange(false);
    updateProgress((prev) => ({
      ...prev,
      dismissed: true,
      autoLaunched: true,
    }));
  }, [onActiveChange, updateProgress]);

  const pauseTutorial = useCallback(() => {
    enteredStepRef.current = null;
    onActiveChange(false);
  }, [onActiveChange]);

  const finishTutorial = useCallback(() => {
    enteredStepRef.current = null;
    onActiveChange(false);
    updateProgress((prev) => ({
      ...prev,
      completed: true,
      dismissed: true,
      autoLaunched: true,
    }));
  }, [onActiveChange, updateProgress]);

  const prepareEnvironmentForStep = useCallback(
    (stepId: StepId) => {
      if (stepId === "plant-create" || stepId === "plant-name") {
        if (tab !== "overview") setTab("overview");
      } else if (stepId === "canvas-add-unit" || stepId === "canvas-piping") {
        if (tab !== "blueprint") setTab("blueprint");
        if (!editing) setEditing(true);
      } else if (stepId === "plc-setup") {
        if (editing) setEditing(false);
        if (tab !== "overview") setTab("overview");
        if (section !== "controllers") setSection("controllers");
      } else if (stepId === "alarm-limits" || stepId === "alarm-routing") {
        if (editing) setEditing(false);
        if (tab !== "overview") setTab("overview");
        if (section !== "alarms") setSection("alarms");
      }
    },
    [editing, section, setEditing, setSection, setTab, tab],
  );

  // One-shot environment setup when entering each step.
  useEffect(() => {
    if (!active) return;
    if (enteredStepRef.current === currentStep.id) return;
    enteredStepRef.current = currentStep.id;
    stepBaselineRef.current = {
      plants: plantCount,
      units: unitCount,
      sawPlantSetup: Boolean(
        findVisibleTarget([".ctrl-modal__dialog.plant-setup"]),
      ),
      sawRenameInput: Boolean(
        findVisibleTarget(['[data-tour="plant-rename-input"]']),
      ),
      sawPlcWizard: false,
    };
    prepareEnvironmentForStep(currentStep.id);
    window.setTimeout(() => {
      const el = findVisibleTarget(currentStep.selectors);
      el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 90);
  }, [
    active,
    currentStep.id,
    currentStep.selectors,
    plantCount,
    prepareEnvironmentForStep,
    unitCount,
  ]);

  // Semi-automated progression when the user completes real actions in the UI.
  useEffect(() => {
    if (!active || enteredStepRef.current !== currentStep.id) return;
    const base = stepBaselineRef.current;

    if (currentStep.id === "plant-create") {
      if (openHelperModal === "plant-setup") {
        base.sawPlantSetup = true;
        return;
      }
      if (plantCount > base.plants) {
        setStepIndex(base.sawPlantSetup ? FIRST_STEP_OF_STAGE.canvas : 1);
        return;
      }
      if (isRenamingPlant) {
        setStepIndex(1);
      }
      return;
    }

    if (currentStep.id === "plant-name") {
      if (isRenamingPlant) {
        base.sawRenameInput = true;
        return;
      }
      if (base.sawRenameInput && hasPlant) {
        setStepIndex(2);
      }
      return;
    }

    if (currentStep.id === "canvas-add-unit") {
      if (unitCount > base.units && openHelperModal !== "add-device") {
        setStepIndex(3);
      }
      return;
    }

    if (currentStep.id === "plc-setup") {
      if (openHelperModal === "plc-wizard") {
        base.sawPlcWizard = true;
        return;
      }
      if (base.sawPlcWizard) {
        setStepIndex(5);
      }
    }
  }, [
    active,
    currentStep.id,
    hasPlant,
    isRenamingPlant,
    openHelperModal,
    plantCount,
    unitCount,
  ]);

  // Escape key pauses/closes the active spotlight.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !openHelperModal && !isRenamingPlant) {
        e.preventDefault();
        pauseTutorial();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active, isRenamingPlant, openHelperModal, pauseTutorial]);

  // Measure coachmark card size for smart positioning.
  useEffect(() => {
    if (!active || openHelperModal || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setCardSize((prev) =>
        Math.abs(prev.width - rect.width) > 2 ||
        Math.abs(prev.height - rect.height) > 2
          ? { width: rect.width, height: rect.height }
          : prev,
      );
    }
  }, [active, openHelperModal, safeStepIndex, spotlight]);

  // 60fps rAF target tracking ONLY while the spotlight is active.
  useEffect(() => {
    if (!active) {
      setSpotlight(null);
      setOpenHelperModal(null);
      return;
    }

    let rafId = 0;
    const pad = currentStep.pad ?? 6;
    const radius = currentStep.radius ?? 14;

    const tick = () => {
      const renamingNow = Boolean(
        findVisibleTarget(['[data-tour="plant-rename-input"]']),
      );
      setIsRenamingPlant((prev) => (prev === renamingNow ? prev : renamingNow));

      const plantDlg = findVisibleTarget([".ctrl-modal__dialog.plant-setup"]);
      const addDlg = findVisibleTarget([".add-device__dialog"]);
      const plcDlg = findVisibleTarget([".ctrl-modal__dialog.plc-wiz"]);
      const helper: "plant-setup" | "add-device" | "plc-wizard" | null =
        plantDlg
          ? "plant-setup"
          : addDlg
            ? "add-device"
            : plcDlg
              ? "plc-wizard"
              : null;
      setOpenHelperModal((prev) => (prev === helper ? prev : helper));

      const targetEl =
        helper === "plant-setup"
          ? plantDlg
          : helper === "add-device"
            ? addDlg
            : helper === "plc-wizard"
              ? plcDlg
              : findVisibleTarget(currentStep.selectors);

      if (targetEl) {
        const r = targetEl.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const effPad = helper ? 4 : pad;
        const x = Math.max(4, r.left - effPad);
        const y = Math.max(4, r.top - effPad);
        const right = Math.min(vw - 4, r.right + effPad);
        const bottom = Math.min(vh - 4, r.bottom + effPad);
        const next: SpotlightBox = {
          x,
          y,
          width: Math.max(12, right - x),
          height: Math.max(12, bottom - y),
          radius: helper ? 20 : radius,
        };
        setSpotlight((prev) => {
          if (
            prev &&
            Math.abs(prev.x - next.x) < 0.5 &&
            Math.abs(prev.y - next.y) < 0.5 &&
            Math.abs(prev.width - next.width) < 0.5 &&
            Math.abs(prev.height - next.height) < 0.5 &&
            prev.radius === next.radius
          ) {
            return prev;
          }
          return next;
        });
      } else {
        setSpotlight((prev) => (prev === null ? prev : null));
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [active, currentStep]);

  const jumpToStage = (stage: TutorialStageId) => {
    if (stage !== "plant" && !hasPlant) return;
    enteredStepRef.current = null;
    setStepIndex(FIRST_STEP_OF_STAGE[stage]);
  };

  const handleNext = () => {
    if (currentStep.id === "plant-create") {
      if (hasPlant) {
        // User already has a plant selected: jump straight into Canvas design.
        enteredStepRef.current = null;
        setStepIndex(FIRST_STEP_OF_STAGE.canvas);
        return;
      }
      // Trigger the real Add Plant button for them so they create a real plant.
      const btn = findVisibleTarget(['[data-tour="new-plant"]']);
      btn?.click();
      return;
    }

    if (safeStepIndex + 1 < SEQUENCE_STEPS.length) {
      enteredStepRef.current = null;
      setStepIndex(safeStepIndex + 1);
    } else {
      finishTutorial();
    }
  };

  const handleBack = () => {
    if (safeStepIndex <= 0) return;
    // Stepping back from Canvas when plant-name is not in rename mode goes to Step 0.
    const prevIdx =
      currentStep.id === "canvas-add-unit" ? 0 : safeStepIndex - 1;
    enteredStepRef.current = null;
    setStepIndex(prevIdx);
  };

  const stageSummary = useMemo(
    () => STAGES.findIndex((s) => s.id === currentStep.stage),
    [currentStep.stage],
  );

  if (typeof document === "undefined") return null;

  // Non-blocking first-time welcome banner when the user already has a plant
  // and hasn't tried or skipped the guided setup yet.
  if (!active) {
    if (
      plantsLoading ||
      progress.dismissed ||
      progress.completed ||
      plantCount === 0
    ) {
      return null;
    }

    return createPortal(
      <aside
        className="bv-tour-welcome"
        data-tour-ui="true"
        aria-label={t("tutorial.welcomeTitle")}
      >
        <div className="bv-tour-welcome__top">
          <span className="bv-tour-card__mission">
            {t("tutorial.gettingStarted")}
          </span>
          <button
            type="button"
            className="bv-tour-card__close"
            aria-label={t("common.close")}
            onClick={skipTutorial}
          >
            <CloseOutline color="currentColor" height="16px" width="16px" />
          </button>
        </div>
        <h3 className="bv-tour-card__title">{t("tutorial.welcomeTitle")}</h3>
        <p className="bv-tour-card__body">{t("tutorial.welcomeBody")}</p>
        <div className="bv-tour-card__foot">
          <button
            type="button"
            className="bv-tour-card__skip"
            onClick={skipTutorial}
          >
            {t("tutorial.skipTutorial")}
          </button>
          <button
            type="button"
            className="bv-tour-card__btn bv-tour-card__btn--primary"
            onClick={() => {
              enteredStepRef.current = null;
              setStepIndex(0);
              onActiveChange(true);
            }}
          >
            <span className="bv-tour-icon" aria-hidden>
              <PlayOutline color="currentColor" height="12.5px" width="12.5px" />
            </span>
            <span>{t("tutorial.startGuidedSetup")}</span>
          </button>
        </div>
      </aside>,
      document.body,
    );
  }

  // While AddDevicePanel or PlcWizard is open, keep the modal 100% unobstructed
  // and render a slim helper bar at the top of the screen.
  if (openHelperModal) {
    const helperKey =
      openHelperModal === "plant-setup"
        ? "tutorial.helperPlantSetup"
        : openHelperModal === "add-device"
          ? "tutorial.helperAddDevice"
          : "tutorial.helperPlcWizard";
    return createPortal(
      <div className="bv-tour-layer" aria-live="polite">
        {spotlight ? (
          <div
            className="bv-tour-spotlight is-modal-ring"
            style={{
              left: `${spotlight.x}px`,
              top: `${spotlight.y}px`,
              width: `${spotlight.width}px`,
              height: `${spotlight.height}px`,
              borderRadius: `${spotlight.radius}px`,
            }}
          />
        ) : null}
        <div
          className="bv-tour-modal-banner"
          data-tour-ui="true"
          role="status"
        >
          <span className="bv-tour-card__pulse" aria-hidden />
          <span className="bv-tour-modal-banner__text">{t(helperKey)}</span>
          <button
            type="button"
            className="bv-tour-modal-banner__skip"
            onClick={skipTutorial}
          >
            {t("tutorial.skipTutorial")}
          </button>
        </div>
      </div>,
      document.body,
    );
  }

  const isLastStep = safeStepIndex === SEQUENCE_STEPS.length - 1;
  const pos = computeCoachmarkPosition(
    spotlight,
    currentStep.preferredSide,
    cardSize.width,
    cardSize.height,
  );

  const nextLabel = t("tutorial.next");

  return createPortal(
    <div className="bv-tour-layer" aria-live="polite">
      {spotlight ? (
        <>
          <div
            className="bv-tour-shield"
            style={{
              left: 0,
              right: 0,
              top: 0,
              height: `${Math.max(0, spotlight.y)}px`,
            }}
          />
          <div
            className="bv-tour-shield"
            style={{
              left: 0,
              right: 0,
              top: `${spotlight.y + spotlight.height}px`,
              bottom: 0,
            }}
          />
          <div
            className="bv-tour-shield"
            style={{
              left: 0,
              width: `${Math.max(0, spotlight.x)}px`,
              top: `${spotlight.y}px`,
              height: `${spotlight.height}px`,
            }}
          />
          <div
            className="bv-tour-shield"
            style={{
              left: `${spotlight.x + spotlight.width}px`,
              right: 0,
              top: `${spotlight.y}px`,
              height: `${spotlight.height}px`,
            }}
          />

          <div
            className="bv-tour-spotlight"
            style={{
              left: `${spotlight.x}px`,
              top: `${spotlight.y}px`,
              width: `${spotlight.width}px`,
              height: `${spotlight.height}px`,
              borderRadius: `${spotlight.radius}px`,
            }}
          />
        </>
      ) : (
        <div className="bv-tour-backdrop-fallback" />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        data-tour-ui="true"
        aria-label={t(currentStep.titleKey)}
        className="bv-tour-card"
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
        }}
      >
        <div className="bv-tour-card__top">
          <div className="bv-tour-stages" role="tablist">
            {STAGES.map((st, idx) => {
              const isCurrent = st.id === currentStep.stage;
              const isDone = idx < stageSummary;
              const locked = st.id !== "plant" && !hasPlant;
              return (
                <button
                  key={st.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  disabled={locked}
                  className={[
                    "bv-tour-stage",
                    isCurrent ? "is-current" : "",
                    isDone ? "is-done" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => jumpToStage(st.id)}
                >
                  <span className="bv-tour-stage__num">{st.num}</span>
                  <span>{t(st.labelKey)}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="bv-tour-card__close"
            aria-label={t("common.close")}
            title={t("common.close")}
            onClick={pauseTutorial}
          >
            <CloseOutline color="currentColor" height="16px" width="16px" />
          </button>
        </div>

        <h3 className="bv-tour-card__title">{t(currentStep.titleKey)}</h3>
        <p className="bv-tour-card__body">{t(currentStep.bodyKey)}</p>

        {currentStep.hintKey ? (
          <div className="bv-tour-card__hint">
            <span className="bv-tour-card__pulse" aria-hidden />
            <span>{t(currentStep.hintKey)}</span>
          </div>
        ) : null}

        <div className="bv-tour-card__foot">
          <button
            type="button"
            className="bv-tour-card__skip"
            onClick={skipTutorial}
          >
            {t("tutorial.skipTutorial")}
          </button>

          <div className="bv-tour-card__nav">
            {safeStepIndex > 0 ? (
              <button
                type="button"
                className="bv-tour-card__btn"
                onClick={handleBack}
              >
                <span className="bv-tour-icon" aria-hidden>
                  <ArrowBackOutline
                    color="currentColor"
                    height="13px"
                    width="13px"
                  />
                </span>
                <span>{t("tutorial.back")}</span>
              </button>
            ) : null}

            <button
              type="button"
              className="bv-tour-card__btn bv-tour-card__btn--primary"
              onClick={handleNext}
            >
              <span>{nextLabel}</span>
              <span className="bv-tour-icon" aria-hidden>
                {isLastStep ? (
                  <CheckmarkOutline
                    color="currentColor"
                    height="13.5px"
                    width="13.5px"
                  />
                ) : (
                  <ArrowForwardOutline
                    color="currentColor"
                    height="13px"
                    width="13px"
                  />
                )}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
