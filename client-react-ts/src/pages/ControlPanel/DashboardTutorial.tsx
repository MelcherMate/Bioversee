import {
  type ComponentType,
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
  CheckmarkCircle,
  CheckmarkOutline,
  ChevronDownOutline,
  ChevronUpOutline,
  CloseOutline,
  GitNetworkOutline,
  HardwareChipOutline,
  HelpCircleOutline,
  NotificationsOutline,
  PlayOutline,
  RefreshOutline,
} from "react-ionicons";
import {
  ALL_TUTORIAL_MISSIONS,
  loadLocalTutorialProgress,
  persistTutorialProgress,
  syncTutorialProgressFromCloud,
  TUTORIAL_READY_EVENT,
  type TutorialMissionId,
  type TutorialProgress,
} from "../../lib/tutorial";
import type { DashboardSection } from "./Overview";
import "./DashboardTutorial.css";

type ControlTab = "overview" | "blueprint";

type IonIconProps = {
  color?: string;
  height?: string;
  width?: string;
};

type PreferredSide = "bottom" | "top" | "right" | "left";

type StepContext = {
  tab: ControlTab;
  editing: boolean;
  section: DashboardSection;
  hasPlant: boolean;
};

type StepActions = {
  setTab: (next: ControlTab) => void;
  setEditing: (next: boolean) => void;
  setSection: (next: DashboardSection) => void;
};

type TutorialStepDef = {
  id: string;
  selectors: string[];
  titleKey: string;
  bodyKey: string;
  actionHintKey?: string;
  preferredSide: PreferredSide;
  pad?: number;
  radius?: number;
  onEnter?: (ctx: StepContext, act: StepActions) => void;
  isCompleted?: (ctx: StepContext) => boolean;
  onManualNext?: (ctx: StepContext, act: StepActions) => void;
};

type MissionDef = {
  id: TutorialMissionId;
  titleKey: string;
  descKey: string;
  durationKey: string;
  Icon: ComponentType<IonIconProps>;
};

const MISSIONS: readonly MissionDef[] = [
  {
    id: "blueprint",
    titleKey: "tutorial.mission.blueprint.title",
    descKey: "tutorial.mission.blueprint.desc",
    durationKey: "tutorial.mission.blueprint.duration",
    Icon: GitNetworkOutline,
  },
  {
    id: "limits",
    titleKey: "tutorial.mission.limits.title",
    descKey: "tutorial.mission.limits.desc",
    durationKey: "tutorial.mission.limits.duration",
    Icon: NotificationsOutline,
  },
  {
    id: "plc",
    titleKey: "tutorial.mission.plc.title",
    descKey: "tutorial.mission.plc.desc",
    durationKey: "tutorial.mission.plc.duration",
    Icon: HardwareChipOutline,
  },
];

