import { supabase } from "./supabase";

/**
 * Client of the `ai-agent` edge function (supabase/functions/ai-agent). It sends
 * the chat with the user's own session token and reads the answer as it is
 * written. The Mistral key never reaches the browser; only the function has it.
 */

export type AgentTurn = { role: "user" | "assistant"; content: string };

export type AgentErrorCode =
  | "rate_limited"
  | "not_configured"
  | "unavailable"
  | "busy"
  | "failed";

export class AgentRequestError extends Error {
  constructor(
    readonly code: AgentErrorCode,
    /** Seconds until the next message is allowed (rate_limited). */
    readonly retryAfter?: number,
    /** Messages allowed per hour (rate_limited). */
    readonly limit?: number
  ) {
    super(code);
  }
}

export type AgentHandlers = {
  onDelta: (text: string) => void;
  /** The agent is reading ("read") or changing ("write") something. */
  onTool?: (kind: "read" | "write") => void;
};

const ERROR_CODES: readonly string[] = [
  "rate_limited",
  "not_configured",
  "unavailable",
  "busy",
  "failed",
];

function asCode(value: unknown): AgentErrorCode {
  return typeof value === "string" && ERROR_CODES.includes(value)
    ? (value as AgentErrorCode)
    : "failed";
}

export async function streamAgentReply(
  messages: readonly AgentTurn[],
  lang: string,
  handlers: AgentHandlers,
  signal: AbortSignal
): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new AgentRequestError("failed");

  let res: Response;
  try {
    res = await fetch(
      `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/ai-agent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
        },
        body: JSON.stringify({ messages, lang: lang.slice(0, 2) }),
        signal,
      }
    );
  } catch (err) {
    if (signal.aborted) throw err;
    throw new AgentRequestError("busy");
  }

  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as {
      error?: string;
      retry_after?: number;
      limit?: number;
    } | null;
    if (res.status === 429) {
      throw new AgentRequestError("rate_limited", body?.retry_after, body?.limit);
    }
    if (res.status === 503) throw new AgentRequestError("not_configured");
    throw new AgentRequestError("failed");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  const handle = (line: string) => {
    if (!line.startsWith("data:")) return;
    let event: { type?: string; text?: string; name?: string; code?: string };
    try {
      event = JSON.parse(line.slice(5).trim());
    } catch {
      return;
    }
    if (event.type === "delta" && event.text) handlers.onDelta(event.text);
    else if (event.type === "tool") {
      handlers.onTool?.(String(event.name).startsWith("set_") ? "write" : "read");
    } else if (event.type === "done") finished = true;
    else if (event.type === "error") throw new AgentRequestError(asCode(event.code));
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      handle(buffer.slice(0, newline).trim());
      buffer = buffer.slice(newline + 1);
    }
  }
  handle(buffer.trim());
  if (!finished) throw new AgentRequestError("failed");
}
