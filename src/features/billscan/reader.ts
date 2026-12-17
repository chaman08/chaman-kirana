/**
 * Reads the words on cleaned pages with Tesseract, in a worker, on this phone. Nothing is sent anywhere.
 * The reader (about 4.5 MB) is downloaded once and kept in the browser's cache; the service worker serves it from
 * there, so it also works without internet.
 */
import { relaxedSimd, simd } from 'wasm-feature-detect';
import type { Worker as TesseractWorker } from 'tesseract.js';
import type { BillPage, BillWord } from '../../db/types';
import { turnQuad, type Quad } from '../../lib/billImage';
import { MAYBE_UPSIDE_DOWN, readShare } from '../../lib/billWords';
import { cleanPicture, openPicture } from './picture';
import { coreFile, filesFor, READER_CACHE, READER_DIR, READER_FILES, type Core, type ReaderFileName, type ReaderLang } from './readerFiles';

export class ReadError extends Error {
  constructor(public code: 'readerOffline' | 'slow' | 'reader') { super(code); }
}

/** One page never takes longer than this; after that the owner gets a message instead of a phone that keeps working. */
const PAGE_LIMIT_MS = 180_000;
const START_LIMIT_MS = 60_000;

const LANG_KEY = 'ck.billReaderLang';
export function getReaderLang(): ReaderLang {
  try { return localStorage.getItem(LANG_KEY) === 'eng+hin' ? 'eng+hin' : 'eng'; } catch { return 'eng'; }
}
export function setReaderLang(l: ReaderLang): void {
  try { localStorage.setItem(LANG_KEY, l); } catch { /* private mode */ }
}

async function core(): Promise<Core> {
  return (await relaxedSimd()) ? 'relaxedsimd-lstm' : (await simd()) ? 'simd-lstm' : 'lstm';
}
const url = (f: string) => new URL(READER_DIR + f, location.origin).href;

/** Files this phone still has to download. */
export async function missingFiles(lang: ReaderLang): Promise<ReaderFileName[]> {
  const files = filesFor(await core(), lang);
  if (!('caches' in window)) return files;
  const cache = await caches.open(READER_CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  return files.filter((f) => !have.has(url(f)));
}

export async function downloadReader(lang: ReaderLang, signal: AbortSignal, onProgress: (share: number) => void): Promise<void> {
  const files = await missingFiles(lang);
  if (!files.length || !('caches' in window)) return;
  const cache = await caches.open(READER_CACHE);
  for (const r of await cache.keys()) if (!r.url.startsWith(url(''))) await cache.delete(r); // an older version
  const total = files.reduce((s, f) => s + READER_FILES[f].size, 0);
  let done = 0;
  for (const f of files) {
    let parts: Uint8Array<ArrayBuffer>[] = [];
    let type = '';
    try {
      const res = await fetch(url(f), { signal });
      type = res.headers.get('Content-Type') ?? '';
      if (!res.ok || !res.body || type.includes('text/html')) throw new Error('not the file');
      const body = res.body.getReader();
      for (;;) {
        const { done: end, value } = await body.read();
        if (end) break;
        parts.push(value);
        done += value.length;
        onProgress(Math.min(1, done / total));
      }
    } catch { signal.throwIfAborted(); throw new ReadError('readerOffline'); }
    await cache.put(url(f), new Response(new Blob(parts), { headers: { 'Content-Type': type } }));
    parts = [];
  }
}
export async function removeReader(): Promise<void> { if ('caches' in window) await caches.delete(READER_CACHE); }

/** Waits for a step, but not longer than the limit, and not after Cancel. */
function within<T>(step: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((ok, no) => {
    const stop = () => no(signal.reason);
    const timer = setTimeout(() => no(new ReadError('slow')), ms);
    signal.addEventListener('abort', stop, { once: true });
    step.then(ok, (e: unknown) => { console.error('bill reader', e); no(new ReadError('reader')); })
      .finally(() => { clearTimeout(timer); signal.removeEventListener('abort', stop); });
    if (signal.aborted) stop();
  });
}

export interface PageReading {
  words: BillWord[];
  /** The page was upside down: this is how it looks the right way up. */
  upright?: Pick<BillPage, 'clean' | 'w' | 'h' | 'quad' | 'turn'>;
}

/** One page after the other, with one worker that is closed at the end (also after Cancel or a problem). */
export async function readPages(pages: BillPage[], lang: ReaderLang, signal: AbortSignal,
  onProgress: (index: number, share: number) => void, onPage: (page: BillPage, r: PageReading) => Promise<void>): Promise<void> {
  const { createWorker } = await import('tesseract.js');
  const engine = coreFile(await core());
  signal.throwIfAborted();
  let report: (share: number) => void = () => undefined;
  const starting = createWorker(lang, 1, {
    workerPath: url('worker.min.js'), corePath: url(engine), langPath: url('').replace(/\/$/, ''),
    workerBlobURL: false, // a worker from our own address, so the service worker can serve its files offline
    cacheMethod: 'none', // the files are in READER_CACHE already
    logger: (m) => { if (m.status === 'recognizing text') report(m.progress); },
    errorHandler: () => undefined, // the promise fails too
  });
  let lock: WakeLockSentinel | undefined;
  try {
    lock = await navigator.wakeLock?.request('screen').catch(() => undefined); // a sleeping phone stops reading
    const worker = await within(starting, START_LIMIT_MS, signal);
    // "sparse text": finds the most amounts on the sample bills (84 of 108, against 78 for "one block")
    await within(worker.setParameters({ tessedit_pageseg_mode: '11' as never }), START_LIMIT_MS, signal);
    for (const [i, page] of pages.entries()) {
      onProgress(i, 0);
      report = (s) => onProgress(i, s);
      await onPage(page, await readPage(worker, page, signal));
    }
  } finally {
    void starting.then((w) => w.terminate(), () => undefined);
    void lock?.release().catch(() => undefined);
  }
}

async function readPage(worker: TesseractWorker, page: BillPage, signal: AbortSignal): Promise<PageReading> {
  const words = await wordsOn(worker, page.clean, signal);
  const share = readShare(words);
  if (share >= MAYBE_UPSIDE_DOWN) return { words };
  const bmp = await openPicture(page.original);
  let upright: NonNullable<PageReading['upright']>;
  try {
    const quad = turnQuad(turnQuad(page.quad as Quad)), turn = (page.turn + 2) % 4;
    const c = await cleanPicture(bmp, quad, turn);
    upright = { clean: c.blob, w: c.w, h: c.h, quad, turn };
  } finally { bmp.close(); }
  const other = await wordsOn(worker, upright.clean, signal);
  return readShare(other) > share ? { words: other, upright } : { words };
}

async function wordsOn(worker: TesseractWorker, picture: Blob, signal: AbortSignal): Promise<BillWord[]> {
  const { data } = await within(worker.recognize(picture, {}, { blocks: true, text: false }), PAGE_LIMIT_MS, signal);
  return (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words)
    .filter((w) => w.text.trim())
    .map((w) => ({ text: w.text.trim(), x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, conf: Math.round(w.confidence) }));
}
