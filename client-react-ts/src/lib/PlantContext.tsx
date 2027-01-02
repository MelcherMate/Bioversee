import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { DEVICES_CHANGED_EVENT } from "./onboarding";
import {
  hydratePlantSettingsFromUserPrefs,
  listMyPlants,
  PLANT_SETTINGS_CHANGED_EVENT,
  type Plant,
} from "./plants";

const LEGACY_STORAGE_KEY = "bioversee.activePlantId";

function storageKeyForUser(userId: string): string {
  return `${LEGACY_STORAGE_KEY}:${userId}`;
}

type PlantContextValue = {
  plants: Plant[];
  activePlantId: string | null;
  activePlant: Plant | null;
  loading: boolean;
  error: string | null;
  setActivePlantId: (id: string) => void;
  refreshPlants: () => Promise<Plant[]>;
};

const PlantContext = createContext<PlantContextValue | null>(null);

function readStoredPlantId(userId: string): string | null {
  try {
    return (
      localStorage.getItem(storageKeyForUser(userId)) ??
      localStorage.getItem(LEGACY_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}

function writeStoredPlantId(userId: string, id: string) {
  try {
    localStorage.setItem(storageKeyForUser(userId), id);
  } catch {
    /* ignore */
  }
}

export function PlantProvider({
  children,
  userId,
  enabled = true,
}: {
  children: ReactNode;
  userId: string | null;
  enabled?: boolean;
}) {
  const activeEnabled = enabled && Boolean(userId);
  const [plants, setPlants] = useState<Plant[]>([]);
  const [activePlantId, setActivePlantIdState] = useState<string | null>(null);
  const [loading, setLoading] = useState(activeEnabled);
  const [error, setError] = useState<string | null>(null);

  // No plant is created here: after the owner deleted the last one the list
  // stays empty. The first unit someone adds gets a plant (create_my_device).
  const refreshPlants = useCallback(async () => {
    const list = await listMyPlants();
    setPlants(list);
    return list;
  }, []);

  useEffect(() => {
    if (!activeEnabled || !userId) {
      setPlants([]);
      setActivePlantIdState(null);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    // Clear previous account's plants immediately while loading the new user.
    setPlants([]);
    setActivePlantIdState(null);
    setLoading(true);
    setError(null);

    (async () => {
      try {
        await hydratePlantSettingsFromUserPrefs(userId).catch(() => undefined);
        const list = await listMyPlants();
        if (cancelled) return;
        setPlants(list);
        const stored = readStoredPlantId(userId);
        const pick =
          (stored && list.find((p) => p.id === stored)?.id) ||
          list[0]?.id ||
          null;
        setActivePlantIdState(pick);
        if (pick) writeStoredPlantId(userId, pick);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : typeof err === "object" &&
                  err &&
                  "message" in err &&
                  typeof (err as { message: unknown }).message === "string"
                ? (err as { message: string }).message
                : String(err)
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeEnabled, userId]);

  useEffect(() => {
    if (!activeEnabled || !userId) return;
    const onChanged = () => {
      void refreshPlants().then((list) => {
        setActivePlantIdState((current) => {
          if (current && list.some((p) => p.id === current)) return current;
          const next = list[0]?.id ?? null;
          if (next) writeStoredPlantId(userId, next);
          return next;
        });
      });
    };
    window.addEventListener(DEVICES_CHANGED_EVENT, onChanged);
    window.addEventListener(PLANT_SETTINGS_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(DEVICES_CHANGED_EVENT, onChanged);
      window.removeEventListener(PLANT_SETTINGS_CHANGED_EVENT, onChanged);
    };
  }, [activeEnabled, userId, refreshPlants]);

  const setActivePlantId = useCallback(
    (id: string) => {
      setActivePlantIdState(id);
      if (userId) writeStoredPlantId(userId, id);
    },
    [userId]
  );

  const activePlant = useMemo(
    () => plants.find((p) => p.id === activePlantId) ?? null,
    [plants, activePlantId]
  );

  const value = useMemo(
    () => ({
      plants,
      activePlantId,
      activePlant,
      loading,
      error,
      setActivePlantId,
      refreshPlants: async () => {
        const list = await refreshPlants();
        setActivePlantIdState((current) => {
          if (current && list.some((p) => p.id === current)) return current;
          const next = list[0]?.id ?? null;
          if (next && userId) writeStoredPlantId(userId, next);
          return next;
        });
        return list;
      },
    }),
    [
      plants,
      activePlantId,
      activePlant,
      loading,
      error,
      setActivePlantId,
      refreshPlants,
      userId,
    ]
  );

  return (
    <PlantContext.Provider value={value}>{children}</PlantContext.Provider>
  );
}

export function usePlantContext(): PlantContextValue {
  const ctx = useContext(PlantContext);
  if (!ctx) {
    throw new Error("usePlantContext must be used within PlantProvider");
  }
  return ctx;
}

/** Safe for components that may render outside the provider. */
export function useOptionalPlantContext(): PlantContextValue | null {
  return useContext(PlantContext);
}
