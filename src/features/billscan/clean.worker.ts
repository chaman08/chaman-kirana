/** Cleans one page off the main thread, so the screen never freezes. */
import { cleanPage, type Quad } from '../../lib/billImage';

export interface CleanJob { rgba: ArrayBuffer; w: number; h: number; quad: Quad; turn: number }
export type CleanAnswer = { data: ArrayBuffer; w: number; h: number } | { error: string };

self.onmessage = (e: MessageEvent<CleanJob>) => {
  const { rgba, w, h, quad, turn } = e.data;
  try {
    const g = cleanPage(new Uint8ClampedArray(rgba), w, h, quad, turn);
    const data = g.data.buffer as ArrayBuffer;
    self.postMessage({ data, w: g.w, h: g.h } satisfies CleanAnswer, { transfer: [data] });
  } catch (err) {
    self.postMessage({ error: String(err) } satisfies CleanAnswer);
  }
};
