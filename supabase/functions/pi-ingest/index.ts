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
//
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injected)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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
        patch as Record<string, unknown>,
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
      }
      if (body.config && typeof body.config === "object" && !Array.isArray(body.config)) {
        const merged = await atomicMergeConfig(
          supabase,
          deviceId as string,
          body.config as Record<string, unknown>,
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

    return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: String(err) }, 500);
  }
});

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
    (r: { name?: string; value?: number; created_at?: string }) => ({
      device_id: deviceId,
      name: String(r.name ?? ""),
      value: Number(r.value),
      user_id: null,
      ...(r.created_at ? { created_at: r.created_at, updated_at: r.created_at } : {}),
    }),
  );

  for (const row of rows) {
    if (!row.name || Number.isNaN(row.value)) {
      return { error: "Each reading needs name and numeric value", status: 400 };
    }
  }

  const { error } = await supabase.from("sensors").insert(rows);
  if (error) {
    console.error("sensors insert", error);
    return { error: error.message, status: 500 };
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

async function atomicMergeConfig(
  supabase: ReturnType<typeof createClient>,
  deviceId: string,
  patch: Record<string, unknown>,
): Promise<{ config: Record<string, unknown> } | { error: string }> {
  // Prefer atomic server-side jsonb_deep_merge RPC when plc_live_realtime.sql is applied.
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
