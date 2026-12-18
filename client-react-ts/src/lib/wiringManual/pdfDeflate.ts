/**
 * Small synchronous zlib compressor for PDF content streams (/FlateDecode).
 * LZ77 with hash chains and the fixed Huffman code of RFC 1951; content
 * streams are long runs of similar drawing operators, so this already
 * shrinks them several times without a dependency.
 */

const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195,
  227, 258,
];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073,
  4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

const WINDOW = 32768;
const MAX_MATCH = 258;
const MAX_CHAIN = 32;
const HASH_BITS = 15;

class BitWriter {
  private buf: Uint8Array;
  private pos = 0;
  private acc = 0;
  private count = 0;

  constructor(size: number) {
    this.buf = new Uint8Array(Math.max(1024, size));
  }

  byte(b: number): void {
    if (this.pos >= this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.pos++] = b;
  }

  /** `n` bits of `value`, least significant first. */
  bits(value: number, n: number): void {
    this.acc |= value << this.count;
    this.count += n;
    while (this.count >= 8) {
      this.byte(this.acc & 0xff);
      this.acc >>>= 8;
      this.count -= 8;
    }
  }

  /** A Huffman code: most significant bit first. */
  code(value: number, n: number): void {
    let rev = 0;
    for (let i = 0; i < n; i++) rev |= ((value >> i) & 1) << (n - 1 - i);
    this.bits(rev, n);
  }

  flush(): void {
    if (this.count > 0) this.byte(this.acc & 0xff);
    this.acc = 0;
    this.count = 0;
  }

  result(): Uint8Array {
    return this.buf.subarray(0, this.pos);
  }
}

function writeSymbol(out: BitWriter, sym: number): void {
  if (sym < 144) out.code(0x30 + sym, 8);
  else if (sym < 256) out.code(0x190 + sym - 144, 9);
  else if (sym < 280) out.code(sym - 256, 7);
  else out.code(0xc0 + sym - 280, 8);
}

function findIndex(base: readonly number[], v: number): number {
  let i = base.length - 1;
  while (base[i]! > v) i--;
  return i;
}

function writeMatch(out: BitWriter, len: number, dist: number): void {
  const li = findIndex(LEN_BASE, len);
  writeSymbol(out, 257 + li);
  if (LEN_EXTRA[li]) out.bits(len - LEN_BASE[li]!, LEN_EXTRA[li]!);
  const di = findIndex(DIST_BASE, dist);
  out.code(di, 5);
  if (DIST_EXTRA[di]) out.bits(dist - DIST_BASE[di]!, DIST_EXTRA[di]!);
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; ) {
    const end = Math.min(data.length, i + 5552);
    for (; i < end; i++) {
      a += data[i]!;
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** zlib stream (RFC 1950) holding one fixed-Huffman DEFLATE block. */
export function zlibDeflate(data: Uint8Array): Uint8Array {
  const n = data.length;
  const out = new BitWriter((n >> 2) + 64);
  out.byte(0x78);
  out.byte(0x01);
  out.bits(1, 1); // final block
  out.bits(1, 2); // fixed Huffman codes

  const head = new Int32Array(1 << HASH_BITS).fill(-1);
  const prev = new Int32Array(WINDOW).fill(-1);
  const hashAt = (i: number) =>
    ((data[i]! << 10) ^ (data[i + 1]! << 5) ^ data[i + 2]!) & ((1 << HASH_BITS) - 1);
  const insert = (i: number) => {
    if (i + 2 >= n) return;
    const h = hashAt(i);
    prev[i & (WINDOW - 1)] = head[h]!;
    head[h] = i;
  };

  let i = 0;
  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + 2 < n) {
      let j = head[hashAt(i)]!;
      const limit = Math.min(MAX_MATCH, n - i);
      for (let chain = 0; j >= 0 && i - j <= WINDOW && chain < MAX_CHAIN; chain++) {
        if (data[j + bestLen] === data[i + bestLen]) {
          let len = 0;
          while (len < limit && data[j + len] === data[i + len]) len++;
          if (len > bestLen) {
            bestLen = len;
            bestDist = i - j;
            if (len === limit) break;
          }
        }
        const next = prev[j & (WINDOW - 1)]!;
        if (next >= j) break;
        j = next;
      }
    }
    if (bestLen >= 3) {
      writeMatch(out, bestLen, bestDist);
      for (let k = 0; k < bestLen; k++) insert(i + k);
      i += bestLen;
    } else {
      writeSymbol(out, data[i]!);
      insert(i);
      i += 1;
    }
  }
  writeSymbol(out, 256);
  out.flush();
  const sum = adler32(data);
  out.byte((sum >>> 24) & 0xff);
  out.byte((sum >>> 16) & 0xff);
  out.byte((sum >>> 8) & 0xff);
  out.byte(sum & 0xff);
  return out.result();
}
