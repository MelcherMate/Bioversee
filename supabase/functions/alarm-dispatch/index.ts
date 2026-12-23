// Supabase Edge Function: alarm-dispatch
// Deploy: supabase functions deploy alarm-dispatch --no-verify-jwt
//
// Sends queued alarm messages (public.alarm_deliveries): APNs push, signed
// webhooks, and email once a provider is set up. Callers:
//   - pg_cron every minute (supabase/changes/alarms_cron.sql), with the
//     shared secret in the `x-alarm-secret` header;
//   - the website right after an ACK or a webhook test (signed-in user JWT).
// Starting a run is harmless: it only sends what is already queued.
//
// Secrets: ALARM_DISPATCH_SECRET (same value as in the Vault, see alarms_cron.sql)
//   APNs:  APNS_KEY_ID, APNS_TEAM_ID, APNS_P8, APNS_BUNDLE_ID, APNS_PRODUCTION
//   Email (not set up yet): ALARM_EMAIL_PROVIDER=resend, RESEND_API_KEY, ALARM_EMAIL_FROM
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injected)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dispatchAlarmDeliveries, type AlarmDb } from "../_shared/alarmDispatch.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Constant-time string comparison. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const secret = Deno.env.get("ALARM_DISPATCH_SECRET")?.trim() ?? "";
  const given = req.headers.get("x-alarm-secret")?.trim() ?? "";
  let caller: "cron" | "user" | null = secret && given && sameSecret(given, secret) ? "cron" : null;
  if (!caller) {
    const auth = req.headers.get("Authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (token.split(".").length === 3) {
      const { data, error } = await admin.auth.getUser(token);
      if (!error && data?.user) caller = "user";
    }
  }
  if (!caller) return json({ ok: false, error: "Not allowed" }, 401);

  try {
    const totals = await dispatchAlarmDeliveries(admin as unknown as AlarmDb);
    return json({ ok: true, caller, ...totals }, 200);
  } catch (err) {
    console.error("alarm-dispatch", err);
    return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
