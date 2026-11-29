/* Compares two PNG files pixel by pixel (8-bit RGB or RGBA, not interlaced).
   Usage: node tools/png-diff.mjs <a.png> <b.png>
   Prints whether the files are byte-identical, how many pixels differ, the largest channel
   difference, and the bounding boxes of the differing regions by horizontal band.
   Exit code 1 when the pictures differ. */

import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

function decode(path) {
  const buf = readFileSync(path);
  let pos = 8, width, height, depth, type, interlace;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), tag = buf.toString('latin1', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (tag === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    if (tag === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace) throw new Error(`${path}: unsupported PNG (depth ${depth}, type ${type}, interlace ${interlace})`);
  const bpp = type === 6 ? 4 : 3, stride = width * bpp, raw = inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  return { width, height, bpp, px, bytes: buf };
}

const [aPath, bPath] = process.argv.slice(2);
if (!bPath) { console.error('usage: node tools/png-diff.mjs <a.png> <b.png>'); process.exit(2); }
const A = decode(aPath), B = decode(bPath);
console.log(`${aPath}: ${A.width}x${A.height}, ${A.bytes.length} bytes`);
console.log(`${bPath}: ${B.width}x${B.height}, ${B.bytes.length} bytes`);
if (A.bytes.equals(B.bytes)) { console.log('byte-identical'); process.exit(0); }
if (A.width !== B.width || A.height !== B.height) { console.log('different sizes'); process.exit(1); }
let differing = 0, maxDelta = 0;
const rowsWith = new Map();     // y -> [minX, maxX]
for (let y = 0; y < A.height; y++) for (let x = 0; x < A.width; x++) {
  let d = 0;
  for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(A.px[(y * A.width + x) * A.bpp + k] - B.px[(y * B.width + x) * B.bpp + k]));
  if (!d) continue;
  differing++; maxDelta = Math.max(maxDelta, d);
  const r = rowsWith.get(y);
  if (r) { r[0] = Math.min(r[0], x); r[1] = Math.max(r[1], x); } else rowsWith.set(y, [x, x]);
}
console.log(`${differing} of ${A.width * A.height} pixels differ (${(differing / (A.width * A.height) * 100).toFixed(3)}%), largest channel difference ${maxDelta}`);
/* group the differing rows into bands separated by 6 or more clean rows */
const ys = [...rowsWith.keys()].sort((a, b) => a - b), bands = [];
for (const y of ys) {
  const [x0, x1] = rowsWith.get(y), last = bands.at(-1);
  if (last && y - last.y1 <= 6) { last.y1 = y; last.x0 = Math.min(last.x0, x0); last.x1 = Math.max(last.x1, x1); } else bands.push({ y0: y, y1: y, x0, x1 });
}
for (const b of bands.slice(0, 20)) console.log(`  rows ${b.y0}-${b.y1}, columns ${b.x0}-${b.x1}`);
if (bands.length > 20) console.log(`  ... and ${bands.length - 20} more bands`);
process.exit(differing ? 1 : 0);
