/** Opening and cleaning pictures in the browser. The arithmetic is in lib/billImage.ts. */
import { FULL, isSideways, toGray, type Quad } from '../../lib/billImage';
import { fitWithin } from '../../lib/image';
import type { CleanAnswer, CleanJob } from './clean.worker';

/** Never open more pixels than this at once: a 3 GB phone closes the tab instead of slowing down. */
const MAX_PIXELS = () => (((navigator as { deviceMemory?: number }).deviceMemory ?? 4) < 4 ? 7_000_000 : 12_000_000);
const CLEAN_TIMEOUT_MS = 60_000;

export class PictureError extends Error {
  constructor(public code: 'unreadable' | 'memory') { super(code); }
}

export async function openPicture(blob: Blob): Promise<ImageBitmap> {
  try { return await createImageBitmap(blob); } catch { throw new PictureError('unreadable'); }
}

function canvasOf(w: number, h: number, willReadFrequently = false): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently });
  if (!ctx) throw new PictureError('memory');
  return [c, ctx];
}
/** Give the memory back now instead of whenever the browser gets to it. */
export function freeCanvas(c: HTMLCanvasElement): void { c.width = 0; c.height = 0; }

export function toJpeg(c: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new PictureError('memory'))), 'image/jpeg', quality));
}

function drawWhite(ctx: CanvasRenderingContext2D, bmp: ImageBitmap, w: number, h: number): void {
  ctx.fillStyle = '#fff'; // see-through PNGs are white paper, not black
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
}

/** A small turned copy for the crop screen. */
export function drawPreview(canvas: HTMLCanvasElement, bmp: ImageBitmap, turn: number, max = 1200): void {
  const s = fitWithin(bmp.width, bmp.height, max);
  const odd = turn % 2 === 1;
  canvas.width = odd ? s.h : s.w;
  canvas.height = odd ? s.w : s.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PictureError('memory');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turn * Math.PI) / 2);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, -s.w / 2, -s.h / 2, s.w, s.h);
}

/**
 * How far to turn the page so the writing runs across. Up and down look alike here, so a sideways page gets
 * a quarter turn clockwise (right for all the sample bills); "Turn" fixes the others.
 */
export function guessTurn(bmp: ImageBitmap): number {
  const s = fitWithin(bmp.width, bmp.height, 800);
  const [c, ctx] = canvasOf(s.w, s.h, true);
  drawWhite(ctx, bmp, s.w, s.h);
  const g = toGray(ctx.getImageData(0, 0, s.w, s.h).data, s.w, s.h);
  freeCanvas(c);
  return isSideways(g) ? 1 : 0;
}

export async function cleanPicture(bmp: ImageBitmap, quad: Quad = FULL, turn = 0): Promise<{ blob: Blob; w: number; h: number }> {
  const k = Math.min(1, Math.sqrt(MAX_PIXELS() / (bmp.width * bmp.height)));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const [src, sctx] = canvasOf(w, h, true);
  let rgba: ArrayBuffer;
  try {
    drawWhite(sctx, bmp, w, h);
    rgba = sctx.getImageData(0, 0, w, h).data.buffer as ArrayBuffer;
  } catch { throw new PictureError('memory'); } finally { freeCanvas(src); }

  const worker = new Worker(new URL('./clean.worker.ts', import.meta.url), { type: 'module' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let a: CleanAnswer;
  try {
    a = await new Promise<CleanAnswer>((ok, no) => {
      timer = setTimeout(() => no(new PictureError('memory')), CLEAN_TIMEOUT_MS);
      worker.onmessage = (e: MessageEvent<CleanAnswer>) => ok(e.data);
      worker.onerror = () => no(new PictureError('memory'));
      worker.postMessage({ rgba, w, h, quad, turn } satisfies CleanJob, [rgba]);
    });
  } finally { clearTimeout(timer); worker.terminate(); }
  if ('error' in a) throw new PictureError('memory');

  const [out, octx] = canvasOf(a.w, a.h);
  const gray = new Uint8Array(a.data);
  // written in bands: a whole page at once would need four times its size in one piece
  for (let y = 0; y < a.h; y += 256) {
    const rows = Math.min(256, a.h - y);
    const img = octx.createImageData(a.w, rows);
    for (let i = 0, j = 0, p = y * a.w; i < a.w * rows; i++, j += 4) {
      img.data[j] = img.data[j + 1] = img.data[j + 2] = gray[p + i]!;
      img.data[j + 3] = 255;
    }
    octx.putImageData(img, 0, y);
  }
  const blob = await toJpeg(out, 0.9);
  freeCanvas(out);
  return { blob, w: a.w, h: a.h };
}
