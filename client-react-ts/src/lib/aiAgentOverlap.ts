/**
 * Overlap and tidiness helpers for Opi's canvas rearrangements (pure, no app state).
 */
import { Position } from "@xyflow/react";
import { routePipe } from "../pages/ControlPanel/blueprint/pipeRoute";
export type Box = { x: number; y: number; w: number; h: number };
const PAD = 40;
const hits = (a: Box, b: Box, pad = PAD) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/** Two segments a-b and c-d cross (proper crossing, shared end points do not count). */
function crosses(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const o = (p: [number, number], q: [number, number], r: [number, number]) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}
/** A segment runs through a box (shrunk a little, so touching an edge does not count). */
function throughBox(a: [number, number], b: [number, number], box: Box): boolean {
  const x0 = box.x + 8, y0 = box.y + 8, x1 = box.x + box.w - 8, y1 = box.y + box.h - 8;
  if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1 || Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y1) return false;
  const inside = (p: [number, number]) => p[0] > x0 && p[0] < x1 && p[1] > y0 && p[1] < y1;
  if (inside(a) || inside(b)) return true;
  const c: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return c.some((p, i) => crosses(a, b, p, c[(i + 1) % 4]!));
}

type Pt = [number, number];
/** A handle on a unit: where it sits inside the unit's box and which way the pipe leaves. */
export type Handle = { x: number; y: number; dx: number; dy: number };
/** A handle, or a way to work it out from where the units are (reactor nozzles turn automatically). */
export type HandleSource = Handle | ((boxes: Map<string, Box>) => Handle | undefined);
/** One pipe between two units, with its handles when they are known. */
export type Pipe = { a: string; b: string; ha?: HandleSource; hb?: HandleSource };
const resolve = (h: HandleSource | undefined, boxes: Map<string, Box>) => (typeof h === "function" ? h(boxes) : h);

const sideOf = (h: Handle): Position =>
  h.dx < 0 ? Position.Left : h.dx > 0 ? Position.Right : h.dy < 0 ? Position.Top : Position.Bottom;

/**
 * Where a pipe runs on the canvas: the very same square-turn route the plant view draws
 * (pipeRoute.ts). Without handles, an L between the unit centres.
 */
export function routeOf(pipe: Pipe, boxes: Map<string, Box>): [Pt, Pt][] {
  const A = boxes.get(pipe.a), B = boxes.get(pipe.b);
  if (!A || !B) return [];
  const ha = resolve(pipe.ha, boxes);
  const hb = resolve(pipe.hb, boxes);
  if (!ha || !hb) {
    const ca: Pt = [A.x + A.w / 2, A.y + A.h / 2];
    const cb: Pt = [B.x + B.w / 2, B.y + B.h / 2];
    const corner: Pt = [cb[0], ca[1]];
    return [[ca, corner], [corner, cb]];
  }
  const route = routePipe(
    { x: A.x + ha.x, y: A.y + ha.y, position: sideOf(ha) },
    { x: B.x + hb.x, y: B.y + hb.y, position: sideOf(hb) },
  );
  const pts = route.points.map((p): Pt => [p.x, p.y]);
  const segs: [Pt, Pt][] = [];
  for (let i = 1; i < pts.length; i++) segs.push([pts[i - 1]!, pts[i]!]);
  return segs;
}

/** Pipes running through a unit they do not belong to. Only the stubs' far ends count. */
function pipeThroughBox(route: [Pt, Pt][], box: Box): boolean {
  // The first and last pieces start inside their own units, so skip them.
  return route.slice(1, -1).some(([u, v]) => throughBox(u, v, box)) || (route.length <= 2 && route.some(([u, v]) => throughBox(u, v, box)));
}

/**
 * How messy a layout is: overlapping units count most, then pipes running through other
 * units, then pipes crossing each other, then a little for the space it takes.
 */
export function layoutMess(boxes: Map<string, Box>, pipes: Pipe[]): { score: number; overlaps: number; through: number } {
  const ids = [...boxes.keys()];
  let overlaps = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) if (hits(boxes.get(ids[i]!)!, boxes.get(ids[j]!)!, 0)) overlaps++;
  }
  const routes = pipes.map((p) => ({ p, r: routeOf(p, boxes) }));
  let through = 0;
  for (const { p, r } of routes) {
    for (const [id, box] of boxes) {
      if (id === p.a || id === p.b) continue;
      if (pipeThroughBox(r, box)) through++;
    }
  }
  let crossings = 0;
  for (let i = 0; i < routes.length; i++) {
    for (let j = i + 1; j < routes.length; j++) {
      const x = routes[i]!, y = routes[j]!;
      if (x.p.a === y.p.a || x.p.a === y.p.b || x.p.b === y.p.a || x.p.b === y.p.b) continue;
      if (x.r.some(([u, v]) => y.r.some(([w, z]) => crosses(u, v, w, z)))) crossings++;
    }
  }
  const all = [...boxes.values()];
  const area = all.length
    ? (Math.max(...all.map((b) => b.x + b.w)) - Math.min(...all.map((b) => b.x))) *
      (Math.max(...all.map((b) => b.y + b.h)) - Math.min(...all.map((b) => b.y)))
    : 0;
  return { score: overlaps * 1000 + through * 40 + crossings * 12 + area / 200_000, overlaps, through };
}

