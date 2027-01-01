import type { AgentUiNavigation } from "./opiNavigation";
import { supabase } from "./supabase";

/**
 * Client of the `ai-agent` edge function (supabase/functions/ai-agent). It sends
 * the chat with the user's own session token and reads the answer as it is
 * written. The Mistral key never reaches the browser; only the function has it.
 */

export type AgentTurn = { role: "user" | "assistant"; content: string };

/** What the user is looking at, so "the bioreactor" means the one on this plant. */
export type AgentContext = {
  plantId?: string | null;
  view?: "dashboard" | "plant_view";
};

/** A change the agent proposes; nothing is written until the user presses Allow. */
export type AgentProposalLine = {
  /** Label key (limit_low, limit_high, enabled, alarm, webhook, label, plc_active). */
  key: string;
  from?: string | number | boolean | null;
  to?: string | number | boolean | null;
  uom?: string;
  /** Plain text instead of from and to. */
  text?: string;
};
export type AgentProposalTool =
  | "set_switch"
  | "set_slider"
  | "fill_tank"
  | "drain_tank"
  | "set_alarm_limit"
  | "reset_alarm_limits"
  | "ack_alarms"
  | "save_webhook"
  | "test_webhook"
  | "delete_webhook"
  | "set_plc_active"
  | "run_shell_command"
  | "build_plant"
  | "delete_devices"
  | "update_device_settings"
  | "arrange_canvas";
export type AgentProposal = {
  tool: AgentProposalTool;
  device_id: string;
  /** Tag of the unit. */
  unit: string;
  /** Switch or slider name, for example temperature_setpoint; "fill" or "drain" for a transfer. */
  name: string;
  /** The new value; for a transfer the level in liters afterwards. */
  to?: boolean | number;
  from?: boolean | number | null;
  uom?: string;
  /** Liters to fill or drain (transfers). The browser runs the procedure after Allow. */
  liters?: number;
  /** Plant the action belongs to (alarm limits, webhooks, alarms). */
  plant_id?: string;
  /** More rows for the card. */
  lines?: AgentProposalLine[];
  /** What Allow sends back for plant actions. */
  params?: Record<string, unknown>;
};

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
  /** The agent is reading ("read"), changing ("write"), or navigating ("navigate"). */
  onTool?: (kind: "read" | "write" | "navigate" | "build") => void;
  /** Buttons or checkboxes to pick from, for example unit tags or multiple fixes. */
  onOptions?: (options: string[], multi?: boolean) => void;
  /** A change that waits for Allow or Deny. */
  onConfirm?: (proposal: AgentProposal) => void;
  /** Live UI navigation and spotlight highlighting. */
  onNavigate?: (action: AgentUiNavigation) => void;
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

const functionUrl = () =>
  `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/ai-agent`;

async function authHeaders(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new AgentRequestError("failed");
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${session.access_token}`,
    apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
  };
}

export async function streamAgentReply(
  messages: readonly AgentTurn[],
  lang: string,
  context: AgentContext,
  handlers: AgentHandlers,
  signal: AbortSignal
): Promise<void> {
  const headers = await authHeaders();
  let res: Response;
  try {
    res = await fetch(functionUrl(), {
      method: "POST",
      headers,
      body: JSON.stringify({
        messages,
        lang: lang.slice(0, 2),
        context: { plant_id: context.plantId ?? undefined, view: context.view },
      }),
      signal,
    });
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
    let event: {
      type?: string;
      text?: string;
      name?: string;
      code?: string;
      options?: unknown;
      multi?: unknown;
      proposal?: AgentProposal;
      action?: AgentUiNavigation;
    };
    try {
      event = JSON.parse(line.slice(5).trim());
    } catch {
      return;
    }
    if (event.type === "delta" && event.text) handlers.onDelta(event.text);
    else if (event.type === "tool") {
      const toolName = String(event.name);
      handlers.onTool?.(
        toolName === "navigate_ui"
          ? "navigate"
          : toolName === "build_plant"
            ? "build"
            : /^(set_|fill_|drain_|ack_|save_|test_|delete_|reset_|run_|arrange_|update_)/.test(toolName)
              ? "write"
              : "read"
      );
    } else if (event.type === "options" && Array.isArray(event.options)) {
      handlers.onOptions?.(
        event.options.filter((o): o is string => typeof o === "string"),
        Boolean(event.multi)
      );
    } else if (event.type === "confirm" && event.proposal) {
      handlers.onConfirm?.(event.proposal);
    } else if (event.type === "navigate" && event.action) {
      handlers.onNavigate?.(event.action);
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

export type ApproveResult =
  | {
      ok: true;
      tool: AgentProposal["tool"];
      /** Liters to fill or drain (transfers). */
      liters?: number;
      unit: string;
      name: string;
      from?: boolean | number;
      to?: boolean | number;
      uom?: string;
      plant_id?: string;
      /** Alarms acknowledged. */
      count?: number;
      /** The shell command the browser now runs. */
      command?: string;
      /** A checked plant build the browser now creates (build_plant). */
      plan?: import("./aiAgentBuild").BuildPlan;
      /** A checked device deletion plan the browser now runs (delete_devices). */
      delete_plan?: import("./aiAgentManage").DeletePlan;
      /** A checked device settings update plan the browser now runs (update_device_settings). */
      update_plan?: import("./aiAgentManage").UpdateSettingsPlan;
      /** A checked canvas rearrangement the browser now applies (arrange_canvas). */
      arrange_plan?: import("./aiAgentArrange").ArrangePlan;
    }
  | {
      ok: false;
      error: string;
      /** Why it was refused, for a friendly sentence (too_much, viewer, out_of_range ...). */
      code?: string;
      params?: Record<string, unknown>;
    };

/**
 * The user pressed Allow: the function checks the change again with the user's
 * own login and writes it. No model is involved.
 */
export async function approveChange(proposal: AgentProposal): Promise<ApproveResult> {
  const headers = await authHeaders();
  let res: Response;
  try {
    res = await fetch(functionUrl(), {
      method: "POST",
      headers,
      body: JSON.stringify({
        approve: proposal.params
          ? {
              tool: proposal.tool,
              device_id: proposal.device_id,
              plant_id: proposal.plant_id,
              params: proposal.params,
            }
          : {
              tool: proposal.tool,
              device_id: proposal.device_id,
              name: proposal.name,
              to: proposal.to,
              ...(proposal.liters !== undefined ? { liters: proposal.liters } : {}),
            },
      }),
    });
  } catch {
    throw new AgentRequestError("busy");
  }
  const body = (await res.json().catch(() => null)) as ApproveResult | null;
  if (!body) throw new AgentRequestError("failed");
  return body;
}
