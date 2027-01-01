/**
 * Automatic nozzle directions for reactors on the plant view. The feed inlet (lid),
 * the bottom outlet and the lid dose inlet each point the way that lets the pipe to
 * the unit on the other end run with the fewest corners. Nobody sets them by hand.
 *
 * Canvas pipes leave a port straight and run orthogonally, so for a port facing `d`
 * and a target point: 0 corners when the target is straight ahead, 1 when it is
 * ahead and off to one side, 2 when it is behind.
 */
import { layoutFromGeometry, type PipePort } from "../components/Canvas/bioreactorLayout";
import { layoutMembraneReactor } from "../components/membrane-bioreactor/membraneReactorLayout";
import {
  defaultBioreactorGeometry,
  parseBioreactorConfig,
  toBioreactorConfigPatch,
  type BioreactorPiping,
  type DoseDirection,
  type PipeDirection,
} from "./bioreactorGeometry";
import { parseMembraneReactorConfig, toMembraneReactorConfigPatch } from "./membraneReactorConfig";

/** Same scale the reactor nodes draw at (ReactorNode REACTOR_SCALE). */
const SCALE = 0.6;
const NOZZLE_DIRS: PipeDirection[] = ["straight", "left", "right"];
const DOSE_DIRS: DoseDirection[] = ["up", "right", "left"];

export type Box = { x: number; y: number; w: number; h: number };
/** The unit at the other end of one reactor handle. */
export type PipePeer = { handle: "inlet" | "outlet" | "dose"; box: Box };

const SIDE_VECTOR: Record<PipePort["side"], [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1],
};

function portsFor(type: string, config: Record<string, unknown>, piping: BioreactorPiping) {
  if (type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(config);
    const l = layoutMembraneReactor(cfg.architecture, piping);
    return { ports: l.ports, offsetX: 0, offsetY: 0, centreX: undefined as number | undefined };
  }
  const cfg = parseBioreactorConfig(config);
  const l = layoutFromGeometry(defaultBioreactorGeometry(), cfg.vessel_shape, piping, cfg.ports);
  return {
    ports: l.ports,
    offsetX: l.wrapperMarginLeft,
    offsetY: l.wrapperMarginTop,
    centreX: (l.wrapperMarginLeft + l.cardWidth / 2) * SCALE,
  };
}

/** The reactor's config with other nozzle directions (same shape the settings save). */
export function withPiping(type: string, config: Record<string, unknown>, piping: BioreactorPiping): Record<string, unknown> {
  if (type === "membrane_bioreactor") {
    return { ...config, ...toMembraneReactorConfigPatch({ ...parseMembraneReactorConfig(config), piping }) };
  }
  return { ...config, ...toBioreactorConfigPatch({ ...parseBioreactorConfig(config), piping }) };
}

/**
 * The part of a reactor node that is really drawn solid: the vessel plus the lid
 * instruments above it (node-local canvas px). The node box around it is much wider
 * (room for jacket and nozzle pipes), and other units may stand in that empty room.
 */
export function reactorBody(type: string, config: Record<string, unknown>): { dx: number; dy: number; w: number; h: number } {
  if (type === "membrane_bioreactor") {
    const cfg = parseMembraneReactorConfig(config);
    const l = layoutMembraneReactor(cfg.architecture, cfg.piping);
    return { dx: 0, dy: 0, w: l.cardWidth * SCALE, h: l.cardHeight * SCALE };
  }
  const cfg = parseBioreactorConfig(config);
  const l = layoutFromGeometry(defaultBioreactorGeometry(), cfg.vessel_shape, cfg.piping, cfg.ports);
  const LID_ITEMS = 90; // lid sensors and the dose valve stand about this high
  const left = l.wrapperMarginLeft + l.vessel.left;
  const top = l.wrapperMarginTop + l.vessel.top - LID_ITEMS;
  return {
    dx: left * SCALE,
    dy: top * SCALE,
    w: (l.vessel.right - l.vessel.left) * SCALE,
    h: (l.vessel.bottom - l.vessel.top + LID_ITEMS) * SCALE,
  };
}

