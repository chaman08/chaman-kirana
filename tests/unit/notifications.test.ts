import { describe, expect, it } from 'vitest';
import { buildMessage } from '../../supabase/functions/send-push/messages';
import { backInStock, reorderLines, usualItems } from '../../src/customer/reorder';
import { isIos, urlBase64ToUint8Array } from '../../src/lib/push';
import type { CatalogueItem } from '../../src/customer/catalogue';
import type { Order, OrderItem } from '../../src/lib/orders';

describe('push message words', () => {
  const p = { order_id: 'o1', order_no: 'CK-0042', order_kind: 'pickup' as const, total: 13250, name: 'Ramesh', slot_start: '2026-12-13T12:30:00Z' };

  it('tells the customer, in their language, and opens the right page', () => {
    const ready = buildMessage('order_status', { ...p, status: 'ready' }, 'en', 'Chaman Kirana');
    expect(ready.title).toBe('Ready for pickup · Chaman Kirana');
    expect(ready.body).toContain('CK-0042');
    expect(ready.url).toBe('/shop/orders/o1');
    expect(ready.tag).toBe('order-o1');
    expect(buildMessage('order_status', { ...p, status: 'ready' }, 'hi', 'Chaman Kirana').title).toContain('लेने के लिए तैयार');
    expect(buildMessage('order_status', { ...p, status: 'rejected', message: 'Shop closed today' }, 'en', 'S').body).toContain('Shop closed today');
    expect(buildMessage('confirm_total', p, 'en', 'S').body).toContain('₹132.50');
    expect(buildMessage('order_status', { ...p, order_kind: 'self_checkout', status: 'verified' }, 'en', 'S').url).toBe('/shop/scan/order/o1');
  });

  it('tells the owner about new orders and payments, with the pickup time in India time', () => {
    const m = buildMessage('new_order', p, 'en', 'S');
    expect(m.title).toBe('New order CK-0042');
    expect(m.body).toBe('Ramesh · ₹132.50 · pickup 6:00 pm');
    expect(m.url).toBe('/admin/orders/o1');
    expect(buildMessage('scan_paid', { ...p, order_kind: 'self_checkout' }, 'en', 'S').url).toBe('/admin/orders/scan');
    expect(buildMessage('pickup_paid', { ...p, total: 5000 }, 'en', 'S').body).toContain('₹50 ');
    expect(buildMessage('order_cancelled', { ...p, name: '' }, 'en', 'S').body).toMatch(/^A customer cancelled/);
  });

  it('home delivery has its own words', () => {
    const d = { ...p, fulfilment: 'delivery' as const };
    expect(buildMessage('order_status', { ...d, status: 'out_for_delivery' }, 'en', 'S').body).toBe('Order CK-0042 is on the way to you. Total ₹132.50.');
    expect(buildMessage('order_status', { ...d, status: 'collected' }, 'hi', 'S').title).toContain('पहुँच गया');
    expect(buildMessage('order_status', { ...d, status: 'accepted' }, 'en', 'S').title).toBe('Order accepted · S');
    expect(buildMessage('new_order', d, 'en', 'S').body).toBe('Ramesh · ₹132.50 · home delivery from 6:00 pm');
  });

  it('complaints: the owner sees who and what; the customer sees the reply', () => {
    expect(buildMessage('new_complaint', { complaint_id: 'c1', name: 'Asha', message: 'Packet torn' }, 'en', 'S'))
      .toEqual({ title: 'New complaint', body: 'Asha: Packet torn', url: '/admin/orders/complaints', tag: 'complaint-c1' });
    expect(buildMessage('complaint_reply', { complaint_id: 'c1', message: '' }, 'en', 'Chaman').body).toBe('Your complaint has been resolved.');
    expect(buildMessage('complaint_reply', { complaint_id: 'c1', message: 'Sorry!' }, 'hi', 'Chaman')).toMatchObject({ title: 'Chaman का जवाब', body: 'Sorry!', url: '/shop/help' });
  });

  it('online payments: paid (owner, no claim wording) and refund needed', () => {
    const paid = buildMessage('paid_online', p, 'en', 'S');
    expect(paid).toMatchObject({ title: 'Order CK-0042: paid online', url: '/admin/orders/o1' });
    expect(paid.body).toContain('Ramesh paid ₹132.50 online');
    expect(paid.body).not.toMatch(/says/);
    expect(buildMessage('paid_online', p, 'hi', 'S').title).toContain('ऑनलाइन भुगतान');
    const refund = buildMessage('refund_needed', p, 'en', 'S');
    expect(refund).toMatchObject({ title: 'Order CK-0042: refund needed', url: '/admin/orders/payments', tag: 'refund-o1' });
    expect(refund.body).toContain("payment company's dashboard");
  });

  it('back in stock uses the Hindi name when there is one', () => {
    const m = buildMessage('back_in_stock', { product_id: 'p9', name_en: 'Sugar', name_hi: 'चीनी' }, 'hi', 'S');
    expect(m.body).toContain('चीनी');
    expect(m.url).toBe('/shop/p/p9');
    expect(buildMessage('back_in_stock', { product_id: 'p9', name_en: 'Sugar', name_hi: null }, 'hi', 'S').body).toContain('Sugar');
  });
});

