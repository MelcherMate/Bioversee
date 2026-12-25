/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level H,
 * Versions 1–10) + vector SVG & A4 PDF physical equipment/cabinet sticker sheet
 * generator powered by Bioversee's PdfDoc engine.
 *
 * Level H recovers about 30% of the symbol, which leaves room for the
 * Bioversee mark in the centre of printed and on-screen labels.
 */

import {
  A4_H,
  A4_W,
  PdfDoc,
  type PdfPage,
  measureText,
  truncateText,
} from "./wiringManual/pdfWriter";

export type QrDeepLinkTarget = "controls" | "loopcheck";

export interface QrLabelItem {
  deviceId: string;
  tag: string;
  title: string;
  subtitle?: string;
  plantName?: string;
  target: QrDeepLinkTarget;
}

/** Public web origin for printed QR labels (never localhost/preview URLs). */
export function publicQrOrigin(): string {
  if (typeof window === "undefined") {
    return "https://www.bioversee.com";
  }
  const origin = window.location.origin;
  if (
    origin.includes("localhost") ||
    origin.includes("127.0.0.1") ||
    origin.includes("vercel.app")
  ) {
    return "https://www.bioversee.com";
  }
  return origin;
}

/**
 * Universal HTTPS QR link.
 * - Scanned by the iPhone system Camera: opens `/qr` web bridge -> bounces
 *   straight into `com.bioversee.app://open?...` (with web dashboard fallback).
 * - Scanned inside the Bioversee iOS app QR scanner: parsed directly in-process
 *   with zero browser hop.
 */
export function buildPhysicalQrUrl(
  deviceId: string,
  target: QrDeepLinkTarget
): string {
  const params = new URLSearchParams({
    d: deviceId,
    t: target,
  });
  return `${publicQrOrigin()}/qr?${params.toString()}`;
}

