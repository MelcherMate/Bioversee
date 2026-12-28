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
