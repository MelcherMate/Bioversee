// Logic of the pi-install edge function (index.ts serves it).
// Auth: X-Install-Token: bvinst_...  (one-time token from the website PLC wizard)
//
// The token names the unit the PLC connects to (pi_install_tokens.target_device_id,
// chosen in the wizard), so the unit can't be changed on the Pi:
//   { "action": "list" } → the unit, its plant and the controller settings from
//        the wizard. `plants` lists only that unit, so Pi software before
//        2.6.2 (which still asks) can only pick it.
//   { "action": "pair", "label"?: "hostname" } → mints a device key (bvpi_...)
//        for the unit, revokes the unit's earlier controller keys, stores the
//        wizard's controller settings on it and uses up the token. A
//        `device_id` other than the unit is refused.

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-install-token",
};

// deno-lint-ignore no-explicit-any
type Query = any;
type DbError = { message: string } | null;

/** The part of the service-role Supabase client this function uses. */
export type InstallDb = {
  from(table: string): Query;
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ error: DbError }>;
  auth: {
    admin: {
      getUserById(
        id: string,
      ): PromiseLike<{ data: { user: { email?: string | null } | null } | null }>;
    };
  };
};

type TokenRow = {
  id: string;
  user_id: string;
  plant_id: string | null;
  target_device_id: string | null;
  payload: Record<string, unknown> | null;
  expires_at: string;
  used_at: string | null;
};

/** The unit an install token connects the PLC to. */
export type InstallUnit = {
  id: string;
  name: string;
  type: string;
  tag: string | null;
  /** The unit already has a controller key (this install replaces it). */
  paired: boolean;
  plant_id: string | null;
  plant_name: string | null;
};

const NEW_COMMAND = "Create a new install command in the PLC wizard on bioversee.com.";
const NO_UNIT =
  "This install command doesn't name a unit (it is older than the current website, " +
  `or the unit was deleted). ${NEW_COMMAND}`;

export async function handleInstall(req: Request, db: InstallDb): Promise<Response> {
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

    const { data: row, error: tokenError } = await db
      .from("pi_install_tokens")
      .select("id, user_id, plant_id, target_device_id, payload, expires_at, used_at")
      .eq("token_hash", await sha256Hex(token))
      .maybeSingle();
    if (tokenError) return json({ ok: false, error: tokenError.message }, 500);
    const tok = row as TokenRow | null;
    if (!tok) return json({ ok: false, error: "Unknown install token" }, 401);
    if (tok.used_at) {
      return json({ ok: false, error: `This install token was already used. ${NEW_COMMAND}` }, 401);
    }
    if (Date.parse(tok.expires_at) < Date.now()) {
      return json({ ok: false, error: `This install token has expired. ${NEW_COMMAND}` }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "list");
    if (action !== "list" && action !== "pair") {
      return json({ ok: false, error: `Unknown action: ${action}` }, 400);
    }

    const unit = await loadUnit(db, tok);
    if ("error" in unit) return json({ ok: false, error: unit.error }, unit.status);
    const controller = controllerFromPayload(tok.payload);

    if (action === "list") {
      await db
        .from("pi_install_tokens")
        .update({ last_seen_at: new Date().toISOString() })
        .eq("id", tok.id);
      const { data: owner } = await db.auth.admin.getUserById(tok.user_id);
      return json(
        {
          ok: true,
          user_email: owner?.user?.email ?? null,
          unit,
          controller,
          // For Pi software before 2.6.2, which still shows a plant / device list.
          plants: [
            {
              id: unit.plant_id ?? "",
              name: unit.plant_name ?? "Plant",
              devices: [
                { id: unit.id, name: unit.name, type: unit.type, tag: unit.tag, paired: unit.paired },
              ],
            },
          ],
          suggested_plant_id: unit.plant_id,
          suggested_device_id: unit.id,
          replace: true,
        },
        200,
      );
    }

    // pair: the unit from the token, nothing else.
    const asked = typeof body?.device_id === "string" ? body.device_id.trim().toLowerCase() : "";
    if (asked && asked !== unit.id.toLowerCase()) {
      return json(
        {
          ok: false,
          error:
            `This install command connects the PLC to ${unitLabel(unit)}. ` +
            `To connect it to another unit, create a new install command in the PLC wizard on bioversee.com.`,
        },
        403,
      );
    }

    // Single use: claim the token first, so two parallel calls can't both pair.
    const { data: claimed, error: claimError } = await db
      .from("pi_install_tokens")
      .update({ used_at: new Date().toISOString(), device_id: unit.id })
      .eq("id", tok.id)
      .is("used_at", null)
      .select("id");
    if (claimError) return json({ ok: false, error: claimError.message }, 500);
    if (!claimed || claimed.length === 0) {
      return json({ ok: false, error: `This install token was already used. ${NEW_COMMAND}` }, 409);
    }
    const release = () =>
      db.from("pi_install_tokens").update({ used_at: null, device_id: null }).eq("id", tok.id);

    // Always replace: the unit gets this controller, its earlier keys stop working.
    const { data: revokedRows, error: revokeError } = await db
      .from("device_credentials")
      .update({ revoked_at: new Date().toISOString() })
      .eq("device_id", unit.id)
      .is("revoked_at", null)
      .select("id");
    if (revokeError) {
      await release();
      return json({ ok: false, error: revokeError.message }, 500);
    }
    const revoked = revokedRows?.length ?? 0;

    const apiKey = "bvpi_" + randomHex(24);
    const label = String(body?.label ?? "").trim().slice(0, 80) || "Bioversee controller";
    const { error: credError } = await db.from("device_credentials").insert({
      device_id: unit.id,
      key_hash: await sha256Hex(apiKey),
      label,
    });
    if (credError) {
      await release();
      return json({ ok: false, error: credError.message }, 500);
    }

    // The key is minted and the token used: a failed settings merge must not
    // strand the controller. The Pi sends platform / modules again on pairing.
    if (Object.keys(controller).length > 0) {
      const merged = await mergeDeviceConfig(db, unit.id, { controller });
      if ("error" in merged) console.error("pi-install: controller settings", merged.error);
    }

    return json(
      {
        ok: true,
        api_key: apiKey,
        device_id: unit.id,
        device_name: unit.name,
        device_type: unit.type,
        unit,
        controller,
        mode: "replace",
        revoked,
      },
      200,
    );
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: String(err) }, 500);
  }
}

