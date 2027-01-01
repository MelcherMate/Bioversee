import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp, CheckmarkOutline, CloseOutline, CopyOutline, RefreshOutline } from "react-ionicons";
import {
  AgentRequestError,
  approveChange,
  streamAgentReply,
  type AgentProposal,
  type AgentTurn,
  type ApproveResult,
} from "../../../lib/aiAgent";
import { PLANT_ALARM_RULES_CHANGED_EVENT, sendQueuedAlarms } from "../../../lib/alarms";
import { readTransferLevel, runShellCommand, runTransfer } from "../../../lib/aiAgentActions";
import { runPlantBuild, type BuildProgress } from "../../../lib/aiAgentBuild";
import { runArrangeCanvas } from "../../../lib/aiAgentArrange";
import { runDeleteDevices, runUpdateDeviceSettings } from "../../../lib/aiAgentManage";
import {
  dispatchOpiNavigation,
  isModalDestination,
  type AgentUiNavigation,
} from "../../../lib/opiNavigation";
import AiAgentIcon from "./AiAgentIcon";
import "./AiAgentPanel.css";

export const AI_AGENT_PANEL_ID = "cp-ai";
export const AI_AGENT_TOGGLE_ID = "cp-ai-toggle";

type ProposalState = "pending" | "allowed" | "denied" | "failed" | "skipped";

type Message = {
  id: number;
  role: "user" | "agent" | "error";
  text: string;
  /** The answer is still coming in. */
  pending?: boolean;
  /** What the agent is doing while the answer has not started. */
  status?: "read" | "write" | "navigate" | "build" | null;
  /** Buttons or multi-select checkboxes the agent offers (unit tags, fixes, sensors). */
  options?: string[];
  /** When true, options render as checkboxes with a Send button instead of single-click pills. */
  optionsMulti?: boolean;
  /** A change the agent proposes, waiting for Allow or Deny. */
  proposal?: { data: AgentProposal; state: ProposalState };
  /** UI navigation(s) Opi performed during this turn, replayable from the chat. */
  navigations?: AgentUiNavigation[];
  /** UI-generated status/completion text (excluded from LLM history so Opi doesn't imitate it). */
  fromUi?: boolean;
  /** Live progress and breakdown card while/after running build_plant. */
  buildProgress?: BuildProgress;
};

/** Five lines (14px text, 1.45 line height) plus the input's 7px padding above and below. */
const INPUT_MAX_PX = 116;

type AiAgentPanelProps = {
  open: boolean;
  onClose: () => void;
  /** The plant on screen, so "the bioreactor" means the one in it. */
  plantId: string | null;
  view: "dashboard" | "plant_view";
  /** Shows the plant view, where a fill or drain can be watched. */
  onShowPlantView: () => void;
};

/**
 * AI agent beside the main panel: the conversation, with the input at the
 * bottom. The chat lives in this panel only; nothing is saved yet. The agent
 * itself runs in the `ai-agent` edge function (see lib/aiAgent.ts). It never
 * changes anything on its own: a proposed change waits for Allow or Deny, as two
 * buttons under the agent's message.
 */
