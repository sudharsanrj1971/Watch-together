// Compact QR-code matrix generator (Byte mode, ECC Level L, Versions 1..6)
// Produces an exact QR symbol so mobile devices can scan the room invite link.

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function polyMul(p: Uint8Array, q: Uint8Array): Uint8Array {
  const res = new Uint8Array(p.length + q.length - 1);
  for (let j = 0; j < q.length; j++) {
    for (let i = 0; i < p.length; i++) {
      res[i + j] ^= gfMul(p[i], q[j]);
    }
  }
  return res;
}

function rsGenerator(eccCount: number): Uint8Array {
  let poly: Uint8Array<ArrayBufferLike> = new Uint8Array([1]);
  for (let i = 0; i < eccCount; i++) {
    poly = polyMul(poly, new Uint8Array([1, EXP[i]]));
  }
  return poly;
}

function rsEncode(data: Uint8Array, eccCount: number): Uint8Array {
  const gen = rsGenerator(eccCount);
  const buf = new Uint8Array(data.length + eccCount);
  buf.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = buf[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        buf[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return buf.slice(data.length);
}

// Version specs for ECC Level L (single block up to V4, 2 blocks on V5/V6)
const VERSION_SPECS = [
  { version: 1, size: 21, dataBytes: 19, eccPerBlock: 7, blocks: 1 },
  { version: 2, size: 25, dataBytes: 34, eccPerBlock: 10, blocks: 1 },
  { version: 3, size: 29, dataBytes: 55, eccPerBlock: 15, blocks: 1 },
  { version: 4, size: 33, dataBytes: 80, eccPerBlock: 20, blocks: 1 },
  { version: 5, size: 37, dataBytes: 108, eccPerBlock: 26, blocks: 1 },
  { version: 6, size: 41, dataBytes: 136, eccPerBlock: 18, blocks: 2 },
];

const ALIGNMENT_CENTERS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
};

function encodeCodewords(text: string): { version: number; size: number; bits: number[] } {
  const bytes = new TextEncoder().encode(text);
  const spec =
    VERSION_SPECS.find((s) => bytes.length + 2 <= s.dataBytes) ??
    VERSION_SPECS[VERSION_SPECS.length - 1];
  const maxBytes = spec.dataBytes;
  const payload = bytes.slice(0, maxBytes - 2);

  const bitBuf: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bitBuf.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  pushBits(0, Math.min(4, maxBytes * 8 - bitBuf.length));
  while (bitBuf.length % 8 !== 0) bitBuf.push(0);

  const data = new Uint8Array(maxBytes);
  for (let i = 0; i < bitBuf.length / 8; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bitBuf[i * 8 + b];
    data[i] = val;
  }
  const pads = [0xec, 0x11];
  for (let i = bitBuf.length / 8, p = 0; i < maxBytes; i++, p++) {
    data[i] = pads[p % 2];
  }

  const blockSize = Math.floor(maxBytes / spec.blocks);
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    eccBlocks.push(rsEncode(slice, spec.eccPerBlock));
  }

  const finalBytes: number[] = [];
  for (let i = 0; i < blockSize; i++) {
    for (const blk of dataBlocks) finalBytes.push(blk[i]);
  }
  for (let i = 0; i < spec.eccPerBlock; i++) {
    for (const ecc of eccBlocks) finalBytes.push(ecc[i]);
  }

  const outBits: number[] = [];
  for (const byte of finalBytes) {
    for (let i = 7; i >= 0; i--) outBits.push((byte >> i) & 1);
  }
  return { version: spec.version, size: spec.size, bits: outBits };
}

export function generateQrMatrix(text: string): boolean[][] {
  const { version, size, bits } = encodeCodewords(text);
  const grid: Array<Array<number | null>> = Array.from({ length: size }, () =>
    Array<number | null>(size).fill(null)
  );
  const reserved: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false)
  );

  const setModule = (r: number, c: number, val: number, isFunc = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = val;
    if (isFunc) reserved[r][c] = true;
  };

  const placeFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const val =
          inside &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4))
            ? 1
            : 0;
        setModule(r, c, val);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment patterns
  const centers = ALIGNMENT_CENTERS[version] ?? [];
  for (const r of centers) {
    for (const c of centers) {
      if ((r === 6 && c === 6) || (r === 6 && c >= size - 8) || (r >= size - 8 && c === 6)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const val = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0) ? 1 : 0;
          setModule(r + dr, c + dc, val);
        }
      }
    }
  }

  // Timing strips
  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0 ? 1 : 0);
    setModule(i, 6, i % 2 === 0 ? 1 : 0);
  }

  // Dark module & reserve format info areas
  setModule(size - 8, 8, 1);
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }

  // Place data bits (mask 0: (r + c) % 2 === 0)
  let bitIdx = 0;
  let up = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!reserved[r][c]) {
          const rawBit = bitIdx < bits.length ? bits[bitIdx++] : 0;
          const masked = (r + c) % 2 === 0 ? rawBit ^ 1 : rawBit;
          grid[r][c] = masked;
        }
      }
    }
    up = !up;
  }

  // Format info for ECC L (01) + Mask 0 (000) => precomputed 15-bit BCH string: 111011111000100
  const fmt = '111011111000100';
  for (let i = 0; i < 15; i++) {
    const bit = fmt[i] === '1' ? 1 : 0;
    if (i < 6) grid[8][i] = bit;
    else if (i < 8) grid[8][i + 1] = bit;
    else grid[8][size - 15 + i] = bit;

    if (i < 8) grid[size - 1 - i][8] = bit;
    else if (i === 8) grid[7][8] = bit;
    else grid[14 - i][8] = bit;
  }

  return grid.map((row) => row.map((cell) => cell === 1));
}
