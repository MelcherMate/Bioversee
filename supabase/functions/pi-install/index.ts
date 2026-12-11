// Supabase Edge Function: pi-install
// Deploy: supabase functions deploy pi-install --no-verify-jwt
// Auth: X-Install-Token: bvinst_...  (one-time token from the website PLC wizard)
//
// POST body actions:
//   { "action": "list" } → the token owner's plants and the devices they can
//        pair a controller with, the plant / device to offer first, and the
//        controller settings from the wizard
//   { "action": "pair", "device_id": "...", "label"?: "hostname" } → mints a
//        device key (bvpi_...) for that device, stores the wizard's controller
//        settings on it and uses up the token
//
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injected)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-install-token",
};

type Client = ReturnType<typeof createClient>;

type TokenRow = {
  id: string;
  user_id: string;
  plant_id: string | null;
  payload: Record<string, unknown> | null;
  expires_at: string;
  used_at: string | null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  try {
    if (req.method !== "POST") {
      return json({ ok: false, error: "Method not allowed" }, 405);
    }
    const token = (req.headers.get("X-Install-Token") ?? "").trim();
    if (!token.startsWith("bvinst_") || token.length < 20) {
      return json({ ok: false, error: "Missing install token" }, 401);
    }
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: row, error: tokenError } = await supabase
      .from("pi_install_tokens")
      .select("id, user_id, plant_id, payload, expires_at, used_at")
      .eq("token_hash", await sha256Hex(token))
      .maybeSingle();
    if (tokenError) return json({ ok: false, error: tokenError.message }, 500);
    const tok = row as TokenRow | null;
    if (!tok) return json({ ok: false, error: "Unknown install token" }, 401);
    if (tok.used_at) {
      return json({ ok: false, error: "This install token was already used. Create a new one on the website." }, 401);
    }
    if (Date.parse(tok.expires_at) < Date.now()) {
      return json({ ok: false, error: "This install token has expired. Create a new one on the website." }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "list");

    if (action === "list") {
      await supabase
        .from("pi_install_tokens")
        .update({ last_seen_at: new Date().toISOString() })
        .eq("id", tok.id);
      const plants = await listPlantsWithDevices(supabase, tok.user_id);
      if ("error" in plants) return json({ ok: false, error: plants.error }, 500);
      const { data: owner } = await supabase.auth.admin.getUserById(tok.user_id);
      return json(
        {
          ok: true,
          user_email: owner?.user?.email ?? null,
          plants: plants.plants,
          suggested_plant_id: tok.plant_id,
          suggested_device_id:
            typeof tok.payload?.device_id === "string" ? tok.payload.device_id : null,
          replace: tok.payload?.replace === true,
          controller: controllerFromPayload(tok.payload),
        },
        200,
      );
    }

    if (action === "pair") {
      const deviceId = String(body.device_id ?? "");
      const plants = await listPlantsWithDevices(supabase, tok.user_id);
      if ("error" in plants) return json({ ok: false, error: plants.error }, 500);
      const device = plants.plants
        .flatMap((p) => p.devices)
        .find((d) => d.id === deviceId);
      if (!device) {
        return json({ ok: false, error: "You can't pair a controller with that device." }, 403);
      }

      // Install-token pairing defaults to replace (revoke prior keys for this device).
      // Pass mode=add only when deliberately keeping an old controller credential.
      const modeRaw = String(body.mode ?? "").trim().toLowerCase();
      const mode: "replace" | "add" = modeRaw === "add" ? "add" : "replace";

      // Single use: claim the token first, so two parallel calls can't both pair.
      const { data: claimed, error: claimError } = await supabase
        .from("pi_install_tokens")
        .update({ used_at: new Date().toISOString(), device_id: deviceId })
        .eq("id", tok.id)
        .is("used_at", null)
        .select("id");
      if (claimError) return json({ ok: false, error: claimError.message }, 500);
      if (!claimed || claimed.length === 0) {
        return json({ ok: false, error: "This install token was already used. Create a new one on the website." }, 409);
      }
      const release = () =>
        supabase.from("pi_install_tokens").update({ used_at: null, device_id: null }).eq("id", tok.id);

      let revoked = 0;
      if (mode === "replace") {
        const { data: revokedRows, error: revokeError } = await supabase
          .from("device_credentials")
          .update({ revoked_at: new Date().toISOString() })
          .eq("device_id", deviceId)
          .is("revoked_at", null)
          .select("id");
        if (revokeError) {
          await release();
          return json({ ok: false, error: revokeError.message }, 500);
        }
        revoked = revokedRows?.length ?? 0;
      }

      const apiKey = "bvpi_" + randomHex(24);
      const label = String(body.label ?? "").trim().slice(0, 80) || "Bioversee controller";
      const { error: credError } = await supabase.from("device_credentials").insert({
        device_id: deviceId,
        key_hash: await sha256Hex(apiKey),
        label,
      });
      if (credError) {
        await release();
        return json({ ok: false, error: credError.message }, 500);
      }

      // The key is minted and the token used: a failed settings merge must not
      // strand the controller. The Pi sends platform / modules again on pairing.
      const controller = controllerFromPayload(tok.payload);
      if (Object.keys(controller).length > 0) {
        const merged = await mergeDeviceConfig(supabase, deviceId, { controller });
        if ("error" in merged) console.error("pi-install: controller settings", merged.error);
      }

      return json(
        {
          ok: true,
          api_key: apiKey,
          device_id: deviceId,
          device_name: device.name,
          device_type: device.type,
          controller,
          mode,
          revoked,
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

type PlantOut = {
  id: string;
  name: string;
  devices: { id: string; name: string; type: string; tag: string | null; paired: boolean }[];
};

/** Plants the user belongs to, with the devices they can admin (no pipe fittings). */
async function listPlantsWithDevices(
  supabase: Client,
  userId: string,
): Promise<{ plants: PlantOut[] } | { error: string }> {
  const { data: members, error: memberError } = await supabase
    .from("device_members")
    .select("device_id, role")
    .eq("user_id", userId)
    .in("role", ["owner", "admin"]);
  if (memberError) return { error: memberError.message };
  const deviceIds = (members ?? []).map((m) => String((m as { device_id: string }).device_id));
  if (deviceIds.length === 0) return { plants: [] };

  const { data: devices, error: deviceError } = await supabase
    .from("devices")
    .select("id, name, type, plant_id, config")
    .in("id", deviceIds)
    .neq("type", "pipe_fitting");
  if (deviceError) return { error: deviceError.message };

  const plantIds = [
    ...new Set(
      (devices ?? [])
        .map((d) => (d as { plant_id: string | null }).plant_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const { data: plantRows, error: plantError } = plantIds.length
    ? await supabase.from("plants").select("id, name").in("id", plantIds)
    : { data: [], error: null };
  if (plantError) return { error: plantError.message };

  const { data: credRows, error: credError } = await supabase
    .from("device_credentials")
    .select("device_id, revoked_at")
    .in("device_id", deviceIds);
  if (credError) return { error: credError.message };
  const paired = new Set(
    (credRows ?? [])
      .filter((c) => !(c as { revoked_at: string | null }).revoked_at)
      .map((c) => String((c as { device_id: string }).device_id)),
  );

  const byPlant = new Map<string, PlantOut>();
  for (const p of plantRows ?? []) {
    const r = p as { id: string; name: string };
    byPlant.set(String(r.id), { id: String(r.id), name: String(r.name), devices: [] });
  }
  for (const d of devices ?? []) {
    const r = d as { id: string; name: string; type: string; plant_id: string; config: unknown };
    const plant = byPlant.get(String(r.plant_id));
    if (!plant) continue;
    const cfg = r.config && typeof r.config === "object" ? (r.config as Record<string, unknown>) : {};
    const tag = cfg.tag && typeof cfg.tag === "object" ? (cfg.tag as { full?: unknown }).full : null;
    plant.devices.push({
      id: String(r.id),
      name: String(r.name),
      type: String(r.type),
      tag: typeof tag === "string" ? tag : null,
      paired: paired.has(String(r.id)),
    });
  }
  const plants = [...byPlant.values()]
    .filter((p) => p.devices.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const p of plants) {
    p.devices.sort((a, b) => (a.tag ?? a.name).localeCompare(b.tag ?? b.name, undefined, { numeric: true }));
  }
  return { plants };
}

const PLATFORMS = ["raspberry_pi", "revpi_connect", "revpi_core", "revpi_compact", "plc_modbus"];
const PROTOCOLS = ["pi_ingest", "picontrol", "modbus_tcp", "opcua", "codesys"];
const MODULES = [
  "gpio_40pin",
  "revpi_dio",
  "revpi_di",
  "revpi_do",
  "revpi_aio",
  "revpi_mio",
  "revpi_gate_modbus",
  "modbus_io",
];

/** One tag part, cleaned like the website does (A–Z, 0–9, "/", "_"). */
function tagPart(value: unknown, max: number): string {
  return typeof value === "string"
    ? value.trim().toUpperCase().replace(/[^A-Z0-9/_]/g, "").slice(0, max)
    : "";
}

/** Only the controller fields the wizard is allowed to set (same rules as the website). */
function controllerFromPayload(payload: Record<string, unknown> | null): Record<string, unknown> {
  const p = payload && typeof payload === "object" ? payload : {};
  const out: Record<string, unknown> = {};
  if (typeof p.unit_id === "string") {
    const id = p.unit_id.trim().toUpperCase();
    if (/^[A-Z0-9/_-]{1,32}$/.test(id)) out.unit_id = id;
  }
  // PLC ID as tag parts ([Area-]Class-Number[Suffix]) plus its description.
  // Kept only when the parts spell `unit_id`; every key is written so a merge
  // never leaves an old area or suffix behind.
  if (out.unit_id && p.tag && typeof p.tag === "object" && !Array.isArray(p.tag)) {
    const raw = p.tag as Record<string, unknown>;
    const area = tagPart(raw.area, 8);
    const type = tagPart(raw.type, 8);
    const number = tagPart(raw.number, 8);
    const suffix = tagPart(raw.suffix, 4);
    const core = `${type}-${number}${suffix}`;
    const full = area ? `${area}-${core}` : core;
    if (type && number && full === out.unit_id) {
      out.tag = {
        area,
        type,
        number,
        suffix,
        full,
        service: typeof raw.service === "string" ? raw.service.trim().slice(0, 60) : "",
      };
    }
  }
  if (typeof p.platform === "string" && PLATFORMS.includes(p.platform)) out.platform = p.platform;
  if (Array.isArray(p.modules)) {
    const modules = p.modules
      .filter((m): m is string => typeof m === "string" && MODULES.includes(m))
      .slice(0, 16);
    if (modules.length > 0) out.modules = modules;
  }
  if (typeof p.protocol === "string" && PROTOCOLS.includes(p.protocol)) out.protocol = p.protocol;
  if (typeof p.poll_ms === "number" && p.poll_ms >= 250 && p.poll_ms <= 600000) out.poll_ms = Math.round(p.poll_ms);
  return out;
}

async function mergeDeviceConfig(
  supabase: Client,
  deviceId: string,
  patch: Record<string, unknown>,
): Promise<{ ok: true } | { error: string }> {
  const rpc = await supabase.rpc("merge_device_config", { p_device_id: deviceId, p_patch: patch });
  if (!rpc.error) return { ok: true };
  const { data, error } = await supabase.from("devices").select("config").eq("id", deviceId).maybeSingle();
  if (error) return { error: error.message };
  const current = data?.config && typeof data.config === "object" ? (data.config as Record<string, unknown>) : {};
  const { error: updateError } = await supabase
    .from("devices")
    .update({ config: deepMerge(current, patch) })
    .eq("id", deviceId);
  return updateError ? { error: updateError.message } : { ok: true };
}

function deepMerge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const prev = out[key];
    out[key] =
      value && typeof value === "object" && !Array.isArray(value) && prev && typeof prev === "object" && !Array.isArray(prev)
        ? deepMerge(prev as Record<string, unknown>, value as Record<string, unknown>)
        : value;
  }
  return out;
}

/** Same hash as public.hash_device_api_key (sha256 hex of the UTF-8 text). */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
