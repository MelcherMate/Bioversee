/**
 * Zero-dependency A4 vector PDF 1.4 writer with top-left coordinates (pt).
 *
 * Supports vector paths (lines, cubics, quadratics, SVG path strings incl. arcs,
 * rounded rectangles, circles, clipping masks) and Base14 Helvetica / Courier /
 * Symbol typography with WinAnsi + Central European (Hungarian ő/ű) encoding,
 * inline Ω / → Symbol runs, and subscript digits (NH₄, NO₃).
 */

import { LOGO_WORDMARK } from "../../components/BrandLogo/logoSvgs";

import { zlibDeflate } from "./pdfDeflate";

export const A4_W = 595.28;
export const A4_H = 841.89;

export type PdfFont = "regular" | "bold" | "mono" | "symbol";

export type Rgb = [number, number, number];

export function hexRgb(hex: string): Rgb {
  const clean = hex.replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Grey level of a colour on a black-and-white page: near-black inks and
 * saturated accents print solid black, everything else keeps its lightness.
 */
function monoLevel([r, g, b]: Rgb): number {
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  return light < 0.2 || chroma > 0.2 ? 0 : light;
}

const fmt = (n: number): string => {
  if (!Number.isFinite(n)) return "0";
  const s = (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
};

const KAPPA = 0.5522847498;

/**
 * WinAnsi codepage mapping for Unicode codepoints in 0x80..0x9F + Hungarian
 * double-acute slots mapped via PDF /Differences at unused WinAnsi indices:
 *   129 -> /Ohungarumlaut (Ő)
 *   141 -> /ohungarumlaut (ő)
 *   143 -> /Uhungarumlaut (Ű)
 *   144 -> /uhungarumlaut (ű)
 */
const SPECIAL_BYTES: Record<number, number> = {
  0x20ac: 0x80, // €
  0x201a: 0x82, // ‚
  0x0192: 0x83, // ƒ
  0x201e: 0x84, // „
  0x2026: 0x85, // …
  0x2020: 0x86, // †
  0x2021: 0x87, // ‡
  0x02c6: 0x88, // ˆ
  0x2030: 0x89, // ‰
  0x0160: 0x8a, // Š
  0x2039: 0x8b, // ‹
  0x0152: 0x8c, // Œ
  0x017d: 0x8e, // Ž
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02dc: 0x98, // ˜
  0x2122: 0x99, // ™
  0x0161: 0x9a, // š
  0x203a: 0x9b, // ›
  0x0153: 0x9c, // œ
  0x017e: 0x9e, // ž
  0x0178: 0x9f, // Ÿ
  // Hungarian double-acute mapped via /Differences:
  0x0150: 129, // Ő
  0x0151: 141, // ő
  0x0170: 143, // Ű
  0x0171: 144, // ű
  // Minus sign -> en-dash:
  0x2212: 0x96,
};

/** Symbols rendered through Base14 /Symbol (/F4). */
const SYMBOL_BYTES: Record<number, number> = {
  0x03a9: 0x57, // Ω (Omega)
  0x2126: 0x57, // Ω (Ohm sign)
  0x2192: 0xae, // →
  0x2190: 0xac, // ←
  0x2194: 0xab, // ↔
  0x2264: 0xa3, // ≤
  0x2265: 0xb3, // ≥
  0x2248: 0xbb, // ≈
};

type TextRun = {
  font: PdfFont;
  bytes: number[];
  sub?: boolean;
};

function tokenizeRuns(text: string, baseFont: PdfFont): TextRun[] {
  const runs: TextRun[] = [];
  const pushByte = (font: PdfFont, byte: number, sub = false) => {
    const last = runs[runs.length - 1];
    if (last && last.font === font && Boolean(last.sub) === sub) {
      last.bytes.push(byte);
    } else {
      runs.push({ font, bytes: [byte], sub });
    }
  };

  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0x20;
    if (cp === 0x0a || cp === 0x0d) continue;
    // Subscript digits ₀..₉ (U+2080..U+2089)
    if (cp >= 0x2080 && cp <= 0x2089) {
      pushByte(baseFont, 0x30 + (cp - 0x2080), true);
      continue;
    }
    // Superscript 1, 2, 3 are in Latin-1 (¹, ², ³)
    const sym = SYMBOL_BYTES[cp];
    if (sym !== undefined) {
      pushByte("symbol", sym, false);
      continue;
    }
    if (cp === 0x2713 || cp === 0x2714) {
      // Checkmark fallback in text -> 'v' or handled graphically; use 'OK' safe glyph
      pushByte(baseFont, 0x2b, false);
      continue;
    }
    const special = SPECIAL_BYTES[cp];
    if (special !== undefined) {
      pushByte(baseFont, special, false);
      continue;
    }
    if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff)) {
      pushByte(baseFont, cp, false);
      continue;
    }
    // Decompose remaining Latin accents gracefully if outside WinAnsi+HU
    const norm = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const ncp = norm.codePointAt(0) ?? 0x3f;
    pushByte(baseFont, ncp >= 0x20 && ncp <= 0x7e ? ncp : 0x3f, false);
  }
  return runs;
}

