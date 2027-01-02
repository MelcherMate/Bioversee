import type { DeviceMemberRole, Json } from "./database.types";
import {
  hasExplicitPlantSettings,
  parsePlantSettings,
  type PlantSettings,
} from "./plantSettings";
import { supabase } from "./supabase";
import { fetchUserPreferences, upsertUserPreferences } from "./userSettings";

export const PLANT_SETTINGS_CHANGED_EVENT = "bv:plant-settings-changed";

const LOCAL_PLANT_SETTINGS_KEY = "bv:plant-settings";

export type Plant = {
  id: string;
  owner_id: string;
  name: string;
  created_at: string;
  updated_at: string;
  /** Caller's membership on this plant. */
  role: DeviceMemberRole;
  /** Physical scale tier, piping standard, volume unit & media defaults for this plant. */
  settings: PlantSettings;
};

export function canAdminPlant(role: string): boolean {
  return role === "owner" || role === "admin";
}

function readLocalPlantSettingsMap(): Record<string, Record<string, unknown>> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_PLANT_SETTINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, Record<string, unknown>>;
  } catch {
    return {};
  }
}

function writeLocalPlantSettingsMap(
  map: Record<string, Record<string, unknown>>,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_PLANT_SETTINGS_KEY, JSON.stringify(map));
  } catch {
    /* ignore storage quota errors */
  }
}

export function getCachedPlantSettings(plantId: string): PlantSettings {
  const map = readLocalPlantSettingsMap();
  return parsePlantSettings(map[plantId]);
}

function cachePlantSettingsLocal(
  plantId: string,
  settings: PlantSettings,
): void {
  const map = readLocalPlantSettingsMap();
  map[plantId] = { ...settings };
  writeLocalPlantSettingsMap(map);
}

function removeCachedPlantSettingsLocal(plantId: string): void {
  const map = readLocalPlantSettingsMap();
  if (!(plantId in map)) return;
  delete map[plantId];
  writeLocalPlantSettingsMap(map);
}

/**
 * Hydrate local plant-settings cache from `user_settings.preferences.plantSettings`
 * so plant scale & piping standards sync across devices even before `plant_settings.sql` is run.
 */
export async function hydratePlantSettingsFromUserPrefs(
  userId: string,
): Promise<void> {
  if (!userId) return;
  const prefs = await fetchUserPreferences(userId);
  const remoteMap = prefs?.plantSettings;
  if (!remoteMap || typeof remoteMap !== "object" || Array.isArray(remoteMap)) {
    return;
  }
  const localMap = readLocalPlantSettingsMap();
  let changed = false;
  for (const [plantId, rawSettings] of Object.entries(remoteMap)) {
    if (hasExplicitPlantSettings(rawSettings) && !localMap[plantId]) {
      localMap[plantId] = { ...parsePlantSettings(rawSettings) };
      changed = true;
    }
  }
  if (changed) {
    writeLocalPlantSettingsMap(localMap);
  }
}

async function persistPlantSettingsToUserPrefs(
  plantId: string,
  settings: PlantSettings | null,
): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return;
  const existing = (await fetchUserPreferences(uid)) ?? {};
  const nextMap: Record<string, Json> = {
    ...(existing.plantSettings ?? {}),
  };
  if (settings) {
    nextMap[plantId] = { ...settings };
  } else {
    delete nextMap[plantId];
  }
  await upsertUserPreferences(uid, {
    ...existing,
    plantSettings: nextMap,
  });
}

function mapPlant(
  row: Record<string, unknown>,
  localMap: Record<string, Record<string, unknown>>,
): Plant {
  const id = String(row.id);
  const role = String(row.role ?? "viewer") as DeviceMemberRole;
  const dbSettings = row.settings;
  const hasDb = hasExplicitPlantSettings(dbSettings);
  const settings = hasDb
    ? parsePlantSettings(dbSettings)
    : parsePlantSettings(localMap[id]);
  if (hasDb) {
    localMap[id] = { ...settings };
  }
  return {
    id,
    owner_id: String(row.owner_id),
    name: String(row.name),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    role:
      role === "owner" || role === "admin" || role === "operator"
        ? role
        : "viewer",
    settings,
  };
}

function isMissingRpc(error: { code?: string; message?: string }): boolean {
  const code = error.code ?? "";
  const message = error.message ?? "";
  return (
    code === "PGRST202" ||
    code === "42883" ||
    /could not find the function/i.test(message)
  );
}

function isMissingSettingsColumn(error: {
  code?: string;
  message?: string;
}): boolean {
  const code = error.code ?? "";
  const message = error.message ?? "";
  return (
    code === "PGRST204" ||
    code === "42703" ||
    /column .*settings.* does not exist|could not find the 'settings' column/i.test(
      message,
    )
  );
}

