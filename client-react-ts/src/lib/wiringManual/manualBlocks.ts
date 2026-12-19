/**
 * Flat front views of everything a manual step wires: controller headers,
 * I/O boards, supplies and the plant devices. Each block knows where its
 * terminals are, so the router can draw wires to them.
 *
 * Pin names and orders come from boardPinouts.json (via boardLayout), the
 * same tables the website and the Pi app draw their boards from.
 */
import { boardSpec, type BoardPin } from "../boardLayout";
import type { PlanModuleType } from "../plcWiringPlan";
import { measureText, type PdfPage } from "./pdfWriter";
import {
  drawScrew,
  fillTextSafe,
  FILL,
  FILL_DARK,
  GREY,
  GREY_DARK,
  GREY_LIGHT,
  INK,
  INK_SOFT,
  PAPER,
  type Pt,
} from "./manualStyle";

export type Side = "top" | "bottom";
export type TerminalKind = "pin" | "screw" | "lead";

export interface Terminal {
  id: string;
  /** Contact point first, exit at the block edge last (relative to the block). */
  path: Pt[];
  side: Side;
  kind: TerminalKind;
  /** Printed name, used in the tables ("11 · GPIO17", "IN1", "COM"). */
  label: string;
}

export interface Block {
  id: string;
  /** Name in the tables ("Pi", "ADS1115 #1", "RELAY 1"). */
  name: string;
  /**
   * Name in step titles: the plant tag for field devices, null for supplies
   * and resistors (left out). Boards leave it unset and use `name`.
   */
  heading?: string | null;
  w: number;
  h: number;
  terminals: Terminal[];
  draw(page: PdfPage, x: number, y: number, used: ReadonlySet<string>): void;
}

function term(
  id: string,
  label: string,
  side: Side,
  kind: TerminalKind,
  path: Pt[]
): Terminal {
  return { id, label, side, kind, path };
}

/** Terminals in a row along the top or bottom edge, with their contact point. */
function edgeRow(
  items: readonly { id: string; label: string }[],
  side: Side,
  x0: number,
  pitch: number,
  contactY: number,
  edgeY: number,
  kind: TerminalKind
): Terminal[] {
  return items.map((it, i) => {
    const x = x0 + i * pitch;
    return term(it.id, it.label, side, kind, [
      [x, contactY],
      [x, edgeY],
    ]);
  });
}

function caption(
  page: PdfPage,
  cx: number,
  y: number,
  title: string,
  sub: string | null,
  maxWidth: number
): void {
  fillTextSafe(page, title, cx, y, { size: 7.6, font: "bold", maxWidth, align: "center" });
  if (sub) {
    fillTextSafe(page, sub, cx, y + 9, {
      size: 6.6,
      font: "regular",
      color: GREY_DARK,
      maxWidth,
      align: "center",
    });
  }
}

// ---------------------------------------------------------------------------
// Dual-row headers: Raspberry Pi J8 (2 × 20) and MCP23017 (DIP-28)
// ---------------------------------------------------------------------------

/**
 * A 2-row header seen from above, pins numbered inside their circles.
 * L pins (odd on the Pi) are the lower row, R pins (even) the upper row, as
 * on the Raspberry Pi with its header at the top edge. Wires leave at the
 * `exit` side; a wire from the far row runs between the near-row pins.
 */
