/** Words found on a page: how well it was read, and which words stand on the same line. */
import type { BillWord } from '../db/types';

const HAS_TEXT = /[\p{L}\p{N}]/u;

/**
 * Share (0–1) of the longer words the reader was sure of. On the 12 sample bills: 0.54–0.93 the right way up,
 * 0.04–0.31 upside down.
 */
export function readShare(words: BillWord[]): number {
  const long = words.filter((w) => w.text.length >= 3 && HAS_TEXT.test(w.text));
  return long.length < 5 ? 0 : long.filter((w) => w.conf >= 70).length / long.length;
}
/** Below this the page may be upside down, so it is worth reading once more the other way. */
export const MAYBE_UPSIDE_DOWN = 0.42;
/** Below this many numbers will be wrong: better to take the photo again. */
export const HARD_TO_READ = 0.6;

/** Words that stand next to each other, top to bottom and left to right. */
export function textLines(words: BillWord[]): BillWord[][] {
  const lines: { mid: number; h: number; words: BillWord[] }[] = [];
  for (const w of words.filter((x) => HAS_TEXT.test(x.text)).sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)) {
    const mid = (w.y0 + w.y1) / 2, h = w.y1 - w.y0;
    const line = lines.find((l) => Math.abs(l.mid - mid) < Math.min(l.h, h) * 0.6);
    if (!line) { lines.push({ mid, h, words: [w] }); continue; }
    line.words.push(w);
    const n = line.words.length;
    line.mid += (mid - line.mid) / n;
    line.h += (h - line.h) / n;
  }
  return lines.sort((a, b) => a.mid - b.mid).map((l) => l.words.sort((a, b) => a.x0 - b.x0));
}