/** The token's unit, if it still exists and the token owner may still connect a controller to it. */
async function loadUnit(
  db: InstallDb,
  tok: TokenRow,
): Promise<InstallUnit | { error: string; status: number }> {
  if (!tok.target_device_id) return { error: NO_UNIT, status: 409 };
  const { data: device, error } = await db
    .from("devices")
    .select("id, name, type, plant_id, config")
    .eq("id", tok.target_device_id)
    .maybeSingle();
  if (error) return { error: error.message, status: 500 };
  if (!device) return { error: NO_UNIT, status: 409 };
  if (device.type === "pipe_fitting") {
    return { error: `A PLC connects to a process unit, not to a pipe fitting. ${NEW_COMMAND}`, status: 409 };
  }

  const { data: member, error: memberError } = await db
    .from("device_members")
    .select("role")
    .eq("device_id", device.id)
    .eq("user_id", tok.user_id)
    .maybeSingle();
  if (memberError) return { error: memberError.message, status: 500 };
  if (!member || (member.role !== "owner" && member.role !== "admin")) {
    return {
      error:
        "The account that created this install command can no longer connect a controller to this unit. " +
        "Ask an owner or admin of the plant to create a new install command.",
      status: 403,
    };
  }

  let plantName: string | null = null;
  if (device.plant_id) {
    const { data: plant } = await db
      .from("plants")
      .select("id, name")
      .eq("id", device.plant_id)
      .maybeSingle();
    plantName = typeof plant?.name === "string" ? plant.name : null;
  }

  const { data: creds, error: credError } = await db
    .from("device_credentials")
    .select("id")
    .eq("device_id", device.id)
    .is("revoked_at", null);
  if (credError) return { error: credError.message, status: 500 };

  const cfg = device.config && typeof device.config === "object" ? device.config : {};
  const tag = cfg.tag && typeof cfg.tag === "object" ? cfg.tag.full : cfg.tag;
  return {
    id: String(device.id),
    name: String(device.name ?? ""),
    type: String(device.type ?? ""),
    tag: typeof tag === "string" && tag.trim() ? tag.trim() : null,
    paired: (creds?.length ?? 0) > 0,
    plant_id: device.plant_id ? String(device.plant_id) : null,
    plant_name: plantName,
  };
}

function unitLabel(unit: InstallUnit): string {
  const name = unit.tag || unit.name || "its unit";
  return unit.plant_name ? `${name} (${unit.plant_name})` : name;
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
export function controllerFromPayload(payload: Record<string, unknown> | null): Record<string, unknown> {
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
  db: InstallDb,
  deviceId: string,
  patch: Record<string, unknown>,
): Promise<{ ok: true } | { error: string }> {
  const rpc = await db.rpc("merge_device_config", { p_device_id: deviceId, p_patch: patch });
  if (!rpc.error) return { ok: true };
  const { data, error } = await db.from("devices").select("config").eq("id", deviceId).maybeSingle();
  if (error) return { error: error.message };
  const current = data?.config && typeof data.config === "object" ? (data.config as Record<string, unknown>) : {};
  const { error: updateError } = await db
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
export async function sha256Hex(text: string): Promise<string> {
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