function pdfLiteralBytes(bytes: number[]): string {
  let out = "(";
  for (const b of bytes) {
    if (b === 0x28) out += "\\(";
    else if (b === 0x29) out += "\\)";
    else if (b === 0x5c) out += "\\\\";
    else if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
    else out += `\\${b.toString(8).padStart(3, "0")}`;
  }
  return `${out})`;
}

/** Helvetica widths (1/1000 em) for ASCII 32..126, from the Adobe AFM files. */
const HELVETICA_W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD_W = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** Widths [regular, bold] of the non-ASCII glyphs the manual prints. */
const EXTRA_W: Record<number, [number, number]> = {
  0x00a0: [278, 278], // no-break space
  0x00b0: [400, 400], // °
  0x00b1: [584, 584], // ±
  0x00b2: [333, 333], // ²
  0x00b3: [333, 333], // ³
  0x00b5: [556, 611], // µ
  0x00b7: [278, 278], // ·
  0x00b9: [333, 333], // ¹
  0x00d7: [584, 584], // ×
  0x00df: [611, 611], // ß
  0x2013: [556, 556], // –
  0x2014: [1000, 1000], // —
  0x2018: [222, 278], // ‘
  0x2019: [222, 278], // ’
  0x201c: [333, 500], // “
  0x201d: [333, 500], // ”
  0x201e: [333, 500], // „
  0x2022: [350, 350], // •
  0x2026: [1000, 1000], // …
  0x20ac: [556, 556], // €
  0x2212: [556, 556], // − (printed as –)
};

/** Symbol font widths of the glyphs routed to /F4. */
const SYMBOL_W: Record<number, number> = {
  0x03a9: 768, // Ω
  0x2126: 768, // Ω (ohm sign)
  0x2192: 987, // →
  0x2190: 987, // ←
  0x2194: 1042, // ↔
  0x2264: 549, // ≤
  0x2265: 549, // ≥
  0x2248: 549, // ≈
};

/** Character width in em units (1.0 = font size). */
function charEmWidth(cp: number, font: PdfFont): number {
  if (font === "mono") return 0.6;
  if (font === "symbol") return (SYMBOL_W[cp] ?? 680) / 1000;
  const bold = font === "bold";
  const table = bold ? HELVETICA_BOLD_W : HELVETICA_W;
  if (cp >= 32 && cp <= 126) return table[cp - 32]! / 1000;
  const extra = EXTRA_W[cp];
  if (extra) return extra[bold ? 1 : 0] / 1000;
  // Accented Latin letters are as wide as their base letter.
  const base = String.fromCodePoint(cp).normalize("NFD").codePointAt(0) ?? 0;
  if (base >= 32 && base <= 126) return table[base - 32]! / 1000;
  return bold ? 0.611 : 0.556;
}

export function measureText(text: string, size: number, font: PdfFont = "regular"): number {
  let total = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0x20;
    if (cp >= 0x2080 && cp <= 0x2089) {
      total += 0.56 * size * 0.68;
    } else if (SYMBOL_BYTES[cp] !== undefined) {
      total += ((SYMBOL_W[cp] ?? 680) / 1000) * size;
    } else {
      total += charEmWidth(cp, font) * size;
    }
  }
  return total;
}

