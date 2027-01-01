/**
 * Overlap and tidiness helpers for Opi's canvas rearrangements (pure, no app imports).
 */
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

/**
 * How messy a layout is: overlapping units count most, then pipes running through other
 * units, then pipes crossing each other, then a little for the space it takes. Pipes are
 * estimated as L-shaped runs between unit centres (the canvas draws them orthogonally).
 */
export function layoutMess(boxes: Map<string, Box>, pipes: { a: string; b: string }[]): { score: number; overlaps: number } {
  const ids = [...boxes.keys()];
  let overlaps = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) if (hits(boxes.get(ids[i]!)!, boxes.get(ids[j]!)!, 0)) overlaps++;
  }
  const centre = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];
  const segs: { a: string; b: string; s: [[number, number], [number, number]][] }[] = [];
  for (const p of pipes) {
    const A = boxes.get(p.a), B = boxes.get(p.b);
    if (!A || !B) continue;
    const ca = centre(A), cb = centre(B);
    const corner: [number, number] = [cb[0], ca[1]];
    segs.push({ a: p.a, b: p.b, s: [[ca, corner], [corner, cb]] });
  }
  let through = 0;
  for (const seg of segs) {
    for (const [id, box] of boxes) {
      if (id === seg.a || id === seg.b) continue;
      if (seg.s.some(([u, v]) => throughBox(u, v, box))) through++;
    }
  }
  let crossings = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const x = segs[i]!, y = segs[j]!;
      if (x.a === y.a || x.a === y.b || x.b === y.a || x.b === y.b) continue;
      if (x.s.some(([u, v]) => y.s.some(([w, z]) => crosses(u, v, w, z)))) crossings++;
    }
  }
  const all = [...boxes.values()];
  const area = all.length
    ? (Math.max(...all.map((b) => b.x + b.w)) - Math.min(...all.map((b) => b.x))) *
      (Math.max(...all.map((b) => b.y + b.h)) - Math.min(...all.map((b) => b.y)))
    : 0;
  return { score: overlaps * 1000 + through * 40 + crossings * 12 + area / 200_000, overlaps };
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
