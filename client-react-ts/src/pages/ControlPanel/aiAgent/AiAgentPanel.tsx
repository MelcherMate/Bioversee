import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp, CloseOutline, RefreshOutline } from "react-ionicons";
import {
  AgentRequestError,
  streamAgentReply,
  type AgentTurn,
} from "../../../lib/aiAgent";
import AiAgentIcon from "./AiAgentIcon";
import "./AiAgentPanel.css";

export const AI_AGENT_PANEL_ID = "cp-ai";
export const AI_AGENT_TOGGLE_ID = "cp-ai-toggle";

type Message = {
  id: number;
  role: "user" | "agent" | "error";
  text: string;
  /** The answer is still coming in. */
  pending?: boolean;
  /** What the agent is doing while the answer has not started. */
  status?: "read" | "write" | null;
};

/** Five lines (14px text, 1.45 line height) plus the input's 7px padding above and below. */
const INPUT_MAX_PX = 116;

type AiAgentPanelProps = {
  open: boolean;
  onClose: () => void;
};

/**
 * AI agent beside the main panel: the conversation, with the input at the
 * bottom. The chat lives in this panel only; nothing is saved yet. The agent
 * itself runs in the `ai-agent` edge function (see lib/aiAgent.ts).
 */
export default function AiAgentPanel({ open, onClose }: AiAgentPanelProps) {
  const { t, i18n } = useTranslation();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const panelRef = useRef<HTMLElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Ready to type as soon as it opens; focus goes back to the button on close.
  useEffect(() => {
    if (open) {
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (panelRef.current?.contains(document.activeElement)) {
      document.getElementById(AI_AGENT_TOGGLE_ID)?.focus({ preventScroll: true });
    }
  }, [open]);

  // Leaving the page stops an answer that is still coming in.
  useEffect(() => () => abortRef.current?.abort(), []);

  // The input grows with its text, up to INPUT_MAX_PX.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, INPUT_MAX_PX)}px`;
    // The scroll bar only shows once the text is longer than five lines.
    input.style.overflowY = input.scrollHeight > INPUT_MAX_PX ? "auto" : "hidden";
  }, [draft]);

  // Keep the newest text in view while the answer is written.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTo({ top: log.scrollHeight });
  }, [messages]);

  const errorText = (err: unknown): string => {
    if (!(err instanceof AgentRequestError)) return t("aiAgent.errorFailed");
    switch (err.code) {
      case "rate_limited":
        return t("aiAgent.errorRateLimited", {
          limit: err.limit ?? 30,
          minutes: Math.max(1, Math.ceil((err.retryAfter ?? 60) / 60)),
        });
      case "not_configured":
        return t("aiAgent.errorNotConfigured");
      case "unavailable":
        return t("aiAgent.errorUnavailable");
      case "busy":
        return t("aiAgent.errorBusy");
      default:
        return t("aiAgent.errorFailed");
    }
  };

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;

    const history: AgentTurn[] = [
      ...messages
        .filter((m) => (m.role === "user" || m.role === "agent") && m.text && !m.pending)
        .map((m): AgentTurn => ({ role: m.role === "user" ? "user" : "assistant", content: m.text })),
      { role: "user", content: text },
    ];
    const replyId = nextId.current + 1;
    setMessages((list) => [
      ...list,
      { id: nextId.current, role: "user", text },
      { id: replyId, role: "agent", text: "", pending: true, status: null },
    ]);
    nextId.current += 2;
    setDraft("");
    setBusy(true);

    const abort = new AbortController();
    abortRef.current = abort;
    const patch = (change: (m: Message) => Message) =>
      setMessages((list) => list.map((m) => (m.id === replyId ? change(m) : m)));
    try {
      let received = false;
      await streamAgentReply(
        history,
        i18n.language,
        {
          onDelta: (delta) => {
            received = true;
            patch((m) => ({ ...m, text: m.text + delta, status: null }));
          },
          onTool: (kind) => patch((m) => ({ ...m, status: kind })),
        },
        abort.signal
      );
      if (!received) throw new AgentRequestError("failed");
      patch((m) => ({ ...m, pending: false, status: null }));
    } catch (err) {
      if (abort.signal.aborted) return;
      const message = errorText(err);
      setMessages((list) => {
        const reply = list.find((m) => m.id === replyId);
        const kept = reply?.text
          ? list.map((m) => (m.id === replyId ? { ...m, pending: false, status: null } : m))
          : list.filter((m) => m.id !== replyId);
        return [...kept, { id: nextId.current++, role: "error", text: message }];
      });
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
      setBusy(false);
    }
  };

  // A fresh conversation: stops an answer that is still coming in and clears the chat.
  const reset = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setBusy(false);
    inputRef.current?.focus({ preventScroll: true });
  };

  // Enter sends, Shift+Enter starts a new line.
  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const bubble = (message: Message) => {
    const waiting = message.pending && !message.text;
    const body = waiting
      ? t(
          message.status === "write"
            ? "aiAgent.statusWrite"
            : message.status === "read"
              ? "aiAgent.statusRead"
              : "aiAgent.statusThinking"
        )
      : message.text;
    return (
      <div key={message.id} className={`cp-ai__row cp-ai__row--${message.role === "user" ? "user" : "agent"}`}>
        {message.role === "user" ? null : (
          <span className="cp-ai__avatar">
            <AiAgentIcon size={20} />
          </span>
        )}
        <div
          className={`cp-ai__msg cp-ai__msg--${message.role}${waiting ? " is-waiting" : ""}`}
          role={message.role === "error" ? "alert" : undefined}
        >
          {body}
        </div>
      </div>
    );
  };

  return (
    <aside
      ref={panelRef}
      id={AI_AGENT_PANEL_ID}
      className={`cp-ai ${open ? "is-open" : ""}`}
      aria-label={t("aiAgent.title")}
      aria-hidden={!open}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="cp-ai__inner">
        <header className="cp-ai__head">
          <div className="cp-ai__heading">
            <h2 className="cp-ai__title">{t("aiAgent.title")}</h2>
          </div>
          <div className="cp-ai__actions">
            <button
              type="button"
              className="cp-ai__icon-btn"
              aria-label={t("aiAgent.refresh")}
              title={t("aiAgent.refresh")}
              disabled={messages.length === 0}
              onClick={reset}
            >
              <RefreshOutline color="currentColor" width="20px" height="20px" />
            </button>
            <button
              type="button"
              className="cp-ai__icon-btn"
              aria-label={t("aiAgent.close")}
              title={t("aiAgent.close")}
              onClick={onClose}
            >
              <CloseOutline color="currentColor" width="20px" height="20px" />
            </button>
          </div>
        </header>

        <div ref={logRef} className="cp-ai__log" role="log" aria-live="polite">
          {bubble({ id: 0, role: "agent", text: t("aiAgent.greeting") })}
          {messages.map(bubble)}
        </div>

        <form className="cp-ai__composer" onSubmit={send}>
          <div className="cp-ai__field">
            <textarea
              ref={inputRef}
              className="cp-ai__input"
              rows={1}
              value={draft}
              placeholder={t("aiAgent.placeholder")}
              aria-label={t("aiAgent.placeholder")}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onInputKeyDown}
            />
            <button
              type="submit"
              className="cp-ai__send"
              disabled={!draft.trim() || busy}
              aria-label={t("aiAgent.send")}
              title={t("aiAgent.send")}
            >
              <ArrowUp color="currentColor" width="18px" height="18px" />
            </button>
          </div>
        </form>
      </div>
    </aside>
  );
}
