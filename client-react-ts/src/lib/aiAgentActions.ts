/**
 * Lets the AI agent start the same fill and drain the "Fill" and "Drain" buttons start.
 *
 * Filling and draining run in the browser, in the reactor's own controller (pipes,
 * pumps and valves are planned, the water is animated, the level is saved). The agent
 * panel therefore does not write anything for them: after the user pressed Allow it
 * asks the controller of that reactor to run its normal procedure.
 */

export type TransferKind = "fill" | "drain";

/**
 * How the start went.
 * - started: the animation runs.
 * - needs_fix: valves or pumps have to be changed first; the app asks the user.
 * - blocked: the way is blocked (closed valve, stopped pump, no source); the app says why.
 * - full / empty: nothing to fill or drain.
 * - busy: a fill or drain is already running.
 * - refused: not allowed or not possible right now.
 */
export type TransferStatus = "started" | "needs_fix" | "blocked" | "full" | "empty" | "busy" | "refused";

export type TransferHandler = {
  fill: (liters: number) => TransferStatus;
  drain: (liters: number) => TransferStatus;
  /** The live water level in % of the tank, also while it is being filled or drained. */
  levelPercent: () => number;
};

const handlers = new Map<string, TransferHandler>();

/** A reactor's controller offers its fill and drain; returns the function that takes it back. */
export function registerTransferHandler(deviceId: string, handler: TransferHandler): () => void {
  handlers.set(deviceId, handler);
  return () => {
    if (handlers.get(deviceId) === handler) handlers.delete(deviceId);
  };
}

/** Where the reactor's water stands right now, in % of the tank; null when it is not on screen. */
export function readTransferLevel(deviceId: string): number | null {
  const handler = handlers.get(deviceId);
  return handler ? handler.levelPercent() : null;
}

/** "unavailable": no reactor with that id is on screen to run it. */
export function runTransfer(deviceId: string, kind: TransferKind, liters: number): TransferStatus | "unavailable" {
  const handler = handlers.get(deviceId);
  if (!handler) return "unavailable";
  return kind === "fill" ? handler.fill(liters) : handler.drain(liters);
}

/** What a shell command printed, or why it could not run. */
export type ShellOutcome =
  | { ok: true; output: string; exitCode: number }
  | { ok: false; reason: "send" | "timeout" };

const SHELL_WAIT_MS = 50_000;
const SHELL_POLL_MS = 1500;
const SHELL_OUTPUT_CHARS = 2000;

/**
 * Runs one command on the controller of a unit through the same channel the Remote
 * Shell tab falls back to: the request is saved on the unit, the Pi runs it and
 * writes the result back. Only called after the user pressed Allow on the exact command.
 */
export async function runShellCommand(deviceId: string, command: string): Promise<ShellOutcome> {
  const [{ supabase }, edge, live] = await Promise.all([
    import("./supabase"),
    import("./edgeController"),
    import("./plcLive"),
  ]);
  const read = async () => {
    const { data } = await supabase.from("devices").select("config").eq("id", deviceId).maybeSingle();
    return (data?.config ?? {}) as Record<string, unknown>;
  };
  const before = await read();
  const seq =
    Math.max(
      edge.parseTerminalState(before)?.last_seq ?? 0,
      edge.parseTerminalRequest(before)?.seq ?? 0,
    ) + 1;
  const id = `cmd-${seq}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await edge.sendTerminalRequest(deviceId, {
      session_until: new Date(Date.now() + 180_000).toISOString(),
      seq,
      cmd_id: id,
      cmd: command,
      timeout_s: 45,
      interrupt_id: null,
      requested_at: new Date().toISOString(),
    });
    void live.nudgePlcDbWake(deviceId).catch(() => {});
  } catch {
    return { ok: false, reason: "send" };
  }
  const deadline = Date.now() + SHELL_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, SHELL_POLL_MS));
    const item = edge.parseTerminalState(await read())?.history.find((h) => h.id === id || h.seq === seq);
    if (item) {
      const output = [item.stdout, item.stderr].filter(Boolean).join("\n").trim();
      return {
        ok: true,
        output: output.length > SHELL_OUTPUT_CHARS ? `${output.slice(0, SHELL_OUTPUT_CHARS)}\n…` : output,
        exitCode: item.exit_code,
      };
    }
  }
  return { ok: false, reason: "timeout" };
}
