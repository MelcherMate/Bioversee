/**
 * Server-side alarms (supabase/changes/alarms.sql): open alarms of a plant,
 * acknowledge (ACK), the alarm policy, and plant webhooks.
 */
import type { AlarmKind, AlarmSeverity } from "../../../supabase/functions/_shared/alarmRules.ts";
import { supabase } from "./supabase";

export type PlantAlarm = {
  id: string;
  deviceId: string;
  kind: AlarmKind;
  /** Sensor stream ("ph", "ph_p3"); null for the heartbeat alarm. */
  signal: string | null;
  severity: AlarmSeverity;
  valueLabel: string | null;
  raisedAt: string | null;
  ackedAt: string | null;
  ackedByName: string | null;
  reminderCount: number;
  /** The signed-in user may acknowledge it (operator or above). */
  canAck: boolean;
};

export type AlarmPolicy = {
  onDelayS: number;
  offlineAfterS: number;
  firstReminderAfterS: number;
  reminderEveryS: number;
  maxReminders: number;
  emailEnabled: boolean;
};

export type AlarmWebhook = {
  id: string;
  plantId: string;
  label: string;
  url: string;
  secret: string;
  enabled: boolean;
  lastStatus: "ok" | "failed" | null;
  lastError: string | null;
  lastDeliveryAt: string | null;
  createdAt: string;
};

/** True when the alarm SQL is not installed yet (the website falls back to its own checks). */
export function isAlarmsMissing(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  return (
    e.code === "PGRST202" ||
    e.code === "42883" ||
    /list_plant_alarms|could not find the function/i.test(e.message ?? "")
  );
}

/** Open (raised) alarms of the plant's units, newest first. Null: alarms not installed. */
export async function listPlantAlarms(plantId: string): Promise<PlantAlarm[] | null> {
  const { data, error } = await supabase.rpc("list_plant_alarms", { p_plant_id: plantId });
  if (error) {
    if (isAlarmsMissing(error)) return null;
    throw error;
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    deviceId: row.device_id,
    kind: row.kind as AlarmKind,
    signal: row.signal,
    severity: row.severity as AlarmSeverity,
    valueLabel: row.value_label,
    raisedAt: row.raised_at,
    ackedAt: row.acked_at,
    ackedByName: row.acked_by_name,
    reminderCount: row.reminder_count ?? 0,
    canAck: Boolean(row.can_ack),
  }));
}

/** Asks the alarm-dispatch function to send what is queued now (ACK and test webhooks). */
export async function sendQueuedAlarms(): Promise<void> {
  try {
    await supabase.functions.invoke("alarm-dispatch", { body: { action: "dispatch" } });
  } catch {
    // The cron job sends it within a minute anyway.
  }
}

export async function acknowledgeAlarm(alarmId: string): Promise<void> {
  const { error } = await supabase.rpc("acknowledge_alarm", { p_alarm_id: alarmId });
  if (error) throw error;
  void sendQueuedAlarms();
}

export async function getAlarmPolicy(): Promise<AlarmPolicy | null> {
  const { data, error } = await supabase.rpc("get_alarm_policy");
  if (error) {
    if (isAlarmsMissing(error)) return null;
    throw error;
  }
  const p = (data ?? {}) as Record<string, unknown>;
  const num = (key: string, fallback: number) => {
    const v = Number(p[key]);
    return Number.isFinite(v) ? v : fallback;
  };
  return {
    onDelayS: num("on_delay_s", 10),
    offlineAfterS: num("offline_after_s", 180),
    firstReminderAfterS: num("first_reminder_after_s", 900),
    reminderEveryS: num("reminder_every_s", 1800),
    maxReminders: num("max_reminders", 3),
    emailEnabled: p.email_enabled === true,
  };
}

function mapWebhook(raw: unknown): AlarmWebhook {
  const w = (raw ?? {}) as Record<string, unknown>;
  const status = w.last_status === "ok" || w.last_status === "failed" ? w.last_status : null;
  return {
    id: String(w.id ?? ""),
    plantId: String(w.plant_id ?? ""),
    label: String(w.label ?? ""),
    url: String(w.url ?? ""),
    secret: String(w.secret ?? ""),
    enabled: w.enabled !== false,
    lastStatus: status,
    lastError: typeof w.last_error === "string" ? w.last_error : null,
    lastDeliveryAt: typeof w.last_delivery_at === "string" ? w.last_delivery_at : null,
    createdAt: String(w.created_at ?? ""),
  };
}

export async function listAlarmWebhooks(plantId: string): Promise<AlarmWebhook[]> {
  const { data, error } = await supabase.rpc("list_alarm_webhooks", { p_plant_id: plantId });
  if (error) throw error;
  return Array.isArray(data) ? data.map(mapWebhook) : [];
}

export async function saveAlarmWebhook(input: {
  plantId: string;
  url: string;
  label: string;
  enabled: boolean;
  id?: string;
}): Promise<AlarmWebhook> {
  const { data, error } = await supabase.rpc("save_alarm_webhook", {
    p_plant_id: input.plantId,
    p_url: input.url,
    p_label: input.label,
    p_enabled: input.enabled,
    p_id: input.id ?? null,
  });
  if (error) throw error;
  return mapWebhook(data);
}

export async function deleteAlarmWebhook(id: string): Promise<void> {
  const { error } = await supabase.rpc("delete_alarm_webhook", { p_id: id });
  if (error) throw error;
}

/** Queues a test message and asks for it to be sent now. */
export async function testAlarmWebhook(id: string): Promise<void> {
  const { error } = await supabase.rpc("test_alarm_webhook", { p_id: id });
  if (error) throw error;
  await sendQueuedAlarms();
}
