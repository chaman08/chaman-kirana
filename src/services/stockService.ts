import { db } from '../db/db';
import type { StockMovement, StockReason } from '../db/types';
import { currentUserId, insert, tx } from '../db/write';
import { assertInt, type Milli } from '../lib/money';
import { uuid } from '../lib/ids';

export interface MovementInput {
  /** Only where two phones may write the same movement (see idFrom). */
  id?: string;
  product_id: string;
  qty_change: Milli;
  reason: StockReason;
  ref_type?: StockMovement['ref_type'];
  ref_id?: string | null;
  note?: string;
}

/**
 * Record a stock change and update the product's cached stock.
 * MUST be called inside a tx() that includes 'products' and 'stock_movements'.
 * The cached stock is phone-local (not synced as product data); the cloud adds up movements instead.
 */
export async function recordMovement(m: MovementInput): Promise<StockMovement> {
  assertInt(m.qty_change, 'quantity');
  if (m.qty_change === 0) throw new Error('Stock change cannot be zero');
  const product = await db().products.get(m.product_id);
  if (!product) throw new Error('Product not found');
  const mv = await insert<StockMovement>('stock_movements', {
    ...(m.id && { id: m.id }),
    product_id: m.product_id,
    qty_change: m.qty_change,
    reason: m.reason,
    ref_type: m.ref_type ?? null,
    ref_id: m.ref_id ?? null,
    note: m.note ?? '',
    created_by: currentUserId(),
  });
  await db().products.update(m.product_id, { stock_qty: product.stock_qty + m.qty_change });
  return mv;
}

export type AdjustReason = Extract<StockReason, 'damage' | 'expiry' | 'theft' | 'count_correction' | 'return'>;

/** Manual adjustment from the Stock screen. For a count correction, pass the counted quantity in `countedQty`. */
export async function adjustStock(productId: string, reason: AdjustReason, qtyChange: Milli, note = ''): Promise<StockMovement> {
  return tx(['products', 'stock_movements'], () =>
    recordMovement({ product_id: productId, qty_change: qtyChange, reason, ref_type: 'adjustment', note }));
}

export async function setCountedStock(productId: string, counted: Milli, note = ''): Promise<StockMovement | null> {
  return tx(['products', 'stock_movements'], async () => {
    const p = await db().products.get(productId);
    if (!p) throw new Error('Product not found');
    const diff = counted - p.stock_qty;
    if (diff === 0) return null;
    return recordMovement({ product_id: productId, qty_change: diff, reason: 'count_correction', ref_type: 'adjustment', note });
  });
}

/** Re-add every movement for a product (used after sync and in tests to prove the cache is right). */
export async function recomputeStock(productId: string): Promise<Milli> {
  const mvs = await db().stock_movements.where('product_id').equals(productId).toArray();
  const total = mvs.filter((m) => !m.deleted).reduce((s, m) => s + m.qty_change, 0);
  await db().products.update(productId, { stock_qty: total });
  return total;
}

export async function movementsFor(productId: string): Promise<StockMovement[]> {
  const rows = await db().stock_movements.where('product_id').equals(productId).toArray();
  return rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

/**
 * Break a bulk pack (e.g. 1 sack of 25 kg rice) into loose stock.
 * `packs` is in milli-units of the parent (1 sack = 1000).
 */
export async function breakPack(looseProductId: string, packs: Milli): Promise<void> {
  await tx(['products', 'stock_movements'], async () => {
    const loose = await db().products.get(looseProductId);
    if (!loose?.parent_product_id || !loose.parent_conversion_qty) throw new Error('This item is not linked to a bulk pack');
    const looseQty = Math.round((packs * loose.parent_conversion_qty) / 1000);
    const refId = uuid();
    await recordMovement({ product_id: loose.parent_product_id, qty_change: -packs, reason: 'pack_break_out', ref_type: 'pack_break', ref_id: refId });
    await recordMovement({ product_id: loose.id, qty_change: looseQty, reason: 'pack_break_in', ref_type: 'pack_break', ref_id: refId });
  });
}
