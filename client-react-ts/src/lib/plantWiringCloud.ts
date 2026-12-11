import { updateMyDeviceConfig } from "./devices";
import type { Json } from "./database.types";
import {
  parseCloudPlan,
  parsePlantIoReport,
  type CloudPlan,
  type PlantIoReport,
} from "./plcWiringPlan";
import { supabase } from "./supabase";

/** True when the SQL migration (supabase/plant_wiring_plan.sql) has not run. */
export function isMissingPlanStorage(error: unknown): boolean {
  const text =
    error && typeof error === "object"
      ? JSON.stringify(error).toLowerCase()
      : String(error).toLowerCase();
  return (
    text.includes("get_plant_wiring_plan") ||
    text.includes("set_plant_wiring_plan") ||
    text.includes("wiring_plan")
  );
}

export async function fetchCloudPlan(plantId: string): Promise<CloudPlan | null> {
  const { data, error } = await supabase.rpc("get_plant_wiring_plan", {
    p_plant_id: plantId,
  });
  if (error) throw error;
  return parseCloudPlan(data);
}

export async function publishCloudPlan(
  plantId: string,
  plan: CloudPlan | null
): Promise<void> {
  const { error } = await supabase.rpc("set_plant_wiring_plan", {
    p_plant_id: plantId,
    p_plan: plan as unknown as Json | null,
  });
  if (error) throw error;
}

/** What the controller last reported for the device it is paired with. */
export async function fetchPlantIoReport(
  anchorDeviceId: string
): Promise<PlantIoReport | null> {
  const { data, error } = await supabase
    .from("devices")
    .select("config")
    .eq("id", anchorDeviceId)
    .maybeSingle();
  if (error || !data) return null;
  const cfg =
    data.config && typeof data.config === "object" && !Array.isArray(data.config)
      ? (data.config as Record<string, unknown>)
      : {};
  return parsePlantIoReport(cfg);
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
