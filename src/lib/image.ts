/** Product photos: shrink on the phone before upload, so each one is a few KB (free storage and data stay tiny). */

/** Width and height that fit inside a max × max box, keeping the shape. Never enlarges. */
export function fitWithin(w: number, h: number, max: number): { w: number; h: number } {
  if (w <= 0 || h <= 0) return { w: 0, h: 0 };
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/**
 * A square cut out of a picture: WebP of at most `max` px (JPEG on phones that cannot make WebP). `x`, `y`, `size` are in
 * pixels of the picture; a square that is bigger than the picture gets white edges. Never enlarges.
 */
export async function cropSquare(file: Blob, { x, y, size }: { x: number; y: number; size: number }, max = 480, maxBytes = 60_000): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const side = Math.max(1, Math.round(Math.min(max, size))), k = side / size;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not read the photo');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, side, side);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, -x * k, -y * k, bmp.width * k, bmp.height * k);
  bmp.close();
  const make = (type: string, q: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, q));
  const type = (await make('image/webp', 0.1))?.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  for (const q of [0.85, 0.75, 0.65, 0.55, 0.45, 0.3]) {
    const blob = await make(type, q);
    if (blob && (blob.size <= maxBytes || q === 0.3)) return blob;
  }
  throw new Error('Could not shrink the photo');
}

/** A square-ish JPEG of at most `max` px and `maxBytes` bytes. Lowers quality step by step if needed. */
export async function shrinkImage(file: Blob, max = 400, maxBytes = 60_000): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const { w, h } = fitWithin(bmp.width, bmp.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not read the photo');
  ctx.fillStyle = '#fff'; // transparent PNGs become white, not black
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  for (const q of [0.8, 0.7, 0.6, 0.5, 0.4]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', q));
    if (blob && (blob.size <= maxBytes || q === 0.4)) return blob;
  }
  throw new Error('Could not shrink the photo');
}
