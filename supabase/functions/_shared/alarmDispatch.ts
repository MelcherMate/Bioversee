/**
 * Sends queued alarm messages (public.alarm_deliveries): APNs push, signed
 * webhooks, and email once a provider is configured. Claims a batch through
 * claim_alarm_deliveries (so two senders never take the same row) and reports
 * back through finish_alarm_deliveries, which schedules retries.
 *
 * Used by alarm-dispatch (cron, website) and pi-ingest (right after an alarm).
 */
import { apnsConfig, buildApnsJwt, sendApns, type ApnsConfig, type EnvGetter } from "./apns.ts";

type RpcResult = { data: unknown; error: { message: string; code?: string } | null };

/** The parts of a supabase-js client (service role) this module uses. */
export type AlarmDb = {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<RpcResult>;
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: unknown): PromiseLike<RpcResult>;
    };
    delete(): {
      in(column: string, values: unknown[]): PromiseLike<RpcResult>;
    };
  };
};

export type DeliveryRow = {
  id: string;
  channel: "push" | "email" | "webhook";
  user_id: string | null;
  webhook_id: string | null;
  url: string | null;
  secret: string | null;
  payload: Record<string, unknown>;
  attempts: number;
};

export type DeliveryResult = { id: string; status: "sent" | "skipped" | "retry"; error?: string };

export type DispatchOptions = {
  env?: EnvGetter;
  fetch?: typeof fetch;
  /** Batches per run. */
  rounds?: number;
  batchSize?: number;
  nowMs?: () => number;
};

export type DispatchTotals = { claimed: number; sent: number; skipped: number; retry: number };

const PRIVATE_HOST =
  /^(localhost|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|\.(localhost|local|internal|lan|home|arpa)$/;

/** Same rule as alarm_webhook_url_ok() in SQL: public https only. */
export function isPublicHttpsUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.startsWith("[") || PRIVATE_HOST.test(host)) return false;
  return /^[a-z0-9.-]+$/.test(host);
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * `X-Bioversee-Signature: t=<unix seconds>,v1=<hex>` where v1 is
 * HMAC-SHA256(secret, `${t}.${body}`). Receivers recompute it with the
 * webhook's secret and reject old timestamps.
 */
export async function webhookSignature(secret: string, body: string, unixSeconds: number): Promise<string> {
  return `t=${unixSeconds},v1=${await hmacHex(secret, `${unixSeconds}.${body}`)}`;
}

function short(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 300);
}

