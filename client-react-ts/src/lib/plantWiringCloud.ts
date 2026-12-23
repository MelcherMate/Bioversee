import { updateMyDeviceConfig } from "./devices";
import type { Json } from "./database.types";
import type { PlantDeviceTag } from "./plantTags";
import {
  isPlanPlatform,
  parseCloudPlan,
  parsePlantIoReport,
  parseSetupData,
  type CloudPlan,
  type PlanPlatform,
  type PlantIoReport,
  type WiringSetupData,
} from "./plcWiringPlan";
import { supabase } from "./supabase";

/** SQL that creates saved setups and install tokens. */
export const PLC_SETUP_SQL = "supabase/changes/plc_setup.sql";

/** True when supabase/changes/plc_setup.sql (part of schema.sql) has not been run yet. */
export function isMissingPlcSetupStorage(error: unknown): boolean {
  const text = (
    error && typeof error === "object"
      ? JSON.stringify(error)
      : String(error)
  ).toLowerCase();
  return (
    text.includes("wiring_setups") ||
    text.includes("pi_install_token") ||
    text.includes("save_device_plc_plan") ||
    text.includes("set_device_plc_active") ||
    text.includes("pgrst202") ||
    text.includes("pgrst205") ||
    text.includes("42p01")
  );
}

function asObject(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

// --- Plan on the controller -------------------------------------------------

/** The wiring plan sent to the controller paired with this device. */
export function readDevicePlan(
  config: Record<string, unknown> | undefined
): CloudPlan | null {
  return parseCloudPlan(config?.plc_plan);
}

/** Fresh plan and loop-check report of the controller's device. */
export async function fetchControllerState(deviceId: string): Promise<{
  plan: CloudPlan | null;
  report: PlantIoReport | null;
} | null> {
  const { data, error } = await supabase
    .from("devices")
    .select("config")
    .eq("id", deviceId)
    .maybeSingle();
  if (error || !data) return null;
  const cfg = asObject(data.config);
  return { plan: readDevicePlan(cfg), report: parsePlantIoReport(cfg) };
}

/** The plan was saved by someone else (the Pi, or another browser) in the meantime. */
export class PlanConflictError extends Error {
  constructor(message = "The wiring changed on the controller side.") {
    super(message);
    this.name = "PlanConflictError";
  }
}

export function isPlanConflict(error: unknown): boolean {
  if (error instanceof PlanConflictError) return true;
  const text = (
    error && typeof error === "object" ? JSON.stringify(error) : String(error)
  ).toLowerCase();
  return text.includes("plan_conflict");
}

/**
 * Send (or with `null` remove) the plan. It is stored on the controller's own
 * device, so a plant can run several controllers with different plans. The
 * plan is replaced as a whole; `controller` settings are merged.
 *
 * `expectedRevision` is the revision the edit started from: when the plan was
 * saved by the Pi in the meantime the save is refused with a PlanConflictError.
 * Returns the stored plan (with its new revision).
 */
export async function publishDevicePlan(
  deviceId: string,
  plan: CloudPlan | null,
  options: {
    controller?: Record<string, unknown>;
    expectedRevision?: number | null;
  } = {}
): Promise<CloudPlan | null> {
  const { data, error } = await supabase.rpc("save_device_plc_plan", {
    p_device_id: deviceId,
    p_plan: plan as unknown as Json | null,
    p_controller: (options.controller ?? null) as Json | null,
    p_expected_revision: options.expectedRevision ?? null,
  });
  if (error) {
    if (isPlanConflict(error)) throw new PlanConflictError();
    throw error;
  }
  return readDevicePlan(asObject(data));
}

/** Run switch only; the wiring and its revision stay as they are. */
export async function setDevicePlanActive(
  deviceId: string,
  active: boolean
): Promise<CloudPlan | null> {
  const { data, error } = await supabase.rpc("set_device_plc_active", {
    p_device_id: deviceId,
    p_active: active,
  });
  if (error) throw error;
  return readDevicePlan(asObject(data));
}

/** Loop check: ask the controller to drive one output for a few seconds. */
export async function requestOutputTest(
  anchorDeviceId: string,
  symbol: string,
  value: boolean | number,
  seconds = 5
): Promise<void> {
  await updateMyDeviceConfig(anchorDeviceId, {
    pi: {
      plant_test: {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        symbol,
        value,
        seconds,
      },
    },
  });
}

// --- Saved wiring setups ----------------------------------------------------

export type WiringSetup = {
  id: string;
  plantId: string;
  name: string;
  platform: PlanPlatform;
  data: WiringSetupData;
  createdAt: string;
  updatedAt: string;
};

type SetupRow = {
  id: string;
  plant_id: string;
  name: string;
  platform: string;
  setup: Json;
  created_at: string;
  updated_at: string;
};

function toSetup(row: SetupRow): WiringSetup {
  const platform = isPlanPlatform(row.platform) ? row.platform : "revpi_connect";
  return {
    id: String(row.id),
    plantId: String(row.plant_id),
    name: String(row.name),
    platform,
    data: parseSetupData(row.setup, platform),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const SETUP_COLUMNS = "id, plant_id, name, platform, setup, created_at, updated_at";

export async function listWiringSetups(plantId: string): Promise<WiringSetup[]> {
  const { data, error } = await supabase
    .from("wiring_setups")
    .select(SETUP_COLUMNS)
    .eq("plant_id", plantId)
    .order("name", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => toSetup(row as SetupRow));
}

export async function createWiringSetup(
  plantId: string,
  name: string,
  platform: PlanPlatform,
  data: WiringSetupData
): Promise<WiringSetup> {
  const { data: row, error } = await supabase
    .from("wiring_setups")
    .insert({
      plant_id: plantId,
      name: name.trim(),
      platform,
      setup: data as unknown as Json,
    })
    .select(SETUP_COLUMNS)
    .single();
  if (error) throw error;
  return toSetup(row as SetupRow);
}

export async function updateWiringSetup(
  id: string,
  patch: { name?: string; platform?: PlanPlatform; data?: WiringSetupData }
): Promise<WiringSetup> {
  const { data: row, error } = await supabase
    .from("wiring_setups")
    .update({
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.platform !== undefined ? { platform: patch.platform } : {}),
      ...(patch.data !== undefined ? { setup: patch.data as unknown as Json } : {}),
    })
    .eq("id", id)
    .select(SETUP_COLUMNS)
    .single();
  if (error) throw error;
  return toSetup(row as SetupRow);
}

export async function deleteWiringSetup(id: string): Promise<void> {
  const { error } = await supabase.from("wiring_setups").delete().eq("id", id);
  if (error) throw error;
}

// --- Install tokens ---------------------------------------------------------

/** What an install command sets up: the unit the PLC connects to and its controller settings. */
export type InstallPayload = {
  unit_id?: string;
  /** Parts of `unit_id` and the PLC's service description. */
  tag?: PlantDeviceTag;
  platform: string;
  modules: string[];
  protocol: string;
  poll_ms?: number;
  /** The unit the PLC connects to. The Pi pairs with it and can't pick another. */
  device_id: string;
  /** The PLC replaces the unit's earlier controller keys (always, since 2.6.2). */
  replace?: boolean;
};

export type InstallToken = {
  token: string;
  tokenId: string;
  expiresAt: string;
};

/** One-time token (2 h) the install command uses to sign in and pair. */
export async function createInstallToken(
  plantId: string,
  payload: InstallPayload
): Promise<InstallToken> {
  const { data, error } = await supabase.rpc("create_pi_install_token", {
    p_plant_id: plantId,
    p_payload: payload as unknown as Json,
  });
  if (error) throw error;
  const o = asObject(data);
  const token = typeof o.token === "string" ? o.token : "";
  if (!token.startsWith("bvinst_")) {
    throw new Error("The server did not return an install token.");
  }
  return {
    token,
    tokenId: String(o.token_id ?? ""),
    expiresAt: String(o.expires_at ?? ""),
  };
}

export type InstallTokenStatus = {
  expiresAt: string | null;
  /** Set when the installer signed in with the token. */
  lastSeenAt: string | null;
  /** Set once the controller is paired. */
  usedAt: string | null;
  deviceId: string | null;
  deviceName: string | null;
  /** Plant of the device the controller was paired with. */
  devicePlantId: string | null;
};

export async function getInstallTokenStatus(
  tokenId: string
): Promise<InstallTokenStatus | null> {
  const { data, error } = await supabase.rpc("get_pi_install_token_status", {
    p_token_id: tokenId,
  });
  if (error) throw error;
  if (!data || typeof data !== "object") return null;
  const o = asObject(data);
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    expiresAt: str(o.expires_at),
    lastSeenAt: str(o.last_seen_at),
    usedAt: str(o.used_at),
    deviceId: str(o.device_id),
    deviceName: str(o.device_name),
    devicePlantId: str(o.device_plant_id),
  };
}
