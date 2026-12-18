/**
 * Lays out the blocks of a step in rows and draws the wires between them.
 *
 * Every net (one wire, or one rail with several drops) runs on its own
 * horizontal lane in the gap between two rows. Lanes are ordered so wires
 * cross as little as possible. Each end gets the net's numbered marker, so
 * "every ③ is one wire" without having to trace it.
 */
import type { Block, Terminal } from "./manualBlocks";
import type { PdfPage } from "./pdfWriter";
import { drawMarker, INK, WIRE_STYLE, type Pt, type WireKind } from "./manualStyle";

export interface NetEnd {
  block: string;
  term: string;
}

export interface Net {
  id: string;
  kind: WireKind;
  marker: number;
  /** The first end is where the wire starts (the table's left column). */
  ends: NetEnd[];
  /** Plant tag and signal, for signal wires ("DP-101 · Acid dosing"). */
  unit?: string | null;
}

export interface Scene {
  rows: Block[][];
  nets: Net[];
}

interface Placed {
  block: Block;
  x: number;
  y: number;
}

interface ChannelLayout {
  top: number;
  height: number;
  /** Net id -> lane y (relative to the scene). */
  lanes: Map<string, number>;
}

export interface SceneLayout {
  width: number;
  height: number;
  placed: Map<string, Placed>;
  channels: ChannelLayout[];
  netChannel: Map<string, number>;
}

const LANE_GAP = 9;
/** Room for two staggered rows of markers next to each row of terminals. */
const MARKER_BAND = 30;
const ROW_GAP_MIN = 14;
const MARKER_R = 6;

function findTerminal(block: Block, id: string): Terminal | null {
  return block.terminals.find((t) => t.id === id) ?? null;
}

/** Absolute exit point of a net end, or null if it is missing. */
function exitPoint(layout: SceneLayout, end: NetEnd): Pt | null {
  const pl = layout.placed.get(end.block);
  if (!pl) return null;
  const t = findTerminal(pl.block, end.term);
  if (!t) return null;
  const last = t.path[t.path.length - 1]!;
  return [pl.x + last[0], pl.y + last[1]];
}

function absPath(layout: SceneLayout, end: NetEnd): Pt[] {
  const pl = layout.placed.get(end.block);
  const t = pl ? findTerminal(pl.block, end.term) : null;
  if (!pl || !t) return [];
  return t.path.map(([x, y]) => [pl.x + x, pl.y + y] as Pt);
}

function endSide(layout: SceneLayout, end: NetEnd): "top" | "bottom" | null {
  const pl = layout.placed.get(end.block);
  const t = pl ? findTerminal(pl.block, end.term) : null;
  return t?.side ?? null;
}

// ---------------------------------------------------------------------------
// Lane order (fewest crossings)
// ---------------------------------------------------------------------------

interface LaneNet {
  id: string;
  /** Exit x of ends coming down from the row above. */
  tops: number[];
  /** Exit x of ends coming up from the row below. */
  bottoms: number[];
  minX: number;
  maxX: number;
  rail: boolean;
}

function crossings(order: readonly LaneNet[]): number {
  let c = 0;
  for (let i = 0; i < order.length; i++) {
    for (let j = 0; j < order.length; j++) {
      if (i === j) continue;
      const a = order[i]!;
      const b = order[j]!;
      // a's drops from above cross b's lane when b is higher; a's drops from
      // below cross it when b is lower.
      const xs = j < i ? a.tops : a.bottoms;
      for (const x of xs) {
        if (x > b.minX + 0.5 && x < b.maxX - 0.5) c++;
      }
    }
  }
  return c;
}

