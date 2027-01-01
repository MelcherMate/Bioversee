import { beginActuatorLocalWrite } from "./actuatorsSync";
import { supabase } from "./supabase";

/**
 * Latest persisted slider value, or `null` when no row has ever been written
 * for `(deviceId, name)` (allowing callers to preserve non-zero defaults).
 */
export async function getLatestSliderStateIfPresent(
  deviceId: string,
  name: string,
): Promise<number | null> {
  const { data, error } = await supabase
    .from("actuator_sliders")
    .select("state")
    .eq("device_id", deviceId)
    .eq("name", name)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data || data.state === null || data.state === undefined) return null;
  const num = Number(data.state);
  return Number.isFinite(num) ? num : null;
}

export async function getLatestSliderState(
  deviceId: string,
  name: string,
): Promise<number> {
  const v = await getLatestSliderStateIfPresent(deviceId, name);
  return v ?? 0;
}

export async function insertSliderState(
  deviceId: string,
  name: string,
  state: number,
  userId: string,
) {
  const finishWrite = beginActuatorLocalWrite(
    deviceId,
    "slider",
    name,
    state,
    userId,
  );
  try {
    const { error } = await supabase.from("actuator_sliders").insert({
      device_id: deviceId,
      name,
      state,
      user_id: userId,
    });
    if (error) throw error;
  } finally {
    finishWrite();
  }
}

/**
 * Latest persisted switch value, or `null` when no row has ever been written
 * for `(deviceId, name)` (allowing callers to preserve `true` defaults).
 */
export async function getLatestSwitchStateIfPresent(
  deviceId: string,
  name: string,
): Promise<boolean | null> {
  const { data, error } = await supabase
    .from("actuator_switches")
    .select("state")
    .eq("device_id", deviceId)
    .eq("name", name)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data || data.state === null || data.state === undefined) return null;
  return Boolean(data.state);
}

export async function getLatestSwitchState(
  deviceId: string,
  name: string,
): Promise<boolean> {
  const v = await getLatestSwitchStateIfPresent(deviceId, name);
  return v ?? false;
}

export async function insertSwitchState(
  deviceId: string,
  name: string,
  state: boolean,
  userId: string,
) {
  const finishWrite = beginActuatorLocalWrite(
    deviceId,
    "switch",
    name,
    state,
    userId,
  );
  try {
    const { error } = await supabase.from("actuator_switches").insert({
      device_id: deviceId,
      name,
      state,
      user_id: userId,
    });
    if (error) throw error;
  } finally {
    finishWrite();
  }
}

export type SensorReading = {
  name: string;
  value: number;
  created_at: string;
};

export async function getSensorReadings(
  deviceId: string,
  name: string,
  limit = 64,
): Promise<SensorReading[]> {
  const { data, error } = await supabase
    .from("sensors")
    .select("name, value, created_at")
    .eq("device_id", deviceId)
    .eq("name", name)
    .order("created_at", { ascending: false })
    .limit(Math.max(1, Math.min(1000, limit)));

  if (error) throw error;
  return (data ?? [])
    .reverse()
    .map((row) => ({
      name: row.name,
      value: Number(row.value),
      created_at: row.created_at,
    }));
}

/** Latest sample for one sensor channel, or null when none exist yet. */
export async function getLatestSensorReading(
  deviceId: string,
  name: string,
): Promise<number | null> {
  const { data, error } = await supabase
    .from("sensors")
    .select("value")
    .eq("device_id", deviceId)
    .eq("name", name)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data == null ? null : Number(data.value);
}

export const SENSORS_CHANGED_EVENT = "bioversee:sensors-changed";

export function notifySensorsChanged(deviceIds?: string[]) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ deviceIds?: string[] }>(SENSORS_CHANGED_EVENT, {
      detail: { deviceIds },
    }),
  );
}

export type BulkProgressCallback = (inserted: number, total: number) => void;

export type BulkSensorRow = {
  device_id: string;
  name: string;
  value: number;
  user_id: string | null;
  created_at?: string;
  updated_at?: string;
};

export type BulkSliderRow = {
  device_id: string;
  name: string;
  state: number;
  user_id: string | null;
  created_at?: string;
  updated_at?: string;
};

export type BulkSwitchRow = {
  device_id: string;
  name: string;
  state: boolean;
  user_id: string | null;
  created_at?: string;
  updated_at?: string;
};

export async function insertSensorReading(
  deviceId: string,
  name: string,
  value: number,
  userId?: string,
  createdAt?: string,
) {
  const { error } = await supabase.from("sensors").insert({
    device_id: deviceId,
    name,
    value,
    user_id: userId ?? null,
    ...(createdAt
      ? { created_at: createdAt, updated_at: createdAt }
      : {}),
  });
  if (error) throw error;
  notifySensorsChanged([deviceId]);
}

/** Insert many sensor rows in chunked requests (for bulk uploads & sample history). */
export async function insertSensorReadingsBulk(
  rows: BulkSensorRow[],
  options?: { chunkSize?: number; onProgress?: BulkProgressCallback },
) {
  if (rows.length === 0) return;
  const chunkSize = Math.max(1, Math.min(1000, options?.chunkSize ?? 400));
  let inserted = 0;

  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize).map((r) => {
      const ts = r.created_at;
      return {
        device_id: r.device_id,
        name: r.name,
        value: r.value,
        user_id: r.user_id,
        ...(ts ? { created_at: ts, updated_at: r.updated_at ?? ts } : {}),
      };
    });
    const { error } = await supabase.from("sensors").insert(chunk);
    if (error) throw error;
    inserted += chunk.length;
    options?.onProgress?.(inserted, rows.length);
  }

  notifySensorsChanged([...new Set(rows.map((r) => r.device_id))]);
}

/** Insert many slider actuator states in chunked requests. */
export async function insertSliderStatesBulk(
  rows: BulkSliderRow[],
  options?: { chunkSize?: number; onProgress?: BulkProgressCallback },
) {
  if (rows.length === 0) return;
  const chunkSize = Math.max(1, Math.min(1000, options?.chunkSize ?? 400));
  let inserted = 0;

  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize).map((r) => {
      const ts = r.created_at;
      return {
        device_id: r.device_id,
        name: r.name,
        state: r.state,
        user_id: r.user_id,
        ...(ts ? { created_at: ts, updated_at: r.updated_at ?? ts } : {}),
      };
    });
    const { error } = await supabase.from("actuator_sliders").insert(chunk);
    if (error) throw error;
    inserted += chunk.length;
    options?.onProgress?.(inserted, rows.length);
  }
}

/** Insert many switch actuator states in chunked requests. */
export async function insertSwitchStatesBulk(
  rows: BulkSwitchRow[],
  options?: { chunkSize?: number; onProgress?: BulkProgressCallback },
) {
  if (rows.length === 0) return;
  const chunkSize = Math.max(1, Math.min(1000, options?.chunkSize ?? 400));
  let inserted = 0;

  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize).map((r) => {
      const ts = r.created_at;
      return {
        device_id: r.device_id,
        name: r.name,
        state: r.state,
        user_id: r.user_id,
        ...(ts ? { created_at: ts, updated_at: r.updated_at ?? ts } : {}),
      };
    });
    const { error } = await supabase.from("actuator_switches").insert(chunk);
    if (error) throw error;
    inserted += chunk.length;
    options?.onProgress?.(inserted, rows.length);
  }
}
