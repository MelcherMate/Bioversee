import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  CheckmarkOutline,
  ContractOutline,
  DownloadOutline,
  ExpandOutline,
  FlashOutline,
  KeyOutline,
  RefreshOutline,
  StopCircleOutline,
  TrashOutline,
} from "react-ionicons";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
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

function parseRgbTriplet(cssColor: string): [number, number, number] | null {
  if (typeof document === "undefined" || !cssColor) return null;
  const probe = document.createElement("span");
  probe.style.color = cssColor;
  document.body.appendChild(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  const m = resolved.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function resolveBioverseeXtermTheme(): ITheme {
  const root = document.documentElement;
  const isDark = root.dataset.theme === "dark";
  const styles = getComputedStyle(root);
  const rawAccent =
    styles.getPropertyValue("--bv-accent").trim() || "#0d9488";
  const rgb = parseRgbTriplet(rawAccent) ?? [13, 148, 136];
  const accentCss = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;

  if (isDark) {
    // Matches :root[data-theme="dark"] soft charcoal stack in index.css
    return {
      background: "#1a1a1d",
      foreground: "#e4e4e8",
      cursor: accentCss,
      cursorAccent: "#1a1a1d",
      selectionBackground: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.28)`,
      black: "#2c2c30",
      red: "#f87171",
      green: "#34d399",
      yellow: "#fbbf24",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: accentCss,
      white: "#e4e4e8",
      brightBlack: "#787880",
      brightRed: "#fca5a5",
      brightGreen: "#6ee7b7",
      brightYellow: "#fde68a",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: accentCss,
      brightWhite: "#ffffff",
    };
  }

  // Matches light :root warm elevated surface & crisp ink in index.css
  return {
    background: "#fbfbfd",
    foreground: "#1d1d1f",
    cursor: accentCss,
    cursorAccent: "#fbfbfd",
    selectionBackground: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.18)`,
    black: "#1d1d1f",
    red: "#b42318",
    green: "#027a48",
    yellow: "#b45309",
    blue: "#1d4ed8",
    magenta: "#7e22ce",
    cyan: accentCss,
    white: "#6e6e73",
    brightBlack: "#86868b",
    brightRed: "#dc2626",
    brightGreen: "#059669",
    brightYellow: "#d97706",
    brightBlue: "#2563eb",
    brightMagenta: "#9333ea",
    brightCyan: accentCss,
    brightWhite: "#1d1d1f",
  };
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
  const [sendError, setSendError] = useState<string | null>(null);
  const [editingHost, setEditingHost] = useState(false);
  const [hostDraft, setHostDraft] = useState("");
  const [hostBusy, setHostBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pairBusy, setPairBusy] = useState(false);
  const [pairCopied, setPairCopied] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const shellModeRef = useRef<ShellMode>("connecting");
  shellModeRef.current = shellMode;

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
  const host = ptyMeta?.hostname || liveSnap?.hostname || baseIdentity.host;
  const lanIp = ptyMeta?.lan_ip || liveSnap?.lanIp || baseIdentity.lanIp;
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

  // Close quick-actions popover on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        menuWrapRef.current &&
        !menuWrapRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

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
          term.writeln(`\r\n\x1b[31m${msg}\x1b[0m`);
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

  // Mount @xterm/xterm synced with Bioversee Light / Dark theme & user accent
  useEffect(() => {
    const hostEl = containerRef.current;
    if (!hostEl) return;

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: "bar",
      cursorWidth: 2,
      scrollback: 5000,
      fontSize: 12.5,
      lineHeight: 1.42,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
      theme: resolveBioverseeXtermTheme(),
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(hostEl);

    try {
      fitAddon.fit();
    } catch {
      // ignore initial layout pass
    }

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    if (!canAdmin) {
      term.writeln(`\x1b[2m${t("controllerPanel.termReadOnly")}\x1b[0m`);
    }

    const dataDispose = term.onData((data) => {
      if (!canAdmin) return;
      if (shellModeRef.current === "pty") {
        void sendPtyInput(device.id, data);
        return;
      }

      for (const ch of data) {
        if (ch === "\r") {
          term.write("\r\n");
          const cmdToRun = fallbackLineRef.current;
          fallbackLineRef.current = "";
          void dispatchFallbackRef.current(cmdToRun);
        } else if (ch === "\x03") {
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
        if (shellModeRef.current === "pty" && canAdmin) {
          void sendPtyResize(device.id, term.cols, term.rows);
        }
      } catch {
        // ignore transient zero-size
      }
    });
    resizeObserver.observe(hostEl);

    // Keep xterm palette synced if user toggles light/dark or accent color
    const themeObserver = new MutationObserver(() => {
      term.options.theme = resolveBioverseeXtermTheme();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "style"],
    });

    window.setTimeout(() => {
      try {
        fitAddon.fit();
        term.focus();
      } catch {
        // ignore
      }
    }, 60);

    return () => {
      themeObserver.disconnect();
      resizeObserver.disconnect();
      dataDispose.dispose();
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device.id, canAdmin]);

  // Refit smoothly after expand/collapse transition
  useEffect(() => {
    const id = window.setTimeout(() => {
      const fit = fitAddonRef.current;
      const term = xtermRef.current;
      if (!fit || !term) return;
      try {
        fit.fit();
        if (shellModeRef.current === "pty" && canAdmin) {
          void sendPtyResize(device.id, term.cols, term.rows);
        }
        term.focus();
      } catch {
        // ignore
      }
    }, 210);
    return () => window.clearTimeout(id);
  }, [expanded, device.id, canAdmin]);

  // Live WebSocket PTY subscription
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
        xtermRef.current?.writeln(
          `\r\n\x1b[2m[Session exited (${ev.exit_code})]\x1b[0m`,
        );
      },
      onAuthError: (reason) => {
        setSendError(`Auth error: ${reason}`);
      },
    });
    return unsub;
  }, [device.id]);

  // Attach PTY as soon as WebSocket connects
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
        setShellMode("fallback");
        if (term) writeFallbackPromptRef.current(term);
      }
    };

    void tryAttach();
    const retry = window.setInterval(() => {
      if (shellModeRef.current !== "pty") void tryAttach();
    }, 3500);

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

  // Fallback sync for legacy non-PTY agents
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
          if (nextRow?.config) applyConfigSnapshot(nextRow.config);
        },
      );

    void supabase.auth.getSession().then(async ({ data }) => {
      if (data.session?.access_token) {
        await supabase.realtime.setAuth(data.session.access_token);
      }
      if (!cancelled) channel.subscribe();
    });

    const pollTimer = window.setInterval(() => {
      if (shellModeRef.current !== "pty") void fetchLatest();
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
      setMenuOpen(false);
      const term = xtermRef.current;
      term?.focus();
      if (shellModeRef.current === "pty") {
        void sendPtyInput(device.id, `${cmd}\r`);
        return;
      }
      if (term) term.write(`${cmd}\r\n`);
      fallbackLineRef.current = "";
      void dispatchFallbackCommand(cmd);
    },
    [canAdmin, device.id, dispatchFallbackCommand],
  );

  const handleInterrupt = useCallback(() => {
    if (!canAdmin) return;
    setMenuOpen(false);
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
    setMenuOpen(false);
    const term = xtermRef.current;
    const lines: string[] = [
      `# Bioversee Shell — ${device.name} (${host})`,
      `# ${new Date().toISOString()}`,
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
    a.download = `${device.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-terminal.log`;
    a.click();
    URL.revokeObjectURL(url);
  }, [device.name, host]);

  const copyHeadlessPairCommand = useCallback(async () => {
    if (!canAdmin || pairBusy) return;
    setPairBusy(true);
    setSendError(null);
    try {
      const res = await mintHeadlessPairingKey(
        device.id,
        ctrlCfg.host || `${device.name} PLC`,
      );
      const cmd = `curl -fsSL ${publicSetupUrl()} | sudo bash -s -- --pair ${res.api_key}`;
      try {
        await navigator.clipboard.writeText(cmd);
        setPairCopied(true);
        window.setTimeout(() => setPairCopied(false), 2400);
      } catch {
        window.prompt(t("piSetup.copyFallback"), cmd);
      }
      setMenuOpen(false);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairBusy(false);
    }
  }, [canAdmin, pairBusy, device.id, device.name, ctrlCfg.host, t]);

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

  return (
    <div className="plc-term">
      <div className="plc-term__bar">
        <div className="plc-term__identity">
          <span
            className={`plc-term__dot is-${connectionState}`}
            aria-hidden
          />

          {editingHost && canAdmin ? (
            <form
              className="plc-term__host-form"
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
                onBlur={() => setEditingHost(false)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEditingHost(false);
                }}
              />
            </form>
          ) : (
            <button
              type="button"
              className="plc-term__host-btn"
              title={canAdmin ? t("controllerPanel.termHostChipTip") : undefined}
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
            </button>
          )}

          <span className="plc-term__meta">
            {connectionState === "online"
              ? liveSnap?.rttMs != null
                ? `${liveSnap.rttMs} ms · ${shortCwd}`
                : shortCwd
              : connectionState === "waking"
                ? t("controllerPanel.termWaking", { host })
                : t("controllerPanel.termOffline")}
          </span>
        </div>

        <div className="plc-term__tools">
          {connectionState === "offline" && canAdmin ? (
            <button
              type="button"
              className={`plc-term__pair-pill${pairCopied ? " is-copied" : ""}`}
              disabled={pairBusy}
              onClick={() => void copyHeadlessPairCommand()}
              title={t("controllerPanel.termHeadlessPairTip")}
            >
              {pairCopied ? (
                <CheckmarkOutline color="currentColor" height="13px" width="13px" />
              ) : (
                <KeyOutline color="currentColor" height="13px" width="13px" />
              )}
              <span>
                {pairCopied
                  ? t("piSetup.copied")
                  : t("controllerPanel.termHeadlessPairBtn")}
              </span>
            </button>
          ) : null}

          {canAdmin ? (
            <div className="plc-term__menu-wrap" ref={menuWrapRef}>
              <button
                type="button"
                className={`plc-term__icon-btn${menuOpen ? " is-active" : ""}`}
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="Quick commands"
                title="Quick commands"
              >
                <FlashOutline color="currentColor" height="15px" width="15px" />
              </button>

              {menuOpen ? (
                <div className="plc-term__menu" role="menu">
                  <div className="plc-term__menu-section">
                    {quickMacros.map((macro) => (
                      <button
                        key={macro.label}
                        type="button"
                        role="menuitem"
                        className="plc-term__menu-item"
                        onClick={() => sendMacro(macro.cmd)}
                      >
                        <span>{macro.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="plc-term__menu-divider" />
                  <div className="plc-term__menu-section">
                    <button
                      type="button"
                      role="menuitem"
                      className="plc-term__menu-item"
                      onClick={handleInterrupt}
                    >
                      <StopCircleOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                      <span>{t("controllerPanel.termInterrupt")}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="plc-term__menu-item"
                      onClick={downloadTranscript}
                    >
                      <DownloadOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                      <span>{t("controllerPanel.termDownload")}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="plc-term__menu-item"
                      disabled={pairBusy}
                      onClick={() => void copyHeadlessPairCommand()}
                    >
                      <KeyOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                      <span>{t("controllerPanel.termHeadlessPairBtn")}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {canAdmin ? (
            <button
              type="button"
              className="plc-term__icon-btn"
              onClick={() => void handleResetSession()}
              aria-label={t("controllerPanel.termResetSession")}
              title={t("controllerPanel.termResetSession")}
            >
              <RefreshOutline color="currentColor" height="15px" width="15px" />
            </button>
          ) : null}

          <button
            type="button"
            className="plc-term__icon-btn"
            onClick={handleClear}
            aria-label={t("controllerPanel.termClear")}
            title={`${t("controllerPanel.termClear")} (Ctrl+L)`}
          >
            <TrashOutline color="currentColor" height="15px" width="15px" />
          </button>

          <button
            type="button"
            className="plc-term__icon-btn"
            onClick={onToggleExpand}
            aria-label={
              expanded
                ? t("controllerPanel.termCollapse")
                : t("controllerPanel.termExpand")
            }
            title={
              expanded
                ? t("controllerPanel.termCollapse")
                : t("controllerPanel.termExpand")
            }
          >
            {expanded ? (
              <ContractOutline color="currentColor" height="15px" width="15px" />
            ) : (
              <ExpandOutline color="currentColor" height="15px" width="15px" />
            )}
          </button>
        </div>
      </div>

      {connectionState === "offline" && !isPaired ? (
        <div className="plc-term__notice">
          {t("controllerPanel.termUnpairedHint", { device: device.name })}
        </div>
      ) : connectionState === "offline" &&
        !termState?.heartbeat_at &&
        !piInfo.agent_version &&
        !liveSnap?.agentVersion ? (
        <div className="plc-term__notice">
          {t("controllerPanel.termNeedsUpdateHint", { label: host, age: "—" })}
        </div>
      ) : null}

      <div
        ref={containerRef}
        className="plc-term__canvas"
        onClick={() => xtermRef.current?.focus()}
      />

      {sendError ? <div className="plc-term__error">{sendError}</div> : null}
    </div>
  );
}
