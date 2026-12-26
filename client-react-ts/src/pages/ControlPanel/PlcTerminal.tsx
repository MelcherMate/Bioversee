import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowUpCircleOutline,
  BackspaceOutline,
  CheckmarkOutline,
  ChevronDownOutline,
  ContractOutline,
  CopyOutline,
  DocumentTextOutline,
  ExpandOutline,
  GlobeOutline,
  HardwareChipOutline,
  InformationCircleOutline,
  LayersOutline,
  PowerOutline,
  PulseOutline,
  RadioOutline,
  RefreshOutline,
  ServerOutline,
  SpeedometerOutline,
  SyncOutline,
  TerminalOutline,
} from "react-ionicons";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { AccessibleDevice } from "../../lib/devices";
import {
  CONTROLLER_PLATFORM_BY_ID,
  fetchPlantDeviceCredentials,
  parseControllerConfig,
  parseTerminalRequest,
  parseTerminalState,
  resolveControllerShellIdentity,
  sendTerminalRequest,
  type TerminalState,
} from "../../lib/edgeController";
import {
  mintHeadlessPairingKey,
  nudgePlcDbWake,
  resetPlcLiveAuth,
  sendPtyClose,
  sendPtyInput,
  sendPtyOpen,
  sendPtyResize,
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

type RemoteShellStage =
  | "unlinked"
  | "connecting"
  | "connected_pty"
  | "connected_legacy"
  | "disconnected"
  | "offline"
  | "blocked";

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

function formatPromptCwd(cwd: string, homeDir: string): string {
  if (!cwd) return "~";
  if (homeDir && cwd === homeDir) return "~";
  if (homeDir && cwd.startsWith(`${homeDir}/`)) {
    return `~/${cwd.slice(homeDir.length + 1)}`;
  }
  return cwd;
}

/** ANSI helpers embedded in Pi-side quick commands (matches install.sh style). */
const SH_COLOR = {
  reset: String.raw`$'\033[0m'`,
  bold: String.raw`$'\033[1m'`,
  dim: String.raw`$'\033[2m'`,
  teal: String.raw`$'\033[38;5;37m'`,
  ok: String.raw`$'\033[1;32m'`,
  bad: String.raw`$'\033[1;31m'`,
  warn: String.raw`$'\033[1;33m'`,
  /** @deprecated alias — prefer teal */
  head: String.raw`$'\033[38;5;37m'`,
} as const;

function shQ(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Installer-style banner box. Optional shell expr for a trailing version tag. */
function shBanner(title: string, versionExpr?: string): string {
  const parts = [
    `printf '\\n%s┌──────────────────────────────────────────────────────────────┐%s\\n' ${SH_COLOR.teal} ${SH_COLOR.reset}`,
  ];
  if (versionExpr) {
    parts.push(
      `printf '%s│%s  %s%s%s  %sv%s%s\\n' ${SH_COLOR.teal} ${SH_COLOR.reset} ${SH_COLOR.bold} ${shQ(title)} ${SH_COLOR.reset} ${SH_COLOR.teal} ${versionExpr} ${SH_COLOR.reset}`,
    );
  } else {
    parts.push(
      `printf '%s│%s  %s%s%s\\n' ${SH_COLOR.teal} ${SH_COLOR.reset} ${SH_COLOR.bold} ${shQ(title)} ${SH_COLOR.reset}`,
    );
  }
  parts.push(
    `printf '%s└──────────────────────────────────────────────────────────────┘%s\\n' ${SH_COLOR.teal} ${SH_COLOR.reset}`,
  );
  return parts.join("; ");
}

function shInfo(text: string): string {
  return `printf '      %s•%s %s\\n' ${SH_COLOR.teal} ${SH_COLOR.reset} ${shQ(text)}`;
}

/** `label` is fixed text; `valueExpr` is expanded by the shell on the Pi. */
function shInfoKV(label: string, valueExpr: string): string {
  return `printf '      %s•%s %s%s\\n' ${SH_COLOR.teal} ${SH_COLOR.reset} ${shQ(`${label}: `)} ${valueExpr}`;
}

function shOk(text: string): string {
  return `printf '      %s✓%s %s\\n' ${SH_COLOR.ok} ${SH_COLOR.reset} ${shQ(text)}`;
}

function shOkExpr(prefix: string, valueExpr: string): string {
  return `printf '      %s✓%s %s%s\\n' ${SH_COLOR.ok} ${SH_COLOR.reset} ${shQ(prefix)} ${valueExpr}`;
}

function shWarn(text: string): string {
  return `printf '      %s!%s %s\\n' ${SH_COLOR.warn} ${SH_COLOR.reset} ${shQ(text)}`;
}

function shWarnExpr(prefix: string, valueExpr: string): string {
  return `printf '      %s!%s %s%s\\n' ${SH_COLOR.warn} ${SH_COLOR.reset} ${shQ(prefix)} ${valueExpr}`;
}

function shFail(text: string): string {
  return `printf '      %s✗%s %s\\n' ${SH_COLOR.bad} ${SH_COLOR.reset} ${shQ(text)}`;
}

function shFailExpr(prefix: string, valueExpr: string): string {
  return `printf '      %s✗%s %s%s\\n' ${SH_COLOR.bad} ${SH_COLOR.reset} ${shQ(prefix)} ${valueExpr}`;
}

function shSection(title: string): string {
  return `printf '\\n   %s── %s ──%s\\n' ${SH_COLOR.teal}${SH_COLOR.bold} ${shQ(title)} ${SH_COLOR.reset}`;
}

function shSub(title: string): string {
  return `printf '\\n      %s· %s%s\\n' ${SH_COLOR.dim} ${shQ(title)} ${SH_COLOR.reset}`;
}

/** Indent every line of a command's stdout so raw dumps nest under our summary. */
function shIndent(cmd: string, spaces = 8): string {
  const pad = " ".repeat(spaces);
  return `( ${cmd} ) 2>/dev/null | sed 's/^/${pad}/' || true`;
}

/** Blank spacer line. */
function shBlank(): string {
  return `printf '\\n'`;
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
  const [credLabels, setCredLabels] = useState<(string | null)[]>([]);
  const [credsLoaded, setCredsLoaded] = useState(false);

  const [ptyMeta, setPtyMeta] = useState<PtyReadyEvent | null>(null);
  const [ptyAttached, setPtyAttached] = useState(false);
  const [userEndedSession, setUserEndedSession] = useState(false);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [connectTimedOut, setConnectTimedOut] = useState(false);
  const [connectAttempt, setConnectAttempt] = useState(0);

  const [sendError, setSendError] = useState<string | null>(null);
  const [authKey, setAuthKey] = useState<string | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [copiedMode, setCopiedMode] = useState<"signin" | "install" | null>(
    null,
  );
  const [showInstallCmd, setShowInstallCmd] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const stageRef = useRef<RemoteShellStage>("connecting");
  const moreWrapRef = useRef<HTMLDivElement | null>(null);
  const ptySessionIdRef = useRef<string | null>(null);
  const ptyLastSeqRef = useRef(0);
  const ptyInputBufRef = useRef("");
  const ptyInputFlushRef = useRef<number | null>(null);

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

  // Load device_credentials so we know the Pi's minted hostname label even when offline
  useEffect(() => {
    let cancelled = false;
    fetchPlantDeviceCredentials([device.id])
      .then((list) => {
        if (cancelled) return;
        setCredLabels(list.map((c) => c.label));
        setCredsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setCredsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [device.id]);

  const activeConfig = configSnapshot ?? device.config;
  const ctrlCfg = useMemo(
    () => parseControllerConfig(activeConfig),
    [activeConfig],
  );
  const platformMeta = CONTROLLER_PLATFORM_BY_ID[ctrlCfg.platform];

  const identity = useMemo(
    () =>
      resolveControllerShellIdentity(activeConfig, termState, {
        liveUser: ptyMeta?.user ?? liveSnap?.user,
        liveHost: ptyMeta?.hostname ?? liveSnap?.hostname,
        liveModel: ptyMeta?.model ?? liveSnap?.model,
        liveLanIp: ptyMeta?.lan_ip ?? liveSnap?.lanIp,
        liveAgentVersion: liveSnap?.agentVersion,
        liveOnline: liveSnap?.online,
        credentialLabels: credLabels,
      }),
    [activeConfig, termState, ptyMeta, liveSnap, credLabels],
  );

  const legacyAgentOnline = useMemo(() => {
    if (!termState?.heartbeat_at || !termState.hostname) return false;
    const ageMs = Date.now() - Date.parse(termState.heartbeat_at);
    return Number.isFinite(ageMs) && ageMs < 25_000;
  }, [termState?.heartbeat_at, termState?.hostname]);

  const stage: RemoteShellStage = useMemo(() => {
    if (userEndedSession) return "disconnected";
    if (ptyAttached) return "connected_pty";
    if (!identity.paired && credsLoaded && !liveSnap?.online) {
      return "unlinked";
    }
    if (legacyAgentOnline && connectTimedOut) {
      return "connected_legacy";
    }
    if (connectTimedOut && !liveSnap?.online) {
      return "offline";
    }
    // Bridge can be online while signed PTY frames never land (missing live ticket / secret).
    if (connectTimedOut && liveSnap?.online) {
      return "blocked";
    }
    return "connecting";
  }, [
    userEndedSession,
    ptyAttached,
    identity.paired,
    credsLoaded,
    liveSnap?.online,
    legacyAgentOnline,
    connectTimedOut,
  ]);
  stageRef.current = stage;

  const isTerminalVisible =
    stage === "connected_pty" || stage === "connected_legacy";

  // Authentic Pi display name — NEVER fabricates "pi@controller"
  const piDisplayName = useMemo(() => {
    if (identity.user && identity.host) {
      return `${identity.user}@${identity.host}`;
    }
    if (identity.host) return identity.host;
    return device.name;
  }, [identity.user, identity.host, device.name]);

  const piTargetName = identity.host || device.name;

  const writeLegacyPrompt = useCallback(
    (term: Terminal, cwdOverride?: string) => {
      if (!identity.host) return;
      const u = identity.user || "pi";
      const promptCwd = formatPromptCwd(
        cwdOverride ?? termState?.cwd ?? "~",
        termState?.home_dir || "",
      );
      term.write(
        `\r\n\x1b[1;36m${u}@${identity.host}\x1b[0m:\x1b[1;34m${promptCwd}\x1b[0m$ `,
      );
    },
    [identity.host, identity.user, termState?.cwd, termState?.home_dir],
  );

  const dispatchLegacyCommand = useCallback(
    async (rawCmd: string) => {
      const term = xtermRef.current;
      const trimmed = rawCmd.trim();
      if (!trimmed) {
        if (term) writeLegacyPrompt(term);
        return;
      }
      if (!canAdmin) return;
      if (trimmed === "clear" || trimmed === "cls") {
        term?.clear();
        if (term) writeLegacyPrompt(term);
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
          writeLegacyPrompt(term);
        }
      }
    },
    [canAdmin, device.id, termState?.last_seq, writeLegacyPrompt],
  );

  const dispatchLegacyRef = useRef(dispatchLegacyCommand);
  dispatchLegacyRef.current = dispatchLegacyCommand;
  const writeLegacyPromptRef = useRef(writeLegacyPrompt);
  writeLegacyPromptRef.current = writeLegacyPrompt;

  const deviceIdRef = useRef(device.id);
  deviceIdRef.current = device.id;
  const canAdminRef = useRef(canAdmin);
  canAdminRef.current = canAdmin;

  const flushPtyInput = useCallback(() => {
    ptyInputFlushRef.current = null;
    const chunk = ptyInputBufRef.current;
    ptyInputBufRef.current = "";
    if (!chunk) return;
    void sendPtyInput(deviceIdRef.current, chunk);
  }, []);

  const queuePtyInput = useCallback((data: string) => {
    if (!data) return;
    ptyInputBufRef.current += data;
    if (ptyInputFlushRef.current != null) return;
    // Batch keystrokes in the same frame — cuts HMAC/WS overhead and lag.
    ptyInputFlushRef.current = window.setTimeout(() => flushPtyInput(), 0);
  }, [flushPtyInput]);

  const queuePtyInputRef = useRef(queuePtyInput);
  queuePtyInputRef.current = queuePtyInput;

  // Mount @xterm/xterm once per device — do not remount on callback identity changes
  // (remount races can leave stacked onData handlers → cclleeaarr echo).
  useEffect(() => {
    const hostEl = containerRef.current;
    if (!hostEl) return;
    hostEl.replaceChildren();

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: "bar",
      cursorWidth: 2,
      scrollback: 5000,
      fontSize: 13,
      lineHeight: 1.42,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
      theme: resolveBioverseeXtermTheme(),
      // Remote PTY echoes; never paint keystrokes locally in live mode.
      disableStdin: false,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(hostEl);

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    const dataDispose = term.onData((data) => {
      if (!canAdminRef.current) return;
      if (stageRef.current === "connected_pty") {
        // Send only — shell/PTY provides echo. Local write here causes cclleeaarr.
        queuePtyInputRef.current(data);
        return;
      }
      if (stageRef.current !== "connected_legacy") return;

      for (const ch of data) {
        if (ch === "\r") {
          term.write("\r\n");
          const cmdToRun = fallbackLineRef.current;
          fallbackLineRef.current = "";
          void dispatchLegacyRef.current(cmdToRun);
        } else if (ch === "\x03") {
          term.write("^C");
          fallbackLineRef.current = "";
          if (fallbackRunningIdRef.current) {
            void sendTerminalRequest(deviceIdRef.current, {
              session_until: new Date(Date.now() + 180_000).toISOString(),
              seq: seqRef.current,
              cmd_id: fallbackRunningIdRef.current,
              cmd: "",
              interrupt_id: fallbackRunningIdRef.current,
              requested_at: new Date().toISOString(),
            }).then(() => nudgePlcDbWake(deviceIdRef.current));
          } else {
            writeLegacyPromptRef.current(term);
          }
        } else if (ch === "\x7f" || ch === "\b") {
          if (fallbackLineRef.current.length > 0) {
            fallbackLineRef.current = fallbackLineRef.current.slice(0, -1);
            term.write("\b \b");
          }
        } else if (ch === "\x0c") {
          term.clear();
          writeLegacyPromptRef.current(term);
          term.write(fallbackLineRef.current);
        } else if (ch >= " ") {
          fallbackLineRef.current += ch;
          term.write(ch);
        }
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      if (hostEl.clientWidth < 40 || hostEl.clientHeight < 40) return;
      try {
        fitAddon.fit();
        if (stageRef.current === "connected_pty" && canAdminRef.current) {
          void sendPtyResize(deviceIdRef.current, term.cols, term.rows);
        }
      } catch {
        // ignore transient layout pass
      }
    });
    resizeObserver.observe(hostEl);

    const themeObserver = new MutationObserver(() => {
      term.options.theme = resolveBioverseeXtermTheme();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "style"],
    });

    return () => {
      themeObserver.disconnect();
      resizeObserver.disconnect();
      dataDispose.dispose();
      if (ptyInputFlushRef.current != null) {
        window.clearTimeout(ptyInputFlushRef.current);
        ptyInputFlushRef.current = null;
      }
      ptyInputBufRef.current = "";
      term.dispose();
      if (xtermRef.current === term) xtermRef.current = null;
      if (fitAddonRef.current === fitAddon) fitAddonRef.current = null;
      hostEl.replaceChildren();
    };
  }, [device.id]);

  // Fit & focus xterm whenever session becomes visible or modal expands
  useEffect(() => {
    if (!isTerminalVisible) return;
    const id = window.setTimeout(() => {
      const fit = fitAddonRef.current;
      const term = xtermRef.current;
      if (!fit || !term) return;
      try {
        fit.fit();
        if (stageRef.current === "connected_pty" && canAdmin) {
          void sendPtyResize(device.id, term.cols, term.rows);
        }
        if (stageRef.current === "connected_legacy" && term.buffer.active.cursorX === 0 && term.buffer.active.baseY === 0) {
          writeLegacyPromptRef.current(term);
        }
        term.focus();
      } catch {
        // ignore
      }
    }, 80);
    return () => window.clearTimeout(id);
  }, [isTerminalVisible, expanded, device.id, canAdmin]);

  // Subscribe to live WebSocket PTY events from the Pi
  useEffect(() => {
    const unsub = subscribePlcPty(device.id, {
      onReady: (ev) => {
        setPtyMeta(ev);
        setPtyAttached(true);
        setUserEndedSession(false);
        setExitCode(null);
        setConnectTimedOut(false);
        setSendError(null);
        const term = xtermRef.current;
        if (!term) return;

        const sessionId = ev.session_id ?? null;
        const remoteSeq = Number(ev.seq) || 0;
        const alreadyLive =
          sessionId != null &&
          sessionId === ptySessionIdRef.current &&
          ptyLastSeqRef.current > 0 &&
          remoteSeq <= ptyLastSeqRef.current;

        if (alreadyLive) {
          // Attach ack for a session we are already streaming — don't replay scrollback.
          window.setTimeout(() => {
            try {
              fitAddonRef.current?.fit();
              void sendPtyResize(device.id, term.cols, term.rows);
              term.focus();
            } catch {
              // ignore
            }
          }, 40);
          return;
        }

        ptySessionIdRef.current = sessionId;
        ptyLastSeqRef.current = remoteSeq;
        term.reset();
        if (ev.scrollback) {
          term.write(ev.scrollback);
        }
        window.setTimeout(() => {
          try {
            fitAddonRef.current?.fit();
            void sendPtyResize(device.id, term.cols, term.rows);
            term.focus();
          } catch {
            // ignore
          }
        }, 40);
      },
      onOutput: (ev) => {
        setPtyAttached(true);
        setUserEndedSession(false);
        const sessionId = ev.session_id ?? null;
        const seq = Number(ev.seq) || 0;
        // Ignore output from a different PTY session (second agent / stale tab).
        if (
          ptySessionIdRef.current &&
          sessionId &&
          sessionId !== ptySessionIdRef.current
        ) {
          return;
        }
        if (
          sessionId &&
          sessionId === ptySessionIdRef.current &&
          seq > 0 &&
          seq <= ptyLastSeqRef.current
        ) {
          // Drop frames already covered by pty_ready scrollback (or duplicates).
          return;
        }
        if (sessionId && !ptySessionIdRef.current) {
          ptySessionIdRef.current = sessionId;
        }
        if (seq > ptyLastSeqRef.current) ptyLastSeqRef.current = seq;
        if (ev.cwd) {
          setPtyMeta((prev) => (prev ? { ...prev, cwd: ev.cwd! } : prev));
        }
        if (ev.data) {
          const term = xtermRef.current;
          if (!term) return;
          // Follow new output only when the user is already at the bottom.
          const followed =
            term.buffer.active.viewportY >= term.buffer.active.baseY;
          term.write(ev.data, () => {
            if (followed) term.scrollToBottom();
          });
        }
      },
      onExit: (ev) => {
        setPtyAttached(false);
        setExitCode(ev.exit_code);
        setUserEndedSession(true);
        ptySessionIdRef.current = null;
        ptyLastSeqRef.current = 0;
      },
      onAuthError: (reason) => {
        setSendError(`Authentication error: ${reason}`);
      },
    });
    return unsub;
  }, [device.id]);

  // Raspberry Pi Connect style signaling handshake: request remote PTY when paired or online
  useEffect(() => {
    if (!canAdmin || userEndedSession || ptyAttached) return;
    if (!identity.paired && !liveSnap?.online) return;
    if (!liveSnap?.channelSubscribed) return;

    let cancelled = false;
    setConnectTimedOut(false);

    const requestPty = async () => {
      const term = xtermRef.current;
      const cols = term && term.cols >= 20 ? term.cols : 100;
      const rows = term && term.rows >= 8 ? term.rows : 28;
      await sendPtyOpen(device.id, { cols, rows });
    };

    void requestPty();
    const retryId = window.setInterval(() => {
      if (!cancelled) void requestPty();
    }, 2200);

    const timeoutId = window.setTimeout(() => {
      if (!cancelled) setConnectTimedOut(true);
    }, 4800);

    return () => {
      cancelled = true;
      window.clearInterval(retryId);
      window.clearTimeout(timeoutId);
    };
  }, [
    canAdmin,
    device.id,
    identity.paired,
    liveSnap?.online,
    liveSnap?.channelSubscribed,
    userEndedSession,
    ptyAttached,
    connectAttempt,
  ]);

  // Realtime sync of devices.config (receives Pi hostname immediately when paired via wizard or CLI!)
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

        if (stageRef.current === "connected_legacy" && xtermRef.current) {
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
            writeLegacyPromptRef.current(term, nextState.cwd);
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
      if (!ptyAttached) void fetchLatest();
    }, 2000);

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      void supabase.removeChannel(channel);
    };
  }, [device.id, applyConfigSnapshot, ptyAttached]);

  const handleNewSession = useCallback(async () => {
    if (!canAdmin) return;
    setSendError(null);
    setUserEndedSession(false);
    setExitCode(null);
    setConnectTimedOut(false);
    ptySessionIdRef.current = null;
    ptyLastSeqRef.current = 0;
    resetPlcLiveAuth(device.id);
    void nudgePlcDbWake(device.id);
    setConnectAttempt((n) => n + 1);
    const term = xtermRef.current;
    const cols = term && term.cols >= 20 ? term.cols : 100;
    const rows = term && term.rows >= 8 ? term.rows : 28;
    await sendPtyOpen(device.id, { cols, rows, reset: true });
    term?.focus();
  }, [canAdmin, device.id]);

  const handleDisconnect = useCallback(async () => {
    setUserEndedSession(true);
    setPtyAttached(false);
    setExitCode(null);
    ptySessionIdRef.current = null;
    ptyLastSeqRef.current = 0;
    if (canAdmin) {
      await sendPtyClose(device.id);
    }
  }, [canAdmin, device.id]);

  const handleRetryConnect = useCallback(() => {
    setSendError(null);
    setUserEndedSession(false);
    setConnectTimedOut(false);
    resetPlcLiveAuth(device.id);
    void nudgePlcDbWake(device.id);
    setConnectAttempt((n) => n + 1);
  }, [device.id]);

  const mintAndCopyCommand = useCallback(
    async (mode: "signin" | "install") => {
      if (!canAdmin || pairBusy) return;
      setPairBusy(true);
      setSendError(null);
      try {
        let key = authKey;
        if (!key) {
          const res = await mintHeadlessPairingKey(device.id, "Headless PLC");
          key = res.api_key;
          setAuthKey(key);
        }
        const cmd =
          mode === "install"
            ? `curl -fsSL ${publicSetupUrl()} | sudo bash -s -- --pair ${key}`
            : `sudo /opt/bioversee-pi/.venv/bin/bioversee-pair signin --auth-key ${key}`;
        try {
          await navigator.clipboard.writeText(cmd);
          setCopiedMode(mode);
          window.setTimeout(() => setCopiedMode(null), 2400);
        } catch {
          window.prompt(t("piSetup.copyFallback"), cmd);
        }
      } catch (err) {
        setSendError(err instanceof Error ? err.message : String(err));
      } finally {
        setPairBusy(false);
      }
    },
    [canAdmin, pairBusy, authKey, device.id, t],
  );

  const quickMacros = useMemo(
    () => [
      {
        id: "health",
        primary: true,
        group: "diagnostics" as const,
        icon: PulseOutline,
        accent: false,
        label: t("controllerPanel.termQuickHealth"),
        cmd: [
          // Gather facts first, then print a clean summary + indented details.
          [
            "B=/opt/bioversee-pi",
            'VER=$(tr -d "[:space:]" <"$B/VERSION" 2>/dev/null || echo unknown)',
            'HW=$(tr -d "\\0\\n" </proc/device-tree/model 2>/dev/null || uname -m)',
            'HOST=$(hostname 2>/dev/null || echo unknown)',
            'ST=$(systemctl is-active bioversee-agent.service 2>/dev/null || echo missing)',
            'EN=$(systemctl is-enabled bioversee-agent.service 2>/dev/null || echo unknown)',
            'IPV4=$(hostname -I 2>/dev/null | tr " " "\\n" | awk \'/^[0-9]+\\./{print; exit}\')',
            'IPV6=$(hostname -I 2>/dev/null | tr " " "\\n" | awk \'/:/{print; exit}\')',
            'UP=$(uptime -p 2>/dev/null | sed "s/^up //" || uptime)',
            'MEM=$(free -h | awk \'/^Mem:/{printf "%s used / %s total (%s avail)", $3, $2, $7}\')',
            'DISK=$(df -h / | awk \'NR==2{printf "%s used / %s (%s)", $3, $2, $5}\')',
            'TEMP=$(vcgencmd measure_temp 2>/dev/null | sed -E "s/^temp=([0-9.]+).*/\\1°C/" || awk \'{printf "%.1f°C", $1/1000}\' /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo n/a)',
            'LOAD=$(awk \'{printf "%s  %s  %s", $1, $2, $3}\' /proc/loadavg 2>/dev/null || echo n/a)',
          ].join("; "),
          shBanner("Bioversee health", `"$VER"`),
          shBlank(),
          shSection("Summary"),
          shInfoKV("Hardware ", `"$HW"`),
          shInfoKV("Hostname ", `"$HOST"`),
          `if [ "$ST" = active ]; then ${shOkExpr("Bridge   ", `"active (enabled: $EN)"`)}; else ${shFailExpr("Bridge   ", `"$ST (enabled: $EN)"`)}; fi`,
          shInfoKV("IPv4     ", `"\${IPV4:-none}"`),
          `if [ -n "\$IPV6" ]; then ${shInfoKV("IPv6     ", `"\$IPV6"`)}; fi`,
          shInfoKV("Uptime   ", `"$UP"`),
          shInfoKV("Memory   ", `"$MEM"`),
          shInfoKV("Disk /   ", `"$DISK"`),
          shInfoKV("CPU temp ", `"$TEMP"`),
          shInfoKV("Load     ", `"$LOAD (1/5/15 min)"`),
          shBlank(),
          shSection("Bridge detail"),
          shIndent(
            "SYSTEMD_COLORS=1 systemctl --no-pager -l status bioversee-agent.service 2>/dev/null | head -n 14",
          ),
          shBlank(),
          shSection("Interfaces (non-loopback)"),
          shIndent(
            "ip -br addr 2>/dev/null | awk '\$1!=\"lo\"{print}' || ip -br addr",
          ),
          shBlank(),
          shSection("Memory table"),
          shIndent("free -h"),
          shBlank(),
          shSection("Disk table"),
          shIndent("df -h / /boot 2>/dev/null || df -h /"),
          shBlank(),
          shOk("Health check complete — all facts above"),
        ].join("; "),
      },
      {
        id: "services",
        primary: true,
        group: "diagnostics" as const,
        icon: LayersOutline,
        accent: false,
        label: t("controllerPanel.termQuickServices"),
        cmd: [
          [
            'ST=$(systemctl is-active bioversee-agent.service 2>/dev/null || echo missing)',
            'EN=$(systemctl is-enabled bioversee-agent.service 2>/dev/null || echo unknown)',
            'PID=$(systemctl show -p MainPID --value bioversee-agent.service 2>/dev/null || echo 0)',
            'DESC=$(systemctl show -p Description --value bioversee-agent.service 2>/dev/null || echo Bioversee agent)',
            'EXEC=$(systemctl show -p ExecStart --value bioversee-agent.service 2>/dev/null | head -c 120)',
            'USER=$(systemctl show -p User --value bioversee-agent.service 2>/dev/null || echo -)',
            'N=$(systemctl list-units "bioversee*" --all --no-legend --no-pager 2>/dev/null | awk "NF{c++} END{print c+0}")',
          ].join("; "),
          shBanner("Bioversee services"),
          shBlank(),
          shSection("Summary"),
          `if [ "$ST" = active ]; then ${shOkExpr("Agent    ", `"$ST · $DESC"`)}; else ${shFailExpr("Agent    ", `"$ST · $DESC"`)}; fi`,
          shInfoKV("Enabled  ", `"$EN"`),
          shInfoKV("Main PID ", `"\${PID:-—}"`),
          shInfoKV("Runs as  ", `"\${USER:-—}"`),
          shInfoKV("ExecStart", `"\${EXEC:-—}"`),
          shInfoKV("bioversee units loaded", `"$N"`),
          shBlank(),
          shSection("All bioversee* units"),
          shIndent(
            'systemctl list-units "bioversee*" --all --no-pager --no-legend 2>/dev/null | awk \'{printf "%-40s  %-10s  %s\\n", $1, $3, $4}\' || systemctl list-units "bioversee*" --all --no-pager',
          ),
          shBlank(),
          shSection("Installed unit files"),
          shIndent(
            'for f in /etc/systemd/system/bioversee*.service /opt/bioversee-pi/packaging/bioversee*.service; do [ -e "$f" ] || continue; printf "%s  %s\\n" "$(ls -l "$f" | awk \'{print $1,$3,$4,$5,$6,$7,$8}\')" "$f"; done',
          ),
          shBlank(),
          shSection("bioversee-agent.service (full unit)"),
          shIndent(
            "systemctl cat bioversee-agent.service --no-pager 2>/dev/null | head -n 60",
          ),
          shBlank(),
          shOk("Service inventory complete"),
        ].join("; "),
      },
      {
        id: "logs",
        primary: true,
        group: "diagnostics" as const,
        icon: DocumentTextOutline,
        accent: false,
        label: t("controllerPanel.termQuickLogs"),
        cmd: [
          shBanner("Agent logs"),
          shBlank(),
          shSection("Summary"),
          shInfo("Unit     : bioversee-agent.service"),
          shInfo(
            stage === "connected_pty"
              ? "Showing  : last 50 lines, then follow (Ctrl+C to stop)"
              : "Showing  : last 40 lines",
          ),
          shBlank(),
          shSection("Journal"),
          stage === "connected_pty"
            ? "SYSTEMD_COLORS=1 journalctl -u bioversee-agent.service -n 50 -f --output=short-iso"
            : shIndent(
                "SYSTEMD_COLORS=1 journalctl -u bioversee-agent.service -n 40 --no-pager --output=short-iso",
              ),
        ].join("; "),
      },
      {
        id: "ip",
        primary: true,
        group: "network" as const,
        icon: GlobeOutline,
        accent: false,
        label: t("controllerPanel.termQuickIp"),
        cmd: [
          [
            'HOST=$(hostname 2>/dev/null || echo unknown)',
            'IPV4=$(hostname -I 2>/dev/null | tr " " "\\n" | awk \'/^[0-9]+\\./{print; exit}\')',
            'GW=$(ip route 2>/dev/null | awk \'/default/ {print $3; exit}\')',
            'IFACE=$(ip route 2>/dev/null | awk \'/default/ {print $5; exit}\')',
          ].join("; "),
          shBanner("Network addresses"),
          shBlank(),
          shSection("Summary"),
          shInfoKV("Hostname ", `"$HOST"`),
          shOkExpr("Primary  ", `"\${IPV4:-none}  (via \${IFACE:-?})"`),
          shInfoKV("Gateway  ", `"\${GW:-none}"`),
          shBlank(),
          shSection("All addresses"),
          shIndent(
            'hostname -I 2>/dev/null | tr " " "\\n" | awk \'NF{printf "• %s\\n", $0}\'',
          ),
          shBlank(),
          shSection("Interfaces"),
          shIndent("ip -br addr 2>/dev/null || ip addr"),
          shBlank(),
          shSection("Routes"),
          shIndent("ip route 2>/dev/null || route -n"),
          shBlank(),
          shOk("Address scan complete"),
        ].join("; "),
      },
      {
        id: "ping",
        primary: true,
        group: "network" as const,
        icon: RadioOutline,
        accent: false,
        label: t("controllerPanel.termQuickPing"),
        cmd: [
          "GW=$(ip route 2>/dev/null | awk '/default/ {print $3; exit}')",
          "IFACE=$(ip route 2>/dev/null | awk '/default/ {print $5; exit}')",
          shBanner("Network ping"),
          shBlank(),
          shSection("Summary"),
          shInfoKV("Gateway  ", `"\${GW:-none}"`),
          shInfoKV("Via      ", `"\${IFACE:-none}"`),
          shBlank(),
          shSection("Gateway (3 packets)"),
          `if [ -n "\$GW" ]; then ping -c 3 -W 2 "\$GW" | sed 's/^/        /'; else ${shFail("No default gateway")}; fi`,
          shBlank(),
          shSection("Internet (1.1.1.1 then 8.8.8.8)"),
          "(ping -c 2 -W 2 1.1.1.1 || ping -c 2 -W 2 8.8.8.8) | sed 's/^/        /'",
          shBlank(),
          shOk("Ping check complete"),
        ].join("; "),
      },
      {
        // Check GitHub first; only a newer version starts the update. The Pi
        // runs it in its own systemd unit (bioversee-privileged update-start)
        // because the final bridge restart ends this shell session.
        id: "update",
        primary: true,
        group: "bioversee" as const,
        icon: ArrowUpCircleOutline,
        accent: true,
        label: t("controllerPanel.termQuickUpdate"),
        cmd: [
          "B=/opt/bioversee-pi",
          'VER=$(tr -d "[:space:]" <"$B/VERSION" 2>/dev/null || echo unknown)',
          shBanner("Bioversee update", `"$VER"`),
          shBlank(),
          shSection("Summary"),
          shInfoKV("Installed", `"v$VER"`),
          shInfo("Checking GitHub for a newer release…"),
          "CHK=$($B/.venv/bin/bioversee-update check --json 2>/dev/null)",
          [
            `if printf '%s' "$CHK" | grep -q '"update_available": true'; then`,
            `NEW=$(printf '%s' "$CHK" | sed -n 's/.*"remote": "\\([^"]*\\)".*/\\1/p' | head -n 1);`,
            `${shBlank()}; ${shSection("Update")};`,
            `${shWarnExpr("New version ", `"v\$NEW"`)};`,
            `${shInfo("Bridge will restart — reconnect this shell when done.")};`,
            `if U=$(sudo -n $B/bin/bioversee-privileged update-start 2>/dev/null); then`,
            `${shOkExpr("Job      ", `"\$U"`)};`,
            stage === "connected_pty"
              ? `journalctl -u "$U" -f -n 50 --output=cat;`
              : `${shInfoKV("Follow   ", `"journalctl -u \$U"`)};`,
            `else ${shWarn("Older helper — updating in place…")}; sudo -n $B/bin/bioversee-privileged apply-update; fi;`,
            `elif printf '%s' "$CHK" | grep -q '"ok": true'; then`,
            `${shBlank()}; ${shOk("Already on the latest version.")};`,
            `else ${shBlank()}; ${shFail("Could not check GitHub for updates")}; printf '%s\\n' "$CHK" | sed 's/^/        /' | tail -n 5; fi`,
          ].join(" "),
        ].join("; "),
      },
      {
        id: "sys",
        primary: false,
        group: "system" as const,
        icon: SpeedometerOutline,
        accent: false,
        label: t("controllerPanel.termQuickSys"),
        cmd: [
          [
            'HW=$(tr -d "\\0\\n" </proc/device-tree/model 2>/dev/null || uname -m)',
            'UP=$(uptime -p 2>/dev/null | sed "s/^up //" || uptime)',
            'TEMP=$(vcgencmd measure_temp 2>/dev/null | sed -E "s/^temp=([0-9.]+).*/\\1°C/" || awk \'{printf "%.1f°C", $1/1000}\' /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo n/a)',
            'LOAD=$(awk \'{printf "%s / %s / %s", $1, $2, $3}\' /proc/loadavg)',
          ].join("; "),
          shBanner("System & temp"),
          shBlank(),
          shSection("Summary"),
          shInfoKV("Hardware ", `"$HW"`),
          shInfoKV("Kernel   ", `"$(uname -r)"`),
          shInfoKV("Uptime   ", `"$UP"`),
          shInfoKV("CPU temp ", `"$TEMP"`),
          shInfoKV("Load avg ", `"$LOAD (1 / 5 / 15 min)"`),
          shBlank(),
          shSection("Full uname"),
          shIndent("uname -a"),
          shBlank(),
          shOk("System snapshot complete"),
        ].join("; "),
      },
      {
        id: "io",
        primary: false,
        group: "system" as const,
        icon: HardwareChipOutline,
        accent: false,
        label: t("controllerPanel.termQuickIo"),
        cmd:
          platformMeta.family === "revpi"
            ? [
                shBanner("I2C / RevPi I/O"),
                shBlank(),
                shSection("Summary"),
                shInfo("Probing piControl and I2C / GPIO device nodes"),
                shBlank(),
                shSection("Devices"),
                shIndent(
                  "piTest -d 2>/dev/null || ls -la /dev/piControl* /dev/i2c* /dev/gpiochip* 2>/dev/null || echo '(no RevPi/I2C nodes found)'",
                ),
                shBlank(),
                shOk("I/O probe complete"),
              ].join("; ")
            : [
                shBanner("I2C / GPIO"),
                shBlank(),
                shSection("Summary"),
                shInfo("Scanning I2C bus 1 and listing GPIO / 1-wire nodes"),
                shBlank(),
                shSection("Scan / devices"),
                shIndent(
                  "i2cdetect -y 1 2>/dev/null || ls -la /dev/i2c* /dev/gpiochip* /sys/bus/w1/devices 2>/dev/null || echo '(no I2C/GPIO nodes found)'",
                ),
                shBlank(),
                shOk("I/O probe complete"),
              ].join("; "),
      },
      {
        id: "disk",
        primary: false,
        group: "system" as const,
        icon: ServerOutline,
        accent: false,
        label: t("controllerPanel.termQuickDisk"),
        cmd: [
          'MEM=$(free -h | awk \'/^Mem:/{printf "%s used / %s total · %s available", $3, $2, $7}\')',
          'DISK=$(df -h / | awk \'NR==2{printf "%s used / %s (%s full) on %s", $3, $2, $5, $1}\')',
          shBanner("RAM & disk"),
          shBlank(),
          shSection("Summary"),
          shInfoKV("Memory   ", `"$MEM"`),
          shInfoKV("Root disk", `"$DISK"`),
          shBlank(),
          shSection("Memory table"),
          shIndent("free -h"),
          shBlank(),
          shSection("Filesystem table"),
          shIndent("df -h / /boot 2>/dev/null || df -h /"),
          shBlank(),
          shOk("Storage snapshot complete"),
        ].join("; "),
      },
      {
        id: "version",
        primary: false,
        group: "bioversee" as const,
        icon: InformationCircleOutline,
        accent: false,
        label: t("controllerPanel.termQuickVersion"),
        cmd: [
          'VER=$(tr -d "[:space:]" </opt/bioversee-pi/VERSION 2>/dev/null || echo unknown)',
          shBanner("Version / update", `"$VER"`),
          shBlank(),
          shSection("Summary"),
          shInfoKV("Installed", `"v$VER"`),
          shInfoKV("Prefix   ", `"/opt/bioversee-pi"`),
          shBlank(),
          shSection("Binaries"),
          shIndent(
            "ls -la /opt/bioversee-pi/VERSION /opt/bioversee-pi/.venv/bin/bioversee-* 2>/dev/null | head -n 20",
          ),
          shBlank(),
          shSection("Remote check"),
          shIndent(
            "/opt/bioversee-pi/.venv/bin/bioversee-update check 2>/dev/null || echo '(update check unavailable)'",
          ),
          shBlank(),
          shOk("Version check complete"),
        ].join("; "),
      },
      {
        id: "restart",
        primary: false,
        group: "bioversee" as const,
        icon: SyncOutline,
        accent: false,
        label: t("controllerPanel.termQuickRestart"),
        cmd: [
          shBanner("Restart agent"),
          shBlank(),
          shSection("Action"),
          shWarn("Restarting bioversee-agent.service…"),
          "sudo systemctl restart bioversee-agent.service",
          "sleep 1",
          'ST=$(systemctl is-active bioversee-agent.service 2>/dev/null || echo missing)',
          'PID=$(systemctl show -p MainPID --value bioversee-agent.service 2>/dev/null || echo —)',
          shBlank(),
          shSection("Result"),
          `if [ "$ST" = active ]; then ${shOkExpr("Bridge   ", `"$ST  (PID $PID)"`)}; else ${shFailExpr("Bridge   ", `"$ST"`)}; fi`,
          shBlank(),
          shSection("Status detail"),
          shIndent(
            "SYSTEMD_COLORS=1 systemctl --no-pager -l status bioversee-agent.service | head -n 18",
          ),
        ].join("; "),
      },
      {
        id: "clear",
        primary: false,
        group: "shell" as const,
        icon: BackspaceOutline,
        accent: false,
        label: t("controllerPanel.termQuickClear"),
        cmd: "clear",
      },
    ],
    [t, platformMeta.family, stage],
  );

  const primaryMacroGroups = useMemo(() => {
    const primary = quickMacros.filter((m) => m.primary);
    const order = ["diagnostics", "network", "bioversee"] as const;
    return order
      .map((group) => ({
        id: group,
        items: primary.filter((m) => m.group === group),
      }))
      .filter((g) => g.items.length > 0);
  }, [quickMacros]);

  const moreMacroGroups = useMemo(() => {
    const secondary = quickMacros.filter((m) => !m.primary);
    const order = ["system", "bioversee", "shell"] as const;
    return order
      .map((group) => ({
        id: group,
        items: secondary.filter((m) => m.group === group),
      }))
      .filter((g) => g.items.length > 0);
  }, [quickMacros]);

  const sendMacro = useCallback(
    (cmd: string) => {
      if (!canAdmin || !isTerminalVisible) return;
      setMoreOpen(false);
      const term = xtermRef.current;
      term?.focus();
      if (stageRef.current === "connected_pty") {
        void sendPtyInput(device.id, `${cmd}\r`);
        return;
      }
      if (term) term.write(`${cmd}\r\n`);
      fallbackLineRef.current = "";
      void dispatchLegacyRef.current(cmd);
    },
    [canAdmin, isTerminalVisible, device.id],
  );

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!moreWrapRef.current?.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreOpen]);

  useEffect(() => {
    if (!isTerminalVisible) setMoreOpen(false);
  }, [isTerminalVisible]);

  const signinSnippet = authKey
    ? `sudo /opt/bioversee-pi/.venv/bin/bioversee-pair signin --auth-key ${authKey}`
    : "";
  const installSnippet = authKey
    ? `curl -fsSL ${publicSetupUrl()} | sudo bash -s -- --pair ${authKey}`
    : "";

  return (
    <div className="plc-term">
      <header className="plc-term__header">
        <div className="plc-term__bar">
          <div className="plc-term__identity">
            <span
              className={`plc-term__dot${
                isTerminalVisible
                  ? " is-online"
                  : stage === "connecting"
                    ? " is-waking"
                    : ""
              }`}
              aria-hidden
            />
            <span className="plc-term__host-title">{piDisplayName}</span>
            <span className="plc-term__meta">
              {isTerminalVisible
                ? [
                    identity.model || platformMeta.shortLabel,
                    liveSnap?.rttMs != null ? `${liveSnap.rttMs} ms` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : stage === "connecting"
                  ? t("controllerPanel.termWaking", { host: piTargetName })
                  : stage === "disconnected"
                    ? t("controllerPanel.rcSessionEnded", {
                        defaultValue: "Session ended",
                      })
                    : stage === "unlinked"
                      ? t("controllerPanel.rcNotLinked", {
                          defaultValue: "Not linked",
                        })
                      : t("controllerPanel.termOffline")}
            </span>
          </div>

          <div className="plc-term__tools">
            <div className="plc-term__tool-group" role="group">
              {isTerminalVisible && canAdmin ? (
                <>
                  <button
                    type="button"
                    className="plc-term__tool-btn plc-term__tool-btn--icon"
                    onClick={() => void handleNewSession()}
                    title={t("controllerPanel.termResetSession")}
                    aria-label={t("controllerPanel.termResetSession")}
                  >
                    <span className="plc-term__tool-icon" aria-hidden>
                      <RefreshOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="plc-term__tool-btn plc-term__tool-btn--disconnect"
                    onClick={() => void handleDisconnect()}
                  >
                    <span className="plc-term__tool-icon" aria-hidden>
                      <PowerOutline
                        color="currentColor"
                        height="13.5px"
                        width="13.5px"
                      />
                    </span>
                    <span>
                      {t("controllerPanel.rcDisconnect", {
                        defaultValue: "Disconnect",
                      })}
                    </span>
                  </button>
                </>
              ) : null}

              <button
                type="button"
                className={`plc-term__tool-btn plc-term__tool-btn--icon${
                  expanded ? " is-active" : ""
                }`}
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
                <span className="plc-term__tool-icon" aria-hidden>
                  {expanded ? (
                    <ContractOutline
                      color="currentColor"
                      height="14px"
                      width="14px"
                    />
                  ) : (
                    <ExpandOutline
                      color="currentColor"
                      height="14px"
                      width="14px"
                    />
                  )}
                </span>
              </button>
            </div>
          </div>
        </div>

        {isTerminalVisible && canAdmin ? (
          <div
            className="plc-term__toolbar"
            role="toolbar"
            aria-label={t("controllerPanel.termQuickBar")}
          >
            <div className="plc-term__cmd-track">
              {primaryMacroGroups.map((group) => (
                <div key={group.id} className="plc-term__cmd-group">
                  {group.items.map((macro) => {
                    const Icon = macro.icon;
                    return (
                      <button
                        key={macro.id}
                        type="button"
                        className={`plc-term__cmd-btn${
                          macro.accent ? " plc-term__cmd-btn--accent" : ""
                        }`}
                        onClick={() => sendMacro(macro.cmd)}
                      >
                        <span className="plc-term__cmd-icon" aria-hidden>
                          <Icon
                            color="currentColor"
                            height="14px"
                            width="14px"
                          />
                        </span>
                        <span>{macro.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="plc-term__more-wrap" ref={moreWrapRef}>
              <button
                type="button"
                className={`plc-term__cmd-btn plc-term__cmd-btn--more${
                  moreOpen ? " is-open" : ""
                }`}
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                onClick={() => setMoreOpen((open) => !open)}
              >
                <span>{t("controllerPanel.termQuickMore")}</span>
                <span className="plc-term__more-chevron" aria-hidden>
                  <ChevronDownOutline
                    color="currentColor"
                    height="12px"
                    width="12px"
                  />
                </span>
              </button>
              {moreOpen ? (
                <div className="plc-term__more-menu" role="menu">
                  {moreMacroGroups.map((group, groupIdx) => (
                    <div key={group.id} className="plc-term__more-group">
                      {groupIdx > 0 ? (
                        <div
                          className="plc-term__more-sep"
                          role="separator"
                        />
                      ) : null}
                      {group.items.map((macro) => {
                        const Icon = macro.icon;
                        return (
                          <button
                            key={macro.id}
                            type="button"
                            role="menuitem"
                            className="plc-term__more-item"
                            onClick={() => sendMacro(macro.cmd)}
                          >
                            <span className="plc-term__cmd-icon" aria-hidden>
                              <Icon
                                color="currentColor"
                                height="14px"
                                width="14px"
                              />
                            </span>
                            <span>{macro.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      <div className="plc-term__stage">
        {/* Outer frame keeps visual padding; inner host is what FitAddon measures. */}
        <div
          className={`plc-term__canvas${isTerminalVisible ? " is-visible" : ""}`}
          onClick={() => {
            if (isTerminalVisible) xtermRef.current?.focus();
          }}
        >
          <div ref={containerRef} className="plc-term__xterm-host" />
        </div>

        {!isTerminalVisible ? (
          <div className="plc-term__state-wrap">
            {stage === "connecting" ? (
              <div className="plc-term__state-card">
                <span className="plc-term__pulse-dot" aria-hidden />
                <h3 className="plc-term__state-title">
                  {t("controllerPanel.rcWaitingTitle", {
                    host: piTargetName,
                    defaultValue: `Waiting for response from ${piTargetName}…`,
                  })}
                </h3>
                <p className="plc-term__state-body">
                  {t("controllerPanel.rcWaitingBody", {
                    defaultValue:
                      "Establishing an encrypted remote shell session with your device.",
                  })}
                </p>
              </div>
            ) : stage === "disconnected" ? (
              <div className="plc-term__state-card">
                <span className="plc-term__state-glyph" aria-hidden>
                  <TerminalOutline color="currentColor" height="20px" width="20px" />
                </span>
                <h3 className="plc-term__state-title">
                  {t("controllerPanel.rcDisconnectedTitle", {
                    host: piDisplayName,
                    defaultValue: "Remote shell disconnected",
                  })}
                </h3>
                <p className="plc-term__state-body">
                  {exitCode != null
                    ? t("controllerPanel.rcExitedCode", {
                        code: exitCode,
                        defaultValue: `Shell exited with status ${exitCode}.`,
                      })
                    : t("controllerPanel.rcDisconnectedBody", {
                        defaultValue:
                          "Your session with the device has been closed.",
                      })}
                </p>
                {canAdmin ? (
                  <div className="plc-term__state-actions">
                    <button
                      type="button"
                      className="plc-term__primary-btn"
                      onClick={() => void handleNewSession()}
                    >
                      {t("controllerPanel.rcReconnect", {
                        defaultValue: "New remote shell",
                      })}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : stage === "offline" || stage === "blocked" ? (
              <div className="plc-term__state-card">
                <span className="plc-term__state-glyph is-muted" aria-hidden>
                  <TerminalOutline color="currentColor" height="20px" width="20px" />
                </span>
                <h3 className="plc-term__state-title">
                  {stage === "blocked"
                    ? t("controllerPanel.rcBlockedTitle", {
                        host: piTargetName,
                        defaultValue: `Remote shell not ready on ${piTargetName}`,
                      })
                    : t("controllerPanel.rcOfflineTitle", {
                        host: piTargetName,
                        defaultValue: `${piTargetName} is offline`,
                      })}
                </h3>
                <p className="plc-term__state-body">
                  {stage === "blocked"
                    ? t("controllerPanel.rcBlockedBody", {
                        host: piTargetName,
                        defaultValue: `The live bridge is up, but the encrypted shell channel did not open. Retry in a few seconds so the Pi can pick up its live auth key, or update bioversee-agent on ${piTargetName}.`,
                      })
                    : t("controllerPanel.rcOfflineBody", {
                        host: piTargetName,
                        defaultValue: `Make sure ${piTargetName} is powered on and bioversee-agent is running. The Pi's real hostname and shell appear automatically once online.`,
                      })}
                </p>
                {canAdmin ? (
                  <div className="plc-term__state-actions">
                    <button
                      type="button"
                      className="plc-term__primary-btn"
                      onClick={handleRetryConnect}
                    >
                      {t("controllerPanel.rcRetry", {
                        defaultValue: "Try again",
                      })}
                    </button>
                    {stage === "offline" ? (
                      <button
                        type="button"
                        className="plc-term__secondary-btn"
                        disabled={pairBusy}
                        onClick={() => void mintAndCopyCommand("signin")}
                      >
                        {copiedMode === "signin" ? (
                          <CheckmarkOutline
                            color="currentColor"
                            height="14px"
                            width="14px"
                          />
                        ) : (
                          <CopyOutline
                            color="currentColor"
                            height="14px"
                            width="14px"
                          />
                        )}
                        <span>
                          {copiedMode === "signin"
                            ? t("piSetup.copied")
                            : t("controllerPanel.rcCopyAuthKey", {
                                defaultValue: "Copy link command",
                              })}
                        </span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {authKey && stage === "offline" ? (
                  <pre className="plc-term__snippet">{signinSnippet}</pre>
                ) : null}
              </div>
            ) : (
              /* unlinked — Raspberry Pi Connect style onboarding */
              <div className="plc-term__state-card">
                <span className="plc-term__state-glyph" aria-hidden>
                  <TerminalOutline color="currentColor" height="20px" width="20px" />
                </span>
                <h3 className="plc-term__state-title">
                  {t("controllerPanel.rcLinkTitle", {
                    device: device.name,
                    defaultValue: `Connect a Raspberry Pi to ${device.name}`,
                  })}
                </h3>
                <p className="plc-term__state-body">
                  {t("controllerPanel.rcLinkBody", {
                    device: device.name,
                    defaultValue: `Sign in with the Bioversee app on your Pi, or link it from terminal using an auth key — its real hostname and login shell connect automatically.`,
                  })}
                </p>

                {canAdmin ? (
                  <>
                    <div className="plc-term__state-actions">
                      <button
                        type="button"
                        className="plc-term__primary-btn"
                        disabled={pairBusy}
                        onClick={() =>
                          void mintAndCopyCommand(
                            showInstallCmd ? "install" : "signin",
                          )
                        }
                      >
                        {copiedMode ? (
                          <CheckmarkOutline
                            color="currentColor"
                            height="14px"
                            width="14px"
                          />
                        ) : (
                          <CopyOutline
                            color="currentColor"
                            height="14px"
                            width="14px"
                          />
                        )}
                        <span>
                          {copiedMode
                            ? t("piSetup.copied")
                            : showInstallCmd
                              ? t("piSetup.headlessMintBtn")
                              : t("controllerPanel.rcCopyAuthKey", {
                                  defaultValue: "Copy link command",
                                })}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="plc-term__text-btn"
                        onClick={() => setShowInstallCmd((v) => !v)}
                      >
                        {showInstallCmd
                          ? t("controllerPanel.rcAlreadyInstalled", {
                              defaultValue: "Bioversee already installed on Pi",
                            })
                          : t("controllerPanel.rcNeedInstall", {
                              defaultValue: "Need to install Bioversee first?",
                            })}
                      </button>
                    </div>

                    {authKey ? (
                      <pre className="plc-term__snippet">
                        {showInstallCmd ? installSnippet : signinSnippet}
                      </pre>
                    ) : null}
                  </>
                ) : (
                  <p className="plc-term__state-readonly">
                    {t("controllerPanel.termReadOnly")}
                  </p>
                )}
              </div>
            )}
          </div>
        ) : null}
      </div>

      {sendError ? <div className="plc-term__error">{sendError}</div> : null}
    </div>
  );
}
