import {
  fetchUserPreferences,
  mergeUserPreferences,
  type TutorialMissionId,
  type TutorialPreferencesJson,
} from "./userSettings";

export type { TutorialMissionId };

export const TUTORIAL_READY_EVENT = "bv:tutorial-ready";

export const ALL_TUTORIAL_MISSIONS: readonly TutorialMissionId[] = [
  "blueprint",
  "limits",
  "plc",
];

export type TutorialProgress = {
  completedMissions: TutorialMissionId[];
  dismissed: boolean;
  autoLaunched: boolean;
};

const STORAGE_PREFIX = "bv.tutorial.v1:";

const DEFAULT_PROGRESS: TutorialProgress = {
  completedMissions: [],
  dismissed: false,
  autoLaunched: false,
};

function sanitizeMissions(raw: unknown): TutorialMissionId[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(ALL_TUTORIAL_MISSIONS);
  const out: TutorialMissionId[] = [];
  for (const item of raw) {
    if (typeof item === "string" && valid.has(item)) {
      const id = item as TutorialMissionId;
      if (!out.includes(id)) out.push(id);
    }
  }
  return out;
}

function normalizeProgress(
  raw: TutorialPreferencesJson | null | undefined,
): TutorialProgress {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PROGRESS };
  return {
    completedMissions: sanitizeMissions(raw.completedMissions),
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
    const mergedMissions = sanitizeMissions([
      ...local.completedMissions,
      ...remote.completedMissions,
    ]);
    const merged: TutorialProgress = {
      completedMissions: mergedMissions,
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

export function notifyTutorialReady(autoStart = false): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(TUTORIAL_READY_EVENT, { detail: { autoStart } }),
  );
}
