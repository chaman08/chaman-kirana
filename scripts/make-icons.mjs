// Draws the app icons (a white shopping bag) into PNG files: owner app and customer app.
// Run: node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const GREEN = [20, 83, 45];
const WHITE = [255, 255, 255];
const AMBER = [251, 191, 36];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const S = 4; // supersampling
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const c = pixel((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
        r += c[0]; g += c[1]; b += c[2];
      }
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = r / (S * S); raw[o + 1] = g / (S * S); raw[o + 2] = b / (S * S);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
// u,v in 0..1 relative to the drawing box
function bag(u, v) {
  // bag body: trapezoid-ish rounded rect
  if (v > 0.36 && v < 0.9 && u > 0.18 && u < 0.82) {
    // stripe
    if (v > 0.55 && v < 0.63) return AMBER;
    return WHITE;
  }
  // handle: ring centred at (0.5, 0.36)
  const dx = u - 0.5, dy = v - 0.36;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (v < 0.36 && d > 0.15 && d < 0.21) return WHITE;
  return null;
}
function icon(scale, bg, stripe) {
  // scale: fraction of the canvas used by the drawing (smaller for maskable safe zone)
  return (x, y) => {
    const m = (1 - scale) / 2;
    const u = (x - m) / scale, v = (y - m) / scale;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
      const c = bag(u, v);
      if (c === AMBER) return stripe;
      if (c) return c;
    }
    return bg;
  };
}
const hex = (c) => '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('');
function writeSet(dir, bg, stripe) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/icon-192.png`, png(192, icon(0.78, bg, stripe)));
  writeFileSync(`${dir}/icon-512.png`, png(512, icon(0.78, bg, stripe)));
  writeFileSync(`${dir}/icon-maskable-512.png`, png(512, icon(0.58, bg, stripe)));
  writeFileSync(`${dir}/icon.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="18" fill="${hex(bg)}"/><path d="M38 39a12 12 0 0 1 24 0" fill="none" stroke="#fff" stroke-width="5"/><rect x="25" y="39" width="50" height="41" rx="3" fill="#fff"/><rect x="25" y="54" width="50" height="6" fill="${hex(stripe)}"/></svg>`);
}
// Owner app: white bag on dark green. Customer app: white bag on deep orange, so the two never get mixed up.
writeSet('public/icons', GREEN, AMBER);
writeSet('shop/public/icons', [154, 52, 18], [22, 101, 52]);
console.log('icons written');
