import {
  KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ContractOutline,
  DownloadOutline,
  ExpandOutline,
  StopCircleOutline,
  TrashOutline,
} from "react-ionicons";
import { parseAnsiToSpans } from "../../lib/ansi";
import type { AccessibleDevice } from "../../lib/devices";
import {
  CONTROLLER_PLATFORM_BY_ID,
  parseControllerConfig,
  parsePiHostInfo,
  patchControllerHost,
  parseTerminalRequest,
  parseTerminalState,
  resolveControllerShellIdentity,
  sendTerminalRequest,
  type TerminalHistoryItem,
  type TerminalRequest,
  type TerminalState,
} from "../../lib/edgeController";
import { supabase } from "../../lib/supabase";
import "./PlcTerminal.css";

type PlcTerminalProps = {
  device: AccessibleDevice;
  canAdmin: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
};

type PendingCmd = {
  id: string;
  seq: number;
  cmd: string;
  cwd: string;
  startedMs: number;
};

function formatPromptCwd(cwd: string, homeDir: string): string {
  if (!cwd) return "~";
  if (homeDir && cwd === homeDir) return "~";
  if (homeDir && cwd.startsWith(`${homeDir}/`)) {
    return `~/${cwd.slice(homeDir.length + 1)}`;
  }
  return cwd;
}

function AnsiOutput({ text, className }: { text: string; className: string }) {
  const spans = useMemo(() => parseAnsiToSpans(text), [text]);
  if (spans.length === 0) return null;
  return (
    <pre className={className}>
      {spans.map((span, idx) => (
        <span
          key={idx}
          style={{
            ...(span.fg ? { color: span.fg } : {}),
            ...(span.bold ? { fontWeight: 700 } : {}),
            ...(span.dim ? { opacity: 0.68 } : {}),
          }}
        >
          {span.text}
        </span>
      ))}
    </pre>
  );
}

