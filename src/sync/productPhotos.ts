/** Photos of items: from this phone to the shop's public photo folder. The item gets the new photo only once it is there. */
import { db } from '../db/db';
import { tx } from '../db/write';
import { updateProduct } from '../services/productService';

const BUCKET = 'product-images';
const base = import.meta.env.VITE_SUPABASE_URL as string | undefined;
export const photoUrl = (path: string) => `${base}/storage/v1/object/public/${BUCKET}/${encodeURI(path)}`;

export interface PhotoStore { upload(path: string, blob: Blob): Promise<void>; remove(path: string): Promise<void> }

const cloudStore = async (): Promise<PhotoStore> => {
  const { supabase } = await import('./supabaseCloud');
  const bucket = supabase().storage.from(BUCKET);
  return {
    upload: async (path, blob) => { const { error } = await bucket.upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: true }); if (error) throw new Error(error.message); },
    remove: async (path) => { await bucket.remove([path]); },
  };
};

let running: Promise<{ sent: number; failed: number }> | null = null;
/** Sends what is waiting. One that fails does not hold up the others; it is tried again with the next sync. */
export function uploadProductPhotos(store?: PhotoStore): Promise<{ sent: number; failed: number }> {
  running ??= send(store).finally(() => { running = null; });
  return running;
}

async function send(store?: PhotoStore): Promise<{ sent: number; failed: number }> {
  const waiting = await db().product_photos.where('uploaded').equals(0).filter((p) => !!p.product_id).toArray();
  let sent = 0, failed = 0;
  if (!waiting.length) return { sent, failed };
  const to = store ?? await cloudStore();
  for (const p of waiting) {
    try {
      const item = await db().products.get(p.product_id!);
      if (!item || item.deleted) { await db().product_photos.delete(p.id); continue; }
      await to.upload(p.path, p.blob);
      const old = await tx(['products', 'product_photos'], async () => {
        // replaced or removed while it was on its way
        if (!(await db().product_photos.get(p.id))) return p.path;
        const before = (await db().products.get(p.product_id!))?.image_path ?? null;
        await db().product_photos.update(p.id, { uploaded: 1 });
        if (before !== p.path) await updateProduct(p.product_id!, { image_path: p.path });
        return before === p.path ? null : before;
      });
      if (old) await to.remove(old).catch(() => undefined);
      sent++;
    } catch { failed++; }
  }
  return { sent, failed };
}

export async function removePhoto(productId: string, store?: PhotoStore): Promise<void> {
  const old = await tx(['products', 'product_photos'], async () => {
    await db().product_photos.where('product_id').equals(productId).delete();
    const path = (await db().products.get(productId))?.image_path ?? null;
    if (path) await updateProduct(productId, { image_path: null });
    return path;
  });
  if (old && navigator.onLine) await (async () => (store ?? await cloudStore()).remove(old))().catch(() => undefined);
}
