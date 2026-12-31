// The agent's conversation loop: checks the request, counts the message against
// the user's hourly budget, then lets Mistral answer, running tools in between.
// The answer is streamed to the browser as server-sent events:
//   { type: "delta", text }   a piece of the answer
//   { type: "tool", name }    the agent is reading or changing something
//   { type: "options", options }   buttons for the user to pick from
//   { type: "confirm", proposal }   a change waiting for Allow or Deny
//   { type: "navigate", action }   open a view/popup/tab and spotlight a UI area
//   { type: "done" }          finished
//   { type: "error", code }   "unavailable" | "busy" | "failed"
import { applyBuild, BUILD_TOOLS, proposeBuild } from "./build.ts";
import { applyManageProposal, isManageProposal, MANAGE_TOOL_NAMES, MANAGE_TOOLS, runManageTool } from "./manage.ts";
import { NAVIGATE_TOOL_NAMES, NAVIGATE_TOOLS, runNavigateTool } from "./navigate.ts";
import { systemPrompt, type Screen } from "./prompt.ts";
import { applyPlantProposal, isPlantProposal, PLANT_TOOL_NAMES, PLANT_TOOLS, runPlantTool } from "./plant.ts";
import { applyProposal, runTool, TOOLS, type AgentDb, type Json, type ToolContext } from "./tools.ts";

const ALL_TOOLS = [...TOOLS, ...PLANT_TOOLS, ...NAVIGATE_TOOLS, ...BUILD_TOOLS, ...MANAGE_TOOLS];

export type { AgentDb } from "./tools.ts";

export interface AgentDeps {
  /** Supabase client that carries the signed-in user's token. */
  db: AgentDb;
  userId: string;
  mistralKey: string;
  model: string;
  hourlyLimit: number;
  fetchFn?: typeof fetch;
  now?: () => Date;
}

