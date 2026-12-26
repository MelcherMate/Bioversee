// Supabase Edge Function: pi-ingest
// Deploy: supabase functions deploy pi-ingest --no-verify-jwt
// Auth: X-Device-Key: bvpi_...  (or Authorization: Bearer bvpi_...)
//
// POST body actions:
//   { "action": "handshake" } → device_id, device_name, live_secret, sliders, switches, config
//   { "action": "sensors", "readings": [{ "name": "temperature", "value": 28.1, "created_at"?: "..." }] }
//   { "action": "actuators" } → latest slider/switch states + live_secret + service/terminal specs
//   { "action": "config", "config": { ... } } → atomic deep-merge into devices.config
//   { "action": "sync", "readings"?: [...], "config"?: {...} } → combined batch flush + state fetch
//   { "action": "plant_state" } → this controller's wiring plan (config.plc_plan) + every
//                                  device in the key's plant (config, latest
//                                  actuator states) + pipe connections, for a plant-wide PLC
//   { "action": "plant_sensors", "readings": [{ "device_id", "name", "value" }] } → sensor rows
//                                  for any device in the key's plant
//   { "action": "plan_get" } → this controller's wiring plan (with revision)
//   { "action": "plan_set", "plan": {...}, "base_revision": 7 } → the wiring was edited on the
//                                  Pi: stored as the next revision, or 409 plan_conflict when the
//                                  plan changed since base_revision (the current plan is returned)
//
// Readings of `sensors`, `sync` and `plant_sensors` are checked against the alarm
// limits (_shared/alarmRules.ts, supabase/changes/alarms.sql); new alarms are
// pushed right away in the background.
//
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injected); for alarm push
// see alarm-dispatch.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dispatchAlarmDeliveries, type AlarmDb } from "../_shared/alarmDispatch.ts";
import {
  ALARM_RULES,
  buildAlarmSamples,
  resolveAlarmRules,
  type AlarmRule,
} from "../_shared/alarmRules.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-device-key",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return json({ ok: false, error: "Method not allowed" }, 405);
    }

    const apiKey = extractApiKey(req);
    if (!apiKey) {
      return json({ ok: false, error: "Missing device API key" }, 401);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const alarmDb = supabase as unknown as AlarmDb;

    const { data: deviceId, error: verifyError } = await supabase.rpc(
      "verify_device_credential",
      { p_api_key: apiKey },
    );

    if (verifyError) {
      console.error("verify_device_credential", verifyError);
      return json({ ok: false, error: verifyError.message }, 500);
    }
    if (!deviceId) {
      return json({ ok: false, error: "Invalid or revoked device key" }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const action = (body.action as string | undefined) ?? "sensors";

    if (action === "sensors") {
      const inserted = await insertReadings(supabase, deviceId as string, body.readings);
      if ("error" in inserted) {
        return json({ ok: false, error: inserted.error }, inserted.status);
      }
      await checkAlarms(alarmDb, deviceId as string, body.readings);
      return json({ ok: true, inserted: inserted.count, device_id: deviceId }, 200);
    }

    if (action === "handshake" || action === "actuators") {
      // Always mint/return live_secret so the Pi can verify signed PTY / actuator frames.
      const state = await fetchControlBundle(
        supabase,
        deviceId as string,
        true,
      );
      return json({ ok: true, ...state }, 200);
    }

    if (action === "config") {
      const patch = body.config;
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        return json({ ok: false, error: "config object required" }, 400);
      }
      const merged = await atomicMergeConfig(
        supabase,
        deviceId as string,
        withoutPlan(patch as Record<string, unknown>),
      );
      if ("error" in merged) {
        return json({ ok: false, error: merged.error }, 500);
      }
      return json({ ok: true, device_id: deviceId, config: merged.config }, 200);
    }

    if (action === "sync") {
      let insertedCount = 0;
      if (Array.isArray(body.readings) && body.readings.length > 0) {
        const res = await insertReadings(supabase, deviceId as string, body.readings);
        if ("error" in res) {
          return json({ ok: false, error: res.error }, res.status);
        }
        insertedCount = res.count;
        await checkAlarms(alarmDb, deviceId as string, body.readings);
      }
      if (body.config && typeof body.config === "object" && !Array.isArray(body.config)) {
        const merged = await atomicMergeConfig(
          supabase,
          deviceId as string,
          withoutPlan(body.config as Record<string, unknown>),
        );
        if ("error" in merged) {
          return json({ ok: false, error: merged.error }, 500);
        }
      }
      // Default to returning live_secret on sync so agents without a cached secret recover quickly.
      const includeSecret =
        body.include_secret === undefined ? true : Boolean(body.include_secret);
      const state = await fetchControlBundle(
        supabase,
        deviceId as string,
        includeSecret,
      );
      return json({ ok: true, inserted: insertedCount, ...state }, 200);
    }

    if (action === "plant_state") {
      const bundle = await fetchPlantBundle(supabase, deviceId as string);
      if ("error" in bundle) {
        return json({ ok: false, error: bundle.error }, 500);
      }
      return json({ ok: true, ...bundle }, 200);
    }
    if (action === "plan_get") {
      const { data, error } = await supabase
        .from("devices")
        .select("config")
        .eq("id", deviceId as string)
        .maybeSingle();
      if (error) return json({ ok: false, error: error.message }, 500);
      const cfg = data?.config && typeof data.config === "object" ? (data.config as Record<string, unknown>) : {};
      const plan = cfg.plc_plan && typeof cfg.plc_plan === "object" ? cfg.plc_plan : null;
      return json({ ok: true, device_id: deviceId, plan }, 200);
    }
    if (action === "plan_set") {
      const checked = validateEditedPlan(body.plan, deviceId as string);
      if (typeof checked === "string") {
        return json({ ok: false, error: `invalid_plan: ${checked}` }, 400);
      }
      const base = Number(body.base_revision);
      if (!Number.isInteger(base) || base < 0) {
        return json({ ok: false, error: "base_revision required" }, 400);
      }
      const { data, error } = await supabase.rpc("save_device_plc_plan_from_pi", {
        p_device_id: deviceId,
        p_plan: checked,
        p_expected_revision: base,
      });
      if (error) {
        if (String(error.message).includes("PLAN_CONFLICT")) {
          const { data: cur } = await supabase
            .from("devices")
            .select("config")
            .eq("id", deviceId as string)
            .maybeSingle();
          const cfg = cur?.config && typeof cur.config === "object" ? (cur.config as Record<string, unknown>) : {};
          return json({ ok: false, error: "plan_conflict", plan: cfg.plc_plan ?? null }, 409);
        }
        return json({ ok: false, error: error.message }, 500);
      }
      const cfg = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
      return json({ ok: true, device_id: deviceId, plan: cfg.plc_plan ?? null }, 200);
    }
    if (action === "plant_sensors") {
      const plantDevices = await plantDeviceIds(supabase, deviceId as string);
      if ("error" in plantDevices) {
        return json({ ok: false, error: plantDevices.error }, 500);
      }
      const allowed = new Set(plantDevices.ids);
      const readings = Array.isArray(body.readings) ? body.readings : [];
      let inserted = 0;
      let skippedDeleted = 0;
      const byDevice = new Map<string, unknown[]>();
      const unknownTargets = new Set<string>();
      for (const r of readings as { device_id?: string }[]) {
        const target = String(r?.device_id ?? "");
        if (!target) {
          return json({ ok: false, error: "Each plant reading needs device_id" }, 400);
        }
        if (!allowed.has(target)) {
          unknownTargets.add(target);
          continue;
        }
        const list = byDevice.get(target) ?? [];
        list.push(r);
        byDevice.set(target, list);
      }
      if (unknownTargets.size > 0) {
        // Distinguish devices deleted while the controller was offline (safe to skip)
        // from devices belonging to another plant (403 Forbidden).
        const { data: existingForeign, error: checkErr } = await supabase
          .from("devices")
          .select("id")
          .in("id", [...unknownTargets]);
        if (checkErr) {
          return json({ ok: false, error: checkErr.message }, 500);
        }
        if ((existingForeign ?? []).length > 0) {
          return json({ ok: false, error: "Reading for a device outside this plant" }, 403);
        }
        skippedDeleted = readings.filter(
          (r) => unknownTargets.has(String((r as { device_id?: string })?.device_id ?? "")),
        ).length;
      }
      for (const [target, list] of byDevice) {
        const res = await insertReadings(supabase, target, list);
        if ("error" in res) {
          return json({ ok: false, error: res.error }, res.status);
        }
        inserted += res.count;
        await checkAlarms(alarmDb, target, list);
      }
      return json(
        {
          ok: true,
          inserted,
          ...(skippedDeleted > 0 ? { skipped_deleted: skippedDeleted } : {}),
        },
        200,
      );
    }
    return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: String(err) }, 500);
  }
});

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

