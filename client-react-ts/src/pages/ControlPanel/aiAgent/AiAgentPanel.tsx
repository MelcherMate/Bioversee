import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp, CloseOutline } from "react-ionicons";
import avatar from "./avatar.webp";
import "./AiAgentPanel.css";

export const AI_AGENT_PANEL_ID = "cp-ai";
export const AI_AGENT_TOGGLE_ID = "cp-ai-toggle";

type Message = {
  id: number;
  role: "user" | "agent";
  text: string;
};

/** Tallest the input grows before it scrolls. */
const INPUT_MAX_PX = 140;

type AiAgentPanelProps = {
  open: boolean;
  onClose: () => void;
};

/**
 * AI agent beside the main panel: the conversation, with the input at the
 * bottom. Only the look for now: sent messages stay in this panel until the
 * agent is connected.
 */
export default function AiAgentPanel({ open, onClose }: AiAgentPanelProps) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const nextId = useRef(1);
  const panelRef = useRef<HTMLElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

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

  // The input grows with its text, up to INPUT_MAX_PX.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, INPUT_MAX_PX)}px`;
  }, [draft]);

  // Keep the newest message in view.
  useEffect(() => {
    const log = logRef.current;
    if (log && messages.length) log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
  }, [messages.length]);

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setMessages((list) => [...list, { id: nextId.current++, role: "user", text }]);
    setDraft("");
  };

  // Enter sends, Shift+Enter starts a new line.
  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  const bubble = (role: Message["role"], text: string, key?: number) => (
    <div key={key} className={`cp-ai__row cp-ai__row--${role}`}>
      {role === "agent" ? (
        <img className="cp-ai__avatar" src={avatar} alt="" width={28} height={28} draggable={false} />
      ) : null}
      <div className={`cp-ai__msg cp-ai__msg--${role}`}>{text}</div>
    </div>
  );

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
            <img
              className="cp-ai__avatar cp-ai__avatar--head"
              src={avatar}
              alt=""
              width={32}
              height={32}
              draggable={false}
            />
            <h2 className="cp-ai__title">{t("aiAgent.title")}</h2>
          </div>
          <button
            type="button"
            className="cp-ai__close"
            aria-label={t("aiAgent.close")}
            title={t("aiAgent.close")}
            onClick={onClose}
          >
            <CloseOutline color="currentColor" width="20px" height="20px" />
          </button>
        </header>

        <div ref={logRef} className="cp-ai__log" role="log" aria-live="polite">
          {bubble("agent", t("aiAgent.greeting"))}
          {messages.map((message) => bubble(message.role, message.text, message.id))}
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
              disabled={!draft.trim()}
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
