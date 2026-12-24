/**
 * Remove Bioversee from an edge controller before its plant is deleted.
 *
 * The website writes `config.pi.remove` on the controller's device; the agent
 * (Bioversee 2.6.3 and later) answers with `config.pi.remove_status`
 * ("removing" or "failed") and uninstalls itself in its own systemd unit.
 */
import { updateMyDeviceConfig } from "./devices";
import { supabase } from "./supabase";

/** First Pi software that removes itself when the website asks. */
export const REMOTE_REMOVAL_VERSION = "2.6.3";

/** A request is carried out for this long (the Pi checks it as well). */
const REQUEST_TTL_MS = 10 * 60 * 1000;

/** "v2.6.3", "2.7", "v2.6.3+dev" → [2, 6, 3]; null when it isn't a version. */
export function parseAgentVersion(text: string | null | undefined): number[] | null {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text ?? "");
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

export function supportsRemoteRemoval(version: string | null | undefined): boolean {
  const have = parseAgentVersion(version);
  const need = parseAgentVersion(REMOTE_REMOVAL_VERSION)!;
  if (!have) return false;
  for (let i = 0; i < 3; i += 1) {
    if (have[i]! !== need[i]!) return have[i]! > need[i]!;
  }
  return true;
}

/** Ask the controller to uninstall Bioversee. Returns the request id. */
export async function requestControllerRemoval(deviceId: string): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await updateMyDeviceConfig(deviceId, {
    pi: {
      remove: {
        id,
        requested_at: new Date(now).toISOString(),
        expires_at: new Date(now + REQUEST_TTL_MS).toISOString(),
      },
    },
  });
  return id;
}

/** Take back a request the controller hasn't answered. */
export async function cancelControllerRemoval(deviceId: string): Promise<void> {
  await updateMyDeviceConfig(deviceId, { pi: { remove: null } });
}

export type RemovalAnswer = { state: "removing" | "failed"; error: string | null };

/** The controller's answer to request `requestId`, or null while it hasn't answered. */
export function readRemovalAnswer(
  config: Record<string, unknown> | null | undefined,
  requestId: string,
): RemovalAnswer | null {
  const pi = config?.pi;
  if (!pi || typeof pi !== "object" || Array.isArray(pi)) return null;
  const status = (pi as Record<string, unknown>).remove_status;
  if (!status || typeof status !== "object" || Array.isArray(status)) return null;
  const s = status as Record<string, unknown>;
  if (s.id !== requestId) return null;
  if (s.state !== "removing" && s.state !== "failed") return null;
  return {
    state: s.state,
    error: typeof s.error === "string" && s.error ? s.error : null,
  };
}

/** Answers of several controllers (device id → request id). */
export async function fetchRemovalAnswers(
  requests: Record<string, string>,
): Promise<Record<string, RemovalAnswer | null>> {
  const ids = Object.keys(requests);
  if (ids.length === 0) return {};
  const { data, error } = await supabase.from("devices").select("id, config").in("id", ids);
  if (error) throw error;
  const out: Record<string, RemovalAnswer | null> = {};
  for (const id of ids) out[id] = null;
  for (const row of data ?? []) {
    const id = String(row.id);
    const config =
      row.config && typeof row.config === "object" && !Array.isArray(row.config)
        ? (row.config as Record<string, unknown>)
        : null;
    if (requests[id]) out[id] = readRemovalAnswer(config, requests[id]!);
  }
  return out;
}