let n = 0;
const cat = (extra: Partial<CatalogueItem> = {}): CatalogueItem => ({
  id: `p${n++}`, name_en: 'Item', name_hi: '', search_keys: [], barcodes: [], category_id: null, unit: 'pcs', is_loose: false,
  selling_price: 1000, mrp: 1000, availability: 'in', image_path: null, offer_label: '', has_offer: false, shelf_no: null, ...extra,
});
const line = (product_id: string, requested_qty: number, extra: Partial<OrderItem> = {}): OrderItem => ({
  id: `i${n++}`, product_id, name_en: product_id, name_hi: '', unit: 'pcs', is_loose: false, unit_price: 1000, mrp: 1000,
  requested_qty, final_qty: null, line_total: 0, note: '', if_unavailable: 'skip', substitute_for: null, sort_order: n, ...extra,
});
const order = (items: OrderItem[], extra: Partial<Order> = {}) => ({ items, status: 'collected', created_at: '2026-12-01T10:00:00Z', ...extra }) as Order;

describe('order again, usual items, back in stock', () => {
  const salt = cat({ name_en: 'Salt', selling_price: 2800 });
  const rice = cat({ name_en: 'Rice', unit: 'kg', is_loose: true, selling_price: 6000 });
  const sugar = cat({ name_en: 'Sugar', availability: 'out' });
  const catalogue = [salt, rice, sugar];

  it('puts what the customer got back in the cart at today\'s price, and says what is missing', () => {
    const o = order([
      line(salt.id, 2000),
      line(rice.id, 1000, { final_qty: 1250, is_loose: true }),
      line(sugar.id, 1000, { name_en: 'Sugar' }),
      line('gone', 1000, { name_en: 'Old biscuit' }),
      line(salt.id, 1000, { final_qty: 0 }), // removed by the shop
    ]);
    const r = reorderLines(o, catalogue, []);
    expect(r.lines.map((l) => [l.product_id, l.qty, l.price])).toEqual([[salt.id, 2000, 2800], [rice.id, 1250, 6000]]);
    expect(r.missing).toEqual(['Sugar', 'Old biscuit']);
    // adds to what is already in the cart
    expect(reorderLines(o, catalogue, r.lines).lines[0]!.qty).toBe(4000);
  });

  it('usual items: bought in 2 or more orders, most often first; refused orders do not count', () => {
    const a = order([line(salt.id, 1000), line(rice.id, 500)]);
    const b = order([line(salt.id, 1000), line(rice.id, 500)], { created_at: '2026-12-05T10:00:00Z' });
    const c = order([line(salt.id, 1000)]);
    const refused = order([line(sugar.id, 1000)], { status: 'rejected' });
    expect(usualItems([a, b, c, refused, refused], catalogue).map((i) => i.name_en)).toEqual(['Salt', 'Rice']);
    expect(usualItems([a], catalogue)).toEqual([]);
  });

  it('back in stock: asked-for items that can be ordered now', () => {
    expect(backInStock([salt.id, sugar.id, 'unknown'], catalogue)).toEqual([salt]);
  });
});

describe('push helpers', () => {
  it('turns the VAPID key into bytes', () => {
    expect([...urlBase64ToUint8Array('AQID_-8')]).toEqual([1, 2, 3, 255, 239]);
  });
  it('spots iPhones', () => {
    expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)')).toBe(true);
    expect(isIos('Mozilla/5.0 (Linux; Android 13; Pixel 7)')).toBe(false);
  });
});
