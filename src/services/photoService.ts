/**
 * Photos of items, made small before they get here. The phone keeps a copy, so they show at once and without internet;
 * src/sync/productPhotos.ts uploads them, and only then does the item point to the photo in the cloud.
 */
import { db } from '../db/db';
import type { ProductPhoto } from '../db/types';
import { getShopId, tx } from '../db/write';
import { nowIso } from '../lib/dates';
import { uuid } from '../lib/ids';

/** "-off-" in the file name: from Open Food Facts, whose licence asks that this is said wherever the photo is shown. */
export const isOffPhoto = (path: string | null | undefined): boolean => !!path && path.includes('-off-');

const pathOf = (productId: string, p: Pick<ProductPhoto, 'blob' | 'off'>): string =>
  `${getShopId()}/${productId}-${p.off ? 'off-' : ''}${Date.now().toString(36)}.${p.blob.type === 'image/webp' ? 'webp' : 'jpg'}`;

/** For a new item on a bill that is not saved yet. */
export async function addDraftPhoto(draftId: string, blob: Blob, off: boolean): Promise<string> {
  const id = uuid();
  await db().product_photos.add({ id, draft_id: draftId, product_id: null, path: '', blob, off, uploaded: 0, created_at: nowIso() });
  return id;
}

/** The item exists now: its photo can be uploaded. */
export async function attachPhoto(id: string, productId: string): Promise<void> {
  const p = await db().product_photos.get(id);
  if (p) await db().product_photos.put({ ...p, draft_id: null, product_id: productId, path: pathOf(productId, p) });
}

/** A new photo replaces the one before it. */
export async function savePhoto(productId: string, blob: Blob, off: boolean): Promise<void> {
  await tx(['product_photos'], async () => {
    await db().product_photos.where('product_id').equals(productId).delete();
    await db().product_photos.add({ id: uuid(), draft_id: null, product_id: productId, path: pathOf(productId, { blob, off }), blob, off, uploaded: 0, created_at: nowIso() });
  });
}

export const photoOf = (productId: string): Promise<ProductPhoto | undefined> => db().product_photos.where('product_id').equals(productId).first();
export const removeDraftPhoto = (id: string): Promise<void> => db().product_photos.delete(id);

/** Photos taken for a bill that was thrown away. */
export async function cleanUpPhotos(): Promise<void> {
  for (const id of (await db().product_photos.orderBy('draft_id').uniqueKeys()) as string[]) {
    const d = await db().draft_purchase_scans.get(id);
    if (!d || d.deleted || d.status !== 'draft') await db().product_photos.where('draft_id').equals(id).delete();
  }
}
