/** "Order these again", "My usual items" and back-in-stock: pure functions over orders and the catalogue (tested). */
import { effectiveQty, type Order } from '../lib/orders';
import { addItem, MAX_QTY, MIN_LOOSE, type CartLine } from './cart';
import type { CatalogueItem } from './catalogue';

export interface ReorderResult { lines: CartLine[]; added: CatalogueItem[]; missing: string[] }

/**
 * Put an old order's items back in the cart at today's prices. What the customer actually got counts
 * (weighed amounts, swaps); items removed by the shop are skipped. Items that are out today, or no longer sold, are listed
 * in `missing` by their English name so the screen can say so.
 */
export function reorderLines(order: Pick<Order, 'items'>, catalogue: readonly CatalogueItem[], cart: readonly CartLine[]): ReorderResult {
  const byId = new Map(catalogue.map((c) => [c.id, c]));
  let lines = [...cart];
  const added: CatalogueItem[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const i of [...order.items].sort((a, b) => a.sort_order - b.sort_order)) {
    const q = effectiveQty(i);
    if (q <= 0 || seen.has(i.product_id)) continue;
    seen.add(i.product_id);
    const item = byId.get(i.product_id);
    if (!item || item.availability === 'out') { missing.push(i.name_en); continue; }
    const qty = item.is_loose ? Math.max(MIN_LOOSE, Math.min(MAX_QTY, q)) : Math.max(1000, Math.round(q / 1000) * 1000);
    lines = addItem(lines, item, qty);
    added.push(item);
  }
  return { lines, added, missing };
}

/** Items bought in at least `minOrders` different orders (not cancelled or refused), most often first. */
export function usualItems(orders: readonly Order[], catalogue: readonly CatalogueItem[], minOrders = 2, limit = 12): CatalogueItem[] {
  const count = new Map<string, { n: number; last: number }>();
  for (const o of orders) {
    if (o.status === 'cancelled' || o.status === 'rejected') continue;
    const at = Date.parse(o.created_at) || 0;
    for (const pid of new Set(o.items.filter((i) => effectiveQty(i) > 0).map((i) => i.product_id))) {
      const c = count.get(pid) ?? { n: 0, last: 0 };
      count.set(pid, { n: c.n + 1, last: Math.max(c.last, at) });
    }
  }
  const byId = new Map(catalogue.map((c) => [c.id, c]));
  return [...count.entries()]
    .filter(([id, c]) => c.n >= minOrders && byId.has(id))
    .sort((a, b) => b[1].n - a[1].n || b[1].last - a[1].last)
    .slice(0, limit)
    .map(([id]) => byId.get(id)!);
}

/** Of the items the customer asked about, the ones that can be ordered again now. */
export function backInStock(askedIds: readonly string[], catalogue: readonly CatalogueItem[]): CatalogueItem[] {
  const asked = new Set(askedIds);
  return catalogue.filter((c) => asked.has(c.id) && c.availability !== 'out');
}
