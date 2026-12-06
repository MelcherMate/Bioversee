/**
 * Lightweight ANSI SGR color parser for the Bioversee PLC / Pi Web Terminal.
 * Supports 8/16 standard colors, 256-color palette (38;5;N), bold, dim, reset,
 * carriage-return line overwrites, and strips unsupported CSI sequences.
 */

export type AnsiSpan = {
  text: string;
  fg?: string;
  bold?: boolean;
  dim?: boolean;
};

const ANSI_PALETTE: Record<number, string> = {
  30: "#475569",
  31: "#f87171",
  32: "#4ade80",
  33: "#facc15",
  34: "#60a5fa",
  35: "#c084fc",
  36: "#2dd4bf",
  37: "#e2e8f0",
  90: "#64748b",
  91: "#fca5a5",
  92: "#86efac",
  93: "#fde047",
  94: "#93c5fd",
  95: "#d8b4fe",
  96: "#5eead4",
  97: "#f8fafc",
};

function color256(n: number): string | undefined {
  if (n < 0 || n > 255) return undefined;
  if (n < 8) return ANSI_PALETTE[30 + n];
  if (n < 16) return ANSI_PALETTE[90 + (n - 8)];
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v}, ${v}, ${v})`;
  }
  const idx = n - 16;
  const r = Math.floor(idx / 36);
  const g = Math.floor((idx % 36) / 6);
  const b = idx % 6;
  const step = (c: number) => (c === 0 ? 0 : 55 + c * 40);
  return `rgb(${step(r)}, ${step(g)}, ${step(b)})`;
}

function normalizeCarriageReturns(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.includes("\r")) return normalized;
  return normalized
    .split("\n")
    .map((line) => {
      if (!line.includes("\r")) return line;
      const parts = line.split("\r");
      return parts[parts.length - 1] ?? "";
    })
    .join("\n");
}

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const CSI_RE = new RegExp(`${ESC}\\[([0-9;]*)([A-Za-z])`, "g");
const OSC_RE = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, "g");

export function parseAnsiToSpans(input: string): AnsiSpan[] {
  if (!input) return [];
  const cleaned = normalizeCarriageReturns(input).replace(OSC_RE, "");
  const spans: AnsiSpan[] = [];

  let fg: string | undefined;
  let bold = false;
  let dim = false;
  let lastIndex = 0;

  const pushText = (chunk: string) => {
    if (!chunk) return;
    spans.push({
      text: chunk,
      ...(fg ? { fg } : {}),
      ...(bold ? { bold: true } : {}),
      ...(dim ? { dim: true } : {}),
    });
  };

  let match: RegExpExecArray | null;
  CSI_RE.lastIndex = 0;
  while ((match = CSI_RE.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      pushText(cleaned.slice(lastIndex, match.index));
    }
    lastIndex = match.index + match[0].length;

    const cmd = match[2];
    if (cmd !== "m") {
      // Ignore cursor/erase CSI sequences
      continue;
    }

    const codes = (match[1] || "0")
      .split(";")
      .map((s) => Number.parseInt(s || "0", 10));

    for (let i = 0; i < codes.length; i += 1) {
      const c = codes[i];
      if (!Number.isFinite(c) || c === 0) {
        fg = undefined;
        bold = false;
        dim = false;
      } else if (c === 1) {
        bold = true;
      } else if (c === 2) {
        dim = true;
      } else if (c === 22) {
        bold = false;
        dim = false;
      } else if (c === 39) {
        fg = undefined;
      } else if (ANSI_PALETTE[c]) {
        fg = ANSI_PALETTE[c];
      } else if (c === 38 && codes[i + 1] === 5 && Number.isFinite(codes[i + 2])) {
        fg = color256(codes[i + 2]);
        i += 2;
      } else if (
        c === 38 &&
        codes[i + 1] === 2 &&
        Number.isFinite(codes[i + 2]) &&
        Number.isFinite(codes[i + 3]) &&
        Number.isFinite(codes[i + 4])
      ) {
        fg = `rgb(${codes[i + 2]}, ${codes[i + 3]}, ${codes[i + 4]})`;
        i += 4;
      }
    }
  }

  if (lastIndex < cleaned.length) {
    pushText(cleaned.slice(lastIndex));
  }

  return spans;
}