/** Every pipe handle of a reactor, in its node's own canvas px, with the way the pipe leaves. */
export function reactorPortPoints(
  type: string,
  config: Record<string, unknown>
): Record<string, { x: number; y: number; dx: number; dy: number }> {
  const piping =
    type === "membrane_bioreactor" ? parseMembraneReactorConfig(config).piping : parseBioreactorConfig(config).piping;
  const { ports, offsetX, offsetY } = portsFor(type, config, piping);
  const out: Record<string, { x: number; y: number; dx: number; dy: number }> = {};
  for (const [id, port] of Object.entries(ports) as [string, PipePort][]) {
    const [dx, dy] = SIDE_VECTOR[port.side];
    out[id] = { x: (offsetX + port.x) * SCALE, y: (offsetY + port.y) * SCALE, dx, dy };
  }
  return out;
}

/** Corners (weighted) a pipe from this port to the peer needs, plus a little for its length. */
function cost(port: PipePort, offsetX: number, offsetY: number, at: { x: number; y: number }, peer: Box): number {
  const px = at.x + (offsetX + port.x) * SCALE;
  const py = at.y + (offsetY + port.y) * SCALE;
  // Where the peer's pipe would join: the point of its box nearest to the port.
  const tx = Math.min(Math.max(px, peer.x), peer.x + peer.w);
  const ty = Math.min(Math.max(py, peer.y), peer.y + peer.h);
  const [dx, dy] = SIDE_VECTOR[port.side];
  const vx = tx - px;
  const vy = ty - py;
  const along = vx * dx + vy * dy;
  const across = Math.abs(vx * dy - vy * dx);
  const corners = along > 12 ? (across < 8 ? 0 : 1) : 2;
  return corners * 100 + (Math.abs(vx) + Math.abs(vy)) / 100;
}

/**
 * The best piping for a reactor at `at` (its top-left on the canvas) given the units
 * its inlet, outlet and dose ports are piped to. Ports without a pipe keep their
 * current direction. Returns null when nothing would change.
 */
export function autoReactorPiping(
  type: string,
  config: Record<string, unknown>,
  at: { x: number; y: number },
  peers: PipePeer[]
): BioreactorPiping | null {
  if (type !== "bioreactor" && type !== "membrane_bioreactor") return null;
  const current =
    type === "membrane_bioreactor"
      ? parseMembraneReactorConfig(config).piping
      : parseBioreactorConfig(config).piping;
  const next: BioreactorPiping = { ...current };
  for (const handle of ["inlet", "outlet"] as const) {
    const peer = peers.find((p) => p.handle === handle);
    if (!peer) continue;
    let best: { dir: PipeDirection; score: number } | null = null;
    for (const dir of NOZZLE_DIRS) {
      const trial = { ...next, [handle]: dir };
      const { ports, offsetX, offsetY } = portsFor(type, config, trial);
      // Straight is the plainest drawing: it wins a tie.
      const score = cost(ports[handle], offsetX, offsetY, at, peer.box) + (dir === "straight" ? 0 : 1);
      if (!best || score < best.score) best = { dir, score };
    }
    next[handle] = best!.dir;
  }
  const dosePeer = type === "bioreactor" ? peers.find((p) => p.handle === "dose") : undefined;
  if (dosePeer) {
    let best: { dir: DoseDirection; score: number } | null = null;
    for (const dir of DOSE_DIRS) {
      const trial = { ...next, dose: dir };
      const { ports, offsetX, offsetY, centreX } = portsFor(type, config, trial);
      const port = ports.dose;
      let score = cost(port, offsetX, offsetY, at, dosePeer.box);
      // A sideways nipple pointing at the reactor centre runs under the stirrer motor;
      // a sideways pipe at valve height also runs past the other lid instruments.
      if (dir !== "up" && centreX !== undefined) {
        const portX = at.x + (offsetX + port.x) * SCALE;
        const peerX = dosePeer.box.x + dosePeer.box.w / 2;
        const centre = at.x + centreX;
        const crossesMotor = (dir === "right" && portX < centre && peerX > centre) || (dir === "left" && portX > centre && peerX < centre);
        score += 10 + (crossesMotor ? 30 : 0);
      }
      if (!best || score < best.score) best = { dir, score };
    }
    if (best!.dir === "right") delete next.dose;
    else next.dose = best!.dir;
  }
  const same =
    next.inlet === current.inlet && next.outlet === current.outlet && (next.dose ?? "right") === (current.dose ?? "right");
  return same ? null : next;
}
