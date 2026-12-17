/**
 * Bills sent as PDF. If the PDF has real text, the words and their places are taken straight from it (no reading errors).
 * Otherwise every page becomes a picture, cleaned like a photo. pdf.js is downloaded the first time a PDF is opened.
 * Nothing leaves the phone.
 */
import workerSrc from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { BillWord } from '../../db/types';
import { FULL, MAX_EDGE } from '../../lib/billImage';
import type { NewPage } from '../../services/billPageService';
import { wordsFromPdf, type PdfTextItem } from '../../lib/pdfWords';
import { cleanPicture, freeCanvas, guessTurn, openPicture, toJpeg } from './picture';

export class PdfError extends Error {
  constructor(public code: 'password' | 'broken' | 'offline') { super(code); }
}

/** Fewer words than this: a scan, perhaps with a stamp or page number added by the scanner app. */
const ENOUGH_WORDS = 12;

/** Scans are drawn larger than the cleaned page: shrinking them twice loses small digits. */
const SCAN_EDGE = 3600;

export interface PdfProgress { page: number; pages: number }

/** Reads page by page and hands each one over before starting the next, so memory stays low. */
export async function readPdf(file: Blob, opts: {
  maxPages: number; signal: AbortSignal; onProgress: (p: PdfProgress) => void; onPage: (p: NewPage) => Promise<void>;
}): Promise<{ pages: number; read: number }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs').catch(() => { throw new PdfError('offline'); });
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: '/pdfjs/', verbosity: 0 });
  try {
    let doc;
    try { doc = await task.promise; } catch (e) { throw new PdfError((e as Error).name === 'PasswordException' ? 'password' : 'broken'); }
    const read = Math.min(doc.numPages, opts.maxPages);
    for (let n = 1; n <= read; n++) {
      if (opts.signal.aborted) return { pages: doc.numPages, read: n - 1 };
      opts.onProgress({ page: n, pages: read });
      const page = await doc.getPage(n);
      const size = page.getViewport({ scale: 1 });
      const at = (edge: number) => page.getViewport({ scale: edge / Math.max(size.width, size.height) });
      let view = at(MAX_EDGE);
      const text = await page.getTextContent();
      const words: BillWord[] = wordsFromPdf(text.items.filter((i): i is typeof i & PdfTextItem => 'str' in i), (x, y) => view.convertToViewportPoint(x, y) as [number, number]);

      const scanned = words.length < ENOUGH_WORDS;
      if (scanned) view = at(SCAN_EDGE);

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(view.width);
      canvas.height = Math.round(view.height);
      await page.render({ canvas, viewport: view }).promise;
      const original = await toJpeg(canvas, scanned ? 0.92 : 0.85);
      const { width: w, height: h } = canvas;
      freeCanvas(canvas);
      page.cleanup();
      if (opts.signal.aborted) return { pages: doc.numPages, read: n - 1 };

      if (!scanned) {
        await opts.onPage({ kind: 'pdf_text', original, clean: original, w, h, quad: FULL, turn: 0, words });
      } else {
        const bmp = await openPicture(original);
        try {
          const turn = guessTurn(bmp);
          const c = await cleanPicture(bmp, FULL, turn);
          if (opts.signal.aborted) return { pages: doc.numPages, read: n - 1 };
          await opts.onPage({ kind: 'pdf_scan', original, clean: c.blob, w: c.w, h: c.h, quad: FULL, turn, words: null });
        } finally { bmp.close(); }
      }
    }
    return { pages: doc.numPages, read };
  } finally {
    await task.destroy();
  }
}