function emitPlantSettingsChanged(plantId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(PLANT_SETTINGS_CHANGED_EVENT, { detail: { plantId } }),
  );
}

export async function listMyPlants(): Promise<Plant[]> {
  const localMap = readLocalPlantSettingsMap();
  const { data, error } = await supabase.rpc("list_my_plants");
  if (!error) {
    const mapped = (data ?? []).map((row) =>
      mapPlant(row as Record<string, unknown>, localMap),
    );
    writeLocalPlantSettingsMap(localMap);
    return mapped;
  }
  if (!isMissingRpc(error)) throw error;

  const { data: withSettings, error: withSettingsErr } = await supabase
    .from("plants")
    .select("id, owner_id, name, created_at, updated_at, settings")
    .order("created_at", { ascending: true });
  if (!withSettingsErr) {
    const mapped = (withSettings ?? []).map((row) =>
      mapPlant({ ...(row as Record<string, unknown>), role: "owner" }, localMap),
    );
    writeLocalPlantSettingsMap(localMap);
    return mapped;
  }
  if (!isMissingSettingsColumn(withSettingsErr)) throw withSettingsErr;

  const { data: rows, error: tableError } = await supabase
    .from("plants")
    .select("id, owner_id, name, created_at, updated_at")
    .order("created_at", { ascending: true });
  if (tableError) throw tableError;
  return (rows ?? []).map((row) =>
    mapPlant({ ...(row as Record<string, unknown>), role: "owner" }, localMap),
  );
}

export async function createMyPlant(
  name: string,
  settings?: Partial<PlantSettings>,
): Promise<string> {
  const resolved = parsePlantSettings(settings);

  // Try 2-argument create_my_plant(p_name, p_settings) first; fall back cleanly
  // to 1-argument create_my_plant(p_name) if plant_settings.sql hasn't been run yet.
  let createdId: string | null = null;
  const { data: data2, error: err2 } = await supabase.rpc("create_my_plant", {
    p_name: name,
    p_settings: resolved,
  });

  if (!err2 && typeof data2 === "string" && data2) {
    createdId = data2;
  } else if (err2 && isMissingRpc(err2)) {
    const { data: data1, error: err1 } = await supabase.rpc("create_my_plant", {
      p_name: name,
    });
    if (err1) throw err1;
    if (!data1 || typeof data1 !== "string") {
      throw new Error("Failed to create plant");
    }
    createdId = data1;

    // Best-effort table update in case `plants.settings` column exists while RPC cache warms up.
    const { error: colErr } = await supabase
      .from("plants")
      .update({ settings: resolved })
      .eq("id", createdId);
    if (colErr && !isMissingSettingsColumn(colErr)) {
      console.warn("[plants] settings update skipped:", colErr.message);
    }
  } else if (err2) {
    throw err2;
  }

  if (!createdId) {
    throw new Error("Failed to create plant");
  }

  cachePlantSettingsLocal(createdId, resolved);
  void persistPlantSettingsToUserPrefs(createdId, resolved);
  emitPlantSettingsChanged(createdId);
  return createdId;
}

export async function renameMyPlant(
  plantId: string,
  name: string,
): Promise<void> {
  const { error } = await supabase.rpc("rename_my_plant", {
    p_plant_id: plantId,
    p_name: name,
  });
  if (error) throw error;
}

export async function updateMyPlantSettings(
  plantId: string,
  settings: Partial<PlantSettings>,
): Promise<PlantSettings> {
  const current = getCachedPlantSettings(plantId);
  const resolved = parsePlantSettings(settings, current);

  const { error: rpcErr } = await supabase.rpc("update_my_plant_settings", {
    p_plant_id: plantId,
    p_settings: resolved,
  });

  if (rpcErr) {
    if (!isMissingRpc(rpcErr)) throw rpcErr;
    const { error: tableErr } = await supabase
      .from("plants")
      .update({ settings: resolved })
      .eq("id", plantId);
    if (tableErr && !isMissingSettingsColumn(tableErr)) {
      throw tableErr;
    }
  }

  cachePlantSettingsLocal(plantId, resolved);
  await persistPlantSettingsToUserPrefs(plantId, resolved);
  emitPlantSettingsChanged(plantId);
  return resolved;
}

export async function deleteMyPlant(plantId: string): Promise<void> {
  const { error } = await supabase.rpc("delete_my_plant", {
    p_plant_id: plantId,
  });
  if (error) throw error;
  removeCachedPlantSettingsLocal(plantId);
  void persistPlantSettingsToUserPrefs(plantId, null);
}