function orderLanes(nets: LaneNet[]): LaneNet[] {
  const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  let order = [...nets].sort((a, b) => {
    if (a.rail !== b.rail) return a.rail ? 1 : -1;
    return mean(a.tops.length ? a.tops : a.bottoms) - mean(b.tops.length ? b.tops : b.bottoms);
  });
  let best = crossings(order);
  for (let round = 0; round < 24 && best > 0; round++) {
    let improved = false;
    for (let i = 0; i < order.length; i++) {
      for (let j = 0; j < order.length; j++) {
        if (i === j) continue;
        const next = [...order];
        const [moved] = next.splice(i, 1);
        next.splice(j, 0, moved!);
        const c = crossings(next);
        if (c < best) {
          best = c;
          order = next;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return order;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function layoutScene(scene: Scene, width: number): SceneLayout {
  const placed = new Map<string, Placed>();
  const rowOf = new Map<string, number>();
  scene.rows.forEach((row, r) => row.forEach((b) => rowOf.set(b.id, r)));

  // Which gap between rows each net runs in.
  const netChannel = new Map<string, number>();
  const sideOf = (end: NetEnd): "top" | "bottom" | null => {
    for (const row of scene.rows) {
      const b = row.find((x) => x.id === end.block);
      if (b) return findTerminal(b, end.term)?.side ?? null;
    }
    return null;
  };
  for (const net of scene.nets) {
    const chans = net.ends
      .map((e) => {
        const r = rowOf.get(e.block);
        const side = sideOf(e);
        if (r === undefined || !side) return null;
        return side === "bottom" ? r : r - 1;
      })
      .filter((c): c is number => c !== null && c >= 0);
    if (chans.length) netChannel.set(net.id, Math.min(...chans));
  }

  const laneCount = (c: number) => scene.nets.filter((n) => netChannel.get(n.id) === c).length;

  let y = 0;
  const channels: ChannelLayout[] = [];
  scene.rows.forEach((row, r) => {
    const total = row.reduce((s, b) => s + b.w, 0);
    const n = row.length;
    const gap = n > 1 ? Math.max(8, Math.min(26, (width - total) / (n - 1))) : 0;
    let x = (width - (total + gap * (n - 1))) / 2;
    const rowH = Math.max(0, ...row.map((b) => b.h));
    for (const b of row) {
      placed.set(b.id, { block: b, x, y });
      x += b.w + gap;
    }
    y += rowH;
    if (r < scene.rows.length - 1) {
      const lanes = laneCount(r);
      const h = lanes > 0 ? MARKER_BAND * 2 + (lanes - 1) * LANE_GAP : ROW_GAP_MIN;
      channels.push({ top: y, height: h, lanes: new Map() });
      y += h;
    }
  });

  const layout: SceneLayout = { width, height: y, placed, channels, netChannel };

  // Lane order per channel.
  channels.forEach((ch, c) => {
    const nets = scene.nets.filter((n) => netChannel.get(n.id) === c);
    const laneNets: LaneNet[] = nets.map((net) => {
      const tops: number[] = [];
      const bottoms: number[] = [];
      const xs: number[] = [];
      for (const e of net.ends) {
        const p = exitPoint(layout, e);
        const side = endSide(layout, e);
        if (!p || !side) continue;
        xs.push(p[0]);
        (side === "bottom" ? tops : bottoms).push(p[0]);
      }
      return {
        id: net.id,
        tops,
        bottoms,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        rail: net.ends.length > 2 || net.kind !== "signal",
      };
    });
    orderLanes(laneNets).forEach((ln, i) => {
      ch.lanes.set(ln.id, ch.top + MARKER_BAND + i * LANE_GAP);
    });
  });

  return layout;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

export function drawScene(page: PdfPage, scene: Scene, layout: SceneLayout, ox: number, oy: number): void {
  const used = new Map<string, Set<string>>();
  for (const net of scene.nets) {
    for (const e of net.ends) {
      if (!used.has(e.block)) used.set(e.block, new Set());
      used.get(e.block)!.add(e.term);
    }
  }
  for (const pl of layout.placed.values()) {
    pl.block.draw(page, ox + pl.x, oy + pl.y, used.get(pl.block.id) ?? new Set());
  }

  const markers: { x: number; band: "upper" | "lower"; channel: number; n: number }[] = [];
  const dots: Pt[] = [];

  for (const net of scene.nets) {
    const c = layout.netChannel.get(net.id);
    if (c === undefined) continue;
    const laneY = layout.channels[c]!.lanes.get(net.id);
    if (laneY === undefined) continue;
    const style = { ...WIRE_STYLE[net.kind], lineCap: "round" as const, lineJoin: "round" as const };
    const legs = net.ends
      .map((e) => ({ path: absPath(layout, e), side: endSide(layout, e) }))
      .filter((l) => l.path.length > 0 && l.side);
    const toPage = (pts: Pt[]): [number, number][] => pts.map(([x, yy]) => [ox + x, oy + yy]);

    if (legs.length === 2) {
      const a = legs[0]!.path;
      const b = legs[1]!.path;
      const ax = a[a.length - 1]![0];
      const bx = b[b.length - 1]![0];
      page.polyline(toPage([...a, [ax, laneY], [bx, laneY], ...[...b].reverse()]), style);
    } else {
      const xs = legs.map((l) => l.path[l.path.length - 1]![0]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      if (maxX - minX > 0.5) page.line(ox + minX, oy + laneY, ox + maxX, oy + laneY, style);
      for (const l of legs) {
        const ex = l.path[l.path.length - 1]![0];
        page.polyline(toPage([...l.path, [ex, laneY]]), style);
      }
      const count = new Map<number, number>();
      for (const x of xs) count.set(Math.round(x), (count.get(Math.round(x)) ?? 0) + 1);
      for (const x of xs) {
        const interior = x > minX + 0.5 && x < maxX - 0.5;
        if (interior || (count.get(Math.round(x)) ?? 0) > 1) dots.push([x, laneY]);
      }
    }

    for (const l of legs) {
      const ex = l.path[l.path.length - 1]![0];
      markers.push({ x: ex, band: l.side === "bottom" ? "upper" : "lower", channel: c, n: net.marker });
    }
  }

  for (const [x, yy] of dots) page.circle(ox + x, oy + yy, 2.1, { fill: INK });

  // Markers in two staggered tiers next to each terminal row.
  const groups = new Map<string, typeof markers>();
  for (const m of markers) {
    const key = `${m.channel}:${m.band}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.x - b.x);
    let lastX = -1e9;
    let lastTier = 1;
    for (const m of list) {
      const ch = layout.channels[m.channel]!;
      const tier = m.x - lastX < MARKER_R * 2 + 1.5 ? (lastTier === 0 ? 1 : 0) : 0;
      const off = tier === 0 ? 11 : 24;
      const yy = m.band === "upper" ? ch.top + off : ch.top + ch.height - off;
      drawMarker(page, ox + m.x, oy + yy, m.n, MARKER_R);
      lastX = m.x;
      lastTier = tier;
    }
  }
}

/** Block name and terminal label of a net end, for the tables. */
export function endText(scene: Scene, end: NetEnd): { name: string; label: string } {
  for (const row of scene.rows) {
    const b = row.find((x) => x.id === end.block);
    if (b) {
      const t = findTerminal(b, end.term);
      return { name: b.name, label: t?.label ?? end.term };
    }
  }
  return { name: end.block, label: end.term };
}