/** Mess that involves one unit: its overlaps, pipes through it, its pipes through others, its crossings. */
function localMess(id: string, boxes: Map<string, Box>, pipes: Pipe[]): number {
  const me = boxes.get(id)!;
  let score = 0;
  for (const [other, box] of boxes) if (other !== id && hits(me, box, 20)) score += 1000;
  const routes = pipes.map((p) => ({ p, r: routeOf(p, boxes) }));
  for (const { p, r } of routes) {
    const own = p.a === id || p.b === id;
    if (!own && pipeThroughBox(r, me)) score += 40;
    if (own) {
      for (const [other, box] of boxes) if (other !== p.a && other !== p.b && pipeThroughBox(r, box)) score += 40;
      for (const q of routes) {
        if (q.p === p || q.p.a === p.a || q.p.a === p.b || q.p.b === p.a || q.p.b === p.b) continue;
        if (r.some(([u, v]) => q.r.some(([w, z]) => crosses(u, v, w, z)))) score += 12;
      }
      // Keep it near what it is piped to.
      if (r.length) {
        const start = r[0]![0];
        const end = r[r.length - 1]![1];
        score += (Math.abs(start[0] - end[0]) + Math.abs(start[1] - end[1])) / 200;
      }
    }
  }
  return score;
}

/**
 * Moves small units off pipes that run through them (and out of the way of their own
 * pipes), to the nearest spot that is clearly tidier. Reactors and units that may not
 * move stay put.
 */
export function relieve(boxes: Map<string, Box>, pipes: Pipe[], movable: (id: string) => boolean): number {
  let moved = 0;
  for (let round = 0; round < 3; round++) {
    let changed = false;
    for (const id of boxes.keys()) {
      if (!movable(id)) continue;
      const box = boxes.get(id)!;
      const start = { x: box.x, y: box.y };
      const here = localMess(id, boxes, pipes);
      if (here < 40) continue;
      let best = { x: start.x, y: start.y, score: here };
      const step = 60;
      for (let r = 1; r <= 6; r++) {
        for (let i = -r; i <= r; i++) {
          for (const [dx, dy] of [[i, -r], [i, r], [-r, i], [r, i]] as const) {
            box.x = start.x + dx * step;
            box.y = start.y + dy * step;
            // A little for distance, so the nearest tidy spot wins.
            const score = localMess(id, boxes, pipes) + Math.hypot(dx, dy) * 0.5;
            if (score < best.score - 5) best = { x: box.x, y: box.y, score };
          }
        }
        if (best.score < 20) break;
      }
      box.x = best.x;
      box.y = best.y;
      if (best.x !== start.x || best.y !== start.y) {
        moved++;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return moved;
}

/**
 * Pushes units apart until nothing overlaps (with a small gap). Units in `fixed` do not move
 * when they meet a unit that may; a unit is always pushed the short way out.
 */
export function separate(boxes: Map<string, Box>, movable: (id: string) => boolean): void {
  const ids = [...boxes.keys()];
  for (let pass = 0; pass < 40; pass++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const ia = ids[i]!, ib = ids[j]!;
        const a = boxes.get(ia)!, b = boxes.get(ib)!;
        if (!hits(a, b)) continue;
        const ma = movable(ia), mb = movable(ib);
        if (!ma && !mb) continue;
        // Move the one that may move (the smaller one if both may).
        const push = !ma ? b : !mb ? a : a.w * a.h <= b.w * b.h ? a : b;
        const other = push === a ? b : a;
        const dxRight = other.x + other.w + PAD - push.x;
        const dxLeft = push.x + push.w + PAD - other.x;
        const dyDown = other.y + other.h + PAD - push.y;
        const dyUp = push.y + push.h + PAD - other.y;
        const best = Math.min(dxRight, dxLeft, dyDown, dyUp);
        if (best === dxRight) push.x += dxRight;
        else if (best === dxLeft) push.x -= dxLeft;
        else if (best === dyDown) push.y += dyDown;
        else push.y -= dyUp;
        moved = true;
      }
    }
    if (!moved) break;
  }
  // Pushing in pairs can bounce a unit between two neighbours. Anything still overlapping
  // goes to the nearest free spot around where it is (rings of 40 px, up to 3000 px away).
  for (const id of ids) {
    if (!movable(id)) continue;
    const box = boxes.get(id)!;
    const clear = (x: number, y: number) => {
      const probe = { ...box, x, y };
      return ids.every((other) => other === id || !hits(probe, boxes.get(other)!));
    };
    if (clear(box.x, box.y)) continue;
    const step = 40;
    let done = false;
    for (let r = 1; r <= 75 && !done; r++) {
      let bestSpot: { x: number; y: number; d: number } | null = null;
      for (let i = -r; i <= r; i++) {
        for (const [dx, dy] of [[i, -r], [i, r], [-r, i], [r, i]] as const) {
          const x = box.x + dx * step, y = box.y + dy * step;
          const d = dx * dx + dy * dy;
          if ((!bestSpot || d < bestSpot.d) && clear(x, y)) bestSpot = { x, y, d };
        }
      }
      if (bestSpot) {
        box.x = bestSpot.x;
        box.y = bestSpot.y;
        done = true;
      }
    }
  }
}
