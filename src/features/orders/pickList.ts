/** Pick list: what to take off the shelves, in walking order (shelf number, then category, then name). */
import { effectiveQty, type Order, type OrderItem } from '../../lib/orders';
import type { Milli } from '../../lib/money';
import type { Unit } from '../../lib/qty';

export interface ShelfInfo { shelf_no: number | null; category: string; category_order: number }

export interface PickRow {
  product_id: string;
  name_en: string;
  name_hi: string;
  unit: Unit;
  is_loose: boolean;
  qty: Milli;
  orders: string[];        // order numbers
  shelf_no: number | null;
  category: string;
}

function walkKey(s: ShelfInfo | undefined): [number, number, string] {
  return [s?.shelf_no ?? Number.MAX_SAFE_INTEGER, s?.category_order ?? Number.MAX_SAFE_INTEGER, s?.category ?? ''];
}

function compare(a: [number, number, string], b: [number, number, string]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]);
}

/** One order's items, still wanted (not removed), in walking order. */
export function itemsInWalkOrder(items: readonly OrderItem[], shelves: ReadonlyMap<string, ShelfInfo>): OrderItem[] {
  return items.filter((i) => effectiveQty(i) > 0)
    .sort((a, b) => compare(walkKey(shelves.get(a.product_id)), walkKey(shelves.get(b.product_id))) || a.name_en.localeCompare(b.name_en));
}

/** Everything to pick for several orders, the same product added up. */
export function pickList(orders: readonly Order[], shelves: ReadonlyMap<string, ShelfInfo>): PickRow[] {
  const rows = new Map<string, PickRow>();
  for (const o of orders) {
    for (const i of o.items) {
      const q = effectiveQty(i);
      if (q <= 0) continue;
      const s = shelves.get(i.product_id);
      const r = rows.get(i.product_id);
      if (r) {
        r.qty += q;
        if (!r.orders.includes(o.order_no)) r.orders.push(o.order_no);
      } else {
        rows.set(i.product_id, {
          product_id: i.product_id, name_en: i.name_en, name_hi: i.name_hi, unit: i.unit, is_loose: i.is_loose, qty: q,
          orders: [o.order_no], shelf_no: s?.shelf_no ?? null, category: s?.category ?? '',
        });
      }
    }
  }
  return [...rows.values()].sort((a, b) =>
    compare(walkKey(shelves.get(a.product_id)), walkKey(shelves.get(b.product_id))) || a.name_en.localeCompare(b.name_en));
}
