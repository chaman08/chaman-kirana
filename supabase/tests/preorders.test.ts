/** 0018: pre-orders. Ordering without stock, which day, the cutoff, cancelling, and the purchase list. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, istDate } from '../../src/lib/dates';
import { istDayKey } from '../../src/lib/orders';
import { productRow, customer, customerShop, freshDb, push, type Actor, type OrderJson, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
let milk: string; let tomato: string;
const today = istDate();
const OPEN = { preorder_cutoff: '23:59' }; // still before the cutoff, whenever the test runs
const CLOSED = { preorder_cutoff: '00:00' }; // always after it

type Order = Omit<OrderJson, 'items'> & { preorder_until: string | null; slot_start: string; items: { id: string; pre_order: boolean; unit_price: number }[] };
type Slot = { start: string; end: string; remaining: number };
interface List { day: string; closed: boolean; cutoff_at: string; orders: number; waiting: number; items: { product_id: string; qty: number; waiting_qty: number; orders: number; stock: number }[] }

const product = (o: Record<string, unknown>) => productRow(shop.shopId, { name_hi: '', search_keys: [], ...o });
beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db, { ...OPEN, slot_days_ahead: 0, delivery_enabled: true, delivery_days_ahead: 0, delivery_fee: 2000 });
  const m = product({ name_en: 'Milk 500ml', unit: 'packet', is_loose: false, selling_price: 3000, purchase_price: 2800, pre_order_only: true, is_perishable: true });
  const v = product({ name_en: 'Tomato', unit: 'kg', is_loose: true, selling_price: 4000, purchase_price: 3000, pre_order_only: true, is_perishable: true });
  await push(db, shop.owner, [['products', m], ['products', v]]);
  milk = m.id as string; tomato = v.id as string;
});

const settings = (p: Record<string, unknown>) => db.rpc(shop.owner, 'owner_save_settings', { p });
const preSlots = (delivery = false) => db.rpc<Slot[]>(null, 'get_preorder_slots', { p_shop: shop.shopId, p_delivery: delivery });
const line = (product_id: string, qty = 1000) => ({ product_id, qty });
async function place(c: Actor, lines: { product_id: string; qty: number }[], extra: Record<string, unknown> = {}) {
  return db.rpc<Omit<PlaceResult, 'order'> & { order?: Order }>(c, 'place_order', { p_shop: shop.shopId, p_request: {
    client_request_id: randomUUID(), kind: 'pickup', slot_start: (await preSlots())[0]?.start, payment_choice: 'at_shop', lines, ...extra } });
}
const set = (id: string, to: string, reason = '') => db.rpc<Order>(shop.owner, 'owner_set_status', { p_order: id, p_to: to, p_reason: reason });
const lists = () => db.rpc<List[]>(shop.owner, 'owner_purchase_lists', {});
const dayOf = (iso: string) => istDayKey(iso);

describe('pre-order items', () => {
  it('are marked in the catalogue, can be ordered without stock, and never show the cost', async () => {
    const cat = await db.rpc<Record<string, unknown>[]>(null, 'get_catalogue', { p_shop: shop.shopId });
    expect(cat.find((p) => p.id === milk)).toMatchObject({ pre_order: true, availability: 'in' });
    expect(cat.find((p) => p.id === shop.salt)).toMatchObject({ pre_order: false });
    expect(JSON.stringify(cat)).not.toMatch(/purchase_price|stock_qty/);
    const c = await customer(db, shop.shopId);
    const o = (await place(c, [line(milk, 5000), line(shop.salt)])).order!;
    expect(dayOf(o.slot_start)).toBe(addDays(today, 1));
    expect(o.items.map((i) => i.pre_order)).toEqual([true, false]);
    expect(o.items[0]!.unit_price).toBe(3000);
    // an ordinary item is still limited by stock, also in a pre-order
    expect(await place(c, [line(milk), line(shop.salt, 50_000)])).toMatchObject({ result: 'changed' });
  });

  it('offers times from the next day, reaching past the usual days ahead; today is refused', async () => {
    const s = await preSlots();
    expect(s.length).toBeGreaterThan(0);
    expect(new Set(s.map((x) => dayOf(x.start)))).toEqual(new Set([addDays(today, 1)]));
    const c = await customer(db, shop.shopId);
    await expect(place(c, [line(milk)], { slot_start: new Date(Date.now() + 5 * 60_000).toISOString() })).rejects.toThrow(/preorder_day|bad_slot/);
    await expect(place(c, [line(milk)], { slot_start: null })).rejects.toThrow(/preorder_day/);
    // a cart without pre-order items does not get the extra days
    await expect(place(c, [line(shop.salt)])).rejects.toThrow(/bad_slot/);
  });

  it('after the cutoff the order comes one day later', async () => {
    const early = (await preSlots())[0]!.start;
    await settings(CLOSED);
    expect(dayOf((await preSlots())[0]!.start)).toBe(addDays(today, 2));
    const c = await customer(db, shop.shopId);
    await expect(place(c, [line(milk)], { slot_start: early })).rejects.toThrow(/preorder_day/);
    expect(dayOf((await place(c, [line(milk)])).order!.slot_start)).toBe(addDays(today, 2));
  });

  it('skips a day on which the shop is closed', async () => {
    const dow = new Date(`${addDays(today, 1)}T00:00:00Z`).getUTCDay();
    const hours = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), d === dow ? [] : [['00:00', '24:00']]]));
    await settings({ opening_hours: hours });
    expect(dayOf((await preSlots())[0]!.start)).toBe(addDays(today, 2));
  });

  it('works for home delivery', async () => {
    const c = await customer(db, shop.shopId);
    await db.rpc(c, 'save_address', { p_shop: shop.shopId, p_house: 'B-1', p_block: '' });
    const s = await preSlots(true);
    expect(dayOf(s[0]!.start)).toBe(addDays(today, 1));
    const o = (await place(c, [line(milk)], { fulfilment: 'delivery', delivery_fee: 2000, slot_start: s[0]!.start })).order!;
    expect(o).toMatchObject({ fulfilment: 'delivery', grand_total: 5000 });
  });

  it('can be cancelled only until the cutoff that applied when it was ordered', async () => {
    const c = await customer(db, shop.shopId);
    const a = (await place(c, [line(milk)])).order!;
    expect(dayOf(a.preorder_until!)).toBe(today);
    // moving the cutoff later does not change an order already placed
    await settings(CLOSED);
    expect((await db.rpc<Order>(c, 'cancel_my_order', { p_order: a.id })).status).toBe('cancelled');
    await settings(OPEN);
    const b = (await place(c, [line(milk)])).order!;
    await db.pg.exec(`update public.orders set preorder_until = now() - interval '1 minute' where id = '${b.id}'`);
    await expect(db.rpc(c, 'cancel_my_order', { p_order: b.id })).rejects.toThrow(/preorder_locked/);
    expect((await set(b.id, 'rejected', 'Market closed')).status).toBe('rejected'); // the shop still can
  });
});

describe('purchase list', () => {
  it('adds up every pre-order item for the day, and leaves out the rest', async () => {
    const a = await customer(db, shop.shopId, '9876543210', 'Asha');
    const b = await customer(db, shop.shopId, '9876543211', 'Bala');
    const d = await customer(db, shop.shopId, '9876543212', 'Devi');
    const one = (await place(a, [line(milk, 2000), line(tomato, 500), line(shop.salt)])).order!;
    await set(one.id, 'accepted');
    await place(b, [line(milk, 3000)]);
    const gone = (await place(d, [line(milk, 9000)])).order!;
    await db.rpc(d, 'cancel_my_order', { p_order: gone.id });
    const all = await lists();
    expect(all.map((l) => l.day)).toEqual([today, addDays(today, 1), addDays(today, 2)]);
    const l = all[1]!;
    expect(l).toMatchObject({ orders: 2, waiting: 1, closed: false });
    expect(l.items).toHaveLength(2);
    expect(l.items.find((i) => i.product_id === milk)).toMatchObject({ qty: 5000, waiting_qty: 3000, orders: 2, stock: 0 });
    expect(l.items.find((i) => i.product_id === tomato)).toMatchObject({ qty: 500, waiting_qty: 0, orders: 1 });
    expect(all[0]!.items).toEqual([]);
  });

  it('follows the amount the owner changed', async () => {
    const c = await customer(db, shop.shopId);
    const o = (await place(c, [line(milk, 4000)])).order!;
    await db.rpc(shop.owner, 'owner_edit_order', { p_order: o.id, p_edits: [{ item_id: o.items[0]!.id, qty: 2000 }] });
    expect((await lists())[1]!.items[0]).toMatchObject({ qty: 2000 });
  });

  it('is only for the shop', async () => {
    const c = await customer(db, shop.shopId);
    await place(c, [line(milk)]);
    expect(await db.rpc(c, 'owner_purchase_lists', {}).catch(() => [])).toEqual([]);
    await expect(db.rpc(null, 'owner_purchase_lists', {})).rejects.toThrow();
  });
});
