import { describe, expect, it } from 'vitest';
import { itemsInWalkOrder, pickList, type ShelfInfo } from '../../src/features/orders/pickList';
import type { Order, OrderItem } from '../../src/lib/orders';

const item = (product_id: string, name: string, qty: number, final: number | null = null): OrderItem => ({
  id: product_id + name + qty, product_id, name_en: name, name_hi: '', unit: 'pcs', is_loose: false, unit_price: 100, mrp: 100,
  requested_qty: qty, final_qty: final, line_total: 0, note: '', if_unavailable: 'skip', substitute_for: null, sort_order: 0,
});
const order = (no: string, items: OrderItem[]) => ({ order_no: no, items } as unknown as Order);

const shelves = new Map<string, ShelfInfo>([
  ['salt', { shelf_no: 3, category: 'Masala', category_order: 2 }],
  ['rice', { shelf_no: 1, category: 'Grains', category_order: 1 }],
  ['soap', { shelf_no: null, category: 'Bath', category_order: 0 }],
]);

describe('pick list', () => {
  it('adds up the same product across orders and walks shelf by shelf, unknown shelves last', () => {
    const rows = pickList([order('P-1', [item('salt', 'Salt', 2000), item('soap', 'Soap', 1000)]), order('P-2', [item('salt', 'Salt', 1000), item('rice', 'Rice', 1000)])], shelves);
    expect(rows.map((r) => [r.product_id, r.qty, r.orders.join(',')])).toEqual([
      ['rice', 1000, 'P-2'], ['salt', 3000, 'P-1,P-2'], ['soap', 1000, 'P-1'],
    ]);
  });
  it('leaves out removed items and uses the weighed amount', () => {
    const items = [item('salt', 'Salt', 2000, 0), item('rice', 'Rice', 1000, 1500)];
    expect(itemsInWalkOrder(items, shelves).map((i) => i.product_id)).toEqual(['rice']);
    expect(pickList([order('P-1', items)], shelves)[0]!.qty).toBe(1500);
  });
});