function buildStepsForMission(
  missionId: TutorialMissionId,
  hasPlant: boolean,
): TutorialStepDef[] {
  const createPlantStep: TutorialStepDef = {
    id: "new-plant",
    selectors: ['[data-tour="new-plant"]'],
    titleKey: "tutorial.step.newPlant.title",
    bodyKey: "tutorial.step.newPlant.body",
    actionHintKey: "tutorial.clickHighlighted",
    preferredSide: "right",
    pad: 6,
    radius: 10,
    isCompleted: (ctx) => ctx.hasPlant,
  };

  const prefix = hasPlant ? [] : [createPlantStep];

  if (missionId === "blueprint") {
    return [
      ...prefix,
      {
        id: "kpi-strip",
        selectors: ['[data-tour="kpi-strip"]'],
        titleKey: "tutorial.step.kpiStrip.title",
        bodyKey: "tutorial.step.kpiStrip.body",
        preferredSide: "bottom",
        pad: 6,
        radius: 16,
        onEnter: (ctx, act) => {
          if (ctx.tab !== "overview") act.setTab("overview");
        },
      },
      {
        id: "open-blueprint",
        selectors: [
          '[data-tour="open-blueprint"]',
          '[data-tour="line-view-toggle"]',
        ],
        titleKey: "tutorial.step.openBlueprint.title",
        bodyKey: "tutorial.step.openBlueprint.body",
        actionHintKey: "tutorial.clickHighlightedOrNext",
        preferredSide: "bottom",
        pad: 6,
        radius: 999,
        onEnter: (ctx, act) => {
          if (ctx.tab !== "overview") act.setTab("overview");
        },
        isCompleted: (ctx) => ctx.tab === "blueprint",
        onManualNext: (_ctx, act) => {
          act.setTab("blueprint");
        },
      },
      {
        id: "edit-toggle",
        selectors: ['[data-tour="edit-toggle"]'],
        titleKey: "tutorial.step.editToggle.title",
        bodyKey: "tutorial.step.editToggle.body",
        actionHintKey: "tutorial.clickHighlightedOrNext",
        preferredSide: "bottom",
        pad: 6,
        radius: 12,
        onEnter: (ctx, act) => {
          if (ctx.tab !== "blueprint") act.setTab("blueprint");
          if (ctx.editing) act.setEditing(false);
        },
        isCompleted: (ctx) => ctx.tab === "blueprint" && ctx.editing,
        onManualNext: (_ctx, act) => {
          act.setTab("blueprint");
          act.setEditing(true);
        },
      },
      {
        id: "device-library",
        selectors: ['[data-tour="device-library"]'],
        titleKey: "tutorial.step.deviceLibrary.title",
        bodyKey: "tutorial.step.deviceLibrary.body",
        preferredSide: "top",
        pad: 6,
        radius: 18,
        onEnter: (ctx, act) => {
          if (ctx.tab !== "blueprint") act.setTab("blueprint");
          if (!ctx.editing) act.setEditing(true);
        },
      },
    ];
  }

  if (missionId === "limits") {
    return [
      ...prefix,
      {
        id: "tab-alarms",
        selectors: ['[data-tour="tab-alarms"]'],
        titleKey: "tutorial.step.tabAlarms.title",
        bodyKey: "tutorial.step.tabAlarms.body",
        actionHintKey: "tutorial.clickHighlightedOrNext",
        preferredSide: "bottom",
        pad: 5,
        radius: 11,
        onEnter: (ctx, act) => {
          if (ctx.tab !== "overview") act.setTab("overview");
          if (ctx.section === "alarms") act.setSection("process");
        },
        isCompleted: (ctx) =>
          ctx.tab === "overview" && ctx.section === "alarms",
        onManualNext: (_ctx, act) => {
          act.setTab("overview");
          act.setSection("alarms");
        },
      },
      {
        id: "limits-sliders",
        selectors: ['[data-tour="limits-sliders"]'],
        titleKey: "tutorial.step.limitsSliders.title",
        bodyKey: "tutorial.step.limitsSliders.body",
        actionHintKey: "tutorial.trySlidersHint",
        preferredSide: "right",
        pad: 6,
        radius: 18,
        onEnter: (ctx, act) => {
          if (ctx.tab !== "overview") act.setTab("overview");
          if (ctx.section !== "alarms") act.setSection("alarms");
        },
      },
      {
        id: "alarms-routing",
        selectors: ['[data-tour="alarms-routing"]'],
        titleKey: "tutorial.step.alarmsRouting.title",
        bodyKey: "tutorial.step.alarmsRouting.body",
        preferredSide: "left",
        pad: 6,
        radius: 18,
        onEnter: (ctx, act) => {
          if (ctx.tab !== "overview") act.setTab("overview");
          if (ctx.section !== "alarms") act.setSection("alarms");
        },
      },
    ];
  }

  return [
    ...prefix,
    {
      id: "tab-controllers",
      selectors: ['[data-tour="tab-controllers"]'],
      titleKey: "tutorial.step.tabControllers.title",
      bodyKey: "tutorial.step.tabControllers.body",
      actionHintKey: "tutorial.clickHighlightedOrNext",
      preferredSide: "bottom",
      pad: 5,
      radius: 11,
      onEnter: (ctx, act) => {
        if (ctx.tab !== "overview") act.setTab("overview");
        if (ctx.section === "controllers") act.setSection("process");
      },
      isCompleted: (ctx) =>
        ctx.tab === "overview" && ctx.section === "controllers",
      onManualNext: (_ctx, act) => {
        act.setTab("overview");
        act.setSection("controllers");
      },
    },
    {
      id: "plc-panel",
      selectors: ['[data-tour="plc-panel"]'],
      titleKey: "tutorial.step.plcPanel.title",
      bodyKey: "tutorial.step.plcPanel.body",
      preferredSide: "top",
      pad: 6,
      radius: 18,
      onEnter: (ctx, act) => {
        if (ctx.tab !== "overview") act.setTab("overview");
        if (ctx.section !== "controllers") act.setSection("controllers");
      },
    },
    {
      id: "share-team",
      selectors: ['[data-tour="share-team"]'],
      titleKey: "tutorial.step.shareTeam.title",
      bodyKey: "tutorial.step.shareTeam.body",
      preferredSide: "bottom",
      pad: 6,
      radius: 999,
      onEnter: (ctx, act) => {
        if (ctx.tab !== "overview") act.setTab("overview");
      },
    },
  ];
}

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