/** Set once ingest_alarm_samples is missing (alarms.sql not run yet). */
let alarmsMissing = false;
/** Short TTL cache of resolved per-plant alarm rules by deviceId. */
const deviceAlarmRulesCache = new Map<
  string,
  { rules: readonly AlarmRule[]; expiresAt: number }
>();

async function loadDeviceAlarmRules(
  // deno-lint-ignore no-explicit-any
  db: any,
  deviceId: string,
): Promise<readonly AlarmRule[]> {
  const now = Date.now();
  const hit = deviceAlarmRulesCache.get(deviceId);
  if (hit && hit.expiresAt > now) return hit.rules;
  try {
    const { data: dev } = await db
      .from("devices")
      .select("plant_id")
      .eq("id", deviceId)
      .maybeSingle();
    const plantId = (dev as { plant_id?: string | null } | null)?.plant_id;
    if (plantId) {
      const { data: plant, error } = await db
        .from("plants")
        .select("alarm_rules")
        .eq("id", plantId)
        .maybeSingle();
      if (!error) {
        const rules = resolveAlarmRules(
          (plant as { alarm_rules?: unknown } | null)?.alarm_rules,
        );
        deviceAlarmRulesCache.set(deviceId, { rules, expiresAt: now + 30_000 });
        return rules;
      }
    }
  } catch {
    /* fall back to factory rules */
  }
  deviceAlarmRulesCache.set(deviceId, {
    rules: ALARM_RULES,
    expiresAt: now + 30_000,
  });
  return ALARM_RULES;
}