export function headerBlock(opts: {
  id: string;
  name: string;
  board: "gpio" | "mcp23017";
  pitch: number;
  title: string;
  exit: Side;
  /** Print pin names instead of numbers (DIP chips). */
  names?: boolean;
}): Block {
  const spec = boardSpec(opts.board as PlanModuleType);
  const pins: BoardPin[] = spec?.pins ?? [];
  const cols = spec?.rows ?? 20;
  const p = opts.pitch;
  const r = Math.min(6.6, p * 0.31);
  const padX = 14;
  const titleW = 34;
  const w = padX * 2 + titleW + cols * p;
  const rowGap = r * 2 + 4.6;
  const yOuter = 14;
  const yInner = yOuter + rowGap;
  const h = yInner + 17;
  const x0 = padX + titleW + p / 2;

  const colX = (row: number) => x0 + row * p;
  const down = opts.exit === "bottom";
  const terminals = pins.map((pin) => {
    const x = colX(pin.row);
    const label = opts.names ? pin.name : `${pin.n} · ${pin.name}`;
    const y = pin.side === "L" ? yInner : yOuter;
    // The row nearest the exit goes straight out; the far row jogs between pins.
    const near = down ? pin.side === "L" : pin.side === "R";
    const edge = down ? h : 0;
    if (near) {
      return term(String(pin.n), label, opts.exit, "pin", [
        [x, down ? y + r : y - r],
        [x, edge],
      ]);
    }
    const jogY = down ? y + rowGap * 0.62 : y - rowGap * 0.62;
    const len = Math.hypot(p / 2, jogY - y);
    return term(String(pin.n), label, opts.exit, "pin", [
      [x + ((p / 2) * r) / len, y + ((jogY - y) * r) / len],
      [x + p / 2, jogY],
      [x + p / 2, edge],
    ]);
  });

  return {
    id: opts.id,
    name: opts.name,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      // Board edge with the header on it.
      page.roundRect(bx, by, w, h, 5, { fill: FILL, stroke: INK, lineWidth: 0.9 });
      page.roundRect(bx + padX + titleW - 4, by + yOuter - r - 3.5, cols * p + 8, rowGap + r * 2 + 7, 3, {
        fill: PAPER,
        stroke: GREY_DARK,
        lineWidth: 0.75,
      });
      fillTextSafe(page, opts.title, bx + padX - 2, by + yOuter + rowGap / 2 + 2.6, {
        size: 7.4,
        font: "bold",
        maxWidth: titleW,
      });
      for (const pin of pins) {
        const x = bx + colX(pin.row);
        const y = by + (pin.side === "L" ? yInner : yOuter);
        const on = used.has(String(pin.n));
        const square = pin.n === 1;
        if (square) {
          page.rect(x - r, y - r, r * 2, r * 2, {
            fill: on ? INK : PAPER,
            stroke: INK,
            lineWidth: 0.9,
          });
        } else {
          page.circle(x, y, r, {
            fill: on ? INK : PAPER,
            stroke: on ? INK : GREY_LIGHT,
            lineWidth: on ? 0.9 : 0.7,
          });
        }
        const text = opts.names ? pin.name : String(pin.n);
        fillTextSafe(page, text, x, y + 2.3, {
          size: opts.names ? Math.min(4.6, r * 0.72) : Math.min(6.4, r * 0.98),
          font: "bold",
          color: on ? PAPER : GREY,
          maxWidth: r * 2.1,
          align: "center",
        });
      }
    },
  };
}

// ---------------------------------------------------------------------------
// I²C breakouts: ADS1115 / MCP4728 (one 10-pin row)
// ---------------------------------------------------------------------------

