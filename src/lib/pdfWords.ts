/** Turns the pieces of text in a PDF into single words with their place on the page, like the ones read from a photo. */
import type { BillWord } from '../db/types';

/** The parts of pdf.js' TextItem we use. transform places the text; width and height are in PDF units. */
export interface PdfTextItem { str: string; transform: number[]; width: number; height: number }

export function wordsFromPdf(items: readonly PdfTextItem[], toPage: (x: number, y: number) => [number, number]): BillWord[] {
  const out: BillWord[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const [a = 1, b = 0, , , e = 0, f = 0] = it.transform;
    const len = Math.hypot(a, b) || 1;
    const [ux, uy] = [a / len, b / len]; // the direction the text runs in
    const size = it.height || len;
    const chars = [...it.str];
    const step = it.width / chars.length; // letters differ in width; this is close enough to tell columns apart
    let start = -1;
    for (let i = 0; i <= chars.length; i++) {
      const blank = i === chars.length || /\s/.test(chars[i]!);
      if (!blank) { if (start < 0) start = i; continue; }
      if (start < 0) continue;
      const pts = [start, i].flatMap((n) => [0, size * 0.8].map((up) => toPage(e + ux * n * step - uy * up, f + uy * n * step + ux * up)));
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      out.push({
        text: chars.slice(start, i).join(''), conf: 100,
        x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys),
      });
      start = -1;
    }
  }
  return out;
}