/**
 * Checks the newest readings of one unit against the alarm limits. New
 * alarms are sent in the background, so the controller's request never
 * waits for push or webhooks, and never fails because of them.
 */
async function checkAlarms(
  db: AlarmDb,
  deviceId: string,
  rawReadings: unknown,
): Promise<void> {
  if (alarmsMissing || !Array.isArray(rawReadings)) return;
  const rules = await loadDeviceAlarmRules(db, deviceId);
  const samples = buildAlarmSamples(rawReadings, Date.now(), undefined, rules);
  if (!samples.length) return;
  try {
    const { data, error } = await db.rpc("ingest_alarm_samples", {
      p_device_id: deviceId,
      p_samples: samples,
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        alarmsMissing = true;
        console.warn("Server alarms off: run supabase/changes/alarms.sql");
      } else {
        console.error("ingest_alarm_samples", error.message);
      }
      return;
    }
    const queued = Number((data as { deliveries?: number } | null)?.deliveries ?? 0);
    if (queued > 0) {
      const send = dispatchAlarmDeliveries(db).catch((err) =>
        console.error("alarm dispatch", err),
      );
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime) EdgeRuntime.waitUntil(send);
    }
  } catch (err) {
    console.error("alarm check", err);
  }
}

/** The wiring plan changes only through plan_set (revision check), never via a config merge. */
function withoutPlan(patch: Record<string, unknown>): Record<string, unknown> {
  const { plc_plan: _ignored, ...rest } = patch;
  return rest;
}

const MAX_PLAN_ROWS = 400;
const CLASSES = ["do", "di", "ao", "ai", "rtd"];

/**
 * Checks a wiring plan edited on the Pi. Returns the plan to store, or a
 * message saying what is wrong. The channel lists inside the plan are the
 * catalog: a row must sit on a channel of its module that carries its class,
 * and no channel may carry two signals.
 */