export function breakoutBlock(opts: {
  id: string;
  name: string;
  board: "ads1115" | "mcp4728";
  address: string | null;
  side: Side;
  pitch: number;
  /** Extra line under the chip name, e.g. "0–10 V". */
  note?: string;
}): Block {
  const spec = boardSpec(opts.board);
  const pins = [...(spec?.pins ?? [])].sort((a, b) => a.row - b.row);
  const p = opts.pitch;
  const pad = 14;
  const w = pad * 2 + pins.length * p;
  const h = 60;
  const top = opts.side === "top";
  const contactY = top ? 10 : h - 10;
  const x0 = pad + p / 2;
  const terminals = edgeRow(
    pins.map((pin) => ({ id: pin.name, label: pin.name })),
    opts.side,
    x0,
    p,
    contactY,
    top ? 0 : h,
    "pin"
  );
  return {
    id: opts.id,
    name: opts.name,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      page.roundRect(bx, by, w, h, 4, { fill: FILL, stroke: INK, lineWidth: 0.9 });
      // Mounting holes at the far edge.
      const holeY = by + (top ? h - 9 : 9);
      page.circle(bx + 8, holeY, 3, { fill: PAPER, stroke: GREY_DARK, lineWidth: 0.7 });
      page.circle(bx + w - 8, holeY, 3, { fill: PAPER, stroke: GREY_DARK, lineWidth: 0.7 });
      // Chip.
      const chipW = Math.min(64, w * 0.34);
      const chipY = by + (top ? 30 : 7);
      page.roundRect(bx + w / 2 - chipW / 2, chipY, chipW, 17, 1.5, {
        fill: INK_SOFT,
        stroke: INK,
        lineWidth: 0.7,
      });
      fillTextSafe(page, spec?.chip ?? opts.board.toUpperCase(), bx + w / 2, chipY + 11.3, {
        size: 6.6,
        font: "bold",
        color: PAPER,
        maxWidth: chipW - 4,
        align: "center",
      });
      const info = [opts.address, opts.note].filter(Boolean).join(" · ");
      if (info) {
        fillTextSafe(page, info, bx + w / 2, by + (top ? 56 : 33.5), {
          size: 6.6,
          font: "bold",
          color: INK,
          maxWidth: w - 30,
          align: "center",
        });
      }
      terminals.forEach((t) => {
        const [cx, cy] = t.path[0]!;
        const on = used.has(t.id);
        page.circle(bx + cx, by + cy, 3.4, {
          fill: on ? INK : PAPER,
          stroke: on ? INK : GREY_DARK,
          lineWidth: 0.8,
        });
        fillTextSafe(page, t.label, bx + cx, by + cy + (top ? 11.5 : -6.5), {
          size: 5.6,
          font: on ? "bold" : "regular",
          color: on ? INK : GREY,
          maxWidth: p + 2,
          align: "center",
        });
      });
    },
  };
}

// ---------------------------------------------------------------------------
// 8-channel relay board: input header and relay contacts
// ---------------------------------------------------------------------------

const RELAY_IN = ["GND", "IN1", "IN2", "IN3", "IN4", "IN5", "IN6", "IN7", "IN8", "VCC"];

export function relayInputBlock(opts: { id: string; name: string; pitch: number }): Block {
  const p = opts.pitch;
  const pad = 16;
  const jumperW = 46;
  const w = pad * 2 + RELAY_IN.length * p + jumperW;
  const h = 64;
  const x0 = pad + p / 2;
  const terminals = edgeRow(
    RELAY_IN.map((id) => ({ id, label: id })),
    "top",
    x0,
    p,
    10,
    0,
    "pin"
  );
  return {
    id: opts.id,
    name: opts.name,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      page.roundRect(bx, by, w, h, 4, { fill: FILL, stroke: INK, lineWidth: 0.9 });
      terminals.forEach((t, i) => {
        const [cx, cy] = t.path[0]!;
        const on = used.has(t.id);
        page.rect(bx + cx - 3.2, by + cy - 3.2, 6.4, 6.4, {
          fill: on ? INK : PAPER,
          stroke: on ? INK : GREY_DARK,
          lineWidth: 0.75,
        });
        fillTextSafe(page, t.label, bx + cx, by + cy + 12.5, {
          size: 5.6,
          font: on ? "bold" : "regular",
          color: on ? INK : GREY,
          maxWidth: p + 2,
          align: "center",
        });
        // Optocoupler + LED behind each input.
        if (i >= 1 && i <= 8) {
          page.rect(bx + cx - 4.5, by + 33, 9, 7, { fill: INK_SOFT, stroke: INK, lineWidth: 0.5 });
          page.circle(bx + cx, by + 48, 2, { fill: PAPER, stroke: GREY_DARK, lineWidth: 0.6 });
        }
      });
      // JD-VCC jumper: keep the cap on VCC – JD-VCC.
      const jx = bx + w - pad - jumperW + 8;
      const jy = by + 10;
      for (let k = 0; k < 3; k++) {
        page.rect(jx + k * 11 - 2.6, jy - 2.6, 5.2, 5.2, {
          fill: PAPER,
          stroke: GREY_DARK,
          lineWidth: 0.7,
        });
      }
      page.roundRect(jx - 5, jy - 5, 21, 10, 2, { fill: INK, stroke: INK, lineWidth: 0.6 });
      fillTextSafe(page, "JD-VCC", jx + 11, jy + 14.5, {
        size: 5.4,
        font: "regular",
        color: GREY_DARK,
        maxWidth: 40,
        align: "center",
      });
      fillTextSafe(page, opts.name, bx + w - pad - jumperW / 2 + 4, by + h - 9, {
        size: 7.4,
        font: "bold",
        maxWidth: jumperW + 10,
        align: "center",
      });
    },
  };
}