export async function dispatchAlarmDeliveries(
  db: AlarmDb,
  opts: DispatchOptions = {},
): Promise<DispatchTotals> {
  const env: EnvGetter = opts.env ?? ((name) => Deno.env.get(name));
  const doFetch = opts.fetch ?? fetch;
  const nowMs = opts.nowMs ?? Date.now;
  const batchSize = opts.batchSize ?? 50;
  const totals: DispatchTotals = { claimed: 0, sent: 0, skipped: 0, retry: 0 };
  let apns: Promise<{ cfg: ApnsConfig; jwt: string } | null> | null = null;

  const pushSetup = () => {
    apns ??= (async () => {
      const cfg = apnsConfig(env);
      return cfg ? { cfg, jwt: await buildApnsJwt(cfg, Math.floor(nowMs() / 1000)) } : null;
    })();
    return apns;
  };

  const deliverPush = async (row: DeliveryRow): Promise<DeliveryResult> => {
    if (!row.user_id) return { id: row.id, status: "skipped", error: "no recipient" };
    const setup = await pushSetup();
    if (!setup) return { id: row.id, status: "skipped", error: "APNs not configured" };
    const { data, error } = await db.from("push_tokens").select("id, token, platform").eq("user_id", row.user_id);
    if (error) return { id: row.id, status: "retry", error: error.message };
    const tokens = ((data ?? []) as { id: string; token: string; platform: string }[]).filter(
      (t) => t.platform === "ios",
    );
    if (!tokens.length) return { id: row.id, status: "skipped", error: "no iOS device" };
    const p = row.payload;
    const severity = String(p.severity ?? "");
    const message = {
      aps: {
        alert: { title: String(p.title ?? "Bioversee"), body: String(p.body ?? "") },
        sound: "default",
        "thread-id": `alarm-${String(p.alarm_id ?? "")}`,
        ...(severity === "danger" || severity === "warning" ? { "interruption-level": "time-sensitive" } : {}),
      },
      kind: "alarm",
      alarm_id: p.alarm_id ?? null,
      notification_id: p.notification_id ?? null,
    };
    let sent = 0;
    const errors: string[] = [];
    const dead: string[] = [];
    for (const t of tokens) {
      try {
        const res = await sendApns(setup.cfg, setup.jwt, t.token, message, doFetch);
        if (res.ok) sent += 1;
        else if (res.unregistered) dead.push(t.id);
        else errors.push(`APNs ${res.status} ${res.reason ?? ""}`.trim());
      } catch (err) {
        errors.push(short(err));
      }
    }
    if (dead.length) await db.from("push_tokens").delete().in("id", dead);
    if (sent > 0) return { id: row.id, status: "sent" };
    if (errors.length) return { id: row.id, status: "retry", error: errors.join("; ") };
    return { id: row.id, status: "skipped", error: "no valid device" };
  };

  const deliverWebhook = async (row: DeliveryRow): Promise<DeliveryResult> => {
    if (!row.url) return { id: row.id, status: "skipped", error: "webhook removed" };
    if (!isPublicHttpsUrl(row.url)) return { id: row.id, status: "skipped", error: "URL not allowed" };
    const body = JSON.stringify(row.payload);
    const signature = await webhookSignature(row.secret ?? "", body, Math.floor(nowMs() / 1000));
    try {
      const res = await doFetch(row.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "Bioversee-Alarms/1",
          "x-bioversee-event": String(row.payload.type ?? ""),
          "x-bioversee-delivery": row.id,
          "x-bioversee-signature": signature,
        },
        body,
        // A redirect could point anywhere; the receiver must answer itself.
        redirect: "manual",
        signal: AbortSignal.timeout(8_000),
      });
      await res.body?.cancel();
      if (res.status >= 200 && res.status < 300) return { id: row.id, status: "sent" };
      return { id: row.id, status: "retry", error: `HTTP ${res.status}` };
    } catch (err) {
      return { id: row.id, status: "retry", error: short(err) };
    }
  };

  // Email: queued only after alarm_config.email_enabled is switched on.
  // Provider today: Resend (ALARM_EMAIL_PROVIDER=resend, RESEND_API_KEY, ALARM_EMAIL_FROM).
  const deliverEmail = async (row: DeliveryRow): Promise<DeliveryResult> => {
    const provider = env("ALARM_EMAIL_PROVIDER")?.trim().toLowerCase();
    const apiKey = env("RESEND_API_KEY")?.trim();
    const from = env("ALARM_EMAIL_FROM")?.trim();
    const to = String(row.payload.to ?? "");
    if (provider !== "resend" || !apiKey || !from) {
      return { id: row.id, status: "skipped", error: "email not configured" };
    }
    if (!to.includes("@")) return { id: row.id, status: "skipped", error: "no address" };
    try {
      const res = await doFetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          from,
          to: [to],
          subject: String(row.payload.subject ?? "Bioversee alarm"),
          text: String(row.payload.text ?? ""),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel();
      if (res.ok) return { id: row.id, status: "sent" };
      return { id: row.id, status: "retry", error: `email HTTP ${res.status}` };
    } catch (err) {
      return { id: row.id, status: "retry", error: short(err) };
    }
  };

  const deliver = (row: DeliveryRow): Promise<DeliveryResult> => {
    switch (row.channel) {
      case "push":
        return deliverPush(row);
      case "webhook":
        return deliverWebhook(row);
      case "email":
        return deliverEmail(row);
      default:
        return Promise.resolve({ id: row.id, status: "skipped", error: `unknown channel ${String(row.channel)}` });
    }
  };

  for (let round = 0; round < (opts.rounds ?? 5); round++) {
    const claim = await db.rpc("claim_alarm_deliveries", { p_limit: batchSize });
    if (claim.error) throw new Error(`claim_alarm_deliveries: ${claim.error.message}`);
    const rows = (claim.data ?? []) as DeliveryRow[];
    if (!rows.length) break;
    totals.claimed += rows.length;
    const results = await Promise.all(
      rows.map((row) =>
        deliver(row).catch((err): DeliveryResult => ({ id: row.id, status: "retry", error: short(err) })),
      ),
    );
    for (const r of results) totals[r.status] += 1;
    const finish = await db.rpc("finish_alarm_deliveries", { p_results: results });
    if (finish.error) throw new Error(`finish_alarm_deliveries: ${finish.error.message}`);
    if (rows.length < batchSize) break;
  }
  return totals;
}