function validateEditedPlan(raw: unknown, deviceId: string): Record<string, unknown> | string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "plan must be an object";
  const plan = raw as Record<string, unknown>;
  if (!Array.isArray(plan.rows)) return "rows missing";
  if (plan.rows.length > MAX_PLAN_ROWS) return "too many rows";
  if (!Array.isArray(plan.modules) || plan.modules.length === 0) {
    return "this plan has no channel catalog; send it again from the website";
  }

  const catalog = new Map<string, { fixed: boolean; channels: Map<string, Set<string>> }>();
  for (const m of plan.modules as Record<string, unknown>[]) {
    if (!m || typeof m.key !== "string" || !Array.isArray(m.channels)) return "bad module";
    const channels = new Map<string, Set<string>>();
    for (const c of m.channels as Record<string, unknown>[]) {
      if (!c || typeof c.id !== "string") return "bad channel";
      channels.set(c.id, new Set(Array.isArray(c.classes) ? (c.classes as string[]) : []));
    }
    catalog.set(m.key, { fixed: m.fixed === true, channels });
  }

  const used = new Set<string>();
  const signals = new Set<string>();
  const symbols = new Set<string>();
  for (const r of plan.rows as Record<string, unknown>[]) {
    if (!r || typeof r !== "object") return "bad row";
    const mod = r.module as Record<string, unknown> | undefined;
    const signalId = String(r.signal_id ?? "");
    const symbol = String(r.symbol ?? "");
    const channelId = String(r.channel_id ?? "");
    const cls = String(r.cls ?? "");
    if (!signalId || !symbol || !channelId || !mod || typeof mod.key !== "string") return "incomplete row";
    if (!CLASSES.includes(cls)) return `unknown class ${cls}`;
    if (signals.has(signalId)) return `signal ${signalId} twice`;
    if (symbols.has(symbol)) return `symbol ${symbol} twice`;
    signals.add(signalId);
    symbols.add(symbol);
    const entry = catalog.get(mod.key);
    if (!entry) return `module ${mod.key} not in the plan`;
    if (!entry.fixed) {
      const classes = entry.channels.get(channelId);
      if (!classes) return `channel ${channelId} not on ${mod.key}`;
      if (!classes.has(cls)) return `channel ${channelId} can't carry ${cls}`;
      const pin = `${mod.key}|${channelId}`;
      if (used.has(pin)) return `channel ${channelId} on ${mod.key} used twice`;
      used.add(pin);
    }
  }
  return {
    ...plan,
    // The controller only ever edits its own plan.
    anchor_device_id: deviceId,
    updated_at: new Date().toISOString(),
  };
}

function extractApiKey(req: Request): string | null {
  const headerKey = req.headers.get("X-Device-Key");
  if (headerKey?.trim()) return headerKey.trim();
  const auth = req.headers.get("Authorization");
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token.startsWith("bvpi_")) return token;
  }
  return null;
}

async function insertReadings(
  supabase: ReturnType<typeof createClient>,
  deviceId: string,
  rawReadings: unknown,
): Promise<{ count: number } | { error: string; status: number }> {
  const readings = Array.isArray(rawReadings) ? rawReadings : [];
  if (!readings.length) {
    return { error: "readings required", status: 400 };
  }

  const rows = readings.map(
    (r: { name?: string; value?: number; created_at?: string }) => {
      let validIso: string | undefined;
      if (typeof r.created_at === "string" && r.created_at.trim()) {
        const ms = Date.parse(r.created_at);
        if (!Number.isNaN(ms)) {
          validIso = new Date(ms).toISOString();
        }
      }
      return {
        device_id: deviceId,
        name: String(r.name ?? ""),
        value: Number(r.value),
        user_id: null,
        ...(validIso ? { created_at: validIso, updated_at: validIso } : {}),
      };
    },
  );

  for (const row of rows) {
    if (!row.name || !Number.isFinite(row.value)) {
      return { error: "Each reading needs name and numeric value", status: 400 };
    }
  }

  const CHUNK_SIZE = 500;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const { error } = await supabase
      .from("sensors")
      .insert(rows.slice(i, i + CHUNK_SIZE));
    if (error) {
      console.error("sensors insert", error);
      return { error: error.message, status: 500 };
    }
  }
  return { count: rows.length };
}

