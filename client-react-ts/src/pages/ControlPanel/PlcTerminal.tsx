import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ContractOutline,
  CopyOutline,
  DownloadOutline,
  ExpandOutline,
  KeyOutline,
  RefreshOutline,
  StopCircleOutline,
  TrashOutline,
} from "react-ionicons";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { AccessibleDevice } from "../../lib/devices";
import {
  CONTROLLER_PLATFORM_BY_ID,
  parseControllerConfig,
  parsePiHostInfo,
  parseTerminalRequest,
  parseTerminalState,
  patchControllerHost,
  resolveControllerShellIdentity,
  sendTerminalRequest,
  type TerminalState,
} from "../../lib/edgeController";
import {
  mintHeadlessPairingKey,
  nudgePlcDbWake,
  sendPtyInput,
  sendPtyOpen,
  sendPtyResize,
  sendPtySignal,
  subscribePlcPty,
  usePlcLive,
  type PtyReadyEvent,
} from "../../lib/plcLive";
import { supabase } from "../../lib/supabase";
import "./PlcTerminal.css";

type PlcTerminalProps = {
  device: AccessibleDevice;
  canAdmin: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
};

type ShellMode = "connecting" | "pty" | "fallback";

function formatPromptCwd(cwd: string, homeDir: string): string {
  if (!cwd) return "~";
  if (homeDir && cwd === homeDir) return "~";
  if (homeDir && cwd.startsWith(`${homeDir}/`)) {
    return `~/${cwd.slice(homeDir.length + 1)}`;
  }
  return cwd;
}

function publicSetupUrl(): string {
  const origin = window.location.origin;
  if (
    origin.includes("localhost") ||
    origin.includes("127.0.0.1") ||
    origin.includes("vercel.app")
  ) {
    return "https://www.bioversee.com/downloads/bioversee-pi-setup.sh";
  }
  return `${origin}/downloads/bioversee-pi-setup.sh`;
}