export default function PlcTerminal({
  device,
  canAdmin,
  expanded,
  onToggleExpand,
}: PlcTerminalProps) {
  const { t } = useTranslation();
  const [termState, setTermState] = useState<TerminalState | null>(() =>
    parseTerminalState(device.config)
  );
  const [termReq, setTermReq] = useState<TerminalRequest | null>(() =>
    parseTerminalRequest(device.config)
  );
  const [clearedAfterSeq, setClearedAfterSeq] = useState<number>(0);
  const [localNotes, setLocalNotes] = useState<TerminalHistoryItem[]>([]);
  const [pending, setPending] = useState<PendingCmd | null>(null);
  const [input, setInput] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [histCursor, setHistCursor] = useState<number>(-1);
  const [sendError, setSendError] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [editingHost, setEditingHost] = useState(false);
  const [hostDraft, setHostDraft] = useState("");
  const [hostBusy, setHostBusy] = useState(false);
  const [configSnapshot, setConfigSnapshot] = useState<
    Record<string, unknown> | undefined
  >(device.config);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const seqRef = useRef<number>(
    Math.max(
      parseTerminalRequest(device.config)?.seq ?? 0,
      parseTerminalState(device.config)?.last_seq ?? 0
    )
  );

  const activeConfig = configSnapshot ?? device.config;
  const ctrlCfg = useMemo(
    () => parseControllerConfig(activeConfig),
    [activeConfig]
  );
  const platformMeta = CONTROLLER_PLATFORM_BY_ID[ctrlCfg.platform];
  const identity = useMemo(
    () => resolveControllerShellIdentity(activeConfig, termState),
    [activeConfig, termState]
  );
  const piInfo = useMemo(() => parsePiHostInfo(activeConfig), [activeConfig]);

  const applyConfigSnapshot = useCallback((cfg: Record<string, unknown> | undefined) => {
    if (!cfg) return;
    setConfigSnapshot(cfg);
    const nextState = parseTerminalState(cfg);
    const nextReq = parseTerminalRequest(cfg);
    if (nextState) {
      setTermState(nextState);
      seqRef.current = Math.max(seqRef.current, nextState.last_seq);
      setPending((prev) =>
        prev && nextState.last_seq >= prev.seq ? null : prev
      );
    }
    if (nextReq) {
      setTermReq(nextReq);
      seqRef.current = Math.max(seqRef.current, nextReq.seq);
    }
  }, []);

  // Keep seqRef synchronized and subscribe to Realtime + fast fallback polling
  useEffect(() => {
    applyConfigSnapshot(device.config);
  }, [device.config, applyConfigSnapshot]);

  useEffect(() => {
    let cancelled = false;
    const fetchLatest = async () => {
      const { data } = await supabase
        .from("devices")
        .select("config")
        .eq("id", device.id)
        .maybeSingle();
      if (!cancelled && data?.config && typeof data.config === "object" && !Array.isArray(data.config)) {
        applyConfigSnapshot(data.config as Record<string, unknown>);
      }
    };

    void fetchLatest();
    const channel = supabase
      .channel(`plc-terminal-${device.id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "devices",
          filter: `id=eq.${device.id}`,
        },
        (payload) => {
          const nextRow = payload.new as { config?: Record<string, unknown> };
          if (nextRow?.config) {
            applyConfigSnapshot(nextRow.config);
          }
        }
      )
      .subscribe();

    const pollTimer = window.setInterval(() => {
      void fetchLatest();
    }, 1100);

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      void supabase.removeChannel(channel);
    };
  }, [device.id, applyConfigSnapshot]);

  // Lease heartbeat: wake agent into 0.55s interactive mode while terminal is open
  useEffect(() => {
    if (!canAdmin) return;
    let active = true;

    const pushLease = async (leaseMs: number) => {
      const until = new Date(Date.now() + leaseMs).toISOString();
      const nextSeq = seqRef.current + 1;
      seqRef.current = nextSeq;
      try {
        const merged = await sendTerminalRequest(device.id, {
          session_until: until,
          seq: nextSeq,
          cmd_id: `lease-${nextSeq}`,
          cmd: "",
          requested_at: new Date().toISOString(),
        });
        if (active) applyConfigSnapshot(merged);
      } catch {
        // non-fatal background lease
      }
    };

    void pushLease(180_000);
    const renew = window.setInterval(() => {
      void pushLease(180_000);
    }, 60_000);

    return () => {
      active = false;
      window.clearInterval(renew);
      // Release fast-polling lease on close
      const closeSeq = seqRef.current + 1;
      seqRef.current = closeSeq;
      void sendTerminalRequest(device.id, {
        session_until: new Date(Date.now() - 1000).toISOString(),
        seq: closeSeq,
        cmd_id: `close-${closeSeq}`,
        cmd: "",
        requested_at: new Date().toISOString(),
      }).catch(() => undefined);
    };
  }, [device.id, canAdmin, applyConfigSnapshot]);

  const activeRunningId =
    termState?.running_id ?? (pending ? pending.id : null);
  const activeRunningCmd =
    termState?.running_cmd ?? (pending ? pending.cmd : null);

  // Elapsed timer while a command is executing
  useEffect(() => {
    if (!activeRunningId) {
      setElapsedSec(0);
      return;
    }
    const startMs =
      pending?.startedMs ??
      (termState?.running_started_at ? Date.parse(termState.running_started_at) : Date.now());
    const tick = () => {
      setElapsedSec(Math.max(0, (Date.now() - startMs) / 1000));
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [activeRunningId, pending?.startedMs, termState?.running_started_at]);

  const visibleHistory = useMemo(() => {
    const cloud = (termState?.history ?? []).filter(
      (item) => item.seq > clearedAfterSeq
    );
    return [...cloud, ...localNotes];
  }, [termState?.history, clearedAfterSeq, localNotes]);

  // Auto-scroll to bottom when output or running state changes
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [visibleHistory.length, activeRunningId]);

  // Focus input on open
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const connectionState: "online" | "waking" | "offline" = useMemo(() => {
    if (!termState?.heartbeat_at) {
      return termReq ? "waking" : "offline";
    }
    const ageMs = Date.now() - Date.parse(termState.heartbeat_at);
    if (Number.isFinite(ageMs) && ageMs < 25_000) return "online";
    if (Number.isFinite(ageMs) && ageMs < 90_000) return "waking";
    return "offline";
  }, [termState?.heartbeat_at, termReq]);

  const user = identity.user;
  const host = identity.host;
  const rawCwd = termState?.cwd || "/opt/bioversee-pi";
  const shortCwd = formatPromptCwd(rawCwd, termState?.home_dir || "");

  const saveHostLabel = useCallback(async () => {
    if (!canAdmin || hostBusy) return;
    setHostBusy(true);
    setSendError(null);
    try {
      const merged = await patchControllerHost(device.id, hostDraft);
      applyConfigSnapshot(merged);
      setEditingHost(false);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    } finally {
      setHostBusy(false);
    }
  }, [canAdmin, hostBusy, hostDraft, device.id, applyConfigSnapshot]);

  // Local timeout if the agent never acks a command (wrong host / unpaired / old agent)
  useEffect(() => {
    if (!pending || termState?.running_id) return;
    if (elapsedSec < 32) return;
    setPending(null);
    setSendError(
      t("controllerPanel.termTimeoutErr", {
        host,
        device: device.name,
      })
    );
  }, [pending, termState?.running_id, elapsedSec, t, host, device.name]);

  const clearTerminal = useCallback(() => {
    const maxSeq = Math.max(
      termState?.last_seq ?? 0,
      ...(termState?.history.map((h) => h.seq) ?? [0])
    );
    setClearedAfterSeq(maxSeq);
    setLocalNotes([]);
  }, [termState]);

  const runCommand = useCallback(
    async (rawCmd: string) => {
      const trimmed = rawCmd.trim();
      if (!trimmed || !canAdmin) return;
      setSendError(null);

      setCmdHistory((prev) =>
        prev[prev.length - 1] === trimmed ? prev : [...prev.slice(-49), trimmed]
      );
      setHistCursor(-1);

      if (trimmed === "clear" || trimmed === "cls") {
        clearTerminal();
        setInput("");
        return;
      }

      if (trimmed === "help") {
        setLocalNotes((prev) => [
          ...prev,
          {
            id: `local-${Date.now()}`,
            seq: seqRef.current,
            cmd: "help",
            cwd: rawCwd,
            stdout: [
              "Bioversee Remote PLC / Pi Shell — Shortcuts & Tips:",
              "  • Persistent working directory (`cd /etc/systemd/system`, `cd ~`, `cd ..`)",
              "  • ArrowUp / ArrowDown : recall previous commands",
              "  • Ctrl+C              : send SIGINT interrupt to running process",
              "  • Ctrl+L or `clear`   : clear terminal scrollback",
              "  • Quick diagnostic chips above run common systemd, I2C, RevPi & OS checks",
            ].join("\n"),
            stderr: "",
            exit_code: 0,
            duration_ms: 1,
            completed_at: new Date().toISOString(),
          },
        ]);
        setInput("");
        return;
      }

      const nextSeq = Math.max(seqRef.current, termState?.last_seq ?? 0) + 1;
      seqRef.current = nextSeq;
      const cmdId = `cmd-${nextSeq}-${Math.random().toString(36).slice(2, 8)}`;

      setInput("");
      setPending({
        id: cmdId,
        seq: nextSeq,
        cmd: trimmed,
        cwd: rawCwd,
        startedMs: Date.now(),
      });

      try {
        const merged = await sendTerminalRequest(device.id, {
          session_until: new Date(Date.now() + 180_000).toISOString(),
          seq: nextSeq,
          cmd_id: cmdId,
          cmd: trimmed,
          timeout_s: 30,
          interrupt_id: null,
          requested_at: new Date().toISOString(),
        });
        applyConfigSnapshot(merged);
      } catch (err) {
        setPending(null);
        setSendError(err instanceof Error ? err.message : String(err));
      }
    },
    [canAdmin, clearTerminal, device.id, rawCwd, termState?.last_seq, applyConfigSnapshot]
  );

  const interruptRunning = useCallback(async () => {
    if (!canAdmin || !activeRunningId) return;
    setSendError(null);
    try {
      const merged = await sendTerminalRequest(device.id, {
        session_until: new Date(Date.now() + 180_000).toISOString(),
        seq: seqRef.current,
        cmd_id: termReq?.cmd_id || activeRunningId,
        cmd: "",
        interrupt_id: activeRunningId,
        requested_at: new Date().toISOString(),
      });
      applyConfigSnapshot(merged);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    }
  }, [canAdmin, activeRunningId, device.id, termReq?.cmd_id, applyConfigSnapshot]);

  const downloadTranscript = () => {
    const lines: string[] = [
      `# Bioversee Remote Shell Transcript — ${device.name} (${host})`,
      `# Exported: ${new Date().toISOString()}`,
      "",
    ];
    for (const item of visibleHistory) {
      lines.push(`${user}@${host}:${item.cwd || "~"}$ ${item.cmd}`);
      if (item.stdout) lines.push(item.stdout);
      if (item.stderr) lines.push(item.stderr);
      lines.push(`[exit ${item.exit_code} · ${item.duration_ms}ms]`, "");
    }
    const blob = new Blob([lines.join("\n")], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${device.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-terminal.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!activeRunningId) {
        void runCommand(input);
      }
      return;
    }
    if (e.ctrlKey && (e.key === "c" || e.key === "C")) {
      e.preventDefault();
      if (activeRunningId) {
        void interruptRunning();
      } else {
        setInput("");
      }
      return;
    }
    if (e.ctrlKey && (e.key === "l" || e.key === "L")) {
      e.preventDefault();
      clearTerminal();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (cmdHistory.length === 0) return;
      const nextIdx =
        histCursor < 0 ? cmdHistory.length - 1 : Math.max(0, histCursor - 1);
      setHistCursor(nextIdx);
      setInput(cmdHistory[nextIdx] ?? "");
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (histCursor < 0) return;
      if (histCursor >= cmdHistory.length - 1) {
        setHistCursor(-1);
        setInput("");
      } else {
        const nextIdx = histCursor + 1;
        setHistCursor(nextIdx);
        setInput(cmdHistory[nextIdx] ?? "");
      }
    }
  };

  const quickMacros = useMemo(
    () => [
      {
        label: t("controllerPanel.termQuickStatus"),
        cmd: "systemctl status bioversee-agent.service --no-pager -l",
      },
      {
        label: t("controllerPanel.termQuickLogs"),
        cmd: "journalctl -u bioversee-agent.service -n 35 --no-pager",
      },
      {
        label: t("controllerPanel.termQuickSys"),
        cmd: "uname -a && uptime && (vcgencmd measure_temp 2>/dev/null || awk '{printf \"CPU %.1f°C\\n\", $1/1000}' /sys/class/thermal/thermal_zone0/temp 2>/dev/null || true)",
      },
      {
        label: t("controllerPanel.termQuickIo"),
        cmd:
          platformMeta.family === "revpi"
            ? "piTest -d 2>/dev/null || ls -la /dev/piControl* /dev/i2c* /dev/gpiochip* 2>/dev/null"
            : "i2cdetect -y 1 2>/dev/null || ls -la /dev/i2c* /dev/gpiochip* /sys/bus/w1/devices 2>/dev/null",
      },
      {
        label: t("controllerPanel.termQuickNet"),
        cmd: "ip -br -c addr 2>/dev/null || hostname -I",
      },
      {
        label: t("controllerPanel.termQuickDisk"),
        cmd: "free -h && echo '---' && df -h /",
      },
    ],
    [t, platformMeta.family]
  );

  return (
    <div className="plc-term">
      <div className="plc-term__chrome">
        <div className="plc-term__status-group">
          <span
            className={`plc-term__pill${
              connectionState === "online"
                ? " is-online"
                : connectionState === "waking"
                  ? " is-waking"
                  : ""
            }`}
          >
            <span className="plc-term__dot" aria-hidden />
            <span>
              {connectionState === "online"
                ? `${t("controllerPanel.termConnected")} · ${user}@${host}`
                : connectionState === "waking"
                  ? t("controllerPanel.termWaking", { host })
                  : t("controllerPanel.termOffline")}
            </span>
          </span>
          {editingHost && canAdmin ? (
            <form
              className="plc-term__host-edit"
              onSubmit={(e) => {
                e.preventDefault();
                void saveHostLabel();
              }}
            >
              <input
                className="plc-term__host-input"
                value={hostDraft}
                autoFocus
                disabled={hostBusy}
                placeholder={t("controllerPanel.termHostPlaceholder")}
                onChange={(e) => setHostDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEditingHost(false);
                }}
              />
              <button
                type="submit"
                className="plc-term__tool-btn"
                disabled={hostBusy}
              >
                {t("controllerPanel.termHostSave")}
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="plc-term__meta-chip plc-term__meta-chip--btn"
              title={t("controllerPanel.termHostChipTip")}
              disabled={!canAdmin}
              onClick={() => {
                if (!canAdmin) return;
                setHostDraft(
                  termState?.hostname ||
                    piInfo.hostname ||
                    ctrlCfg.host ||
                    identity.lanIp ||
                    ""
                );
                setEditingHost(true);
              }}
            >
              {user}@{host}
              {identity.lanIp && identity.lanIp !== host
                ? ` · ${identity.lanIp}`
                : ""}
            </button>
          )}
          <span className="plc-term__meta-chip">
            {platformMeta.shortLabel}
            {termState?.os_info ? ` · ${termState.os_info}` : ""}
          </span>
          <span className="plc-term__meta-chip" title={rawCwd}>
            cwd: {shortCwd}
          </span>
        </div>

        <div className="plc-term__actions">
          <button
            type="button"
            className="plc-term__tool-btn plc-term__tool-btn--stop"
            disabled={!canAdmin || !activeRunningId}
            onClick={() => void interruptRunning()}
            title="SIGINT (Ctrl+C)"
          >
            <StopCircleOutline color="currentColor" height="13px" width="13px" />
            <span>{t("controllerPanel.termInterrupt")}</span>
          </button>
          <button
            type="button"
            className="plc-term__tool-btn"
            onClick={clearTerminal}
            title="Clear (Ctrl+L)"
          >
            <TrashOutline color="currentColor" height="13px" width="13px" />
            <span>{t("controllerPanel.termClear")}</span>
          </button>
          <button
            type="button"
            className="plc-term__tool-btn"
            disabled={visibleHistory.length === 0}
            onClick={downloadTranscript}
          >
            <DownloadOutline color="currentColor" height="13px" width="13px" />
            <span>{t("controllerPanel.termDownload")}</span>
          </button>
          <button
            type="button"
            className="plc-term__tool-btn"
            onClick={onToggleExpand}
          >
            {expanded ? (
              <ContractOutline color="currentColor" height="13px" width="13px" />
            ) : (
              <ExpandOutline color="currentColor" height="13px" width="13px" />
            )}
            <span>
              {expanded
                ? t("controllerPanel.termCollapse")
                : t("controllerPanel.termExpand")}
            </span>
          </button>
        </div>
      </div>

      {canAdmin ? (
        <div className="plc-term__macros">
          {quickMacros.map((macro) => (
            <button
              key={macro.label}
              type="button"
              className="plc-term__macro-btn"
              disabled={Boolean(activeRunningId)}
              onClick={() => void runCommand(macro.cmd)}
              title={macro.cmd}
            >
              {macro.label}
            </button>
          ))}
        </div>
      ) : null}

      <div
        ref={viewportRef}
        className="plc-term__viewport"
        onClick={() => {
          const sel = window.getSelection();
          if (!sel || sel.isCollapsed) {
            inputRef.current?.focus();
          }
        }}
      >
        <p className="plc-term__welcome">
          {t("controllerPanel.termWelcome", {
            device: device.name,
            platform: platformMeta.label,
          })}
        </p>

        {connectionState === "offline" ? (
          <div className="plc-term__offline-banner">
            {!identity.paired
              ? t("controllerPanel.termUnpairedHint", { device: device.name })
              : !termState?.heartbeat_at && !piInfo.agent_version
                ? t("controllerPanel.termNeedsUpdateHint", {
                    label: host,
                    age: "—",
                  })
                : t("controllerPanel.termOfflineHint", { host })}
          </div>
        ) : null}

        {visibleHistory.map((item) => (
          <div key={`${item.id}-${item.seq}`} className="plc-term__entry">
            <div className="plc-term__cmd-line">
              <span>
                <span className="plc-term__prompt">
                  {user}@{host}
                </span>
                <span>:</span>
                <span className="plc-term__cwd">
                  {formatPromptCwd(item.cwd, termState?.home_dir || "")}
                </span>
                <span className="plc-term__dollar">$</span>
              </span>
              <span className="plc-term__cmd-text">{item.cmd}</span>
              {item.exit_code !== 0 ? (
                <span className="plc-term__exit-err">exit {item.exit_code}</span>
              ) : null}
              <span className="plc-term__meta-tag">{item.duration_ms} ms</span>
            </div>
            {item.stdout ? (
              <AnsiOutput text={item.stdout} className="plc-term__out" />
            ) : null}
            {item.stderr ? (
              <AnsiOutput text={item.stderr} className="plc-term__stderr" />
            ) : null}
          </div>
        ))}

        {activeRunningId && activeRunningCmd ? (
          <div className="plc-term__entry">
            <div className="plc-term__cmd-line">
              <span>
                <span className="plc-term__prompt">
                  {user}@{host}
                </span>
                <span>:</span>
                <span className="plc-term__cwd">{shortCwd}</span>
                <span className="plc-term__dollar">$</span>
              </span>
              <span className="plc-term__cmd-text">{activeRunningCmd}</span>
            </div>
            <div className="plc-term__running">
              <span className="plc-term__spinner" aria-hidden />
              <span>
                {t("controllerPanel.termRunning")} ({elapsedSec.toFixed(1)}s)
              </span>
            </div>
          </div>
        ) : null}
      </div>

      {sendError ? <div className="plc-term__error-strip">{sendError}</div> : null}

      <div className="plc-term__input-bar">
        <span className="plc-term__input-prompt">
          <span className="plc-term__prompt">
            {user}@{host}
          </span>
          <span>:</span>
          <span className="plc-term__cwd">{shortCwd}</span>
          <span className="plc-term__dollar">$</span>
        </span>
        <input
          ref={inputRef}
          type="text"
          className="plc-term__input"
          value={input}
          disabled={!canAdmin || Boolean(activeRunningId)}
          placeholder={
            !canAdmin
              ? t("controllerPanel.termReadOnly")
              : activeRunningId
                ? t("controllerPanel.termRunning")
                : t("controllerPanel.termPlaceholder")
          }
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
    </div>
  );
}