async function fetchLiveSecret(
  supabase: ReturnType<typeof createClient>,
  deviceId: string,
): Promise<string | null> {
  try {
    const { data, error } = await supabase.rpc("ensure_device_live_secret", {
      p_device_id: deviceId,
    });
    if (error || typeof data !== "string" || !data.trim()) return null;
    return data.trim();
  } catch {
    return null;
  }
}

async function fetchControlBundle(
  supabase: ReturnType<typeof createClient>,
  deviceId: string,
  includeSecret: boolean,
): Promise<Record<string, unknown>> {
  const [sliders, switches, devRes, liveSecret] = await Promise.all([
    latestByName(supabase, "actuator_sliders", deviceId, "state"),
    latestByName(supabase, "actuator_switches", deviceId, "state"),
    supabase
      .from("devices")
      .select("name, type, config")
      .eq("id", deviceId)
      .maybeSingle(),
    includeSecret ? fetchLiveSecret(supabase, deviceId) : Promise.resolve(null),
  ]);

  const cfgObj =
    devRes.data?.config &&
    typeof devRes.data.config === "object" &&
    !Array.isArray(devRes.data.config)
      ? (devRes.data.config as Record<string, unknown>)
      : {};
  const ctrlObj =
    cfgObj.controller &&
    typeof cfgObj.controller === "object" &&
    !Array.isArray(cfgObj.controller)
      ? (cfgObj.controller as Record<string, unknown>)
      : {};
  const controllerService =
    ctrlObj.service &&
    typeof ctrlObj.service === "object" &&
    !Array.isArray(ctrlObj.service)
      ? ctrlObj.service
      : null;
  const terminalReq =
    cfgObj.terminal_req &&
    typeof cfgObj.terminal_req === "object" &&
    !Array.isArray(cfgObj.terminal_req)
      ? cfgObj.terminal_req
      : null;

  return {
    device_id: deviceId,
    device_name: devRes.data?.name ?? null,
    device_type: devRes.data?.type ?? null,
    sliders,
    switches,
    controller_service: controllerService,
    terminal_req: terminalReq,
    config: cfgObj,
    ...(liveSecret ? { live_secret: liveSecret } : {}),
  };
}

