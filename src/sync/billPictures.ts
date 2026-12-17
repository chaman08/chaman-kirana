/** Pictures of saved bills: from this phone to the shop's own private storage folder, and back when they are looked at. */
import { db } from '../db/db';
import type { PurchaseImage } from '../db/types';

const BUCKET = 'purchase-bills';
/** The phone's own copy is removed this long after it is safely in the cloud. */
const KEEP_DAYS = 90;

export interface PictureStore {
  upload(path: string, blob: Blob): Promise<void>;
  download(path: string): Promise<Blob>;
}

const cloudStore = async (): Promise<PictureStore> => {
  const { supabase } = await import('./supabaseCloud');
  const bucket = supabase().storage.from(BUCKET);
  return {
    upload: async (path, blob) => { const { error } = await bucket.upload(path, blob, { contentType: 'image/jpeg', upsert: true }); if (error) throw new Error(error.message); },
    download: async (path) => { const { data, error } = await bucket.download(path); if (error) throw new Error(error.message); return data; },
  };
};

/** Sends what is waiting. One that fails does not hold up the others; it is tried again with the next sync. */
export async function uploadBillPictures(store?: PictureStore): Promise<{ sent: number; failed: number }> {
  const waiting = await db().purchase_images.where('uploaded').equals(0).toArray();
  let sent = 0, failed = 0;
  if (waiting.length) {
    const to = store ?? await cloudStore();
    for (const p of waiting) {
      try { await to.upload(p.path, p.blob); await db().purchase_images.update(p.id, { uploaded: 1 }); sent++; } catch { failed++; }
    }
  }
  const old = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  await db().purchase_images.where('uploaded').equals(1).filter((p: PurchaseImage) => p.created_at < old).delete();
  return { sent, failed };
}

/** The pictures of one purchase. `blob` null: not on this phone and not reachable now. */
export async function billPictures(purchaseId: string, online: boolean, store?: PictureStore): Promise<{ page_no: number; blob: Blob | null }[]> {
  const docs = (await db().purchase_documents.where('purchase_id').equals(purchaseId).toArray()).filter((d) => !d.deleted).sort((a, b) => a.page_no - b.page_no);
  const out: { page_no: number; blob: Blob | null }[] = [];
  for (const d of docs) {
    let blob = (await db().purchase_images.get(d.id))?.blob ?? null;
    if (!blob && online) blob = await (store ?? await cloudStore()).download(d.storage_path).catch(() => null);
    out.push({ page_no: d.page_no, blob });
  }
  return out;
}
