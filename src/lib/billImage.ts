/**
 * Cleaning a photo of a bill: turn, straighten (perspective), even out the light, sharpen the contrast.
 * Plain arithmetic on pixel arrays, so it runs in a Web Worker on the phone and in the tests and the evaluation script.
 *
 * Corners are fractions of the picture (0–1), in the order: top left, top right, bottom right, bottom left,
 * as the person SEES the picture, i.e. after it was turned `turn` times a quarter clockwise.
 */
export interface Pt { x: number; y: number }
export type Quad = [Pt, Pt, Pt, Pt];
export interface Gray { data: Uint8Array; w: number; h: number }

/**
 * Longest side of a cleaned page. On the 12 sample bills 2800 px read as many amounts as 3500 px
 * and clearly more than 2000 px, with a third less memory (BILLSCAN_PLAN.md).
 */
export const MAX_EDGE = 2800;

export const FULL: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/** The same corners after the picture is turned another quarter clockwise. */
export function turnQuad(q: Quad): Quad {
  const m = (p: Pt): Pt => ({ x: 1 - p.y, y: p.x });
  return [m(q[3]), m(q[0]), m(q[1]), m(q[2])];
}

/** Where a point of the turned picture is in the original picture. */
export function toSource(p: Pt, turn: number): Pt {
  let r = p;
  for (let i = 0; i < (((turn % 4) + 4) % 4); i++) r = { x: r.y, y: 1 - r.x };
  return r;
}

/** Corners must go round without crossing, and enclose a piece worth reading. */
export function validQuad(q: Quad): boolean {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!, b = q[(i + 1) % 4]!, c = q[(i + 2) % 4]!;
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) <= 0) return false;
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2 >= 0.02;
}

/** Size of the straightened page: the longer of each pair of sides, never more than `maxEdge`, never enlarged. */
export function outputSize(src: Quad, maxEdge = MAX_EDGE): { w: number; h: number } {
  const d = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  const w = Math.max(d(src[0], src[1]), d(src[3], src[2]));
  const h = Math.max(d(src[1], src[2]), d(src[0], src[3]));
  const k = Math.min(1, maxEdge / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

export function toGray(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Gray {
  const data = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = (rgba[j]! * 77 + rgba[j + 1]! * 150 + rgba[j + 2]! * 29) >> 8;
  return { data, w, h };
}

/** Take the four-sided piece `src` (in pixels) out of the picture as a straight w × h page. */
export function straighten(g: Gray, src: Quad, w: number, h: number): Gray {
  const [p0, p1, p2, p3] = src;
  // square (0..1) → quad, closed form (Heckbert)
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g1 = den ? (sx * dy2 - dx2 * sy) / den : 0;
  const h1 = den ? (dx1 * sy - sx * dy1) / den : 0;
  const a = p1.x - p0.x + g1 * p1.x, b = p3.x - p0.x + h1 * p3.x;
  const d = p1.y - p0.y + g1 * p1.y, e = p3.y - p0.y + h1 * p3.y;
  const out = new Uint8Array(w * h);
  const { data, w: sw, h: sh } = g;
  // Four samples per pixel, averaged: making the picture smaller with one sample each loses thin strokes and decimal points.
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const u = (x + (k & 1 ? 0.75 : 0.25)) / w, v = (y + (k & 2 ? 0.75 : 0.25)) / h;
        const z = g1 * u + h1 * v + 1;
        let fx = (a * u + b * v + p0.x) / z - 0.5, fy = (d * u + e * v + p0.y) / z - 0.5;
        fx = fx < 0 ? 0 : fx > sw - 1 ? sw - 1 : fx;
        fy = fy < 0 ? 0 : fy > sh - 1 ? sh - 1 : fy;
        const x0 = fx | 0, y0 = (fy | 0) * sw, dx = x0 < sw - 1 ? 1 : 0, dy = fy < sh - 1 ? sw : 0;
        const tx = fx - x0, ty = fy - (fy | 0);
        sum += (data[y0 + x0]! * (1 - tx) + data[y0 + x0 + dx]! * tx) * (1 - ty) + (data[y0 + dy + x0]! * (1 - tx) + data[y0 + dy + x0 + dx]! * tx) * ty;
      }
      out[i] = sum / 4 + 0.5;
    }
  }
  return { data: out, w, h };
}

function percentile(hist: Uint32Array, total: number, p: number): number {
  let n = 0;
  for (let i = 0; i < 256; i++) { n += hist[i]!; if (n >= total * p) return i; }
  return 255;
}

