/**
 * Purchases typed by hand: saved as an unfinished bill while typing (a customer may walk in), with the pictures of the bill
 * next to them if there are any. Also what makes typing quick: the last purchase again, and what this supplier usually brings.
 */
import { db } from '../db/db';
import type { DraftPurchaseScan, Product, Purchase } from '../db/types';
import { tx } from '../db/write';
import type { Milli, Paise } from '../lib/money';
import { keepPictures, type KeptPicture } from './billPageService';
import { createDraft, finishDraft, getDraft, saveDraft } from './draftService';
import { createPurchase, voidedPurchases, type PurchaseInput } from './purchaseService';

/** What is on the screen, as typed. */
export interface Typed {
  invoice: string;
  date: string;
  lines: { product_id: string; qty: string; cost: string; sell: string }[];
  /** null: the whole amount. */
  paid: string | null;
  fromCash: boolean;
}

export const typedOf = (d: DraftPurchaseScan | null | undefined): Typed | null => (d?.state.typed as Typed | undefined) ?? null;

/** Autosave. Starts an unfinished bill if there is none yet. Null if it was finished or thrown away meanwhile. */
export async function saveTyped(draftId: string | null, typed: Typed, supplierId: string | null): Promise<string | null> {
  return tx(['draft_purchase_scans'], async () => {
    if (!draftId) return (await createDraft({ pages: 0, typed }, supplierId)).id;
    const d = await getDraft(draftId);
    return d && (await saveDraft(draftId, { state: { ...d.state, typed }, supplier_id: supplierId })) ? draftId : null;
  });
}

/** Saves the purchase with its pictures and closes the unfinished bill, all in one go. */
export async function finishTyped(draftId: string | null, input: PurchaseInput, pictures: KeptPicture[]): Promise<Purchase> {
  return tx(['draft_purchase_scans', 'purchases', 'purchase_items', 'purchase_documents', 'products', 'stock_movements', 'suppliers', 'bill_pages', 'purchase_images'], async () => {
    if (draftId && !(await getDraft(draftId))) throw new Error('gone');
    const purchase = await createPurchase(input);
    await keepPictures(purchase.id, pictures);
    if (draftId) {
      await finishDraft(draftId, purchase.id);
      await db().bill_pages.where('draft_id').equals(draftId).delete();
    }
    return purchase;
  });
}

export interface UsualItem { product: Product; qty: Milli; cost: Paise; times: number }

/** Items of one purchase, to enter it again. Free goods were an offer of that day, so they are left out. */
export async function itemsAgain(purchaseId: string): Promise<{ product_id: string; qty: Milli; cost: Paise }[]> {
  const out = new Map<string, { product_id: string; qty: Milli; cost: Paise }>();
  for (const i of (await db().purchase_items.where('purchase_id').equals(purchaseId).sortBy('created_at'))) {
    if (!i.is_free) out.set(i.product_id, { product_id: i.product_id, qty: (out.get(i.product_id)?.qty ?? 0) + i.qty, cost: i.cost_price });
  }
  return [...out.values()];
}

/** What this supplier has brought so far: most often first, with the last quantity and cost. Plus their last purchase. */
export async function usualFrom(supplierId: string, limit = 30): Promise<{ last: Purchase | null; items: UsualItem[] }> {
  const gone = await voidedPurchases();
  const purchases = (await db().purchases.where('supplier_id').equals(supplierId).sortBy('created_at')).filter((p) => !p.deleted && !gone.has(p.id)).reverse();
  const seen = new Map<string, { qty: Milli; cost: Paise; times: number }>();
  for (const p of purchases.slice(0, 50)) { // newest first, so the first time an item is seen is the last time it was bought
    for (const i of await itemsAgain(p.id)) {
      const s = seen.get(i.product_id);
      if (s) s.times++; else seen.set(i.product_id, { qty: i.qty, cost: i.cost, times: 1 });
    }
  }
  const products = await db().products.bulkGet([...seen.keys()]);
  const items = products.flatMap((p) => (p && !p.deleted ? [{ product: p, ...seen.get(p.id)! }] : [])).sort((a, b) => b.times - a.times);
  return { last: purchases[0] ?? null, items: items.slice(0, limit) };
}