export default function PlcTerminal({
  device,
  canAdmin,
  expanded,
  onToggleExpand,
}: PlcTerminalProps) {
  const { t } = useTranslation();
  const liveSnap = usePlcLive(device.id);

  const [termState, setTermState] = useState<TerminalState | null>(() =>
    parseTerminalState(device.config),
  );
  const [configSnapshot, setConfigSnapshot] = useState<
    Record<string, unknown> | undefined
  >(device.config);
  const [shellMode, setShellMode] = useState<ShellMode>("connecting");
  const [ptyMeta, setPtyMeta] = useState<PtyReadyEvent | null>(null);
  const [ptyDims, setPtyDims] = useState<{ cols: number; rows: number }>({
    cols: 100,
    rows: 28,
  });
  const [sendError, setSendError] = useState<string | null>(null);
  const [editingHost, setEditingHost] = useState(false);
  const [hostDraft, setHostDraft] = useState("");
  const [hostBusy, setHostBusy] = useState(false);

  // Headless PLC / SSH pairing drawer state
  const [pairOpen, setPairOpen] = useState(false);
  const [pairBusy, setPairBusy] = useState(false);
  const [mintedKey, setMintedKey] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<"install" | "pair" | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const shellModeRef = useRef<ShellMode>("connecting");
  shellModeRef.current = shellMode;

  // Fallback line-discipline buffer (only active when live PTY ticket isn't available yet)
  const fallbackLineRef = useRef<string>("");
  const fallbackRunningIdRef = useRef<string | null>(null);
  const fallbackPrintedSeqRef = useRef<number>(
    parseTerminalState(device.config)?.last_seq ?? 0,
  );
  const seqRef = useRef<number>(
    Math.max(
      parseTerminalRequest(device.config)?.seq ?? 0,
      parseTerminalState(device.config)?.last_seq ?? 0,
    ),
  );

  const activeConfig = configSnapshot ?? device.config;
  const ctrlCfg = useMemo(
    () => parseControllerConfig(activeConfig),
    [activeConfig],
  );
  const platformMeta = CONTROLLER_PLATFORM_BY_ID[ctrlCfg.platform];
  const baseIdentity = useMemo(
    () => resolveControllerShellIdentity(activeConfig, termState),
    [activeConfig, termState],
  );
  const piInfo = useMemo(() => parsePiHostInfo(activeConfig), [activeConfig]);

  const user = ptyMeta?.user || baseIdentity.user;
  const host =
    ptyMeta?.hostname || liveSnap?.hostname || baseIdentity.host;
  const lanIp =
    ptyMeta?.lan_ip || liveSnap?.lanIp || baseIdentity.lanIp;
  const rawCwd = ptyMeta?.cwd || termState?.cwd || "/opt/bioversee-pi";
  const homeDir = ptyMeta?.home_dir || termState?.home_dir || "";
  const shortCwd = formatPromptCwd(rawCwd, homeDir);
  const isPaired = Boolean(
    baseIdentity.paired || liveSnap?.online || liveSnap?.hostname,
  );

  const connectionState: "online" | "waking" | "offline" = useMemo(() => {
    if (liveSnap?.online || shellMode === "pty") return "online";
    if (termState?.heartbeat_at) {
      const ageMs = Date.now() - Date.parse(termState.heartbeat_at);
      if (Number.isFinite(ageMs) && ageMs < 25_000) return "online";
      if (Number.isFinite(ageMs) && ageMs < 90_000) return "waking";
    }
    return liveSnap?.channelSubscribed && isPaired ? "waking" : "offline";
  }, [
    liveSnap?.online,
    liveSnap?.channelSubscribed,
    shellMode,
    termState?.heartbeat_at,
    isPaired,
  ]);

  const writeFallbackPrompt = useCallback(
    (term: Terminal, cwdOverride?: string) => {
      const promptCwd = formatPromptCwd(cwdOverride ?? rawCwd, homeDir);
      term.write(
        `\r\n\x1b[1;36m${user}@${host}\x1b[0m:\x1b[1;34m${promptCwd}\x1b[0m$ `,
      );
    },
    [user, host, rawCwd, homeDir],
  );

  const dispatchFallbackCommand = useCallback(
    async (rawCmd: string) => {
      const term = xtermRef.current;
      const trimmed = rawCmd.trim();
      if (!trimmed) {
        if (term) writeFallbackPrompt(term);
        return;
      }
      if (!canAdmin) return;

      if (trimmed === "clear" || trimmed === "cls") {
        term?.clear();
        if (term) writeFallbackPrompt(term);
        return;
      }

      const nextSeq = Math.max(seqRef.current, termState?.last_seq ?? 0) + 1;
      seqRef.current = nextSeq;
      const cmdId = `cmd-${nextSeq}-${Math.random().toString(36).slice(2, 8)}`;
      fallbackRunningIdRef.current = cmdId;
      setSendError(null);

      try {
        const merged = await sendTerminalRequest(device.id, {
          session_until: new Date(Date.now() + 180_000).toISOString(),
          seq: nextSeq,
          cmd_id: cmdId,
          cmd: trimmed,
          timeout_s: 45,
          interrupt_id: null,
          requested_at: new Date().toISOString(),
        });
        setConfigSnapshot(merged);
        void nudgePlcDbWake(device.id);
      } catch (err) {
        fallbackRunningIdRef.current = null;
        const msg = err instanceof Error ? err.message : String(err);
        setSendError(msg);
        if (term) {
          term.writeln(`\r\n\x1b[31m[Error: ${msg}]\x1b[0m`);
          writeFallbackPrompt(term);
        }
      }
    },
    [canAdmin, device.id, termState?.last_seq, writeFallbackPrompt],
  );

  const dispatchFallbackRef = useRef(dispatchFallbackCommand);
  dispatchFallbackRef.current = dispatchFallbackCommand;
  const writeFallbackPromptRef = useRef(writeFallbackPrompt);
  writeFallbackPromptRef.current = writeFallbackPrompt;

  // Mount authentic @xterm/xterm terminal emulator + FitAddon
  useEffect(() => {
    const hostEl = containerRef.current;
    if (!hostEl) return;

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: "block",
      scrollback: 5000,
      fontSize: 12.5,
      lineHeight: 1.38,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
      theme: {
        background: "#0b1117",
        foreground: "#e2e8f0",
        cursor: "#2dd4bf",
        cursorAccent: "#0b1117",
        selectionBackground: "rgba(45, 212, 191, 0.28)",
        black: "#1e293b",
        red: "#f87171",
        green: "#4ade80",
        yellow: "#facc15",
        blue: "#60a5fa",
        magenta: "#c084fc",
        cyan: "#2dd4bf",
        white: "#e2e8f0",
        brightBlack: "#64748b",
        brightRed: "#fca5a5",
        brightGreen: "#86efac",
        brightYellow: "#fde047",
        brightBlue: "#93c5fd",
        brightMagenta: "#d8b4fe",
        brightCyan: "#5eead4",
        brightWhite: "#f8fafc",
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(hostEl);

    try {
      fitAddon.fit();
      setPtyDims({ cols: term.cols, rows: term.rows });
    } catch {
      // ignore initial layout pass before modal animation settles
    }

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    term.writeln(
      `\x1b[2m# Bioversee Live Edge PTY — ${device.name} (${platformMeta.label})\x1b[0m`,
    );
    if (!canAdmin) {
      term.writeln(
        `\x1b[33m${t("controllerPanel.termReadOnly")}\x1b[0m`,
      );
    }

    const dataDispose = term.onData((data) => {
      if (!canAdmin) return;
      if (shellModeRef.current === "pty") {
        void sendPtyInput(device.id, data);
        return;
      }

      // Fallback local line editing if live PTY hasn't attached yet
      for (const ch of data) {
        if (ch === "\r") {
          term.write("\r\n");
          const cmdToRun = fallbackLineRef.current;
          fallbackLineRef.current = "";
          void dispatchFallbackRef.current(cmdToRun);
        } else if (ch === "\x03") {
          // Ctrl+C
          term.write("^C");
          fallbackLineRef.current = "";
          if (fallbackRunningIdRef.current) {
            void sendTerminalRequest(device.id, {
              session_until: new Date(Date.now() + 180_000).toISOString(),
              seq: seqRef.current,
              cmd_id: fallbackRunningIdRef.current,
              cmd: "",
              interrupt_id: fallbackRunningIdRef.current,
              requested_at: new Date().toISOString(),
            }).then(() => nudgePlcDbWake(device.id));
          } else {
            writeFallbackPromptRef.current(term);
          }
        } else if (ch === "\x7f" || ch === "\b") {
          if (fallbackLineRef.current.length > 0) {
            fallbackLineRef.current = fallbackLineRef.current.slice(0, -1);
            term.write("\b \b");
          }
        } else if (ch === "\x0c") {
          term.clear();
          writeFallbackPromptRef.current(term);
          term.write(fallbackLineRef.current);
        } else if (ch >= " ") {
          fallbackLineRef.current += ch;
          term.write(ch);
        }
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
        setPtyDims({ cols: term.cols, rows: term.rows });
        if (shellModeRef.current === "pty" && canAdmin) {
          void sendPtyResize(device.id, term.cols, term.rows);
        }
      } catch {
        // ignore transient zero-size during unmount
      }
    });
    resizeObserver.observe(hostEl);

    window.setTimeout(() => {
      try {
        fitAddon.fit();
        term.focus();
      } catch {
        // ignore
      }
    }, 60);

    return () => {
      resizeObserver.disconnect();
      dataDispose.dispose();
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
    // Re-create xterm only when switching target device
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device.id, canAdmin]);

  // Refit whenever expanded state toggles
  useEffect(() => {
    const id = window.setTimeout(() => {
      const fit = fitAddonRef.current;
      const term = xtermRef.current;
      if (!fit || !term) return;
      try {
        fit.fit();
        setPtyDims({ cols: term.cols, rows: term.rows });
        if (shellModeRef.current === "pty" && canAdmin) {
          void sendPtyResize(device.id, term.cols, term.rows);
        }
        term.focus();
      } catch {
        // ignore
      }
    }, 220);
    return () => window.clearTimeout(id);
  }, [expanded, device.id, canAdmin]);

  // Subscribe to live WebSocket PTY events and attach/open persistent PTY session
  useEffect(() => {
    const unsub = subscribePlcPty(device.id, {
      onReady: (ev) => {
        setPtyMeta(ev);
        setShellMode("pty");
        setSendError(null);
        const term = xtermRef.current;
        if (term) {
          term.reset();
          if (ev.scrollback) {
            term.write(ev.scrollback);
          }
          term.focus();
        }
      },
      onOutput: (ev) => {
        setShellMode("pty");
        if (ev.cwd) {
          setPtyMeta((prev) => (prev ? { ...prev, cwd: ev.cwd! } : prev));
        }
        xtermRef.current?.write(ev.data);
      },
      onExit: (ev) => {
        const term = xtermRef.current;
        if (term) {
          term.writeln(
            `\r\n\x1b[33m[Shell session exited (code ${ev.exit_code}) — press Enter or Reset Shell to reopen]\x1b[0m`,
          );
        }
      },
      onAuthError: (reason) => {
        setSendError(`Live PTY auth error: ${reason}`);
      },
    });
    return unsub;
  }, [device.id]);

  // Attempt PTY open as soon as WebSocket channel subscribes or PLC comes online
  useEffect(() => {
    if (!canAdmin || !liveSnap?.channelSubscribed) return;
    if (shellMode === "pty") return;

    let cancelled = false;
    const tryAttach = async () => {
      const term = xtermRef.current;
      const cols = term?.cols ?? 100;
      const rows = term?.rows ?? 28;
      const sent = await sendPtyOpen(device.id, { cols, rows });
      if (cancelled) return;
      if (!sent && shellModeRef.current === "connecting") {
        // SQL migration get_device_live_ticket not applied yet — enable line-runner fallback immediately
        setShellMode("fallback");
        if (term) {
          writeFallbackPromptRef.current(term);
        }
      }
    };

    void tryAttach();
    const retry = window.setInterval(() => {
      if (shellModeRef.current !== "pty") {
        void tryAttach();
      }
    }, 3500);

    // If PLC hasn't responded to PTY open within 2.5s (e.g. older v2.2 agent), allow fallback prompt
    const fallbackTimer = window.setTimeout(() => {
      if (!cancelled && shellModeRef.current === "connecting") {
        setShellMode("fallback");
        if (xtermRef.current) {
          writeFallbackPromptRef.current(xtermRef.current);
        }
      }
    }, 2400);

    return () => {
      cancelled = true;
      window.clearInterval(retry);
      window.clearTimeout(fallbackTimer);
    };
  }, [canAdmin, device.id, liveSnap?.channelSubscribed, liveSnap?.online, shellMode]);

  // Authenticated Realtime + light fallback sync for devices.config (legacy agents & host metadata)
  const applyConfigSnapshot = useCallback(
    (cfg: Record<string, unknown> | undefined) => {
      if (!cfg) return;
      setConfigSnapshot(cfg);
      const nextState = parseTerminalState(cfg);
      const nextReq = parseTerminalRequest(cfg);
      if (nextReq) {
        seqRef.current = Math.max(seqRef.current, nextReq.seq);
      }
      if (nextState) {
        setTermState(nextState);
        seqRef.current = Math.max(seqRef.current, nextState.last_seq);

        if (shellModeRef.current === "fallback" && xtermRef.current) {
          const term = xtermRef.current;
          const unseen = nextState.history.filter(
            (h) => h.seq > fallbackPrintedSeqRef.current,
          );
          if (unseen.length > 0) {
            for (const item of unseen) {
              if (item.stdout) {
                term.write(item.stdout.replace(/\r?\n/g, "\r\n") + "\r\n");
              }
              if (item.stderr) {
                term.write(
                  `\x1b[31m${item.stderr.replace(/\r?\n/g, "\r\n")}\x1b[0m\r\n`,
                );
              }
              if (item.exit_code !== 0) {
                term.write(`\x1b[31m[exit ${item.exit_code}]\x1b[0m\r\n`);
              }
              fallbackPrintedSeqRef.current = Math.max(
                fallbackPrintedSeqRef.current,
                item.seq,
              );
            }
            fallbackRunningIdRef.current = null;
            writeFallbackPromptRef.current(term, nextState.cwd);
          }
        }
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const fetchLatest = async () => {
      const { data } = await supabase
        .from("devices")
        .select("config")
        .eq("id", device.id)
        .maybeSingle();
      if (
        !cancelled &&
        data?.config &&
        typeof data.config === "object" &&
        !Array.isArray(data.config)
      ) {
        applyConfigSnapshot(data.config as Record<string, unknown>);
      }
    };

    void fetchLatest();
    const channel = supabase
      .channel(`plc-terminal-cfg:${device.id}`)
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
        },
      );

    void supabase.auth.getSession().then(async ({ data }) => {
      if (data.session?.access_token) {
        await supabase.realtime.setAuth(data.session.access_token);
      }
      if (!cancelled) {
        channel.subscribe();
      }
    });

    const pollTimer = window.setInterval(() => {
      if (shellModeRef.current !== "pty") {
        void fetchLatest();
      }
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      void supabase.removeChannel(channel);
    };
  }, [device.id, applyConfigSnapshot]);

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

  const sendMacro = useCallback(
    (cmd: string) => {
      if (!canAdmin) return;
      const term = xtermRef.current;
      term?.focus();
      if (shellModeRef.current === "pty") {
        void sendPtyInput(device.id, `${cmd}\r`);
        return;
      }
      if (term) {
        term.write(`${cmd}\r\n`);
      }
      fallbackLineRef.current = "";
      void dispatchFallbackCommand(cmd);
    },
    [canAdmin, device.id, dispatchFallbackCommand],
  );

  const handleInterrupt = useCallback(() => {
    if (!canAdmin) return;
    xtermRef.current?.focus();
    if (shellModeRef.current === "pty") {
      void sendPtySignal(device.id, "SIGINT");
      return;
    }
    if (fallbackRunningIdRef.current) {
      void sendTerminalRequest(device.id, {
        session_until: new Date(Date.now() + 180_000).toISOString(),
        seq: seqRef.current,
        cmd_id: fallbackRunningIdRef.current,
        cmd: "",
        interrupt_id: fallbackRunningIdRef.current,
        requested_at: new Date().toISOString(),
      }).then(() => nudgePlcDbWake(device.id));
    }
  }, [canAdmin, device.id]);

  const handleResetSession = useCallback(async () => {
    if (!canAdmin) return;
    setSendError(null);
    const term = xtermRef.current;
    const cols = term?.cols ?? 100;
    const rows = term?.rows ?? 28;
    const ok = await sendPtyOpen(device.id, { cols, rows, reset: true });
    if (!ok && term) {
      term.reset();
      writeFallbackPrompt(term);
    }
    term?.focus();
  }, [canAdmin, device.id, writeFallbackPrompt]);

  const handleClear = useCallback(() => {
    const term = xtermRef.current;
    if (!term) return;
    if (shellModeRef.current === "pty" && canAdmin) {
      void sendPtyInput(device.id, "\x0c");
    } else {
      term.clear();
    }
    term.focus();
  }, [canAdmin, device.id]);

  const downloadTranscript = useCallback(() => {
    const term = xtermRef.current;
    const lines: string[] = [
      `# Bioversee Live Edge PTY Transcript — ${device.name} (${host})`,
      `# Exported: ${new Date().toISOString()}`,
      "",
    ];
    if (term) {
      const buf = term.buffer.active;
      for (let i = 0; i < buf.length; i += 1) {
        const line = buf.getLine(i)?.translateToString(true);
        if (line !== undefined) lines.push(line);
      }
    }
    const blob = new Blob([lines.join("\n").trimEnd() + "\n"], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${device.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-pty.log`;
    a.click();
    URL.revokeObjectURL(url);
  }, [device.name, host]);

  const generatePairCommands = useCallback(async () => {
    if (!canAdmin || pairBusy) return;
    setPairBusy(true);
    setSendError(null);
    try {
      const res = await mintHeadlessPairingKey(
        device.id,
        ctrlCfg.host || `${device.name} PLC`,
      );
      setMintedKey(res.api_key);
      setPairOpen(true);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairBusy(false);
    }
  }, [canAdmin, pairBusy, device.id, device.name, ctrlCfg.host]);

  const copyText = async (text: string, which: "install" | "pair") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCmd(which);
      window.setTimeout(() => setCopiedCmd(null), 2400);
    } catch {
      window.prompt(t("piSetup.copyFallback"), text);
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
        cmd:
          shellMode === "pty"
            ? "journalctl -u bioversee-agent.service -n 40 -f"
            : "journalctl -u bioversee-agent.service -n 35 --no-pager",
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
    [t, platformMeta.family, shellMode],
  );

  const installAndPairCmd = mintedKey
    ? `curl -fsSL ${publicSetupUrl()} | sudo bash -s -- --pair ${mintedKey}`
    : "";
  const pairOnlyCmd = mintedKey
    ? `sudo /opt/bioversee-pi/.venv/bin/bioversee-pair --key ${mintedKey}`
    : "";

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

          {shellMode === "pty" ? (
            <span className="plc-term__meta-chip plc-term__meta-chip--live">
              LIVE PTY · {ptyDims.cols}×{ptyDims.rows}
              {liveSnap?.rttMs != null ? ` · ${liveSnap.rttMs} ms` : ""}
            </span>
          ) : liveSnap?.rttMs != null ? (
            <span className="plc-term__meta-chip">{liveSnap.rttMs} ms</span>
          ) : null}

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
                  ptyMeta?.hostname ||
                    liveSnap?.hostname ||
                    termState?.hostname ||
                    piInfo.hostname ||
                    ctrlCfg.host ||
                    lanIp ||
                    "",
                );
                setEditingHost(true);
              }}
            >
              {user}@{host}
              {lanIp && lanIp !== host ? ` · ${lanIp}` : ""}
            </button>
          )}

          <span className="plc-term__meta-chip">
            {platformMeta.shortLabel}
            {ptyMeta?.os_info || termState?.os_info
              ? ` · ${ptyMeta?.os_info || termState?.os_info}`
              : ""}
          </span>
          <span className="plc-term__meta-chip" title={rawCwd}>
            cwd: {shortCwd}
          </span>
        </div>

        <div className="plc-term__actions">
          {canAdmin ? (
            <button
              type="button"
              className="plc-term__tool-btn plc-term__tool-btn--pair"
              disabled={pairBusy}
              onClick={() => {
                if (mintedKey) setPairOpen((v) => !v);
                else void generatePairCommands();
              }}
              title={t("controllerPanel.termHeadlessPairTip")}
            >
              <KeyOutline color="currentColor" height="13px" width="13px" />
              <span>
                {pairBusy
                  ? "…"
                  : t("controllerPanel.termHeadlessPairBtn")}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            className="plc-term__tool-btn plc-term__tool-btn--stop"
            disabled={!canAdmin}
            onClick={handleInterrupt}
            title="SIGINT (Ctrl+C)"
          >
            <StopCircleOutline color="currentColor" height="13px" width="13px" />
            <span>{t("controllerPanel.termInterrupt")}</span>
          </button>

          {canAdmin ? (
            <button
              type="button"
              className="plc-term__tool-btn"
              onClick={() => void handleResetSession()}
              title={t("controllerPanel.termResetSession")}
            >
              <RefreshOutline color="currentColor" height="13px" width="13px" />
              <span>{t("controllerPanel.termResetSession")}</span>
            </button>
          ) : null}

          <button
            type="button"
            className="plc-term__tool-btn"
            onClick={handleClear}
            title="Clear (Ctrl+L)"
          >
            <TrashOutline color="currentColor" height="13px" width="13px" />
            <span>{t("controllerPanel.termClear")}</span>
          </button>
          <button
            type="button"
            className="plc-term__tool-btn"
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
              onClick={() => sendMacro(macro.cmd)}
              title={macro.cmd}
            >
              {macro.label}
            </button>
          ))}
        </div>
      ) : null}

      {pairOpen && mintedKey ? (
        <div className="plc-term__pair-drawer">
          <div className="plc-term__pair-head">
            <strong>{t("controllerPanel.termPairDrawerTitle", { device: device.name })}</strong>
            <div className="plc-term__pair-head-actions">
              <button
                type="button"
                className="plc-term__tool-btn"
                disabled={pairBusy}
                onClick={() => void generatePairCommands()}
              >
                {t("controllerPanel.termPairMintNew")}
              </button>
              <button
                type="button"
                className="plc-term__tool-btn"
                onClick={() => setPairOpen(false)}
              >
                {t("common.close")}
              </button>
            </div>
          </div>

          <div className="plc-term__pair-grid">
            <div className="plc-term__pair-box">
              <div className="plc-term__pair-label">
                <span>{t("controllerPanel.termPairInstallLabel")}</span>
                <button
                  type="button"
                  className="plc-term__copy-btn"
                  onClick={() => void copyText(installAndPairCmd, "install")}
                >
                  <CopyOutline color="currentColor" height="12px" width="12px" />
                  <span>
                    {copiedCmd === "install"
                      ? t("common.copied", { defaultValue: "Copied" })
                      : t("common.copy", { defaultValue: "Copy" })}
                  </span>
                </button>
              </div>
              <pre className="plc-term__pair-code">{installAndPairCmd}</pre>
            </div>

            <div className="plc-term__pair-box">
              <div className="plc-term__pair-label">
                <span>{t("controllerPanel.termPairExistingLabel")}</span>
                <button
                  type="button"
                  className="plc-term__copy-btn"
                  onClick={() => void copyText(pairOnlyCmd, "pair")}
                >
                  <CopyOutline color="currentColor" height="12px" width="12px" />
                  <span>
                    {copiedCmd === "pair"
                      ? t("common.copied", { defaultValue: "Copied" })
                      : t("common.copy", { defaultValue: "Copy" })}
                  </span>
                </button>
              </div>
              <pre className="plc-term__pair-code">{pairOnlyCmd}</pre>
            </div>
          </div>
        </div>
      ) : null}

      {connectionState === "offline" && !pairOpen ? (
        <div className="plc-term__offline-strip">
          <span>
            {!isPaired
              ? t("controllerPanel.termUnpairedHint", { device: device.name })
              : !termState?.heartbeat_at && !piInfo.agent_version && !liveSnap?.agentVersion
                ? t("controllerPanel.termNeedsUpdateHint", {
                    label: host,
                    age: "—",
                  })
                : t("controllerPanel.termOfflineHint", { host })}
          </span>
          {canAdmin ? (
            <button
              type="button"
              className="plc-term__tool-btn plc-term__tool-btn--pair"
              disabled={pairBusy}
              onClick={() => void generatePairCommands()}
            >
              <KeyOutline color="currentColor" height="13px" width="13px" />
              <span>{t("controllerPanel.termHeadlessPairBtn")}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      <div
        ref={containerRef}
        className="plc-term__xterm-host"
        onClick={() => xtermRef.current?.focus()}
      />

      {sendError ? <div className="plc-term__error-strip">{sendError}</div> : null}
    </div>
  );
}
