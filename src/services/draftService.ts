/**
 * Unfinished bill reviews. Saved on the phone at every change, so a customer walking in never costs any work.
 * They go to the cloud with the regular sync, not at every key press.
 */
import { db } from '../db/db';
import type { DraftPurchaseScan } from '../db/types';
import { enqueueQuietly, insert, stamp, tx, update } from '../db/write';

export async function createDraft(state: Record<string, unknown> = {}, supplierId: string | null = null): Promise<DraftPurchaseScan> {
  return tx(['draft_purchase_scans'], () =>
    insert<DraftPurchaseScan>('draft_purchase_scans', { status: 'draft', supplier_id: supplierId, purchase_id: null, state }));
}

/** Autosave. False if the draft is already finished or thrown away: a late autosave must not bring it back. */
export async function saveDraft(id: string, changes: { state?: Record<string, unknown>; supplier_id?: string | null }): Promise<boolean> {
  return tx(['draft_purchase_scans'], async () => {
    const d = await db().draft_purchase_scans.get(id);
    if (!d || d.deleted || d.status !== 'draft') return false;
    await db().draft_purchase_scans.put({ ...d, ...changes, updated_at: stamp() });
    await enqueueQuietly('draft_purchase_scans', id);
    return true;
  });
}

async function close(id: string, status: 'done' | 'discarded', purchaseId: string | null): Promise<void> {
  await tx(['draft_purchase_scans'], async () => {
    const d = await db().draft_purchase_scans.get(id);
    if (!d) throw new Error('Draft not found');
    if (d.status !== 'draft') throw new Error('This draft is already closed');
    await update<DraftPurchaseScan>('draft_purchase_scans', d, { status, purchase_id: purchaseId, state: {} });
  });
}
/** The purchase was saved. Call inside the same tx() as the purchase: a draft can only become a purchase once. */
export const finishDraft = (id: string, purchaseId: string) => close(id, 'done', purchaseId);
export const discardDraft = (id: string) => close(id, 'discarded', null);

export async function getDraft(id: string): Promise<DraftPurchaseScan | null> {
  const d = await db().draft_purchase_scans.get(id);
  return d && !d.deleted && d.status === 'draft' ? d : null;
}

export async function listDrafts(): Promise<DraftPurchaseScan[]> {
  return (await db().draft_purchase_scans.where('status').equals('draft').toArray())
    .filter((d) => !d.deleted)
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
}
