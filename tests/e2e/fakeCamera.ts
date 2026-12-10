import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { code128Widths } from '../../src/lib/code128';

/** Make a Y4M video (what Chrome's fake camera plays) showing a Code 128 barcode for `text`. */
export function makeBarcodeVideo(text: string): string {
  const W = 640, H = 480;
  const y = Buffer.alloc(W * H, 235); // light grey/white background
  const widths = code128Widths(text);
  const total = widths.reduce((a, b) => a + b, 0);
  const module = Math.floor((W - 80) / total);
  let x = Math.floor((W - total * module) / 2);
  widths.forEach((w, i) => {
    if (i % 2 === 0) {
      for (let row = 160; row < 320; row++) for (let k = 0; k < w * module; k++) y[row * W + x + k] = 16;
    }
    x += w * module;
  });
  const uv = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  const header = Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, uv]);
  const dir = join(process.cwd(), 'test-results');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `fake-cam-${text}.y4m`);
  writeFileSync(file, Buffer.concat([header, frame, frame]));
  return file;
}