function hasBlockingModalOpen(): boolean {
  if (typeof document === "undefined") return false;
  if (document.querySelector(".onboarding")) return true;
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  for (const dlg of dialogs) {
    if (dlg.dataset.tourUi === "true") continue;
    const style = window.getComputedStyle(dlg);
    if (style.display !== "none" && style.visibility !== "hidden") {
      return true;
    }
  }
  return false;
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

  const roomBottom = vh - (box.y + box.height) - margin;
  const roomTop = box.y - margin;
  const roomRight = vw - (box.x + box.width) - margin;
  const roomLeft = box.x - margin;

  const fits: Record<PreferredSide, boolean> = {
    bottom: roomBottom >= cardHeight + gap,
    top: roomTop >= cardHeight + gap,
    right: roomRight >= cardWidth + gap,
    left: roomLeft >= cardWidth + gap,
  };

  const order: PreferredSide[] = [
    preferred,
    "bottom",
    "top",
    "right",
    "left",
  ];
  let chosen: PreferredSide = preferred;
  const fitted = order.find((side) => fits[side]);
  if (fitted) {
    chosen = fitted;
  } else {
    const rooms: [PreferredSide, number][] = [
      ["bottom", roomBottom],
      ["top", roomTop],
      ["right", roomRight],
      ["left", roomLeft],
    ];
    rooms.sort((a, b) => b[1] - a[1]);
    chosen = rooms[0]![0];
  }

  let left = box.x;
  let top = box.y;

  if (chosen === "bottom") {
    top = box.y + box.height + gap;
    left = box.x + box.width / 2 - cardWidth / 2;
  } else if (chosen === "top") {
    top = box.y - cardHeight - gap;
    left = box.x + box.width / 2 - cardWidth / 2;
  } else if (chosen === "right") {
    left = box.x + box.width + gap;
    top = box.y + Math.min(24, Math.max(0, (box.height - cardHeight) / 2));
  } else {
    left = box.x - cardWidth - gap;
    top = box.y + Math.min(24, Math.max(0, (box.height - cardHeight) / 2));
  }

  return {
    left: Math.round(clamp(left, margin, Math.max(margin, vw - cardWidth - margin))),
    top: Math.round(clamp(top, margin, Math.max(margin, vh - cardHeight - margin))),
  };
}

export type DashboardTutorialProps = {
  userId: string;
  hasPlant: boolean;
  tab: ControlTab;
  editing: boolean;
  section: DashboardSection;
  launcherOpen: boolean;
  onLauncherOpenChange: (open: boolean) => void;
  onProgressSummaryChange?: (summary: {
    completed: number;
    total: number;
    active: boolean;
  }) => void;
  setTab: (next: ControlTab) => void;
  setEditing: (next: boolean) => void;
  setSection: (next: DashboardSection) => void;
};