const MISTRAL_URL = "https://api.mistral.ai/v1/chat/completions";
/** Most turns the model may take (each can call tools) for one question. */
const MAX_ROUNDS = 8;
const MAX_TOOL_CALLS = 20;
const MAX_HISTORY_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 4000;
const MAX_TOOL_RESULT_CHARS = 20000;
const PROMISE_RE = /\b(i['’]ll|i will|let me)\s+(add|build|create|put|rebuild|reconnect|remove|delete|update|fix|connect|place|wire|restore|re-add|reattach)\b/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ChatMessage = { role: "user" | "assistant"; content: string };
type ToolCall = { id: string; name: string; arguments: string };
type MistralMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

class AgentError extends Error {
  constructor(readonly code: "unavailable" | "busy" | "failed") {
    super(code);
  }
}

function json(body: Json, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

/** Only plain user/assistant text from the browser is accepted; system and tool turns are ours. */
export function cleanHistory(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ChatMessage[] = [];
  for (const item of raw) {
    const m = item as Partial<ChatMessage> | null;
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return null;
    const content = m.content.trim().slice(0, MAX_MESSAGE_CHARS);
    if (content) out.push({ role: m.role, content });
  }
  const last = out.slice(-MAX_HISTORY_MESSAGES);
  while (last.length && last[0]!.role !== "user") last.shift();
  return last.length && last[last.length - 1]!.role === "user" ? last : null;
}

function parseArguments(raw: string): Json {
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Json) : {};
  } catch {
    return {};
  }
}

function callId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  return Array.from({ length: 9 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

/** One call to Mistral; forwards text as it arrives and returns the whole turn. */
async function mistralTurn(
  messages: MistralMessage[],
  deps: AgentDeps,
  signal: AbortSignal,
  onText: (text: string) => void,
  allowTools: boolean,
): Promise<{ content: string; toolCalls: ToolCall[] }> {
  const doFetch = deps.fetchFn ?? fetch;
  let res: Response;
  try {
    res = await doFetch(MISTRAL_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.mistralKey}`, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({
        model: deps.model,
        messages,
        tools: ALL_TOOLS,
        tool_choice: allowTools ? "auto" : "none",
        stream: true,
        temperature: 0.2,
        max_tokens: 4096,
      }),
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw err;
    console.error("ai-agent: Mistral unreachable", err);
    throw new AgentError("busy");
  }
  if (!res.ok || !res.body) {
    console.error("ai-agent: Mistral answered", res.status, (await res.text().catch(() => "")).slice(0, 300));
    // 401/402/403: the key, the plan or the model is not allowed; nothing the user can fix.
    throw new AgentError(res.status === 401 || res.status === 402 || res.status === 403 ? "unavailable" : res.status === 429 || res.status >= 500 ? "busy" : "failed");
  }

  let content = "";
  const calls = new Map<number, ToolCall>();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const handleLine = (line: string) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let chunk: { choices?: { delta?: { content?: unknown; tool_calls?: unknown } }[] };
    try {
      chunk = JSON.parse(payload);
    } catch {
      return;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === "string" && delta.content) {
      content += delta.content;
      onText(delta.content);
    } else if (Array.isArray(delta.content)) {
      for (const part of delta.content as { type?: string; text?: string }[]) {
        if (part?.type === "text" && part.text) {
          content += part.text;
          onText(part.text);
        }
      }
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const raw of delta.tool_calls as { id?: string; index?: number; function?: { name?: string; arguments?: unknown } }[]) {
        const index = typeof raw.index === "number" ? raw.index : calls.size;
        const call = calls.get(index) ?? { id: "", name: "", arguments: "" };
        if (raw.id) call.id = raw.id;
        if (raw.function?.name) call.name = raw.function.name;
        const args = raw.function?.arguments;
        if (typeof args === "string") call.arguments += args;
        else if (args && typeof args === "object") call.arguments = JSON.stringify(args);
        calls.set(index, call);
      }
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      handleLine(buffer.slice(0, newline).trim());
      buffer = buffer.slice(newline + 1);
    }
  }
  handleLine(buffer.trim());

  const toolCalls = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => ({ ...call, id: call.id || callId() }))
    .filter((call) => call.name);
  return { content, toolCalls };
}

/** The plant the user is looking at, checked against the plants they really belong to. */
async function readScreen(context: unknown, deps: AgentDeps): Promise<Screen | undefined> {
  const c = context as { plant_id?: unknown; view?: unknown } | null;
  if (!c || typeof c.plant_id !== "string" || !UUID.test(c.plant_id)) return undefined;
  const result = await deps.db.rpc("list_my_plants");
  const plants = Array.isArray(result.data) ? (result.data as Json[]) : [];
  const plant = plants.find((p) => p.id === c.plant_id);
  if (!plant) return undefined;
  return {
    plantId: c.plant_id,
    plantName: String(plant.name ?? "").slice(0, 80),
    role: String(plant.role ?? "viewer"),
    view: c.view === "plant_view" ? "plant_view" : "dashboard",
  };
}

export async function handleChat(req: Request, deps: AgentDeps, cors: Record<string, string>): Promise<Response> {
  let body: { messages?: unknown; lang?: unknown; context?: unknown; approve?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400, cors);
  }

  // The user pressed Allow on a change the agent proposed: no model, no message from the budget.
  if (body.approve !== undefined) {
    const approveContext = { db: deps.db, userId: deps.userId };
    const tool = (body.approve as { tool?: unknown } | null)?.tool;
    const result =
      tool === "build_plant"
        ? await applyBuild(body.approve, approveContext)
        : isManageProposal(body.approve)
          ? await applyManageProposal(body.approve, approveContext)
          : isPlantProposal(body.approve)
            ? await applyPlantProposal(body.approve, approveContext)
            : await applyProposal(body.approve, approveContext);
    return json(result, result.error === "bad_request" ? 400 : 200, cors);
  }

  const history = cleanHistory(body.messages);
  if (!history) return json({ error: "bad_request" }, 400, cors);
  const lang = typeof body.lang === "string" ? body.lang.slice(0, 5).toLowerCase() : "en";

  // Not set up: nothing is counted against the user.
  if (!deps.mistralKey) return json({ error: "not_configured" }, 503, cors);

  const budget = await deps.db.rpc("ai_agent_take_message", { p_limit: deps.hourlyLimit });
  const taken = budget.data as { ok?: boolean; limit?: number; retry_after?: number } | null;
  if (budget.error || !taken) {
    console.error("ai-agent: budget check failed", budget.error?.message);
    return json({ error: "failed" }, 500, cors);
  }
  if (!taken.ok) {
    return json({ error: "rate_limited", limit: taken.limit, retry_after: taken.retry_after }, 429, cors);
  }

  const screen = await readScreen(body.context, deps).catch(() => undefined);
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Json) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          /* the browser went away */
        }
      };
      const messages: MistralMessage[] = [
        { role: "system", content: systemPrompt(lang, (deps.now ?? (() => new Date()))(), screen) },

        ...history,
      ];
      const toolContext: ToolContext = {
        db: deps.db,
        userId: deps.userId,
        plantId: screen?.plantId,
        userText: history.map((m) => m.content).join("\n"),
        emit: (event) => send(event),
      };
      try {
        let toolCallsUsed = 0;
        let breakBeforeText = false;
        // The first turn streams live. Later turns are held back until their tools ran: when a
        // proposal was refused and the model retries, its "let me fix that" text is dropped, so
        // the user sees a clean answer instead of the model's trial and error.
        let live = true;
        let held = "";
        const emitText = (text: string) => {
          // Text before and after a tool call would run together otherwise.
          if (breakBeforeText) send({ type: "delta", text: "\n\n" });
          breakBeforeText = false;
          send({ type: "delta", text });
        };
        const onText = (text: string) => {
          if (live) emitText(text);
          else held += text;
        };
        let finished = false;
        let nudgedPromise = false;
        for (let round = 0; round < MAX_ROUNDS && !finished; round++) {
          // The last round has to be the answer.
          live = round === 0;
          held = "";
          const turn = await mistralTurn(messages, deps, abort.signal, onText, round < MAX_ROUNDS - 1);
          if (!turn.toolCalls.length) {
            // If the model promised to perform an edit/build in plain text without calling
            // any tool (common on short/vague prompts like "please do" or "reconnect the pipes"),
            // nudge it once to either call the real tool or ask with offer_options.
            if (
              !nudgedPromise &&
              !toolContext.proposed &&
              round < MAX_ROUNDS - 2 &&
              PROMISE_RE.test(turn.content)
            ) {
              nudgedPromise = true;
              messages.push({ role: "assistant", content: turn.content });
              messages.push({
                role: "system",
                content:
                  "You just promised to make a plant change without calling any tool. Nothing happened on screen. Either call inspect_plant_pipes / build_plant / delete_devices / update_device_settings RIGHT NOW to produce the real Allow card, OR if details are missing/ambiguous, ask one short clarifying question with offer_options.",
              });
              continue;
            }
            if (held) emitText(held);
            finished = true;
            break;
          }
          if (live) breakBeforeText = turn.content.trim().length > 0;
          let refused = false;
          messages.push({
            role: "assistant",
            content: turn.content,
            tool_calls: turn.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })),
          });
          for (const call of turn.toolCalls) {
            send({ type: "tool", name: call.name });
            const runner = call.name === "build_plant"
              ? (_n: string, args: Json, ctx: ToolContext) => proposeBuild(args, ctx)
              : MANAGE_TOOL_NAMES.has(call.name)
                ? runManageTool
                : NAVIGATE_TOOL_NAMES.has(call.name)
                  ? runNavigateTool
                  : PLANT_TOOL_NAMES.has(call.name)
                    ? runPlantTool
                    : runTool;
            const result =
              ++toolCallsUsed > MAX_TOOL_CALLS
                ? { error: "Too many tool calls for one question. Answer with what you have." }
                : await runner(call.name, parseArguments(call.arguments), toolContext);
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              name: call.name,
              content: (JSON.stringify(result) ?? "null").slice(0, MAX_TOOL_RESULT_CHARS),
            });
            if (result && typeof result === "object" && "error" in result) refused = true;
          }
          // Held text of a turn whose tools all worked (for example "here it is" with a navigation) is shown.
          if (!live && held.trim() && !refused) {
            emitText(held);
            breakBeforeText = true;
          }
        }
        if (!finished) throw new AgentError("failed");
        send({ type: "done" });
      } catch (err) {
        if (!abort.signal.aborted) {
          const code = err instanceof AgentError ? err.code : "failed";
          if (!(err instanceof AgentError)) console.error("ai-agent: failed", err);
          send({ type: "error", code });
        }
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { ...cors, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}