/** Take out shadows: measure how bright the paper is around each spot, and make the paper equally white everywhere. */
export function evenLight(g: Gray): Gray {
  const { data, w, h } = g;
  const tile = Math.max(16, Math.round(Math.max(w, h) / 40));
  const tw = Math.ceil(w / tile), th = Math.ceil(h / tile);
  const paper = new Float32Array(tw * th);
  const all = new Uint32Array(256);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    const hist = new Uint32Array(256);
    let n = 0;
    for (let y = ty * tile; y < Math.min(h, (ty + 1) * tile); y += 2) for (let x = tx * tile; x < Math.min(w, (tx + 1) * tile); x += 2) {
      const v = data[y * w + x]!; hist[v]!++; all[v]!++; n++;
    }
    paper[ty * tw + tx] = percentile(hist, n, 0.85);
  }
  const total = all.reduce((s, v) => s + v, 0);
  const floor = Math.max(40, percentile(all, total, 0.7) * 0.45); // a dark logo is not paper in shadow
  const smooth = new Float32Array(tw * th);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, y - 1); j <= Math.min(th - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(tw - 1, x + 1); i++) { s += paper[j * tw + i]!; n++; }
    smooth[y * tw + x] = Math.max(floor, s / n);
  }
  const out = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    const fy = Math.min(th - 1, Math.max(0, (y + 0.5) / tile - 0.5)), y0 = fy | 0, y1 = Math.min(th - 1, y0 + 1), vy = fy - y0;
    for (let x = 0; x < w; x++, i++) {
      const fx = Math.min(tw - 1, Math.max(0, (x + 0.5) / tile - 0.5)), x0 = fx | 0, x1 = Math.min(tw - 1, x0 + 1), vx = fx - x0;
      const bg = (smooth[y0 * tw + x0]! * (1 - vx) + smooth[y0 * tw + x1]! * vx) * (1 - vy) + (smooth[y1 * tw + x0]! * (1 - vx) + smooth[y1 * tw + x1]! * vx) * vy;
      const v = (data[i]! * 255) / bg;
      out[i] = v > 255 ? 255 : v;
    }
  }
  return { data: out, w, h };
}

/** Darkest ink to black, paper to white. */
export function stretch(g: Gray, low = 0.01, high = 0.9): Gray {
  const hist = new Uint32Array(256);
  for (const v of g.data) hist[v]!++;
  const lo = percentile(hist, g.data.length, low), hi = Math.max(lo + 30, percentile(hist, g.data.length, high));
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.max(0, Math.min(255, Math.round(((i - lo) * 255) / (hi - lo))));
  return { data: g.data.map((v) => lut[v]!), w: g.w, h: g.h };
}

/** Pure black and white, compared with the average around each pixel. */
export function blackWhite(g: Gray, offset = 12): Gray {
  const { data, w, h } = g;
  const r = Math.max(8, Math.round(Math.max(w, h) / 100));
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += data[y * w + x]!; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1]! + row; }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = sum[y1 * (w + 1) + x1]! - sum[y0 * (w + 1) + x1]! - sum[y1 * (w + 1) + x0]! + sum[y0 * (w + 1) + x0]!;
      out[y * w + x] = data[y * w + x]! < s / ((x1 - x0) * (y1 - y0)) - offset ? 0 : 255;
    }
  }
  return { data: out, w, h };
}

/**
 * Is the writing running up or down instead of across? Printed lines make stripes: across the stripes the picture
 * changes a lot from one row to the next, along them hardly. Looks at strips, so a slightly slanted page works too.
 */
export function isSideways(g: Gray): boolean {
  const { data, w, h } = g;
  const score = (rows: number, cols: number, at: (r: number, c: number) => number): number => {
    const strips = 8, size = Math.floor(cols / strips);
    let s = 0;
    for (let k = 0; k < strips; k++) {
      let prev = 0;
      for (let r = 1; r < rows; r++) {
        // ink edges along the reading direction: letters have many, ruled lines have none
        let ink = 0;
        for (let c = k * size + 1; c < (k + 1) * size; c++) ink += Math.abs(at(r, c) - at(r, c - 1)) > 24 ? 1 : 0;
        if (r > 1) s += (ink - prev) ** 2;
        prev = ink;
      }
    }
    return s / (rows * size * size);
  };
  return score(w, h, (r, c) => data[c * w + r]!) > score(h, w, (r, c) => data[r * w + c]!);
}

/** The whole cleaning step: from the original picture to the page that gets read. */
export function cleanPage(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, quad: Quad, turn: number, maxEdge = MAX_EDGE): Gray {
  const src = quad.map((p) => { const s = toSource(p, turn); return { x: s.x * w, y: s.y * h }; }) as Quad;
  const size = outputSize(src, maxEdge);
  return stretch(evenLight(straighten(toGray(rgba, w, h), src, size.w, size.h)));
}
