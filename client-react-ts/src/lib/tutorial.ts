import {
  fetchUserPreferences,
  mergeUserPreferences,
  type TutorialPreferencesJson,
} from "./userSettings";

export type TutorialStageId = "plant" | "canvas" | "plc" | "alarms";

export type TutorialProgress = {
  completed: boolean;
  dismissed: boolean;
  autoLaunched: boolean;
};

const STORAGE_PREFIX = "bv.tutorial.v2:";

const DEFAULT_PROGRESS: TutorialProgress = {
  completed: false,
  dismissed: false,
  autoLaunched: false,
};

function normalizeProgress(
  raw: TutorialPreferencesJson | null | undefined,
): TutorialProgress {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PROGRESS };
  return {
    completed: Boolean(raw.completed),
    dismissed: Boolean(raw.dismissed),
    autoLaunched: Boolean(raw.autoLaunched),
  };
}

export function loadLocalTutorialProgress(userId: string): TutorialProgress {
  if (typeof window === "undefined" || !userId) {
    return { ...DEFAULT_PROGRESS };
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return { ...DEFAULT_PROGRESS };
    return normalizeProgress(JSON.parse(raw) as TutorialPreferencesJson);
  } catch {
    return { ...DEFAULT_PROGRESS };
  }
}

export function saveLocalTutorialProgress(
  userId: string,
  progress: TutorialProgress,
): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${userId}`,
      JSON.stringify(progress),
    );
  } catch {
    /* ignore storage quota / private mode */
  }
}

export async function syncTutorialProgressFromCloud(
  userId: string,
): Promise<TutorialProgress> {
  const local = loadLocalTutorialProgress(userId);
  try {
    const prefs = await fetchUserPreferences(userId);
    if (!prefs?.tutorial) return local;
    const remote = normalizeProgress(prefs.tutorial);
    const merged: TutorialProgress = {
      completed: local.completed || remote.completed,
      dismissed: local.dismissed || remote.dismissed,
      autoLaunched: local.autoLaunched || remote.autoLaunched,
    };
    saveLocalTutorialProgress(userId, merged);
    return merged;
  } catch {
    return local;
  }
}

export function persistTutorialProgress(
  userId: string,
  progress: TutorialProgress,
): void {
  saveLocalTutorialProgress(userId, progress);
  void mergeUserPreferences(userId, { tutorial: progress }).catch(() => {
    /* cloud sync is best-effort */
  });
}