/** Direct custom URL scheme deep link into the native Bioversee iOS app. */
export function buildNativeAppQrUrl(
  deviceId: string,
  target: QrDeepLinkTarget
): string {
  const params = new URLSearchParams({
    device: deviceId,
    target,
  });
  return `com.bioversee.app://open?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// ISO/IEC 18004 QR Code Matrix Encoder (Byte Mode, ECC Level H, Versions 1..10)
// ---------------------------------------------------------------------------

interface VersionSpec {
  version: number;
  ecCodewordsPerBlock: number;
  numBlocksGroup1: number;
  dataCodewordsGroup1: number;
  numBlocksGroup2: number;
  dataCodewordsGroup2: number;
  alignmentCenters: readonly number[];
}

/** ISO/IEC 18004 Table 9 specs for Error Correction Level H (30%). */
const VERSION_SPECS_H: readonly VersionSpec[] = [
  {
    version: 1,
    ecCodewordsPerBlock: 17,
    numBlocksGroup1: 1,
    dataCodewordsGroup1: 9,
    numBlocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [],
  },
  {
    version: 2,
    ecCodewordsPerBlock: 28,
    numBlocksGroup1: 1,
    dataCodewordsGroup1: 16,
    numBlocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 18],
  },
  {
    version: 3,
    ecCodewordsPerBlock: 22,
    numBlocksGroup1: 2,
    dataCodewordsGroup1: 13,
    numBlocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 22],
  },
  {
    version: 4,
    ecCodewordsPerBlock: 16,
    numBlocksGroup1: 4,
    dataCodewordsGroup1: 9,
    numBlocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 26],
  },
  {
    version: 5,
    ecCodewordsPerBlock: 22,
    numBlocksGroup1: 2,
    dataCodewordsGroup1: 11,
    numBlocksGroup2: 2,
    dataCodewordsGroup2: 12,
    alignmentCenters: [6, 30],
  },
  {
    version: 6,
    ecCodewordsPerBlock: 28,
    numBlocksGroup1: 4,
    dataCodewordsGroup1: 15,
    numBlocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 34],
  },
  {
    version: 7,
    ecCodewordsPerBlock: 26,
    numBlocksGroup1: 4,
    dataCodewordsGroup1: 13,
    numBlocksGroup2: 1,
    dataCodewordsGroup2: 14,
    alignmentCenters: [6, 22, 38],
  },
  {
    version: 8,
    ecCodewordsPerBlock: 26,
    numBlocksGroup1: 4,
    dataCodewordsGroup1: 14,
    numBlocksGroup2: 2,
    dataCodewordsGroup2: 15,
    alignmentCenters: [6, 24, 42],
  },
  {
    version: 9,
    ecCodewordsPerBlock: 24,
    numBlocksGroup1: 4,
    dataCodewordsGroup1: 12,
    numBlocksGroup2: 4,
    dataCodewordsGroup2: 13,
    alignmentCenters: [6, 26, 46],
  },
  {
    version: 10,
    ecCodewordsPerBlock: 28,
    numBlocksGroup1: 6,
    dataCodewordsGroup1: 15,
    numBlocksGroup2: 2,
    dataCodewordsGroup2: 16,
    alignmentCenters: [6, 28, 50],
  },
];

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      result[j] = gfMul(result[j]!, root);
      if (j + 1 < degree) {
        result[j] ^= result[j + 1]!;
      }
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ result[0]!;
    result.copyWithin(0, 1);
    result[divisor.length - 1] = 0;
    divisor.forEach((coef, i) => {
      result[i] ^= gfMul(coef, factor);
    });
  }
  return result;
}

function getBit(val: number, bitIndex: number): boolean {
  return ((val >>> bitIndex) & 1) !== 0;
}

function appendBits(bits: number[], val: number, len: number): void {
  for (let i = len - 1; i >= 0; i -= 1) {
    bits.push((val >>> i) & 1);
  }
}

function pickVersionSpec(byteLen: number): VersionSpec {
  for (const spec of VERSION_SPECS_H) {
    const totalDataCodewords =
      spec.numBlocksGroup1 * spec.dataCodewordsGroup1 +
      spec.numBlocksGroup2 * spec.dataCodewordsGroup2;
    const countBits = spec.version <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= totalDataCodewords * 8) {
      return spec;
    }
  }
  throw new Error(`QR payload too long (${byteLen} bytes; max 119 bytes).`);
}

function encodeCodewords(payload: Uint8Array, spec: VersionSpec): Uint8Array {
  const totalDataCodewords =
    spec.numBlocksGroup1 * spec.dataCodewordsGroup1 +
    spec.numBlocksGroup2 * spec.dataCodewordsGroup2;
  const countBits = spec.version <= 9 ? 8 : 16;

  const bits: number[] = [];
  // Byte mode indicator = 0100
  appendBits(bits, 0b0100, 4);
  appendBits(bits, payload.length, countBits);
  for (const b of payload) {
    appendBits(bits, b, 8);
  }

  const capacityBits = totalDataCodewords * 8;
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  appendBits(bits, 0, (8 - (bits.length % 8)) % 8);

  for (
    let padByte = 0xec;
    bits.length < capacityBits;
    padByte ^= 0xec ^ 0x11
  ) {
    appendBits(bits, padByte, 8);
  }

  const dataBytes = new Uint8Array(totalDataCodewords);
  for (let i = 0; i < bits.length; i += 1) {
    dataBytes[i >>> 3] |= bits[i]! << (7 - (i & 7));
  }

  // Split into RS blocks & interleave
  const divisor = rsDivisor(spec.ecCodewordsPerBlock);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  const totalBlocks = spec.numBlocksGroup1 + spec.numBlocksGroup2;
  for (let b = 0; b < totalBlocks; b += 1) {
    const blockLen =
      b < spec.numBlocksGroup1
        ? spec.dataCodewordsGroup1
        : spec.dataCodewordsGroup2;
    const block = dataBytes.subarray(offset, offset + blockLen);
    offset += blockLen;
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, divisor));
  }

  const maxDataLen = Math.max(
    spec.dataCodewordsGroup1,
    spec.dataCodewordsGroup2
  );
  const out: number[] = [];
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) out.push(block[i]!);
    }
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i += 1) {
    for (const block of ecBlocks) {
      out.push(block[i]!);
    }
  }
  return Uint8Array.from(out);
}

function drawFunctionPatterns(
  version: number,
  centers: readonly number[]
): { modules: boolean[][]; isFunction: boolean[][] } {
  const size = version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false)
  );
  const isFunction: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false)
  );

  const setFunction = (r: number, c: number, dark: boolean) => {
    modules[r]![c] = dark;
    isFunction[r]![c] = true;
  };

  // Timing patterns
  for (let i = 0; i < size; i += 1) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }

  // 3 Finder patterns + white separators
  const drawFinder = (centerC: number, centerR: number) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const r = centerR + dy;
        const c = centerC + dx;
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunction(r, c, dist !== 2 && dist !== 4);
        }
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Alignment patterns
  const numAlign = centers.length;
  for (let i = 0; i < numAlign; i += 1) {
    for (let j = 0; j < numAlign; j += 1) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === numAlign - 1) ||
        (i === numAlign - 1 && j === 0)
      ) {
        continue;
      }
      const cr = centers[i]!;
      const cc = centers[j]!;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          setFunction(cr + dy, cc + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve format info bits + dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunction(i, 8, false);
      setFunction(8, i, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFunction(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i += 1) {
    setFunction(size - 1 - i, 8, false);
  }
  setFunction(size - 8, 8, true);

  // Version info (V7+)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const bit = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(b, a, bit);
      setFunction(a, b, bit);
    }
  }

  return { modules, isFunction };
}

function drawFormatBits(modules: boolean[][], mask: number): void {
  const size = modules.length;
  // Level H format indicator in ISO 18004 Table 25 = 0b10
  const data = (0b10 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i += 1) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i <= 5; i += 1) modules[i]![8] = getBit(bits, i);
  modules[7]![8] = getBit(bits, 6);
  modules[8]![8] = getBit(bits, 7);
  modules[8]![7] = getBit(bits, 8);
  for (let i = 9; i < 15; i += 1) modules[8]![14 - i] = getBit(bits, i);

  for (let i = 0; i < 8; i += 1) modules[8]![size - 1 - i] = getBit(bits, i);
  for (let i = 8; i < 15; i += 1) modules[size - 15 + i]![8] = getBit(bits, i);
  modules[size - 8]![8] = true;
}

function maskPredicate(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function penaltyScore(modules: readonly (readonly boolean[])[]): number {
  const size = modules.length;
  let penalty = 0;

  const finderPenaltyHelper = (runHistory: number[]): number => {
    let p = 0;
    // Pattern 1:1:3:1:1 preceded or followed by 4 light modules
    if (
      runHistory[1]! > 0 &&
      runHistory[1] === runHistory[2] &&
      runHistory[3] === runHistory[1]! * 3 &&
      runHistory[4] === runHistory[1] &&
      runHistory[5] === runHistory[1]
    ) {
      if (runHistory[0]! >= runHistory[1]! * 4) p += 1;
      if (runHistory[6]! >= runHistory[1]! * 4) p += 1;
    }
    return p;
  };

  // N1 + N3 horizontal
  for (let r = 0; r < size; r += 1) {
    let runColor = false;
    let runX = 0;
    const history = [0, 0, 0, 0, 0, 0, 0];
    for (let c = 0; c < size; c += 1) {
      if (modules[r]![c] !== runColor) {
        history.unshift(runX);
        history.pop();
        if (!runColor) penalty += finderPenaltyHelper(history) * 40;
        runColor = modules[r]![c]!;
        runX = 1;
      } else {
        runX += 1;
        if (runX === 5) penalty += 3;
        else if (runX > 5) penalty += 1;
      }
    }
    if (runColor) {
      history.unshift(runX);
      history.pop();
      runX = 0;
    }
    runX += size;
    history.unshift(runX);
    history.pop();
    penalty += finderPenaltyHelper(history) * 40;
  }

  // N1 + N3 vertical
  for (let c = 0; c < size; c += 1) {
    let runColor = false;
    let runY = 0;
    const history = [0, 0, 0, 0, 0, 0, 0];
    for (let r = 0; r < size; r += 1) {
      if (modules[r]![c] !== runColor) {
        history.unshift(runY);
        history.pop();
        if (!runColor) penalty += finderPenaltyHelper(history) * 40;
        runColor = modules[r]![c]!;
        runY = 1;
      } else {
        runY += 1;
        if (runY === 5) penalty += 3;
        else if (runY > 5) penalty += 1;
      }
    }
    if (runColor) {
      history.unshift(runY);
      history.pop();
      runY = 0;
    }
    runY += size;
    history.unshift(runY);
    history.pop();
    penalty += finderPenaltyHelper(history) * 40;
  }

  // N2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const color = modules[r]![c];
      if (
        color === modules[r]![c + 1] &&
        color === modules[r + 1]![c] &&
        color === modules[r + 1]![c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  // N4: dark/light balance
  let dark = 0;
  for (const row of modules) {
    for (const cell of row) {
      if (cell) dark += 1;
    }
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  penalty += Math.max(0, k) * 10;

  return penalty;
}

/** Generates a 2D boolean QR matrix (`true` = dark module). */
export function generateQrMatrix(text: string): boolean[][] {
  const payload = new TextEncoder().encode(text);
  const spec = pickVersionSpec(payload.length);
  const codewords = encodeCodewords(payload, spec);
  const { modules: baseModules, isFunction } = drawFunctionPatterns(
    spec.version,
    spec.alignmentCenters
  );
  const size = baseModules.length;

  // Zigzag placement
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        if (!isFunction[r]![c] && bitIdx < codewords.length * 8) {
          baseModules[r]![c] = getBit(
            codewords[bitIdx >>> 3]!,
            7 - (bitIdx & 7)
          );
          bitIdx += 1;
        }
      }
    }
  }

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGrid: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = baseModules.map((row, r) =>
      row.map((val, c) =>
        isFunction[r]![c] ? val : Boolean(val !== maskPredicate(mask, r, c))
      )
    );
    drawFormatBits(candidate, mask);
    const score = penaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  // Ensure format bits match winning mask
  drawFormatBits(bestGrid, bestMask);
  return bestGrid;
}

/** Builds a compact SVG `<path d="..." />` string (with quiet zone `margin`). */
export function qrMatrixToSvgData(
  matrix: readonly (readonly boolean[])[],
  margin = 3
): { viewBoxSize: number; path: string } {
  const n = matrix.length;
  const viewBoxSize = n + margin * 2;
  const parts: string[] = [];
  for (let r = 0; r < n; r += 1) {
    let c = 0;
    while (c < n) {
      if (!matrix[r]![c]) {
        c += 1;
        continue;
      }
      let run = 1;
      while (c + run < n && matrix[r]![c + run]) {
        run += 1;
      }
      parts.push(`M${c + margin} ${r + margin}h${run}v1h-${run}z`);
      c += run;
    }
  }
  return { viewBoxSize, path: parts.join("") };
}

// ---------------------------------------------------------------------------
// Vector PDF & Printable Sticker Sheet Generator
// ---------------------------------------------------------------------------

/** Draws a vector QR matrix onto a `PdfPage` inside `(x, y, size, size)`. */
export function drawQrMatrixOnPdf(
  page: PdfPage,
  matrix: readonly (readonly boolean[])[],
  x: number,
  y: number,
  size: number,
  color = "#111315"
): void {
  const quiet = 2;
  const n = matrix.length;
  const cell = size / (n + quiet * 2);

  page.roundRect(x, y, size, size, 4, {
    fill: "#FFFFFF",
    stroke: "#D2D6DC",
    lineWidth: 0.6,
  });

  for (let r = 0; r < n; r += 1) {
    let c = 0;
    while (c < n) {
      if (!matrix[r]![c]) {
        c += 1;
        continue;
      }
      let run = 1;
      while (c + run < n && matrix[r]![c + run]) {
        run += 1;
      }
      page.rect(
        x + (c + quiet) * cell,
        y + (r + quiet) * cell,
        run * cell + 0.08,
        cell + 0.08,
        { fill: color }
      );
      c += run;
    }
  }

  drawQrCenterMark(page, x, y, size);
}

/** White plate plus the small Bioversee mark, centred on a drawn QR. */
function drawQrCenterMark(
  page: PdfPage,
  x: number,
  y: number,
  size: number
): void {
  const plate = size * 0.24;
  const plateX = x + (size - plate) / 2;
  const plateY = y + (size - plate) / 2;
  page.roundRect(plateX, plateY, plate, plate, plate * 0.22, {
    fill: "#FFFFFF",
  });

  const mark = plate * 0.74;
  const scale = mark / 64;
  const tx = {
    x: x + (size - mark) / 2,
    y: y + (size - mark) / 2,
    scale,
  };
  page.svgPath(
    "M15.03 48.97A24 24 0 1 1 48.97 48.97",
    { stroke: "#0D9488", lineWidth: 8 * scale, lineCap: "round" },
    tx
  );
  page.circle(tx.x + 32 * scale, tx.y + 32 * scale, 13.5 * scale, {
    stroke: "#1D1D1F",
    lineWidth: 5 * scale,
  });
  page.svgPath("M21 32H43A11 11 0 0 1 21 32Z", { fill: "#0D9488" }, tx);
}

export interface QrSheetLabelsCopy {
  sheetTitle: string;
  sheetSubtitle: string;
  controlsBadge: string;
  loopCheckBadge: string;
  scanHintControls: string;
  scanHintLoopCheck: string;
}

const DEFAULT_SHEET_COPY: QrSheetLabelsCopy = {
  sheetTitle: "Physical Equipment & PLC Cabinet QR Labels",
  sheetSubtitle:
    "Cut along dashed lines and affix to vessels or PLC doors. Scan with Bioversee iOS or iPhone Camera.",
  controlsBadge: "UNIT CONTROLS",
  loopCheckBadge: "PLC LOOP CHECK",
  scanHintControls: "Scan → Live Unit Controls",
  scanHintLoopCheck: "Scan → I/O Loop Check",
};

/**
 * Appends one or more A4 cut-out QR sticker pages (2 columns × 4 rows = 8 labels/page)
 * to an existing `PdfDoc`. Can be called standalone or at the end of a wiring manual!
 */
export function appendQrLabelsToPdfDoc(
  doc: PdfDoc,
  labels: readonly QrLabelItem[],
  copy: Partial<QrSheetLabelsCopy> = {}
): void {
  if (labels.length === 0) return;
  const text = { ...DEFAULT_SHEET_COPY, ...copy };

  const marginX = 34;
  const topY = 94;
  const gapX = 14;
  const gapY = 14;
  const cols = 2;
  const rowsPerPage = 4;
  const perPage = cols * rowsPerPage;

  const cardW = (A4_W - marginX * 2 - gapX) / cols; // ~256.6 pt (~90 mm)
  const cardH = (A4_H - topY - 46 - gapY * (rowsPerPage - 1)) / rowsPerPage; // ~166 pt (~58 mm)

  for (let start = 0; start < labels.length; start += perPage) {
    const page = doc.addPage();
    // Header
    page.bioverseeWordmark(marginX, 30, 88, "#111315");
    page.text(text.sheetTitle, marginX, 65, {
      size: 13,
      font: "bold",
      color: "#111315",
      maxWidth: A4_W - marginX * 2,
    });
    page.text(text.sheetSubtitle, marginX, 79, {
      size: 8.2,
      font: "regular",
      color: "#5F6672",
      maxWidth: A4_W - marginX * 2,
    });

    const slice = labels.slice(start, start + perPage);
    slice.forEach((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = marginX + col * (cardW + gapX);
      const y = topY + row * (cardH + gapY);

      // Dashed cut border
      page.roundRect(x, y, cardW, cardH, 8, {
        fill: "#FFFFFF",
        stroke: "#8C939E",
        lineWidth: 0.85,
        dash: [4, 3],
      });

      // Inner solid equipment nameplate frame
      page.roundRect(x + 6, y + 6, cardW - 12, cardH - 12, 5, {
        fill: "#FAFAFB",
        stroke: "#1D1D1F",
        lineWidth: 1.1,
      });

      const qrSize = Math.min(116, cardH - 34);
      const qrX = x + cardW - qrSize - 14;
      const qrY = y + (cardH - qrSize) / 2;
      const url = buildPhysicalQrUrl(item.deviceId, item.target);
      const matrix = generateQrMatrix(url);
      drawQrMatrixOnPdf(page, matrix, qrX, qrY, qrSize);

      const leftX = x + 16;
      const textMaxW = qrX - leftX - 10;

      // Top target badge
      const isLoop = item.target === "loopcheck";
      const badgeLabel = isLoop ? text.loopCheckBadge : text.controlsBadge;
      const badgeFill = isLoop ? "#111315" : "#0D9488";
      const badgeW = Math.min(textMaxW, Math.max(66, badgeLabel.length * 4.7 + 12));
      page.roundRect(leftX, y + 15, badgeW, 14, 3, { fill: badgeFill });
      page.text(badgeLabel, leftX + 6, y + 24.5, {
        size: 6.6,
        font: "bold",
        color: "#FFFFFF",
        maxWidth: badgeW - 10,
      });

      // Large P&ID Tag plate
      const tagStr = (item.tag || item.title || "UNIT").toUpperCase();
      // Long tags shrink instead of losing their last characters.
      const tagSize = Math.max(8, Math.min(16, (15.8 * textMaxW) / measureText(tagStr, 16, "mono")));
      page.text(truncateText(tagStr, textMaxW, tagSize, "mono"), leftX, y + 49, {
        size: tagSize,
        font: "mono",
        color: "#111315",
      });

      // Unit / Controller Name
      page.text(item.title, leftX, y + 66, {
        size: 9.5,
        font: "bold",
        color: "#1D1D1F",
        maxWidth: textMaxW,
      });

      // Plant / platform subtitle
      const sub = [item.plantName, item.subtitle].filter(Boolean).join(" · ");
      if (sub) {
        page.text(sub, leftX, y + 80, {
          size: 7.8,
          font: "regular",
          color: "#5F6672",
          maxWidth: textMaxW,
        });
      }

      // Scan callout + short ID footer
      const hint = isLoop ? text.scanHintLoopCheck : text.scanHintControls;
      page.text(hint, leftX, y + cardH - 29, {
        size: 7.3,
        font: "bold",
        color: "#111315",
        maxWidth: textMaxW,
      });
      page.text(`ID ${item.deviceId.slice(0, 8)}`, leftX, y + cardH - 17, {
        size: 6.6,
        font: "mono",
        color: "#7A828E",
        maxWidth: textMaxW,
      });
    });

    page.text(
      `Bioversee Field Tagging · Page ${Math.floor(start / perPage) + 1}`,
      A4_W - marginX,
      A4_H - 20,
      {
        size: 7.5,
        font: "regular",
        color: "#7A828E",
        align: "right",
      }
    );
  }
}

export function buildQrLabelsPdf(
  labels: readonly QrLabelItem[],
  copy: Partial<QrSheetLabelsCopy> = {}
): Uint8Array<ArrayBuffer> {
  const doc = new PdfDoc();
  appendQrLabelsToPdfDoc(doc, labels, copy);
  return doc.toBytes({
    title: copy.sheetTitle ?? DEFAULT_SHEET_COPY.sheetTitle,
    author: "Bioversee",
  });
}

export function downloadQrLabelsPdf(
  labels: readonly QrLabelItem[],
  filenameStem: string,
  copy: Partial<QrSheetLabelsCopy> = {}
): void {
  const bytes = buildQrLabelsPdf(labels, copy);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const safe =
    filenameStem.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") ||
    "bioversee-qr";
  const a = document.createElement("a");
  a.href = url;
  a.download = `qr-labels-${safe}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Opens the generated PDF in a new browser tab and triggers the print dialog. */
export function printQrLabelsPdf(
  labels: readonly QrLabelItem[],
  copy: Partial<QrSheetLabelsCopy> = {}
): void {
  const bytes = buildQrLabelsPdf(labels, copy);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, "_blank", "noopener");
  if (!win) {
    downloadQrLabelsPdf(labels, labels[0]?.tag ?? "plant", copy);
    URL.revokeObjectURL(url);
    return;
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