/** Relay k: terminals `${k}.NO`, `${k}.COM`, `${k}.NC` along the bottom edge. */
export function relayContactsBlock(opts: {
  id: string;
  name: string;
  /** Relays 1–8 in use (others are drawn faint). */
  usedRelays: ReadonlySet<number>;
  pitch: number;
}): Block {
  const p = opts.pitch;
  const pad = 12;
  const groupGap = 9;
  const groupW = 3 * p;
  const w = pad * 2 + 8 * groupW + 7 * groupGap;
  const h = 80;
  const contactY = h - 10;
  const terminals: Terminal[] = [];
  for (let k = 1; k <= 8; k++) {
    const gx = pad + (k - 1) * (groupW + groupGap);
    ["NO", "COM", "NC"].forEach((c, i) => {
      const x = gx + p / 2 + i * p;
      terminals.push(
        term(`${k}.${c}`, `${k} · ${c}`, "bottom", "screw", [
          [x, contactY],
          [x, h],
        ])
      );
    });
  }
  return {
    id: opts.id,
    name: opts.name,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      page.roundRect(bx, by, w, h, 4, { fill: FILL, stroke: INK, lineWidth: 0.9 });
      for (let k = 1; k <= 8; k++) {
        const on = opts.usedRelays.has(k);
        const gx = bx + pad + (k - 1) * (groupW + groupGap);
        // Relay cube.
        page.roundRect(gx + 1, by + 8, groupW - 2, 30, 2, {
          fill: on ? PAPER : FILL,
          stroke: on ? INK : GREY_LIGHT,
          lineWidth: on ? 0.9 : 0.6,
        });
        fillTextSafe(page, String(k), gx + groupW / 2, by + 27.5, {
          size: 10,
          font: "bold",
          color: on ? INK : GREY_LIGHT,
          maxWidth: groupW,
          align: "center",
        });
        // Terminal block.
        page.rect(gx + 1, by + h - 20, groupW - 2, 18, {
          fill: on ? FILL_DARK : FILL,
          stroke: on ? GREY_DARK : GREY_LIGHT,
          lineWidth: 0.6,
        });
        ["NO", "COM", "NC"].forEach((c, i) => {
          const x = gx + p / 2 + i * p;
          const id = `${k}.${c}`;
          drawScrew(page, x, by + contactY, Math.min(4.2, p * 0.28), !on);
          fillTextSafe(page, c, x, by + h - 25, {
            size: 5.4,
            font: used.has(id) ? "bold" : "regular",
            color: used.has(id) ? INK : on ? GREY_DARK : GREY_LIGHT,
            maxWidth: p + 1,
            align: "center",
          });
        });
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Opto-isolated 24 V input board (feedback inputs)
// ---------------------------------------------------------------------------

export function inputBoardBlock(opts: { id: string; name: string; pitch: number }): Block {
  const p = opts.pitch;
  const pad = 14;
  const topIds = ["VCC", "GND", "OUT1", "OUT2", "OUT3", "OUT4", "OUT5", "OUT6", "OUT7", "OUT8"];
  const botIds = ["IN1", "IN2", "IN3", "IN4", "IN5", "IN6", "IN7", "IN8", "COM"];
  const w = pad * 2 + topIds.length * p;
  const h = 78;
  const terminals = [
    ...edgeRow(
      topIds.map((id) => ({ id, label: id })),
      "top",
      pad + p / 2,
      p,
      10,
      0,
      "pin"
    ),
    ...edgeRow(
      botIds.map((id) => ({ id, label: id })),
      "bottom",
      pad + p / 2 + p / 2,
      p,
      h - 10,
      h,
      "screw"
    ),
  ];
  return {
    id: opts.id,
    name: opts.name,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      page.roundRect(bx, by, w, h, 4, { fill: FILL, stroke: INK, lineWidth: 0.9 });
      for (const t of terminals) {
        const [cx, cy] = t.path[0]!;
        const on = used.has(t.id);
        if (t.kind === "screw") drawScrew(page, bx + cx, by + cy, 4, false);
        else
          page.rect(bx + cx - 3.2, by + cy - 3.2, 6.4, 6.4, {
            fill: on ? INK : PAPER,
            stroke: on ? INK : GREY_DARK,
            lineWidth: 0.75,
          });
        fillTextSafe(page, t.label, bx + cx, by + cy + (t.side === "top" ? 12.5 : -8), {
          size: 5.4,
          font: on ? "bold" : "regular",
          color: on ? INK : GREY,
          maxWidth: p + 3,
          align: "center",
        });
      }
      fillTextSafe(page, opts.name, bx + w / 2, by + h / 2 + 2.5, {
        size: 7.4,
        font: "bold",
        maxWidth: w - 20,
        align: "center",
      });
    },
  };
}

// ---------------------------------------------------------------------------
// PWM → 0–10 V converter
// ---------------------------------------------------------------------------

export function pwmConverterBlock(opts: {
  id: string;
  name: string;
  /** Printed on the board (defaults to the name). */
  title?: string;
  pitch: number;
}): Block {
  const p = opts.pitch;
  const pad = 12;
  const botIds = [
    { id: "V+", label: "24V" },
    { id: "V-", label: "0V" },
    { id: "OUT", label: "0–10V" },
    { id: "AGND", label: "GND" },
  ];
  const topIds = [
    { id: "PWM", label: "PWM" },
    { id: "GND", label: "GND" },
  ];
  const w = pad * 2 + botIds.length * p + 6;
  const h = 76;
  const terminals = [
    ...edgeRow(topIds, "top", w / 2 - p / 2, p, 10, 0, "screw"),
    ...edgeRow(botIds, "bottom", pad + p / 2 + 3, p, h - 10, h, "screw"),
  ];
  return {
    id: opts.id,
    name: opts.name,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      page.roundRect(bx, by, w, h, 4, { fill: FILL, stroke: INK, lineWidth: 0.9 });
      for (const t of terminals) {
        const [cx, cy] = t.path[0]!;
        drawScrew(page, bx + cx, by + cy, 4, false);
        const on = used.has(t.id);
        fillTextSafe(page, t.label, bx + cx, by + cy + (t.side === "top" ? 12 : -8), {
          size: 5.6,
          font: on ? "bold" : "regular",
          color: on ? INK : GREY,
          maxWidth: p + 6,
          align: "center",
        });
      }
      // Trimmer.
      page.circle(bx + w - 14, by + h / 2, 4.5, { fill: PAPER, stroke: INK, lineWidth: 0.7 });
      page.line(bx + w - 16.5, by + h / 2 + 2.5, bx + w - 11.5, by + h / 2 - 2.5, {
        stroke: INK,
        lineWidth: 0.7,
      });
      fillTextSafe(page, opts.title ?? opts.name, bx + w / 2 - 6, by + h / 2 + 2.5, {
        size: 6.8,
        font: "bold",
        maxWidth: w - 34,
        align: "center",
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Power supply (24 V DC or the load supply)
// ---------------------------------------------------------------------------

export function supplyBlock(opts: {
  id: string;
  name: string;
  title: string;
  plus: string;
  minus: string;
}): Block {
  const p = 22;
  const w = 74;
  const h = 70;
  const terminals = edgeRow(
    [
      { id: "+", label: opts.plus },
      { id: "-", label: opts.minus },
    ],
    "top",
    w / 2 - p / 2,
    p,
    10,
    0,
    "screw"
  );
  return {
    id: opts.id,
    name: opts.name,
    heading: null,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      page.roundRect(bx, by, w, h, 4, { fill: PAPER, stroke: INK, lineWidth: 1 });
      page.rect(bx + 6, by + 3, w - 12, 14, { fill: FILL_DARK, stroke: GREY_DARK, lineWidth: 0.6 });
      for (const t of terminals) {
        const [cx, cy] = t.path[0]!;
        drawScrew(page, bx + cx, by + cy, 4.3, false);
        fillTextSafe(page, t.label, bx + cx, by + cy + 14, {
          size: 6.4,
          font: used.has(t.id) ? "bold" : "regular",
          color: used.has(t.id) ? INK : GREY,
          maxWidth: p + 4,
          align: "center",
        });
      }
      fillTextSafe(page, opts.title, bx + w / 2, by + 45, {
        size: 8.4,
        font: "bold",
        maxWidth: w - 8,
        align: "center",
      });
      // Mains cable.
      page.line(bx + w / 2, by + h, bx + w / 2, by + h + 6, { stroke: GREY_DARK, lineWidth: 1.2 });
      page.roundRect(bx + w / 2 - 5, by + h + 6, 10, 7, 1.5, {
        fill: GREY_DARK,
        stroke: GREY_DARK,
        lineWidth: 0.6,
      });
      page.text("~", bx + w / 2, by + h - 8, { size: 9, font: "bold", color: GREY, align: "center" });
    },
  };
}

// ---------------------------------------------------------------------------
// Two-lead parts: resistors
// ---------------------------------------------------------------------------

export function resistorBlock(opts: {
  id: string;
  name: string;
  value: string;
  width?: number;
}): Block {
  const w = Math.max(40, opts.width ?? 46);
  const h = 46;
  const ax = 11;
  const bxp = w - 11;
  const terminals = [
    term("a", "1", "top", "lead", [
      [ax, 4],
      [ax, 0],
    ]),
    term("b", "2", "top", "lead", [
      [bxp, 4],
      [bxp, 0],
    ]),
  ];
  return {
    id: opts.id,
    name: opts.name,
    heading: null,
    w,
    h,
    terminals,
    draw(page, bx, by) {
      const y = by + 21;
      page.polyline(
        [
          [bx + ax, by + 4],
          [bx + ax, y],
          [bx + 15, y],
        ],
        { stroke: GREY_DARK, lineWidth: 0.9 }
      );
      page.polyline(
        [
          [bx + bxp, by + 4],
          [bx + bxp, y],
          [bx + w - 15, y],
        ],
        { stroke: GREY_DARK, lineWidth: 0.9 }
      );
      page.roundRect(bx + 14, y - 5, w - 28, 10, 4, { fill: PAPER, stroke: INK, lineWidth: 0.9 });
      for (let i = 0; i < 3; i++) {
        const lx = bx + 19 + i * 4;
        page.line(lx, y - 5, lx, y + 5, { stroke: GREY_DARK, lineWidth: 1.1 });
      }
      fillTextSafe(page, opts.value, bx + w / 2, by + 38, {
        size: 7.2,
        font: "bold",
        maxWidth: w + 4,
        align: "center",
      });
    },
  };
}

// ---------------------------------------------------------------------------
// DS18B20 1-Wire probe
// ---------------------------------------------------------------------------

export function probeBlock(opts: {
  id: string;
  name: string;
  tag: string;
  code: string;
  width?: number;
}): Block {
  const w = Math.max(56, opts.width ?? 64);
  const h = 112;
  const leads = [
    { id: "VDD", label: "VDD", wire: "RD" },
    { id: "DQ", label: "DQ", wire: "YE" },
    { id: "GND", label: "GND", wire: "BK" },
  ];
  const p = 18;
  const x0 = w / 2 - p;
  const terminals = edgeRow(
    leads.map((l) => ({ id: l.id, label: `${l.label} · ${l.wire}` })),
    "top",
    x0,
    p,
    4,
    0,
    "lead"
  );
  return {
    id: opts.id,
    name: opts.name,
    heading: opts.tag,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      const cx = bx + w / 2;
      const joinY = by + 34;
      leads.forEach((l, i) => {
        const x = bx + x0 + i * p;
        page.polyline(
          [
            [x, by + 4],
            [x, by + 22],
            [cx + (i - 1) * 2.2, joinY],
          ],
          { stroke: used.has(l.id) ? INK : GREY_DARK, lineWidth: 1 }
        );
        page.circle(x, by + 4, 1.6, { fill: INK });
        fillTextSafe(page, l.wire, x + 6.5, by + 16, {
          size: 5.2,
          font: "bold",
          color: GREY_DARK,
          maxWidth: 12,
        });
      });
      // Cable, sleeve and steel tube.
      page.roundRect(cx - 3.2, joinY, 6.4, 18, 2, { fill: INK_SOFT, stroke: INK, lineWidth: 0.6 });
      page.roundRect(cx - 5.5, joinY + 18, 11, 7, 1.5, { fill: FILL_DARK, stroke: INK, lineWidth: 0.7 });
      page.roundRect(cx - 4.5, joinY + 25, 9, 24, 4, { fill: PAPER, stroke: INK, lineWidth: 0.9 });
      page.line(cx - 1.8, joinY + 28, cx - 1.8, joinY + 45, { stroke: GREY_LIGHT, lineWidth: 0.8 });
      caption(page, cx, by + h - 11, opts.tag, opts.code, w + 6);
    },
  };
}

// ---------------------------------------------------------------------------
// 4–20 mA transmitter and plant devices
// ---------------------------------------------------------------------------

export function transmitterBlock(opts: {
  id: string;
  name: string;
  tag: string;
  code: string;
  width?: number;
}): Block {
  const w = Math.max(46, opts.width ?? 56);
  const h = 98;
  const p = 18;
  const terminals = edgeRow(
    [
      { id: "+", label: "+" },
      { id: "-", label: "−" },
    ],
    "top",
    w / 2 - p / 2,
    p,
    9,
    0,
    "screw"
  );
  return {
    id: opts.id,
    name: opts.name,
    heading: opts.tag,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      const cx = bx + w / 2;
      page.roundRect(bx + 8, by + 1, w - 16, 16, 3, { fill: FILL_DARK, stroke: INK, lineWidth: 0.8 });
      for (const t of terminals) {
        const [x, y] = t.path[0]!;
        drawScrew(page, bx + x, by + y, 3.8, false);
        fillTextSafe(page, t.label, bx + x + 7.5, by + y + 2.5, {
          size: 6.6,
          font: "bold",
          color: used.has(t.id) ? INK : GREY,
          maxWidth: 8,
        });
      }
      page.circle(cx, by + 34, 14, { fill: PAPER, stroke: INK, lineWidth: 1 });
      fillTextSafe(page, opts.code, cx, by + 37, {
        size: 8,
        font: "bold",
        maxWidth: 24,
        align: "center",
      });
      page.rect(cx - 4, by + 48, 8, 14, { fill: FILL_DARK, stroke: INK, lineWidth: 0.8 });
      page.rect(cx - 6.5, by + 62, 13, 4, { fill: GREY_LIGHT, stroke: INK, lineWidth: 0.7 });
      caption(page, cx, by + h - 20, opts.tag, "4–20 mA", w + 8);
    },
  };
}

export type DeviceIcon =
  | "pump"
  | "compressor"
  | "valve"
  | "heater"
  | "cooler"
  | "lamp"
  | "motor"
  | "contact"
  | "generic";

export function deviceBlock(opts: {
  id: string;
  name: string;
  tag: string;
  code: string;
  icon: DeviceIcon;
  width?: number;
  terms: readonly [{ id: string; label: string }, { id: string; label: string }];
}): Block {
  const w = Math.max(44, opts.width ?? 58);
  const h = 92;
  const p = 20;
  const terminals = edgeRow(opts.terms, "top", w / 2 - p / 2, p, 9, 0, "screw");
  return {
    id: opts.id,
    name: opts.name,
    heading: opts.tag,
    w,
    h,
    terminals,
    draw(page, bx, by, used) {
      const cx = bx + w / 2;
      page.roundRect(bx + 6, by + 1, w - 12, 16, 3, { fill: FILL_DARK, stroke: INK, lineWidth: 0.8 });
      for (const t of terminals) {
        const [x, y] = t.path[0]!;
        drawScrew(page, bx + x, by + y, 3.8, false);
      }
      // Terminal names under their screws, the symbol below them.
      terminals.forEach((t) => {
        const [x] = t.path[0]!;
        fillTextSafe(page, t.label, bx + x, by + 25, {
          size: t.label.length > 1 ? 5.4 : 6.8,
          minSize: 4.6,
          font: "bold",
          color: used.has(t.id) ? INK : GREY,
          maxWidth: p - 1,
          align: "center",
        });
      });
      drawDeviceIcon(page, cx, by + 44, 13.5, opts.icon);
      caption(page, cx, by + h - 21, opts.tag, opts.code, w + 8);
    },
  };
}

/** IEC-style plant symbols, drawn in a circle of radius r around (cx, cy). */
export function drawDeviceIcon(
  page: PdfPage,
  cx: number,
  cy: number,
  r: number,
  icon: DeviceIcon
): void {
  const ring = { fill: PAPER, stroke: INK, lineWidth: 1.1 };
  const ink = { stroke: INK, lineWidth: 1.1 };
  switch (icon) {
    case "pump":
      page.circle(cx, cy, r, ring);
      page.polyline(
        [
          [cx - r * 0.55, cy - r * 0.82],
          [cx + r, cy],
          [cx - r * 0.55, cy + r * 0.82],
        ],
        ink
      );
      return;
    case "compressor":
      page.circle(cx, cy, r, ring);
      page.line(cx - r * 0.7, cy - r * 0.7, cx + r * 0.85, cy - r * 0.32, ink);
      page.line(cx - r * 0.7, cy + r * 0.7, cx + r * 0.85, cy + r * 0.32, ink);
      return;
    case "valve": {
      const s = r * 0.95;
      page.polygon(
        [
          [cx - s, cy - s * 0.62],
          [cx + s, cy + s * 0.62],
          [cx + s, cy - s * 0.62],
          [cx - s, cy + s * 0.62],
        ],
        { fill: PAPER, stroke: INK, lineWidth: 1.1 }
      );
      page.line(cx, cy, cx, cy - s, ink);
      page.rect(cx - s * 0.42, cy - s - s * 0.42, s * 0.84, s * 0.42, {
        fill: PAPER,
        stroke: INK,
        lineWidth: 1,
      });
      return;
    }
    case "heater": {
      page.roundRect(cx - r, cy - r * 0.7, r * 2, r * 1.4, 2, ring);
      const pts: Pt[] = [];
      const n = 6;
      for (let i = 0; i <= n; i++) {
        pts.push([cx - r * 0.75 + (i * r * 1.5) / n, cy + (i % 2 === 0 ? r * 0.38 : -r * 0.38)]);
      }
      page.polyline(pts, ink);
      return;
    }
    case "cooler": {
      page.circle(cx, cy, r, ring);
      for (let a = 0; a < 3; a++) {
        const ang = (a * Math.PI) / 3;
        const dx = Math.cos(ang) * r * 0.7;
        const dy = Math.sin(ang) * r * 0.7;
        page.line(cx - dx, cy - dy, cx + dx, cy + dy, ink);
      }
      return;
    }
    case "lamp": {
      page.circle(cx, cy, r, ring);
      const d = r * 0.7;
      page.line(cx - d, cy - d, cx + d, cy + d, ink);
      page.line(cx + d, cy - d, cx - d, cy + d, ink);
      return;
    }
    case "motor":
      page.circle(cx, cy, r, ring);
      page.text("M", cx, cy + r * 0.42, {
        size: r * 1.15,
        font: "bold",
        color: INK,
        align: "center",
      });
      return;
    case "contact": {
      // Normally-open contact: two posts, a lever.
      page.roundRect(cx - r, cy - r * 0.8, r * 2, r * 1.6, 3, ring);
      page.circle(cx - r * 0.55, cy + r * 0.3, 1.6, { fill: INK });
      page.circle(cx + r * 0.55, cy + r * 0.3, 1.6, { fill: INK });
      page.line(cx - r * 0.55, cy + r * 0.3, cx + r * 0.45, cy - r * 0.35, ink);
      return;
    }
    default:
      page.roundRect(cx - r, cy - r * 0.8, r * 2, r * 1.6, 3, ring);
  }
}

/** Width of a caption line (for layout checks). */
export function captionWidth(text: string, bold = true): number {
  return measureText(text, 7.6, bold ? "bold" : "regular");
}
