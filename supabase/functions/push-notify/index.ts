// Supabase Edge Function: push-notify
// Deploy: supabase functions deploy push-notify --no-verify-jwt
// Wire: Dashboard → Database → Webhooks → INSERT on public.notifications → this function
//
// Alarm rows (kind "alarm") are skipped: alarm-dispatch pushes those itself,
// with reminders and retries, so a configured webhook doesn't push them twice.
//
// Secrets (Dashboard → Edge Functions → Secrets):
//   APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID=com.bioversee.app
//   APNS_P8  (contents of AuthKey_XXXX.p8, newlines as \n)
//   APNS_PRODUCTION=false for sandbox / TestFlight; true for App Store

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { apnsConfig, buildApnsJwt, sendApns } from "../_shared/apns.ts";

Deno.serve(async (req) => {
  try {
    const payload = await req.json();
    const row = payload.record ?? payload;
    const userId = row.user_id as string | undefined;
    const title = (row.title as string) ?? "Bioversee";
    const body = (row.body as string) ?? "";

    if (!userId) {
      return new Response(
        JSON.stringify({ ok: false, error: "missing user_id" }),
        {
          status: 400,
        },
      );
    }
    if (row.kind === "alarm") {
      return new Response(
        JSON.stringify({ ok: true, sent: 0, skipped: "alarm" }),
        { status: 200 },
      );
    }

    const cfg = apnsConfig((name) => Deno.env.get(name));
    if (!cfg) {
      return new Response(
        JSON.stringify({ ok: true, sent: 0, skipped: "APNs not configured" }),
        {
          status: 200,
        },
      );
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: tokens, error } = await supabase
      .from("push_tokens")
      .select("token, platform")
      .eq("user_id", userId);

    if (error) throw error;
    if (!tokens?.length) {
      return new Response(JSON.stringify({ ok: true, sent: 0 }), {
        status: 200,
      });
    }

    const jwt = await buildApnsJwt(cfg);
    let sent = 0;

    for (const rowToken of tokens) {
      if (rowToken.platform !== "ios") continue;
      const res = await sendApns(cfg, jwt, rowToken.token, {
        aps: {
          alert: { title, body },
          sound: "default",
          badge: 1,
        },
        notification_id: row.id,
      });
      if (res.ok) sent += 1;
      else console.error("APNs error", res.status, res.reason ?? "");
    }

    return new Response(JSON.stringify({ ok: true, sent }), { status: 200 });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 500,
    });
  }
});