export default function DashboardTutorial({
  userId,
  hasPlant,
  tab,
  editing,
  section,
  launcherOpen,
  onLauncherOpenChange,
  onProgressSummaryChange,
  setTab,
  setEditing,
  setSection,
}: DashboardTutorialProps) {
  const { t } = useTranslation();

  const [progress, setProgress] = useState<TutorialProgress>(() =>
    loadLocalTutorialProgress(userId),
  );
  const [minimized, setMinimized] = useState(false);
  const [activeMission, setActiveMission] =
    useState<TutorialMissionId | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [spotlight, setSpotlight] = useState<SpotlightBox | null>(null);
  const [modalBlocked, setModalBlocked] = useState<boolean>(() =>
    hasBlockingModalOpen(),
  );
  const [cardSize, setCardSize] = useState({ width: 336, height: 210 });

  const cardRef = useRef<HTMLDivElement | null>(null);
  const enteredStepKeyRef = useRef<string | null>(null);
  const armedStepKeyRef = useRef<string | null>(null);

  const ctx = useMemo<StepContext>(
    () => ({ tab, editing, section, hasPlant }),
    [tab, editing, section, hasPlant],
  );
  const act = useMemo<StepActions>(
    () => ({ setTab, setEditing, setSection }),
    [setTab, setEditing, setSection],
  );

  // Sync tutorial progress from localStorage + cloud when user changes.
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

  const allCompleted =
    progress.completedMissions.length >= ALL_TUTORIAL_MISSIONS.length;

  useEffect(() => {
    onProgressSummaryChange?.({
      completed: progress.completedMissions.length,
      total: ALL_TUTORIAL_MISSIONS.length,
      active: activeMission !== null,
    });
  }, [
    activeMission,
    onProgressSummaryChange,
    progress.completedMissions.length,
  ]);

  const startMission = useCallback(
    (missionId: TutorialMissionId) => {
      enteredStepKeyRef.current = null;
      armedStepKeyRef.current = null;
      setMinimized(false);
      onLauncherOpenChange(false);
      setActiveMission(missionId);
      setStepIndex(0);
    },
    [onLauncherOpenChange],
  );

  const skipTutorial = useCallback(() => {
    enteredStepKeyRef.current = null;
    armedStepKeyRef.current = null;
    setActiveMission(null);
    setStepIndex(0);
    onLauncherOpenChange(false);
    updateProgress((prev) => ({
      ...prev,
      dismissed: true,
      autoLaunched: true,
    }));
  }, [onLauncherOpenChange, updateProgress]);

  const closeActiveSpotlight = useCallback(() => {
    enteredStepKeyRef.current = null;
    armedStepKeyRef.current = null;
    setActiveMission(null);
    setStepIndex(0);
  }, []);

  const resetTutorialProgress = useCallback(() => {
    enteredStepKeyRef.current = null;
    armedStepKeyRef.current = null;
    setActiveMission(null);
    setStepIndex(0);
    setMinimized(false);
    const fresh: TutorialProgress = {
      completedMissions: [],
      dismissed: false,
      autoLaunched: true,
    };
    setProgress(fresh);
    persistTutorialProgress(userId, fresh);
  }, [userId]);

  // Listen for OnboardingModal completion so new users smoothly enter Mission 1.
  useEffect(() => {
    const onReady = (e: Event) => {
      const autoStart = Boolean(
        (e as CustomEvent<{ autoStart?: boolean }>).detail?.autoStart,
      );
      setModalBlocked(hasBlockingModalOpen());
      if (!autoStart) return;
      setProgress((prev) => {
        if (prev.dismissed || prev.autoLaunched) return prev;
        const next: TutorialProgress = { ...prev, autoLaunched: true };
        persistTutorialProgress(userId, next);
        window.setTimeout(() => {
          startMission("blueprint");
        }, 180);
        return next;
      });
    };
    window.addEventListener(TUTORIAL_READY_EVENT, onReady);
    return () => {
      window.removeEventListener(TUTORIAL_READY_EVENT, onReady);
    };
  }, [startMission, userId]);

  // Poll gently while blocked by OnboardingModal so the checklist appears once it closes.
  useEffect(() => {
    const check = () => {
      setModalBlocked(hasBlockingModalOpen());
    };
    check();
    const id = window.setInterval(check, 450);
    return () => {
      window.clearInterval(id);
    };
  }, [activeMission]);

  const steps = useMemo(
    () =>
      activeMission ? buildStepsForMission(activeMission, hasPlant) : [],
    [activeMission, hasPlant],
  );

  const safeStepIndex = steps.length
    ? Math.min(stepIndex, steps.length - 1)
    : 0;
  const currentStep = steps[safeStepIndex] ?? null;

  const completeMission = useCallback(
    (missionId: TutorialMissionId) => {
      enteredStepKeyRef.current = null;
      armedStepKeyRef.current = null;
      setActiveMission(null);
      setStepIndex(0);
      setMinimized(false);
      updateProgress((prev) => {
        const completedMissions = prev.completedMissions.includes(missionId)
          ? prev.completedMissions
          : [...prev.completedMissions, missionId];
        return {
          ...prev,
          completedMissions,
          autoLaunched: true,
        };
      });
    },
    [updateProgress],
  );

  // One-shot preparation when entering a new step, + reactive click-through auto-advance.
  useEffect(() => {
    if (!activeMission || !currentStep) return;
    const stepKey = `${activeMission}:${currentStep.id}`;

    if (enteredStepKeyRef.current !== stepKey) {
      enteredStepKeyRef.current = stepKey;
      armedStepKeyRef.current = null;
      currentStep.onEnter?.(ctx, act);
      if (!currentStep.isCompleted || !currentStep.isCompleted(ctx)) {
        armedStepKeyRef.current = stepKey;
      }
      window.setTimeout(() => {
        const el = findVisibleTarget(currentStep.selectors);
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }, 90);
      return;
    }

    if (!currentStep.isCompleted) return;

    if (armedStepKeyRef.current !== stepKey) {
      if (!currentStep.isCompleted(ctx)) {
        armedStepKeyRef.current = stepKey;
      }
      return;
    }

    if (currentStep.isCompleted(ctx)) {
      if (safeStepIndex + 1 < steps.length) {
        setStepIndex(safeStepIndex + 1);
      } else {
        completeMission(activeMission);
      }
    }
  }, [
    act,
    activeMission,
    completeMission,
    ctx,
    currentStep,
    safeStepIndex,
    steps.length,
  ]);

  // Escape key exits the active spotlight immediately.
  useEffect(() => {
    if (!activeMission) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeActiveSpotlight();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeMission, closeActiveSpotlight]);

  // Measure coachmark card dimensions so positioning never clips off-screen.
  useEffect(() => {
    if (!activeMission || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setCardSize((prev) =>
        Math.abs(prev.width - rect.width) > 2 ||
        Math.abs(prev.height - rect.height) > 2
          ? { width: rect.width, height: rect.height }
          : prev,
      );
    }
  }, [activeMission, safeStepIndex, spotlight]);

  // 60fps rAF target tracking ONLY while a spotlight mission is active.
  useEffect(() => {
    if (!activeMission || !currentStep) {
      setSpotlight(null);
      return;
    }

    let rafId = 0;
    const pad = currentStep.pad ?? 6;
    const radius = currentStep.radius ?? 14;

    const tick = () => {
      const blocked = hasBlockingModalOpen();
      setModalBlocked((prev) => (prev === blocked ? prev : blocked));

      const el = findVisibleTarget(currentStep.selectors);
      if (el) {
        const r = el.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const x = Math.max(4, r.left - pad);
        const y = Math.max(4, r.top - pad);
        const right = Math.min(vw - 4, r.right + pad);
        const bottom = Math.min(vh - 4, r.bottom + pad);
        const next: SpotlightBox = {
          x,
          y,
          width: Math.max(12, right - x),
          height: Math.max(12, bottom - y),
          radius,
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
  }, [activeMission, currentStep]);

  const handleNext = () => {
    if (!activeMission || !currentStep) return;
    currentStep.onManualNext?.(ctx, act);
    if (safeStepIndex + 1 < steps.length) {
      setStepIndex(safeStepIndex + 1);
    } else {
      completeMission(activeMission);
    }
  };

  const handleBack = () => {
    if (safeStepIndex > 0) {
      setStepIndex(safeStepIndex - 1);
    }
  };

  if (typeof document === "undefined") return null;

  // 1) Active Spotlight Tour Overlay (pauses cleanly if another modal opens)
  if (activeMission && currentStep && !modalBlocked) {
    const missionMeta = MISSIONS.find((m) => m.id === activeMission);
    const isLastStep = safeStepIndex === steps.length - 1;
    const pos = computeCoachmarkPosition(
      spotlight,
      currentStep.preferredSide,
      cardSize.width,
      cardSize.height,
    );

    return createPortal(
      <div className="bv-tour-layer" aria-live="polite">
        {spotlight ? (
          <>
            {/* 4 edge shields block stray background clicks while keeping the
                spotlight cutout 100% live and clickable underneath. */}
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
            <div className="bv-tour-card__meta">
              <span className="bv-tour-card__mission">
                {missionMeta ? t(missionMeta.titleKey) : ""}
              </span>
              <span className="bv-tour-card__step-count">
                {t("tutorial.stepOf", {
                  current: safeStepIndex + 1,
                  total: steps.length,
                })}
              </span>
            </div>
            <button
              type="button"
              className="bv-tour-card__close"
              aria-label={t("common.close")}
              title={t("common.close")}
              onClick={closeActiveSpotlight}
            >
              <CloseOutline color="currentColor" height="16px" width="16px" />
            </button>
          </div>

          <h3 className="bv-tour-card__title">{t(currentStep.titleKey)}</h3>
          <p className="bv-tour-card__body">{t(currentStep.bodyKey)}</p>

          {currentStep.actionHintKey ? (
            <div className="bv-tour-card__hint">
              <span className="bv-tour-card__pulse" aria-hidden />
              <span>{t(currentStep.actionHintKey)}</span>
            </div>
          ) : null}

          <div className="bv-tour-card__dots" aria-hidden>
            {steps.map((s, idx) => (
              <span
                key={s.id}
                className={`bv-tour-card__dot${
                  idx === safeStepIndex
                    ? " is-current"
                    : idx < safeStepIndex
                      ? " is-done"
                      : ""
                }`}
              />
            ))}
          </div>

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
                <span>
                  {isLastStep ? t("tutorial.finishMission") : t("tutorial.next")}
                </span>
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

  // 2) Getting Started Missions Checklist Card (auto-shown until skipped or completed,
  //    or opened on demand from the header '?' tutorial button).
  const showChecklist =
    !modalBlocked &&
    activeMission === null &&
    (launcherOpen || (!progress.dismissed && !allCompleted));

  if (!showChecklist) return null;

  const completedCount = progress.completedMissions.length;
  const totalCount = ALL_TUTORIAL_MISSIONS.length;
  const pct = Math.round((completedCount / totalCount) * 100);
  const nextIncomplete =
    MISSIONS.find((m) => !progress.completedMissions.includes(m.id)) ??
    MISSIONS[0]!;

  if (minimized && !launcherOpen) {
    return createPortal(
      <div className="bv-tour-pill-dock" data-tour-ui="true">
        <button
          type="button"
          className="bv-tour-pill"
          onClick={() => setMinimized(false)}
        >
          <span className="bv-tour-icon bv-tour-pill__accent" aria-hidden>
            <HelpCircleOutline
              color="currentColor"
              height="16px"
              width="16px"
            />
          </span>
          <span>{t("tutorial.gettingStarted")}</span>
          <span className="bv-tour-pill__badge">
            {completedCount}/{totalCount}
          </span>
          <span className="bv-tour-icon" aria-hidden>
            <ChevronUpOutline
              color="currentColor"
              height="14px"
              width="14px"
            />
          </span>
        </button>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <aside
      className="bv-tour-checklist"
      data-tour-ui="true"
      aria-label={t("tutorial.gettingStarted")}
    >
      <div className="bv-tour-checklist__head">
        <div className="bv-tour-checklist__titles">
          <div className="bv-tour-checklist__eyebrow-row">
            <span className="bv-tour-checklist__eyebrow">
              {t("tutorial.gettingStarted")}
            </span>
            <span className="bv-tour-checklist__count">
              {completedCount}/{totalCount}
            </span>
          </div>
          <h3 className="bv-tour-checklist__title">
            {allCompleted
              ? t("tutorial.allCompleteTitle")
              : t("tutorial.checklistTitle")}
          </h3>
        </div>

        <div className="bv-tour-checklist__head-btns">
          {!launcherOpen ? (
            <button
              type="button"
              className="bv-tour-checklist__icon-btn"
              aria-label={t("tutorial.minimize")}
              title={t("tutorial.minimize")}
              onClick={() => setMinimized(true)}
            >
              <ChevronDownOutline
                color="currentColor"
                height="15px"
                width="15px"
              />
            </button>
          ) : (
            <button
              type="button"
              className="bv-tour-checklist__icon-btn"
              aria-label={t("common.close")}
              title={t("common.close")}
              onClick={() => onLauncherOpenChange(false)}
            >
              <CloseOutline color="currentColor" height="16px" width="16px" />
            </button>
          )}
        </div>
      </div>

      <div className="bv-tour-checklist__progress" aria-hidden>
        <div
          className="bv-tour-checklist__progress-fill"
          style={{ width: `${pct}%` }}
        />
      </div>

      <ul className="bv-tour-checklist__list">
        {MISSIONS.map((m) => {
          const done = progress.completedMissions.includes(m.id);
          const Icon = m.Icon;
          return (
            <li key={m.id}>
              <button
                type="button"
                className={`bv-tour-mission${done ? " is-done" : ""}`}
                onClick={() => startMission(m.id)}
              >
                <span
                  className={`bv-tour-mission__glyph${done ? " is-done" : ""}`}
                  aria-hidden
                >
                  {done ? (
                    <CheckmarkCircle
                      color="currentColor"
                      height="17px"
                      width="17px"
                    />
                  ) : (
                    <Icon color="currentColor" height="16px" width="16px" />
                  )}
                </span>
                <span className="bv-tour-mission__body">
                  <span className="bv-tour-mission__top">
                    <span className="bv-tour-mission__name">
                      {t(m.titleKey)}
                    </span>
                    <span className="bv-tour-mission__dur">
                      {done ? t("tutorial.replay") : t(m.durationKey)}
                    </span>
                  </span>
                  <span className="bv-tour-mission__desc">{t(m.descKey)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="bv-tour-checklist__foot">
        {!progress.dismissed || !allCompleted ? (
          <button
            type="button"
            className="bv-tour-card__skip"
            onClick={skipTutorial}
          >
            {t("tutorial.skipTutorial")}
          </button>
        ) : (
          <button
            type="button"
            className="bv-tour-card__skip"
            onClick={resetTutorialProgress}
          >
            <span className="bv-tour-icon" aria-hidden>
              <RefreshOutline
                color="currentColor"
                height="13px"
                width="13px"
              />
            </span>
            <span>{t("tutorial.resetProgress")}</span>
          </button>
        )}

        <button
          type="button"
          className="bv-tour-card__btn bv-tour-card__btn--primary"
          onClick={() => startMission(nextIncomplete.id)}
        >
          <span className="bv-tour-icon" aria-hidden>
            <PlayOutline color="currentColor" height="12.5px" width="12.5px" />
          </span>
          <span>
            {completedCount === 0
              ? t("tutorial.startTour")
              : allCompleted
                ? t("tutorial.replayTour")
                : t("tutorial.continueTour")}
          </span>
        </button>
      </div>
    </aside>,
    document.body,
  );
}
