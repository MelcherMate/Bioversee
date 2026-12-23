/**
 * Apple Push Notification service: token-based auth (ES256 JWT) and sending.
 * Used by push-notify (inbox rows) and alarm-dispatch (alarms).
 *
 * Secrets: APNS_KEY_ID, APNS_TEAM_ID, APNS_P8 (contents of AuthKey_XXXX.p8,
 * newlines as \n), APNS_BUNDLE_ID (default com.bioversee.app),
 * APNS_PRODUCTION=true for the App Store (sandbox otherwise).
 */

export type EnvGetter = (name: string) => string | undefined;

export type ApnsConfig = {
  keyId: string;
  teamId: string;
  bundleId: string;
  p8: string;
  host: string;
};

/** Null while the APNs secrets are not set. */
export function apnsConfig(env: EnvGetter): ApnsConfig | null {
  const keyId = env("APNS_KEY_ID")?.trim();
  const teamId = env("APNS_TEAM_ID")?.trim();
  const p8 = (env("APNS_P8") ?? "").replace(/\\n/g, "\n").trim();
  if (!keyId || !teamId || !p8) return null;
  return {
    keyId,
    teamId,
    p8,
    bundleId: env("APNS_BUNDLE_ID")?.trim() || "com.bioversee.app",
    host:
      env("APNS_PRODUCTION") === "true"
        ? "https://api.push.apple.com"
        : "https://api.sandbox.push.apple.com",
  };
}

function base64url(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** Provider token, valid for up to an hour. */
export async function buildApnsJwt(
  cfg: ApnsConfig,
  nowS = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = { alg: "ES256", kid: cfg.keyId };
  const claims = { iss: cfg.teamId, iat: nowS };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const pem = cfg.p8
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s+/g, "");
  const raw = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    raw,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // WebCrypto returns the raw r||s form that ES256 expects.
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${base64url(new Uint8Array(sig))}`;
}

export type ApnsResult = {
  ok: boolean;
  status: number;
  reason?: string;
  /** The token is dead (app removed or token rotated); delete it. */
  unregistered: boolean;
};

export async function sendApns(
  cfg: ApnsConfig,
  jwt: string,
  deviceToken: string,
  payload: Record<string, unknown>,
  doFetch: typeof fetch = fetch,
): Promise<ApnsResult> {
  const res = await doFetch(`${cfg.host}/3/device/${deviceToken}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": cfg.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) {
    await res.body?.cancel();
    return { ok: true, status: res.status, unregistered: false };
  }
  const text = await res.text().catch(() => "");
  let reason: string | undefined;
  try {
    reason = (JSON.parse(text) as { reason?: string }).reason;
  } catch {
    reason = text.slice(0, 120) || undefined;
  }
  return {
    ok: false,
    status: res.status,
    reason,
    unregistered:
      res.status === 410 || reason === "BadDeviceToken" || reason === "Unregistered",
  };
}