export function truncateText(
  text: string,
  maxWidth: number,
  size: number,
  font: PdfFont = "regular"
): string {
  if (measureText(text, size, font) <= maxWidth) return text;
  const ell = "…";
  const ellW = measureText(ell, size, font);
  const chars = [...text];
  while (chars.length > 0 && measureText(chars.join(""), size, font) + ellW > maxWidth) {
    chars.pop();
  }
  return `${chars.join("").trimEnd()}${ell}`;
}

export function wrapText(
  text: string,
  maxWidth: number,
  size: number,
  font: PdfFont = "regular"
): string[] {
  const paragraphs = text.split(/\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/[ \t]+/).filter(Boolean); // keeps no-break spaces
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = words[0]!;
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]!}`;
      if (measureText(candidate, size, font) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i]!;
      }
    }
    lines.push(current);
  }
  return lines;
}

const FONT_REF: Record<PdfFont, string> = {
  regular: "/F1",
  bold: "/F2",
  mono: "/F3",
  symbol: "/F4",
};

export interface StrokeStyle {
  stroke?: string | null;
  fill?: string | null;
  lineWidth?: number;
  dash?: number[];
  lineCap?: "butt" | "round" | "square";
  lineJoin?: "miter" | "round" | "bevel";
  evenOdd?: boolean;
}

export interface SvgTransform {
  x: number;
  y: number;
  scale: number;
}

export class PdfPage {
  readonly width: number;
  readonly height: number;
  private readonly mono: boolean;
  private ops: string[] = [];

  constructor(width = A4_W, height = A4_H, mono = false) {
    this.width = width;
    this.height = height;
    this.mono = mono;
    // Sensible defaults: round joins/caps for clean technical vectors
    this.ops.push("1 J 1 j");
  }

  private py(y: number): number {
    return this.height - y;
  }

  raw(op: string): void {
    this.ops.push(op);
  }

  save(): void {
    this.ops.push("q");
  }

  restore(): void {
    this.ops.push("Q");
  }

  /** Colour operator; black-and-white pages only ever get a grey. */
  private color(hex: string, target: "fill" | "stroke"): string {
    const rgb = hexRgb(hex);
    if (this.mono) return `${fmt(monoLevel(rgb))} ${target === "fill" ? "g" : "G"}`;
    return `${rgb.map(fmt).join(" ")} ${target === "fill" ? "rg" : "RG"}`;
  }

  private applyStyle(style: StrokeStyle): string {
    const hasFill = Boolean(style.fill);
    const hasStroke = Boolean(style.stroke) && (style.lineWidth ?? 1) > 0;
    if (hasFill && style.fill) this.ops.push(this.color(style.fill, "fill"));
    if (hasStroke && style.stroke) {
      this.ops.push(this.color(style.stroke, "stroke"));
      this.ops.push(`${fmt(style.lineWidth ?? 1)} w`);
    }
    if (style.lineCap) {
      const c = style.lineCap === "butt" ? 0 : style.lineCap === "round" ? 1 : 2;
      this.ops.push(`${c} J`);
    }
    if (style.lineJoin) {
      const j = style.lineJoin === "miter" ? 0 : style.lineJoin === "round" ? 1 : 2;
      this.ops.push(`${j} j`);
    }
    if (style.dash && style.dash.length > 0) {
      this.ops.push(`[${style.dash.map(fmt).join(" ")}] 0 d`);
    } else if (style.dash) {
      this.ops.push("[] 0 d");
    }
    if (hasFill && hasStroke) return style.evenOdd ? "B*" : "B";
    if (hasFill) return style.evenOdd ? "f*" : "f";
    if (hasStroke) return "S";
    return "n";
  }

  private withStyle(style: StrokeStyle, buildPath: () => void): void {
    const needReset = Boolean(style.dash?.length || style.lineCap || style.lineJoin);
    if (needReset) this.save();
    const paintOp = this.applyStyle(style);
    buildPath();
    this.ops.push(paintOp);
    if (needReset) this.restore();
  }

  line(x1: number, y1: number, x2: number, y2: number, style: StrokeStyle): void {
    this.withStyle(style, () => {
      this.ops.push(`${fmt(x1)} ${fmt(this.py(y1))} m ${fmt(x2)} ${fmt(this.py(y2))} l`);
    });
  }

  polyline(pts: readonly [number, number][], style: StrokeStyle, closed = false): void {
    if (pts.length < 2) return;
    this.withStyle(style, () => {
      const [x0, y0] = pts[0]!;
      const segs = [`${fmt(x0)} ${fmt(this.py(y0))} m`];
      for (let i = 1; i < pts.length; i++) {
        const [x, y] = pts[i]!;
        segs.push(`${fmt(x)} ${fmt(this.py(y))} l`);
      }
      if (closed) segs.push("h");
      this.ops.push(segs.join(" "));
    });
  }

  polygon(pts: readonly [number, number][], style: StrokeStyle): void {
    this.polyline(pts, style, true);
  }

  rect(x: number, y: number, w: number, h: number, style: StrokeStyle): void {
    this.withStyle(style, () => {
      this.ops.push(`${fmt(x)} ${fmt(this.py(y + h))} ${fmt(w)} ${fmt(h)} re`);
    });
  }

  private appendRoundRectPath(x: number, y: number, w: number, h: number, r: number): void {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    if (rad <= 0.01) {
      this.ops.push(`${fmt(x)} ${fmt(this.py(y + h))} ${fmt(w)} ${fmt(h)} re`);
      return;
    }
    const k = rad * KAPPA;
    const x0 = x;
    const x1 = x + rad;
    const x2 = x + w - rad;
    const x3 = x + w;
    const y0 = y;
    const y1 = y + rad;
    const y2 = y + h - rad;
    const y3 = y + h;
    const p = [
      `${fmt(x1)} ${fmt(this.py(y0))} m`,
      `${fmt(x2)} ${fmt(this.py(y0))} l`,
      `${fmt(x2 + k)} ${fmt(this.py(y0))} ${fmt(x3)} ${fmt(this.py(y1 - k))} ${fmt(x3)} ${fmt(this.py(y1))} c`,
      `${fmt(x3)} ${fmt(this.py(y2))} l`,
      `${fmt(x3)} ${fmt(this.py(y2 + k))} ${fmt(x2 + k)} ${fmt(this.py(y3))} ${fmt(x2)} ${fmt(this.py(y3))} c`,
      `${fmt(x1)} ${fmt(this.py(y3))} l`,
      `${fmt(x1 - k)} ${fmt(this.py(y3))} ${fmt(x0)} ${fmt(this.py(y2 + k))} ${fmt(x0)} ${fmt(this.py(y2))} c`,
      `${fmt(x0)} ${fmt(this.py(y1))} l`,
      `${fmt(x0)} ${fmt(this.py(y1 - k))} ${fmt(x1 - k)} ${fmt(this.py(y0))} ${fmt(x1)} ${fmt(this.py(y0))} c`,
      "h",
    ];
    this.ops.push(p.join(" "));
  }

  roundRect(x: number, y: number, w: number, h: number, r: number, style: StrokeStyle): void {
    this.withStyle(style, () => this.appendRoundRectPath(x, y, w, h, r));
  }

  private appendEllipsePath(cx: number, cy: number, rx: number, ry: number): void {
    const kx = rx * KAPPA;
    const ky = ry * KAPPA;
    const p = [
      `${fmt(cx + rx)} ${fmt(this.py(cy))} m`,
      `${fmt(cx + rx)} ${fmt(this.py(cy + ky))} ${fmt(cx + kx)} ${fmt(this.py(cy + ry))} ${fmt(cx)} ${fmt(this.py(cy + ry))} c`,
      `${fmt(cx - kx)} ${fmt(this.py(cy + ry))} ${fmt(cx - rx)} ${fmt(this.py(cy + ky))} ${fmt(cx - rx)} ${fmt(this.py(cy))} c`,
      `${fmt(cx - rx)} ${fmt(this.py(cy - ky))} ${fmt(cx - kx)} ${fmt(this.py(cy - ry))} ${fmt(cx)} ${fmt(this.py(cy - ry))} c`,
      `${fmt(cx + kx)} ${fmt(this.py(cy - ry))} ${fmt(cx + rx)} ${fmt(this.py(cy - ky))} ${fmt(cx + rx)} ${fmt(this.py(cy))} c`,
      "h",
    ];
    this.ops.push(p.join(" "));
  }

  circle(cx: number, cy: number, r: number, style: StrokeStyle): void {
    this.ellipse(cx, cy, r, r, style);
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, style: StrokeStyle): void {
    this.withStyle(style, () => this.appendEllipsePath(cx, cy, rx, ry));
  }

  clipCircle(cx: number, cy: number, r: number, fn: () => void): void {
    this.save();
    this.appendEllipsePath(cx, cy, r, r);
    this.ops.push("W n");
    fn();
    this.restore();
  }

  clipRoundRect(x: number, y: number, w: number, h: number, r: number, fn: () => void): void {
    this.save();
    this.appendRoundRectPath(x, y, w, h, r);
    this.ops.push("W n");
    fn();
    this.restore();
  }

  cubic(
    x0: number,
    y0: number,
    cx1: number,
    cy1: number,
    cx2: number,
    cy2: number,
    x1: number,
    y1: number,
    style: StrokeStyle
  ): void {
    this.withStyle(style, () => {
      this.ops.push(
        `${fmt(x0)} ${fmt(this.py(y0))} m ${fmt(cx1)} ${fmt(this.py(cy1))} ${fmt(cx2)} ${fmt(this.py(cy2))} ${fmt(x1)} ${fmt(this.py(y1))} c`
      );
    });
  }

  /**
   * Renders an SVG path string (`M L H V Q C A Z`) with a uniform scale + offset.
   * Handles both `iso-kit` polygon/solid paths and Bioversee's vector wordmark.
   */
  svgPath(d: string, style: StrokeStyle, tx: SvgTransform = { x: 0, y: 0, scale: 1 }): void {
    if (!d.trim()) return;
    const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g);
    if (!tokens || tokens.length === 0) return;

    const mapX = (vx: number) => tx.x + vx * tx.scale;
    const mapY = (vy: number) => this.py(tx.y + vy * tx.scale);

    this.withStyle(style, () => {
      let i = 0;
      let cmd = "";
      let cx = 0;
      let cy = 0;
      let sx = 0;
      let sy = 0;
      const out: string[] = [];
      const num = () => Number(tokens[i++] ?? 0);
      const isCmd = (t: string | undefined) => Boolean(t && /^[a-zA-Z]$/.test(t));

      while (i < tokens.length) {
        if (isCmd(tokens[i])) {
          cmd = tokens[i++]!;
        }
        switch (cmd) {
          case "M":
          case "m": {
            const nx = num() + (cmd === "m" ? cx : 0);
            const ny = num() + (cmd === "m" ? cy : 0);
            cx = nx;
            cy = ny;
            sx = nx;
            sy = ny;
            out.push(`${fmt(mapX(cx))} ${fmt(mapY(cy))} m`);
            cmd = cmd === "m" ? "l" : "L";
            break;
          }
          case "L":
          case "l": {
            cx = num() + (cmd === "l" ? cx : 0);
            cy = num() + (cmd === "l" ? cy : 0);
            out.push(`${fmt(mapX(cx))} ${fmt(mapY(cy))} l`);
            break;
          }
          case "H":
          case "h": {
            cx = num() + (cmd === "h" ? cx : 0);
            out.push(`${fmt(mapX(cx))} ${fmt(mapY(cy))} l`);
            break;
          }
          case "V":
          case "v": {
            cy = num() + (cmd === "v" ? cy : 0);
            out.push(`${fmt(mapX(cx))} ${fmt(mapY(cy))} l`);
            break;
          }
          case "C":
          case "c": {
            const rel = cmd === "c";
            const x1 = num() + (rel ? cx : 0);
            const y1 = num() + (rel ? cy : 0);
            const x2 = num() + (rel ? cx : 0);
            const y2 = num() + (rel ? cy : 0);
            const x = num() + (rel ? cx : 0);
            const y = num() + (rel ? cy : 0);
            out.push(
              `${fmt(mapX(x1))} ${fmt(mapY(y1))} ${fmt(mapX(x2))} ${fmt(mapY(y2))} ${fmt(mapX(x))} ${fmt(mapY(y))} c`
            );
            cx = x;
            cy = y;
            break;
          }
          case "Q":
          case "q": {
            const rel = cmd === "q";
            const qx = num() + (rel ? cx : 0);
            const qy = num() + (rel ? cy : 0);
            const x = num() + (rel ? cx : 0);
            const y = num() + (rel ? cy : 0);
            // Degree-elevate quadratic Bézier to exact cubic Bézier
            const c1x = cx + (2 / 3) * (qx - cx);
            const c1y = cy + (2 / 3) * (qy - cy);
            const c2x = x + (2 / 3) * (qx - x);
            const c2y = y + (2 / 3) * (qy - y);
            out.push(
              `${fmt(mapX(c1x))} ${fmt(mapY(c1y))} ${fmt(mapX(c2x))} ${fmt(mapY(c2y))} ${fmt(mapX(x))} ${fmt(mapY(y))} c`
            );
            cx = x;
            cy = y;
            break;
          }
          case "A":
          case "a": {
            const rel = cmd === "a";
            const rx = Math.abs(num());
            const ry = Math.abs(num());
            const rot = (num() * Math.PI) / 180;
            const largeArc = num() !== 0;
            const sweep = num() !== 0;
            const x = num() + (rel ? cx : 0);
            const y = num() + (rel ? cy : 0);
            for (const seg of arcToCubics(cx, cy, rx, ry, rot, largeArc, sweep, x, y)) {
              out.push(
                `${fmt(mapX(seg[0]))} ${fmt(mapY(seg[1]))} ${fmt(mapX(seg[2]))} ${fmt(mapY(seg[3]))} ${fmt(mapX(seg[4]))} ${fmt(mapY(seg[5]))} c`
              );
            }
            cx = x;
            cy = y;
            break;
          }
          case "Z":
          case "z": {
            out.push("h");
            cx = sx;
            cy = sy;
            cmd = "";
            break;
          }
          default: {
            i++;
            break;
          }
        }
      }
      if (out.length > 0) this.ops.push(out.join(" "));
    });
  }

  /**
   * Draws a single line of text at baseline `(x, y)` (top-left coordinates).
   */
  text(
    str: string,
    x: number,
    y: number,
    opts: {
      size?: number;
      font?: PdfFont;
      color?: string;
      align?: "left" | "center" | "right";
      maxWidth?: number;
    } = {}
  ): void {
    if (!str) return;
    const size = opts.size ?? 10;
    const font = opts.font ?? "regular";
    const color = opts.color ?? "#1D1D1F";
    const content =
      opts.maxWidth !== undefined ? truncateText(str, opts.maxWidth, size, font) : str;

    let drawX = x;
    if (opts.align === "center" || opts.align === "right") {
      const w = measureText(content, size, font);
      drawX = opts.align === "center" ? x - w / 2 : x - w;
    }

    const runs = tokenizeRuns(content, font);
    if (runs.length === 0) return;

    const cmds = [`BT ${this.color(color, "fill")} ${fmt(drawX)} ${fmt(this.py(y))} Td`];
    let inSub = false;
    for (const run of runs) {
      const runSize = run.sub ? size * 0.68 : size;
      if (Boolean(run.sub) !== inSub) {
        cmds.push(`${fmt(run.sub ? -size * 0.16 : 0)} Ts`);
        inSub = Boolean(run.sub);
      }
      cmds.push(`${FONT_REF[run.font]} ${fmt(runSize)} Tf ${pdfLiteralBytes(run.bytes)} Tj`);
    }
    if (inSub) cmds.push("0 Ts");
    cmds.push("ET");
    this.ops.push(cmds.join(" "));
  }

  /**
   * Draws wrapped text starting at baseline `(x, y)` and returns the final baseline y.
   */
  wrappedText(
    str: string,
    x: number,
    y: number,
    maxWidth: number,
    opts: {
      size?: number;
      font?: PdfFont;
      color?: string;
      lineHeight?: number;
      maxLines?: number;
      align?: "left" | "center" | "right";
    } = {}
  ): { endY: number; lines: number } {
    const size = opts.size ?? 9.5;
    const font = opts.font ?? "regular";
    const lh = opts.lineHeight ?? size * 1.36;
    let lines = wrapText(str, maxWidth, size, font);
    if (opts.maxLines && lines.length > opts.maxLines) {
      lines = lines.slice(0, opts.maxLines);
      lines[lines.length - 1] = truncateText(`${lines[lines.length - 1]!}…`, maxWidth, size, font);
    }
    lines.forEach((ln, idx) => {
      this.text(ln, x, y + idx * lh, {
        size,
        font,
        color: opts.color,
        align: opts.align,
      });
    });
    return { endY: y + Math.max(0, lines.length - 1) * lh, lines: lines.length };
  }

  /** Draws a clean vector checkmark inside a box or badge. */
  checkmark(cx: number, cy: number, r: number, color = "#0D9488", lineWidth = 1.4): void {
    this.polyline(
      [
        [cx - r * 0.55, cy + r * 0.05],
        [cx - r * 0.12, cy + r * 0.48],
        [cx + r * 0.62, cy - r * 0.42],
      ],
      { stroke: color, lineWidth, lineCap: "round", lineJoin: "round" }
    );
  }

  /**
   * Draws the Bioversee vector wordmark at `(x, y)` with target width `w`.
   * `accent` replaces the teal (grey for black-and-white documents).
   */
  bioverseeWordmark(x: number, y: number, w: number, accent = "#0D9488"): void {
    // ViewBox: -1 -2.1 433.7 75.15
    const s = w / 433.7;
    const tx: SvgTransform = { x: x + 1 * s, y: y + 2.1 * s, scale: s };
    this.svgPath(WORDMARK_LETTERS_PATH, { fill: "#1D1D1F" }, tx);
    this.svgPath(
      "M99.22 61.68A21.75 21.75 0 1 1 129.98 61.68",
      { stroke: "#D2D2D7", lineWidth: 8 * s, lineCap: "round" },
      tx
    );
    this.svgPath(
      "M99.22 61.68A21.75 21.75 0 0 1 129.98 30.92",
      { stroke: accent, lineWidth: 8 * s, lineCap: "round" },
      tx
    );
    this.circle(tx.x + 129.98 * s, tx.y + 30.92 * s, 5 * s, { fill: "#1D1D1F" });
    this.circle(tx.x + 114.6 * s, tx.y + 46.3 * s, 11.75 * s, {
      stroke: "#1D1D1F",
      lineWidth: 6 * s,
    });
    this.svgPath("M105.93 47.49H123.27A8.75 8.75 0 0 1 105.93 47.49Z", { fill: accent }, tx);
  }

  toStream(): string {
    return this.ops.join("\n");
  }
}

/** Bytes as a string of the same length (one char per byte). */
function latin1(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return s;
}

/** SVG elliptical arc -> cubic Bézier segments (W3C SVG F.6.5 / F.6.6). */
function arcToCubics(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phi: number,
  fa: boolean,
  fs: boolean,
  x2: number,
  y2: number
): [number, number, number, number, number, number][] {
  if ((x1 === x2 && y1 === y2) || rxIn === 0 || ryIn === 0) {
    return [[x1, y1, x2, y2, x2, y2]];
  }
  let rx = rxIn;
  let ry = ryIn;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    const s = Math.sqrt(lam);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2 || 1;
  const sign = fa === fs ? -1 : 1;
  const coef = sign * Math.sqrt(num / den);
  const cxp = (coef * (rx * y1p)) / ry;
  const cyp = (coef * (-ry * x1p)) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
    const c = Math.max(-1, Math.min(1, dot / len));
    return (ux * vy - uy * vx < 0 ? -1 : 1) * Math.acos(c);
  };

  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = angle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );
  if (!fs && dTheta > 0) dTheta -= Math.PI * 2;
  if (fs && dTheta < 0) dTheta += Math.PI * 2;

  const segs = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const delta = dTheta / segs;
  const alpha = (4 / 3) * Math.tan(delta / 4);
  const out: [number, number, number, number, number, number][] = [];

  const pt = (th: number): [number, number, number, number] => {
    const ct = Math.cos(th);
    const st = Math.sin(th);
    const px = cx + cosPhi * rx * ct - sinPhi * ry * st;
    const py = cy + sinPhi * rx * ct + cosPhi * ry * st;
    const dx = -cosPhi * rx * st - sinPhi * ry * ct;
    const dy = -sinPhi * rx * st + cosPhi * ry * ct;
    return [px, py, dx, dy];
  };

  let cur = pt(theta1);
  for (let s = 0; s < segs; s++) {
    const nxt = pt(theta1 + (s + 1) * delta);
    out.push([
      cur[0] + alpha * cur[2],
      cur[1] + alpha * cur[3],
      nxt[0] - alpha * nxt[2],
      nxt[1] - alpha * nxt[3],
      nxt[0],
      nxt[1],
    ]);
    cur = nxt;
  }
  return out;
}

/** Exact outline path of "Bi[o]versee" extracted from BrandLogo/logoSvgs.ts. */
const WORDMARK_LETTERS_PATH =
  LOGO_WORDMARK.match(/<path d="([^"]+)"/)?.[1] ?? "";

export class PdfDoc {
  private pages: PdfPage[] = [];
  private readonly mono: boolean;

  /** `mono`: every page prints in black, white and greys, whatever is drawn on it. */
  constructor(opts: { mono?: boolean } = {}) {
    this.mono = opts.mono ?? false;
  }

  addPage(width = A4_W, height = A4_H): PdfPage {
    const page = new PdfPage(width, height, this.mono);
    this.pages.push(page);
    return page;
  }

  get pageCount(): number {
    return this.pages.length;
  }

  getPages(): readonly PdfPage[] {
    return this.pages;
  }

  private encodeAscii(str: string): Uint8Array<ArrayBuffer> {
    const arr = new Uint8Array(new ArrayBuffer(str.length));
    for (let i = 0; i < str.length; i++) {
      arr[i] = str.charCodeAt(i) & 0xff;
    }
    return arr;
  }

  toBytes(metadata: { title?: string; author?: string } = {}): Uint8Array<ArrayBuffer> {
    const objs: string[] = [];
    const addObj = (body: string): number => {
      objs.push(body);
      return objs.length;
    };

    // 1. Custom WinAnsi + Hungarian encoding
    const encId = addObj(
      "<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [ 129 /Ohungarumlaut 141 /ohungarumlaut 143 /Uhungarumlaut 144 /uhungarumlaut ] >>"
    );
    const f1Id = addObj(
      `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding ${encId} 0 R >>`
    );
    const f2Id = addObj(
      `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding ${encId} 0 R >>`
    );
    const f3Id = addObj(
      `<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding ${encId} 0 R >>`
    );
    const f4Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>");

    // Reserve Pages object id
    const pagesId = addObj("");
    const pageIds: number[] = [];

    for (const page of this.pages) {
      const packed = zlibDeflate(this.encodeAscii(page.toStream()));
      const contentId = addObj(
        `<< /Length ${packed.length} /Filter /FlateDecode >>\nstream\n${latin1(packed)}\nendstream`
      );
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${fmt(page.width)} ${fmt(page.height)}] /Resources << /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R /F4 ${f4Id} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }

    objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

    const infoEntries: string[] = ["/Producer (Bioversee Wiring Manual Engine)"];
    if (metadata.title) {
      const runs = tokenizeRuns(metadata.title, "regular");
      const bytes = runs.flatMap((r) => r.bytes);
      infoEntries.push(`/Title ${pdfLiteralBytes(bytes)}`);
    }
    if (metadata.author) {
      const runs = tokenizeRuns(metadata.author, "regular");
      const bytes = runs.flatMap((r) => r.bytes);
      infoEntries.push(`/Author ${pdfLiteralBytes(bytes)}`);
    }
    const infoId = addObj(`<< ${infoEntries.join(" ")} >>`);
    const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

    const chunks: string[] = ["%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"];
    let offset = chunks[0]!.length;
    const offsets: number[] = [0];

    for (let i = 0; i < objs.length; i++) {
      offsets.push(offset);
      const block = `${i + 1} 0 obj\n${objs[i]!}\nendobj\n`;
      chunks.push(block);
      offset += block.length;
    }

    const xrefOffset = offset;
    chunks.push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`);
    for (let i = 1; i <= objs.length; i++) {
      chunks.push(`${String(offsets[i]!).padStart(10, "0")} 00000 n \n`);
    }
    chunks.push(
      `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
    );

    return this.encodeAscii(chunks.join(""));
  }
}