export default function AiAgentPanel({ open, onClose, plantId, view, onShowPlantView }: AiAgentPanelProps) {
  const { t, i18n } = useTranslation();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [approving, setApproving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedOpts, setSelectedOpts] = useState<string[]>([]);
  const nextId = useRef(1);
  const copiedRef = useRef<number | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const watchRef = useRef<number | null>(null);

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
  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (watchRef.current !== null) window.clearTimeout(watchRef.current);
      if (copiedRef.current !== null) window.clearTimeout(copiedRef.current);
    },
    []
  );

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

  const last = messages[messages.length - 1];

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

  const settingLabel = (name: string) => t(`aiAgent.settings.${name}`, { defaultValue: name });
  /** A refusal of Allow, in kind words: what is wrong and what can be done. */
  const failText = (result: ApproveResult, proposal: AgentProposal) => {
    const { code, params } = result as { code?: string; params?: Record<string, unknown> };
    return t(`aiAgent.fail.${code ?? "unknown"}`, {
      defaultValue: t("aiAgent.changeFailed"),
      unit: proposal.unit,
      setting: settingLabel(String(params?.name ?? proposal.name)),
      kind: t(`aiAgent.rules.${String(params?.kind ?? "")}`, { defaultValue: String(params?.kind ?? "") }),
      ...params,
    });
  };

  /** Title of the card's second column: the setting, or what kind of action it is. */
  const actionLabel = (proposal: AgentProposal) => {
    if (!proposal.params) return settingLabel(proposal.name);
    const kind = t(`aiAgent.action.${proposal.tool}`);
    return proposal.tool === "set_alarm_limit"
      ? `${kind}: ${t(`aiAgent.rules.${proposal.name}`, { defaultValue: proposal.name })}`
      : kind;
  };
  const valueLabel = (value: boolean | number | string | null | undefined, uom?: string) => {
    if (value === undefined) return "–";
    if (typeof value === "string") return value || "–";
    if (typeof value === "boolean") return t(value ? "aiAgent.on" : "aiAgent.off");
    if (value === null) return "–";
    return uom ? `${value} ${uom}` : String(value);
  };

  const performNavigation = (action: AgentUiNavigation) => {
    // On narrow screens Opi lies over the dashboard; close the drawer when spotlighting
    // an inline surface behind it so the user sees the highlighted area right away.
    if (
      typeof window !== "undefined" &&
      window.innerWidth <= 1060 &&
      !isModalDestination(action.destination)
    ) {
      onClose();
    }
    dispatchOpiNavigation(action);
  };
  const sendText = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy || approving) return;

    const history: AgentTurn[] = [
      ...messages
        .filter((m) => (m.role === "user" || m.role === "agent") && m.text && !m.pending && !m.fromUi)
        .map((m): AgentTurn => ({ role: m.role === "user" ? "user" : "assistant", content: m.text })),
      { role: "user", content: text },
    ];
    const replyId = nextId.current + 1;
    setMessages((list) => [
      // A change nobody answered is dropped when the user says something else.
      ...list.map((m) =>
        m.proposal?.state === "pending" ? { ...m, proposal: { ...m.proposal, state: "skipped" as const } } : m
      ),
      { id: nextId.current, role: "user", text },
      { id: replyId, role: "agent", text: "", pending: true, status: null },
    ]);
    nextId.current += 2;
    setDraft("");
    setSelectedOpts([]);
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
        { plantId, view },
        {
          onDelta: (delta) => {
            received = true;
            patch((m) => ({ ...m, text: m.text + delta }));
          },
          onTool: (kind) => patch((m) => ({ ...m, status: kind })),
          onOptions: (options, multi) => {
            received = true;
            setSelectedOpts([]);
            patch((m) => ({ ...m, options, optionsMulti: Boolean(multi), status: null }));
          },
          onConfirm: (data) => {
            received = true;
            patch((m) => ({ ...m, proposal: { data, state: "pending" }, status: null }));
          },
          onNavigate: (action) => {
            received = true;
            patch((m) => ({
              ...m,
              navigations: [...(m.navigations ?? []), action],
              status: null,
            }));
            performNavigation(action);
          },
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
        const kept =
          reply?.text || reply?.options || reply?.proposal || reply?.navigations?.length
            ? list.map((m) => (m.id === replyId ? { ...m, pending: false, status: null } : m))
            : list.filter((m) => m.id !== replyId);
        return [...kept, { id: nextId.current++, role: "error", text: message }];
      });
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
      setBusy(false);
    }
  };

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    void sendText(draft);
  };

  const say = (role: "agent" | "error", text: string, fromUi = false) =>
    setMessages((list) => [...list, { id: nextId.current++, role, text, ...(fromUi ? { fromUi: true } : {}) }]);

  /** Allow or Deny under the input box. Allow writes the change, checked again by the server. */
  const decide = async (allow: boolean) => {
    if (!last?.proposal || last.proposal.state !== "pending" || approving) return;
    const id = last.id;
    const proposal = last.proposal.data;
    const setState = (state: ProposalState) =>
      setMessages((list) =>
        list.map((m) => (m.id === id && m.proposal ? { ...m, proposal: { ...m.proposal, state } } : m))
      );
    if (!allow) {
      setState("denied");
      say("agent", t("aiAgent.denied"));
      return;
    }
    setApproving(true);
    try {
      const result = await approveChange(proposal);
      if (!result.ok) {
        setState("failed");
        say("error", failText(result, proposal));
      } else if (result.tool === "fill_tank" || result.tool === "drain_tank") {
        // The server only checked and logged it. The reactor on screen runs the procedure.
        const kind = result.tool === "fill_tank" ? "fill" : "drain";
        const status = runTransfer(proposal.device_id, kind, result.liters ?? 0);
        const started = status === "started" || status === "needs_fix";
        setState(started ? "allowed" : "failed");
        if (status === "started" && view !== "plant_view") onShowPlantView();
        if (status === "started") {
          // The app said "started". If the water has not moved a few seconds later, say so honestly.
          const before = readTransferLevel(proposal.device_id);
          if (watchRef.current !== null) window.clearTimeout(watchRef.current);
          watchRef.current = window.setTimeout(() => {
            watchRef.current = null;
            const after = readTransferLevel(proposal.device_id);
            if (before !== null && after !== null && Math.abs(after - before) < 0.3) {
              say("error", t("aiAgent.transfer.noMovement", { unit: result.unit }));
            }
          }, 8000);
        }
        const key = status === "started" ? `${kind}Started` : status;
        const neutral = started || status === "full" || status === "empty";
        say(neutral ? "agent" : "error", t(`aiAgent.transfer.${key}`, { unit: result.unit, liters: result.liters }));
      } else if (result.tool === "build_plant" && result.plan) {
        // The server checked the whole build. The browser creates it with live step-by-step progress.
        setState("allowed");
        const progressMsgId = nextId.current++;
        setMessages((list) => [
          ...list,
          {
            id: progressMsgId,
            role: "agent",
            text: "",
            fromUi: true,
            buildProgress: {
              phase: "layout",
              completed: 0,
              total: Math.max(1, result.plan!.units.length + result.plan!.pipes.length + (result.plan!.plant_id ? 0 : 1)),
              current: t("aiAgent.build.stepLayout"),
              rotatedCount: 0,
              flippedCount: 0,
              unitsDone: 0,
              unitsTotal: result.plan!.units.length,
              pipesDone: 0,
              pipesTotal: result.plan!.pipes.length,
              steps: [],
            },
          },
        ]);
        const built = await runPlantBuild(result.plan, t, (progress) => {
          setMessages((list) =>
            list.map((m) => (m.id === progressMsgId ? { ...m, buildProgress: progress } : m))
          );
        });
        if (built.error || !built.plantId) {
          say("error", t("aiAgent.build.failed"));
        } else {
          const missing = [...built.failedUnits, ...built.failedPipes];
          setMessages((list) =>
            list.map((m) =>
              m.id === progressMsgId
                ? {
                    ...m,
                    text: missing.length
                      ? t("aiAgent.build.partly", {
                          units: built.created,
                          pipes: built.pipes,
                          missing: missing.slice(0, 6).join(", "),
                        })
                      : t("aiAgent.build.done", { units: built.created, pipes: built.pipes }),
                  }
                : m
            )
          );
          const plantId = built.plantId;
          // Give the plant list a moment to pick up a new plant, then show it.
          window.setTimeout(() => dispatchOpiNavigation({ destination: "plant_view", plant_id: plantId }), 700);
        }
      } else if (result.tool === "arrange_canvas" && result.arrange_plan) {
        // The server checked who may move what; the browser writes the new positions.
        setState("allowed");
        const plan = result.arrange_plan;
        say("agent", t("aiAgent.arrange.running"), true);
        try {
          const done = await runArrangeCanvas(plan);
          say(
            done.failed.length ? "error" : "agent",
            done.failed.length
              ? t("aiAgent.arrange.partly", { count: done.moved, missing: done.failed.slice(0, 6).join(", ") })
              : done.overlaps
                ? t("aiAgent.arrange.overlapsLeft", { count: done.moved, overlaps: done.overlaps })
                : t("aiAgent.arrange.done", { count: done.moved }),
            true
          );
          window.setTimeout(() => dispatchOpiNavigation({ destination: "plant_view", plant_id: plan.plant_id }), 300);
        } catch {
          say("error", t("aiAgent.arrange.failed"), true);
        }
      } else if (result.tool === "delete_devices" && result.delete_plan) {
        setState("allowed");
        const dp = result.delete_plan;
        const progressMsgId = nextId.current++;
        setMessages((list) => [
          ...list,
          {
            id: progressMsgId,
            role: "agent",
            text: "",
            fromUi: true,
            buildProgress: {
              kind: "delete",
              phase: "units",
              completed: 0,
              total: Math.max(1, dp.devices.length + dp.pipe_count),
              current: t("aiAgent.manage.deleteStart", { count: dp.devices.length }),
              rotatedCount: 0,
              flippedCount: 0,
              unitsDone: 0,
              unitsTotal: dp.devices.length,
              pipesDone: 0,
              pipesTotal: dp.pipe_count,
              steps: [],
            },
          },
        ]);
        const outcome = await runDeleteDevices(dp, t, (progress) => {
          setMessages((list) =>
            list.map((m) => (m.id === progressMsgId ? { ...m, buildProgress: progress } : m))
          );
        });
        setMessages((list) =>
          list.map((m) =>
            m.id === progressMsgId
              ? {
                  ...m,
                  text: outcome.failed.length
                    ? t("aiAgent.manage.deletePartly", { count: outcome.ok, missing: outcome.failed.join(", ") })
                    : t("aiAgent.manage.deleteDone", { count: outcome.ok }),
                }
              : m
          )
        );
      } else if (result.tool === "update_device_settings" && result.update_plan) {
        setState("allowed");
        const up = result.update_plan;
        const progressMsgId = nextId.current++;
        setMessages((list) => [
          ...list,
          {
            id: progressMsgId,
            role: "agent",
            text: "",
            fromUi: true,
            buildProgress: {
              kind: "update",
              phase: "units",
              completed: 0,
              total: Math.max(1, up.devices.length),
              current: t("aiAgent.manage.updateStart", { count: up.devices.length }),
              rotatedCount: 0,
              flippedCount: 0,
              unitsDone: 0,
              unitsTotal: up.devices.length,
              pipesDone: 0,
              pipesTotal: 0,
              steps: [],
            },
          },
        ]);
        const outcome = await runUpdateDeviceSettings(up, t, (progress) => {
          setMessages((list) =>
            list.map((m) => (m.id === progressMsgId ? { ...m, buildProgress: progress } : m))
          );
        });
        setMessages((list) =>
          list.map((m) =>
            m.id === progressMsgId
              ? {
                  ...m,
                  text: outcome.failed.length
                    ? t("aiAgent.manage.updatePartly", { count: outcome.ok, missing: outcome.failed.join(", ") })
                    : t("aiAgent.manage.updateDone", { count: outcome.ok }),
                }
              : m
          )
        );
      } else if (result.tool === "run_shell_command") {
        // The server checked and logged it. The browser sends it to the controller like the Remote Shell tab.
        setState("allowed");
        const command = result.command ?? "";
        say("agent", t("aiAgent.shell.running", { unit: result.unit }));
        const outcome = await runShellCommand(proposal.device_id, command);
        if (!outcome.ok) {
          say("error", t((outcome as { reason: string }).reason === "timeout" ? "aiAgent.shell.timeout" : "aiAgent.shell.send", { unit: result.unit }));
        } else {
          const body = outcome.output || t("aiAgent.shell.empty");
          const exit = outcome.exitCode !== 0 ? `\n${t("aiAgent.shell.exit", { code: outcome.exitCode })}` : "";
          say("agent", `$ ${command}\n${body}${exit}`);
        }
      } else if (proposal.params) {
        // Plant actions (limits, alarms, webhooks, PLC): the server did the work.
        setState("allowed");
        if (result.tool === "set_alarm_limit" || result.tool === "reset_alarm_limits") {
          window.dispatchEvent(
            new CustomEvent(PLANT_ALARM_RULES_CHANGED_EVENT, { detail: { plantId: proposal.plant_id } })
          );
        }
        if (result.tool === "ack_alarms" || result.tool === "test_webhook") void sendQueuedAlarms().catch(() => {});
        say(
          "agent",
          t(`aiAgent.doneTool.${result.tool}`, {
            unit: result.unit,
            count: result.count ?? 1,
            kind: t(`aiAgent.rules.${result.name}`, { defaultValue: result.name }),
          })
        );
      } else {
        setState("allowed");
        say(
          "agent",
          t("aiAgent.done", {
            unit: result.unit,
            setting: settingLabel(result.name),
            value: valueLabel(result.to, result.uom),
          })
        );
      }
    } catch (err) {
      setState("failed");
      say("error", errorText(err));
    } finally {
      setApproving(false);
    }
  };

  // A fresh conversation: stops an answer that is still coming in and clears the chat.
  const reset = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (watchRef.current !== null) window.clearTimeout(watchRef.current);
    watchRef.current = null;
    setMessages([]);
    setBusy(false);
    setApproving(false);
    inputRef.current?.focus({ preventScroll: true });
  };

  // Enter sends, Shift+Enter starts a new line.
  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendText(draft);
    }
  };

  const bubble = (message: Message, isLast: boolean) => {
    const waiting =
      message.pending &&
      !message.text &&
      !message.options &&
      !message.proposal &&
      !message.navigations?.length;
    const statusText = t(
      message.status === "navigate"
        ? "aiAgent.statusNavigate"
        : message.status === "write"
          ? "aiAgent.statusWrite"
          : message.status === "build"
            ? "aiAgent.statusBuild"
            : message.status === "read"
              ? "aiAgent.statusRead"
              : "aiAgent.statusThinking"
    );
    // Text is already there but Opi is not finished (more tools, a card still coming).
    const stillWorking = message.pending && !waiting;
    const asUser = message.role === "user";
    const proposal = message.proposal;
    const showOptions = Boolean(message.options?.length) && isLast && !busy && !approving;
    // Safety net: if Opi wrote a plain-text bullet list instead of calling offer_options,
    // turn those trailing bullets into interactive multi-select checkboxes with a Send button.
    const bulletMatches =
      !showOptions &&
      !message.proposal &&
      !message.pending &&
      message.role === "agent" &&
      isLast &&
      !busy &&
      !approving
        ? message.text
            .split("\n")
            .map((l) => l.trim())
            .filter((l) => /^[-•*]\s+\S/.test(l))
            .map((l) => l.replace(/^[-•*]\s+/, "").trim())
        : [];
    const fallbackMulti = bulletMatches.length >= 2;
    const activeOptions = showOptions ? message.options! : fallbackMulti ? bulletMatches : [];
    const isMulti = showOptions ? Boolean(message.optionsMulti) : fallbackMulti;
    const displayText =
      fallbackMulti && message.text
        ? message.text
            .split("\n")
            .filter((l) => !/^[-•*]\s+\S/.test(l.trim()))
            .join("\n")
            .trim()
        : message.text;
    const body = waiting ? (
      <span className="cp-ai__working">
        <span className="cp-ai__dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        {statusText}
      </span>
    ) : (
      displayText
    );
    const showDecide = proposal?.state === "pending" && isLast && !busy;
    return (
      <div key={message.id} className="cp-ai__block">
        {body ? (
          <div className={`cp-ai__row cp-ai__row--${asUser ? "user" : "agent"}`}>
            {asUser ? null : (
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
        ) : null}
        {stillWorking ? (
          <div className="cp-ai__working cp-ai__working--below" role="status">
            <span className="cp-ai__dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {statusText}
          </div>
        ) : null}
        {proposal ? (
          <div className={`cp-ai__proposal is-${proposal.state}`}>
            <div className="cp-ai__proposal-main">
              <span className="cp-ai__proposal-unit">{proposal.data.unit}</span>
              <span className="cp-ai__proposal-setting">{actionLabel(proposal.data)}</span>
            </div>
            {proposal.data.params ? (
              proposal.data.lines?.map((line, index) => (
                <div key={index} className="cp-ai__proposal-change">
                  <span>{t(`aiAgent.lines.${line.key}`)}</span>
                  {line.text !== undefined ? (
                    <strong>{line.text}</strong>
                  ) : (
                    <>
                      <span>{valueLabel(line.from, line.uom)}</span>
                      <span aria-hidden="true">→</span>
                      <strong>{valueLabel(line.to, line.uom)}</strong>
                    </>
                  )}
                </div>
              ))
            ) : (
              <div className="cp-ai__proposal-change">
                <span>{valueLabel(proposal.data.from, proposal.data.uom)}</span>
                <span aria-hidden="true">→</span>
                <strong>{valueLabel(proposal.data.to, proposal.data.uom)}</strong>
              </div>
            )}
            {showDecide ? (
              <div className="cp-ai__decide" role="group" aria-label={t("aiAgent.decideLabel")}>
                <button type="button" className="cp-ai__decide-btn" disabled={approving} onClick={() => void decide(false)}>
                  {t("aiAgent.deny")}
                </button>
                <button
                  type="button"
                  className="cp-ai__decide-btn cp-ai__decide-btn--allow"
                  disabled={approving}
                  onClick={() => void decide(true)}
                >
                  {t("aiAgent.allow")}
                </button>
              </div>
            ) : (
              <div className="cp-ai__proposal-state">{t(`aiAgent.proposal.${proposal.state}`)}</div>
            )}
          </div>
        ) : null}
        {message.buildProgress ? (() => {
          const bp = message.buildProgress;
          const pct = Math.min(100, Math.round((bp.completed / Math.max(1, bp.total)) * 100));
          const hasErrors = bp.steps.some((s) => s.status === "error");
          const isDone = bp.phase === "done";
          const isErr = bp.phase === "error" || (isDone && hasErrors);
          const stateClass = bp.phase === "error" ? "is-error" : isDone ? (hasErrors ? "is-warn" : "is-done") : "is-running";
          return (
            <div className={`cp-ai__build-card ${stateClass}`} role="status">
              <div className="cp-ai__build-head">
                <span className="cp-ai__build-title">
                  {bp.kind === "delete"
                    ? bp.phase === "done"
                      ? hasErrors
                        ? t("aiAgent.manage.cardDeletePartly")
                        : t("aiAgent.manage.cardDeleteDone")
                      : bp.phase === "error"
                        ? t("aiAgent.manage.cardDeleteFailed")
                        : t("aiAgent.manage.cardDeleteRunning")
                    : bp.kind === "update"
                      ? bp.phase === "done"
                        ? hasErrors
                          ? t("aiAgent.manage.cardUpdatePartly")
                          : t("aiAgent.manage.cardUpdateDone")
                        : bp.phase === "error"
                          ? t("aiAgent.manage.cardUpdateFailed")
                          : t("aiAgent.manage.cardUpdateRunning")
                      : bp.phase === "done"
                        ? hasErrors
                          ? t("aiAgent.build.cardPartly")
                          : t("aiAgent.build.cardDone")
                        : bp.phase === "error"
                          ? t("aiAgent.build.cardFailed")
                          : t("aiAgent.build.cardRunning")}
                </span>
                <span className="cp-ai__build-pct">
                  {bp.completed}/{bp.total} · {pct}%
                </span>
              </div>
              <div className="cp-ai__build-track" aria-hidden="true">
                <div className="cp-ai__build-fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="cp-ai__build-current">
                {isErr && bp.phase === "error" ? t("aiAgent.build.failed") : bp.current}
              </div>
              <div className="cp-ai__build-chips">
                <span className="cp-ai__build-chip">
                  {t("aiAgent.build.chipUnits", { done: bp.unitsDone, total: bp.unitsTotal })}
                </span>
                <span className="cp-ai__build-chip">
                  {t("aiAgent.build.chipPipes", { done: bp.pipesDone, total: bp.pipesTotal })}
                </span>
                {bp.flippedCount > 0 ? (
                  <span className="cp-ai__build-chip">
                    {t("aiAgent.build.chipFlipped", { count: bp.flippedCount })}
                  </span>
                ) : null}
                {bp.rotatedCount > 0 ? (
                  <span className="cp-ai__build-chip">
                    {t("aiAgent.build.chipRotated", { count: bp.rotatedCount })}
                  </span>
                ) : null}
              </div>
              {bp.steps.length > 0 ? (
                <details className="cp-ai__build-log" open={bp.phase !== "done"}>
                  <summary className="cp-ai__build-log-summary">
                    {t("aiAgent.build.detailsToggle", { count: bp.steps.length })}
                  </summary>
                  <ul className="cp-ai__build-steps">
                    {bp.steps.map((s) => (
                      <li key={s.id} className={`cp-ai__build-step is-${s.status}`}>
                        <span className="cp-ai__build-step-mark" aria-hidden="true">
                          {s.status === "ok" ? "✓" : "!"}
                        </span>
                        <span className="cp-ai__build-step-label">{s.label}</span>
                        {s.detail ? <span className="cp-ai__build-step-detail">{s.detail}</span> : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          );
        })() : null}
        {message.navigations?.length ? (
          <div className="cp-ai__nav-chips">
            {message.navigations.map((nav, index) => (
              <button
                key={`${nav.destination}-${index}`}
                type="button"
                className="cp-ai__nav-chip"
                onClick={() => performNavigation(nav)}
              >
                <span className="cp-ai__nav-chip-arrow" aria-hidden="true">
                  ↗
                </span>
                <span>
                  {nav.label || t("aiAgent.showHighlight")}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {activeOptions.length ? (
          isMulti ? (
            <div className="cp-ai__checklist" role="group" aria-label={t("aiAgent.chooseLabel")}>
              {activeOptions.map((option) => {
                const checked = selectedOpts.includes(option);
                return (
                  <label key={option} className={`cp-ai__check-item${checked ? " is-checked" : ""}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedOpts((prev) =>
                          prev.includes(option) ? prev.filter((x) => x !== option) : [...prev, option]
                        )
                      }
                    />
                    <span className="cp-ai__check-box" aria-hidden="true">
                      {checked ? "✓" : ""}
                    </span>
                    <span className="cp-ai__check-label">{option}</span>
                  </label>
                );
              })}
              <button
                type="button"
                className="cp-ai__check-send"
                disabled={selectedOpts.length === 0}
                onClick={() => void sendText(selectedOpts.join("; "))}
              >
                {selectedOpts.length > 0
                  ? t("aiAgent.sendSelected", { count: selectedOpts.length })
                  : t("aiAgent.send")}
              </button>
            </div>
          ) : (
            <div className="cp-ai__options" role="group" aria-label={t("aiAgent.chooseLabel")}>
              {activeOptions.map((option) => (
                <button key={option} type="button" className="cp-ai__option" onClick={() => void sendText(option)}>
                  {option}
                </button>
              ))}
            </div>
          )
        ) : null}
      </div>
    );
  };

  const formatTranscript = () => {
    const out: string[] = [];
    for (const m of messages) {
      const who = m.role === "user" ? "User" : m.role === "error" ? "Error" : "Opi";
      if (m.text.trim()) out.push(`**${who}:** ${m.text.trim()}`);
      if (m.proposal) {
        const p = m.proposal.data;
        const lines: string[] = [`[Proposal: ${p.unit} — ${actionLabel(p)} (${m.proposal.state})]`];
        if (p.params && p.lines?.length) {
          for (const line of p.lines) {
            const label = t(`aiAgent.lines.${line.key}`);
            if (line.text !== undefined) lines.push(`  - ${label}: ${line.text}`);
            else lines.push(`  - ${label}: ${valueLabel(line.from, line.uom)} -> ${valueLabel(line.to, line.uom)}`);
          }
        } else {
          lines.push(`  - ${valueLabel(p.from, p.uom)} -> ${valueLabel(p.to, p.uom)}`);
        }
        out.push(lines.join("\n"));
      }
      if (m.buildProgress) {
        const bp = m.buildProgress;
        const lines: string[] = [
          `[Build ${bp.phase}: ${bp.completed}/${bp.total} · units ${bp.unitsDone}/${bp.unitsTotal} · pipes ${bp.pipesDone}/${bp.pipesTotal} · flipped ${bp.flippedCount} · rotated ${bp.rotatedCount}]`,
        ];
        for (const s of bp.steps) {
          lines.push(`  - ${s.status === "ok" ? "OK" : "ERR"} ${s.label}${s.detail ? ` (${s.detail})` : ""}`);
        }
        out.push(lines.join("\n"));
      }
      if (m.options?.length) {
        out.push(`[Options: ${m.options.join(" | ")}]`);
      }
      if (m.navigations?.length) {
        out.push(`[Navigated: ${m.navigations.map((n) => n.label || n.destination).join(", ")}]`);
      }
    }
    return out.join("\n\n");
  };

  const copyChat = async () => {
    const text = formatTranscript();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
    if (copiedRef.current !== null) window.clearTimeout(copiedRef.current);
    copiedRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const copyLabel = t(copied ? "aiAgent.copiedChat" : "aiAgent.copyChat");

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
              aria-label={copyLabel}
              title={copyLabel}
              disabled={messages.length === 0}
              onClick={() => void copyChat()}
            >
              {copied ? (
                <CheckmarkOutline color="var(--bv-success)" width="19px" height="19px" />
              ) : (
                <CopyOutline color="currentColor" width="19px" height="19px" />
              )}
            </button>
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
          {messages.map((m, i) => bubble(m, i === messages.length - 1))}
          {approving && !messages.some((m) => m.buildProgress && m.buildProgress.phase !== "done" && m.buildProgress.phase !== "error") ? (
            <div className="cp-ai__working cp-ai__working--below" role="status">
              <span className="cp-ai__dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              {t("aiAgent.statusWrite")}
            </div>
          ) : null}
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
              disabled={!draft.trim() || busy || approving}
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