async function plantDeviceIds(
  supabase: ReturnType<typeof createClient>,
  anchorDeviceId: string,
): Promise<{ plantId: string; ids: string[] } | { error: string }> {
  const { data: anchor, error } = await supabase
    .from("devices")
    .select("plant_id")
    .eq("id", anchorDeviceId)
    .maybeSingle();
  if (error) return { error: error.message };
  const plantId = anchor?.plant_id ? String(anchor.plant_id) : "";
  if (!plantId) return { plantId: "", ids: [anchorDeviceId] };
  const { data, error: listError } = await supabase
    .from("devices")
    .select("id")
    .eq("plant_id", plantId);
  if (listError) return { error: listError.message };
  return { plantId, ids: (data ?? []).map((d) => String((d as { id: string }).id)) };
}
// Everything a plant-wide PLC needs in one round trip. The wiring plan is the
// one sent to this controller (its device's `config.plc_plan`) and comes back
// as stored; the agent only acts on it while `plan.active` is true.
async function fetchPlantBundle(
  supabase: ReturnType<typeof createClient>,
  anchorDeviceId: string,
): Promise<Record<string, unknown> | { error: string }> {
  const ids = await plantDeviceIds(supabase, anchorDeviceId);
  if ("error" in ids) return ids;
  if (!ids.plantId) {
    return { anchor_device_id: anchorDeviceId, plan: null, devices: [], switches: {}, sliders: {}, connections: [] };
  }
  const [devRes, connRes] = await Promise.all([
    supabase.from("devices").select("id, type, name, config").eq("plant_id", ids.plantId),
    supabase
      .from("plant_connections")
      .select("source_device_id, target_device_id, source_handle, target_handle")
      .eq("plant_id", ids.plantId),
  ]);
  if (devRes.error) return { error: devRes.error.message };
  const devices = (devRes.data ?? []) as {
    id: string;
    type: string;
    name: string;
    config: unknown;
  }[];
  const switches: Record<string, Record<string, number | boolean>> = {};
  const sliders: Record<string, Record<string, number | boolean>> = {};
  await Promise.all(
    devices
      .filter((d) => d.type === "bioreactor" || d.type === "membrane_bioreactor")
      .map(async (d) => {
        const [sw, sl] = await Promise.all([
          latestByName(supabase, "actuator_switches", d.id, "state"),
          latestByName(supabase, "actuator_sliders", d.id, "state"),
        ]);
        switches[d.id] = sw;
        sliders[d.id] = sl;
      }),
  );
  const anchorConfig = devices.find((d) => d.id === anchorDeviceId)?.config;
  const plan =
    anchorConfig && typeof anchorConfig === "object" && !Array.isArray(anchorConfig)
      ? (anchorConfig as Record<string, unknown>).plc_plan ?? null
      : null;
  return {
    anchor_device_id: anchorDeviceId,
    plant_id: ids.plantId,
    plan: plan && typeof plan === "object" && !Array.isArray(plan) ? plan : null,
    devices: devices.map((d) => {
      // Plans of the plant's controllers stay out of the per-device configs;
      // this controller's own plan is `plan` above.
      const { plc_plan: _plan, ...config } =
        d.config && typeof d.config === "object" && !Array.isArray(d.config)
          ? (d.config as Record<string, unknown>)
          : {};
      return { id: d.id, type: d.type, name: d.name, config };
    }),
    switches,
    sliders,
    connections: connRes.error ? [] : (connRes.data ?? []),
  };
}
async function atomicMergeConfig(
  supabase: ReturnType<typeof createClient>,
  deviceId: string,
  patch: Record<string, unknown>,
): Promise<{ config: Record<string, unknown> } | { error: string }> {
  // Prefer atomic server-side jsonb_deep_merge RPC when supabase/changes/plc_live_realtime.sql is applied.
  const rpcRes = await supabase.rpc("merge_device_config", {
    p_device_id: deviceId,
    p_patch: patch,
  });
  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === "object" && !Array.isArray(rpcRes.data)) {
    return { config: rpcRes.data as Record<string, unknown> };
  }

  // Graceful fallback if merge_device_config SQL hasn't been executed yet.
  const { data: device, error: fetchError } = await supabase
    .from("devices")
    .select("config")
    .eq("id", deviceId)
    .maybeSingle();

  if (fetchError) {
    return { error: fetchError.message };
  }

  const current =
    device?.config && typeof device.config === "object" && !Array.isArray(device.config)
      ? (device.config as Record<string, unknown>)
      : {};
  const merged = deepMerge(current, patch);

  const { data: updated, error: updateError } = await supabase
    .from("devices")
    .update({ config: merged })
    .eq("id", deviceId)
    .select("config")
    .maybeSingle();

  if (updateError) {
    return { error: updateError.message };
  }
  return { config: (updated?.config as Record<string, unknown>) ?? merged };
}

async function latestByName(
  supabase: ReturnType<typeof createClient>,
  table: "actuator_sliders" | "actuator_switches",
  deviceId: string,
  valueCol: string,
): Promise<Record<string, number | boolean>> {
  const { data, error } = await supabase
    .from(table)
    .select(`name, ${valueCol}, created_at`)
    .eq("device_id", deviceId)
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) throw error;

  const out: Record<string, number | boolean> = {};
  for (const row of data ?? []) {
    const name = String((row as { name: string }).name);
    if (name in out) continue;
    out[name] = (row as Record<string, number | boolean>)[valueCol];
  }
  return out;
}

function deepMerge(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      out[key] &&
      typeof out[key] === "object" &&
      !Array.isArray(out[key])
    ) {
      out[key] = deepMerge(
        out[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      out[key] = value;
    }
  }
  return out;
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
