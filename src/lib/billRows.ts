/**
 * Printed rows from loose words. A photographed page is never quite straight: on one sample bill the writing drops
 * more across the page than the distance between two rows. So the slope is measured first, separately for every part
 * of the page (paper bends), and the words are lifted back onto straight lines.
 */
import type { BillWord } from '../db/types';

export interface RowWord extends BillWord {
  /** Middle of the word after straightening. */
  fy: number;
  /** Left and right after straightening, so columns stand upright. */
  fx0: number;
  fx1: number;
}
export interface Row { y: number; h: number; words: RowWord[]; text: string }

const HAS_TEXT = /[\p{L}\p{N}]/u;
const mid = (w: BillWord) => (w.y0 + w.y1) / 2;
export const median = (a: number[]): number => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]! : 0);

/** Table lines stick to words: "[130.00|2149.71" → "130.00" and "2149.71". */
function cut(w: BillWord): BillWord[] {
  if (!/[|[\]{}]/.test(w.text) || w.text.length < 2) return [w];
  const step = (w.x1 - w.x0) / w.text.length;
  return [...w.text.matchAll(/[^|[\]{}]+/g)].map((m) => ({ ...w, text: m[0], x0: w.x0 + step * m.index, x1: w.x0 + step * (m.index + m[0].length) }));
}

type Slope = (x: number, y: number) => number;

/** Least squares for slope = a + b·x + c·y (x and y from −1 to 1), leaving out samples that do not fit. */
function fit(samples: { x: number; y: number; s: number; w: number }[]): [number, number, number] {
  let use = samples, r: [number, number, number] = [median(samples.map((p) => p.s)), 0, 0];
  for (let round = 0; round < 4 && use.length >= 8; round++) {
    const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (const p of use) {
      const v = [1, p.x, p.y];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) m[i]![j]! += p.w * v[i]! * v[j]!;
        m[i]![3]! += p.w * v[i]! * p.s;
      }
    }
    // a little pull towards "no bend", so a few words cannot bend the page
    const total = use.reduce((s, p) => s + p.w, 0);
    m[1]![1]! += total * 0.02; m[2]![2]! += total * 0.02;
    for (let i = 0; i < 3; i++) {
      const d = m[i]![i]! || 1e-9;
      for (let j = i; j < 4; j++) m[i]![j]! /= d;
      for (let k = 0; k < 3; k++) {
        if (k === i) continue;
        const f = m[k]![i]!;
        for (let j = i; j < 4; j++) m[k]![j]! -= f * m[i]![j]!;
      }
    }
    r = [m[0]![3]!, m[1]![3]!, m[2]![3]!];
    const off = (p: { x: number; y: number; s: number }) => Math.abs(p.s - r[0] - r[1] * p.x - r[2] * p.y);
    const limit = Math.max(0.004, 2.5 * median(use.map(off)));
    use = samples.filter((p) => off(p) <= limit);
  }
  return r;
}

function slopeOf(words: BillWord[], w: number, h: number, size: number): Slope {
  const good = words.filter((x) => x.conf >= 50 && HAS_TEXT.test(x.text) && x.y1 - x.y0 > size * 0.6 && x.y1 - x.y0 < size * 1.8);
  let now: Slope = () => 0;
  // first from close neighbours, then from words further apart, which measure the slope much better
  for (const reach of [3, 8, 20]) {
    const samples: { x: number; y: number; s: number; w: number }[] = [];
    for (const a of good) {
      let best: BillWord | null = null;
      for (const b of good) {
        const gap = b.x0 - a.x1;
        if (gap < -2 || gap > size * reach) continue;
        const dx = (b.x0 + b.x1 - a.x0 - a.x1) / 2;
        if (Math.abs(mid(b) - mid(a) - now((a.x1 + b.x0) / 2, mid(a)) * dx) > size * 0.45) continue;
        if (!best || b.x0 < best.x0) best = b;
      }
      if (!best) continue;
      const dx = (best.x0 + best.x1 - a.x0 - a.x1) / 2;
      if (dx < size) continue;
      samples.push({ x: (a.x1 + best.x0) / w - 1, y: (mid(a) + mid(best)) / h - 1, s: (mid(best) - mid(a)) / dx, w: Math.min(dx, size * 12) });
    }
    if (samples.length < 4) break;
    const [k, kx, ky] = fit(samples);
    now = (x, y) => Math.max(-0.2, Math.min(0.2, k + kx * ((2 * x) / w - 1) + ky * ((2 * y) / h - 1)));
  }
  return now;
}

export interface Layout { rows: Row[]; size: number; w: number; h: number }

export function layoutOf(input: BillWord[], w: number, h: number): Layout {
  const words = input.flatMap(cut).filter((x) => HAS_TEXT.test(x.text) || /^[%*]$/.test(x.text));
  const size = median(words.filter((x) => x.conf >= 60 && x.text.length > 1).map((x) => x.y1 - x.y0)) || 20;
  const slope = slopeOf(words, w, h, size);
  const centre = w / 2;
  const flat: RowWord[] = words.map((x) => {
    // walk along the slope to the middle of the page
    let px = (x.x0 + x.x1) / 2, py = mid(x);
    const step = (centre - px) / 24;
    for (let i = 0; i < 24; i++) { py += slope(px, py) * step; px += step; }
    const lean = slope(centre, py) * (mid(x) - h / 2); // turned pages lean sideways by the same angle
    return { ...x, fy: py, fx0: x.x0 + lean, fx1: x.x1 + lean };
  });

  // from left to right, every word joins the row whose last words are at its height
  const rows: { last: number[]; h: number; words: RowWord[] }[] = [];
  for (const x of flat.sort((a, b) => a.x0 - b.x0)) {
    const tall = x.y1 - x.y0;
    let best: (typeof rows)[number] | null = null, off = Infinity;
    for (const r of rows) {
      const d = Math.abs(r.last.reduce((s, y) => s + y, 0) / r.last.length - x.fy);
      if (d < Math.max(size * 0.45, Math.min(tall, r.h, size * 2) * 0.55) && d < off && r.h < tall * 2.4 && tall < r.h * 2.4) { best = r; off = d; }
    }
    if (best) {
      best.words.push(x);
      best.last = [...best.last.slice(-2), x.fy];
      best.h += (tall - best.h) / best.words.length;
    } else rows.push({ last: [x.fy], h: tall, words: [x] });
  }
  const done = rows.map((r) => ({ y: median(r.words.map((x) => x.fy)), h: r.h, words: r.words })).sort((a, b) => a.y - b.y);
  // one printed row that came out as two halves: nearly the same height, and the words do not cover each other
  for (let i = 0; i + 1 < done.length; i++) {
    const a = done[i]!, b = done[i + 1]!;
    if (b.y - a.y > size * 0.5 || a.words.some((p) => b.words.some((q) => p.x0 < q.x1 - 2 && q.x0 < p.x1 - 2))) continue;
    a.words = [...a.words, ...b.words].sort((p, q) => p.x0 - q.x0);
    a.y = median(a.words.map((x) => x.fy));
    done.splice(i-- + 1, 1);
  }
  return { size, w, h, rows: done.map((r) => ({ ...r, text: r.words.map((x) => x.text).join(' ') })) };
}
