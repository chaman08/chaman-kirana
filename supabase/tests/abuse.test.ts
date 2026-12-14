/** 0012: limits that hold against spam orders from throwaway guest accounts, blocking, and slots given back. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { customer, customerShop, firstSlot, freshDb, type OrderJson, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db, { max_orders_per_slot: 200 });
});

type Who = { uid: string; anonymous: boolean; google?: boolean };
/** A customer signed in with Google (0013): the usual open-order limit, not the guest one. */
const googled = async (phone: string, name = 'Ramesh'): Promise<Who> => ({ ...(await customer(db, shop.shopId, phone, name)), google: true });
async function order(c: Who) {
  return db.rpc<PlaceResult>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop',
      lines: [{ product_id: shop.rice, qty: 250 }] },
  });
}
const limits = (p: Record<string, number>) => db.rpc(shop.owner, 'owner_save_order_guard', { p });
const booked = async () => Number((await db.rows<{ b: number }>('service', 'select coalesce(sum(booked), 0) b from pickup_slots'))[0]!.b);

describe('open orders per customer', () => {
  it('2 open orders at most, counted by account and by phone; cancelling one makes room', async () => {
    const c = await googled('9000000001');
    const first = (await order(c)).order!;
    expect((await order(c)).result).toBe('ok');
    await expect(order(c)).rejects.toThrow(/too_many_open/);
    // a fresh guest account typing the same phone is the same customer
    const again = await customer(db, shop.shopId, '9000000001');
    await expect(order(again)).rejects.toThrow(/too_many_open|guest_limit/);

    await db.rpc(c, 'cancel_my_order', { p_order: first.id, p_reason: 'changed my mind' });
    expect((await order(c)).result).toBe('ok');
  });

  it('the owner can change the limit, within 1 to 20; customers cannot', async () => {
    await expect(limits({ max_open_per_customer: 0 })).rejects.toThrow(/bad_request/);
    await expect(limits({ max_open_new_customers: 501 })).rejects.toThrow(/bad_request/);
    const c = await googled('9876543210');
    await expect(db.rpc(c, 'owner_save_order_guard', { p: { max_open_per_customer: 20 } })).rejects.toThrow(/forbidden/);
    await expect(db.rpc(c, 'owner_get_order_guard')).rejects.toThrow(/forbidden/);

    expect(await limits({ max_open_per_customer: 3 })).toMatchObject({ max_open_per_customer: 3, max_open_new_customers: 10, max_open_per_guest: 1, prepay_after_no_shows: 2 });
    for (let i = 0; i < 3; i++) expect((await order(c)).result).toBe('ok');
    await expect(order(c)).rejects.toThrow(/too_many_open/);
  });
});

describe('open orders from new customers, shop-wide', () => {
  it('a flood of new numbers fills its own cap, and regulars can still order', async () => {
    // a regular: has collected an order before
    const regular = await customer(db, shop.shopId, '9111111111', 'Regular');
    const done = (await order(regular)).order!;
    await db.rpc(shop.owner, 'owner_set_status', { p_order: done.id, p_to: 'accepted' });
    await db.rpc(shop.owner, 'owner_set_status', { p_order: done.id, p_to: 'ready' });
    await db.rpc(shop.owner, 'owner_collect_order', { p_order: done.id, p_code: done.pickup_code, p_payments: [{ method: 'cash', amount: done.grand_total }] });

    await limits({ max_open_new_customers: 3 });
    for (let i = 0; i < 3; i++) expect((await order(await customer(db, shop.shopId, `920000000${i}`))).result).toBe('ok');
    await expect(order(await customer(db, shop.shopId, '9200000009'))).rejects.toThrow(/busy_new/);

    expect((await order(regular)).result).toBe('ok');
    // a regular's order does not use up the new-customer places either
    await expect(order(await customer(db, shop.shopId, '9200000008'))).rejects.toThrow(/busy_new/);
  });
});

describe('blocking a customer', () => {
  it('rejects their open orders, frees the slots, and stops the phone and the account', async () => {
    await limits({ max_open_per_guest: 2 });
    const spam = await customer(db, shop.shopId, '9300000001', 'Spammer');
    const a = (await order(spam)).order!;
    const b = (await order(spam)).order!;
    const good = await customer(db, shop.shopId, '9300000002', 'Good');
    const kept = (await order(good)).order!;
    expect(await booked()).toBe(3);

    await expect(db.rpc(good, 'owner_block_customer', { p_order: a.id })).rejects.toThrow(/forbidden/);
    const r = await db.rpc<{ rejected: number; order: OrderJson }>(shop.owner, 'owner_block_customer', { p_order: a.id, p_reason: 'fake orders' });
    expect(r.rejected).toBe(2);
    expect(r.order.status).toBe('rejected');
    expect((await db.rpc<OrderJson>(spam, 'get_order', { p_order: b.id })).status).toBe('rejected');
    expect((await db.rpc<OrderJson>(good, 'get_order', { p_order: kept.id })).status).toBe('placed');
    expect(await booked()).toBe(1);
    const [held] = await db.rows<{ n: number }>('service', `select count(*)::int n from stock_reservations where status = 'active'`);
    expect(held!.n).toBe(1);

    // same phone on a new guest account, or the same account with a new phone: still blocked
    await expect(order(await customer(db, shop.shopId, '9300000001'))).rejects.toThrow(/blocked/);
    await db.rpc(spam, 'save_profile', { p_shop: shop.shopId, p_name: 'Spammer', p_phone: '9300000003' });
    await expect(order(spam)).rejects.toThrow(/blocked/);
    expect((await order(good)).result).toBe('ok');

    const g = await db.rpc<{ blocked: { id: string; phone: string; name: string; reason: string }[] }>(shop.owner, 'owner_get_order_guard');
    expect(g.blocked).toEqual([expect.objectContaining({ phone: '9300000001', name: 'Spammer', reason: 'fake orders' })]);

    await expect(db.rpc(spam, 'owner_unblock_customer', { p_block: g.blocked[0]!.id })).rejects.toThrow(/forbidden/);
    expect(await db.rpc(shop.owner, 'owner_unblock_customer', { p_block: g.blocked[0]!.id })).toEqual([]);
    expect((await order(spam)).result).toBe('ok');
  });

  it('the block list is not readable from outside', async () => {
    await expect(db.rows(null, 'select * from private.customer_blocks')).rejects.toThrow(/permission denied/);
    const c = await customer(db, shop.shopId);
    await expect(db.rows(c, 'select * from private.customer_blocks')).rejects.toThrow(/permission denied/);
  });
});

describe('pickup slots', () => {
  it('a rejected or cancelled order gives its place back', async () => {
    await db.rpc(shop.owner, 'owner_save_settings', { p: { max_orders_per_slot: 1 } });
    const a = await customer(db, shop.shopId, '9400000001');
    const b = await customer(db, shop.shopId, '9400000002');
    const first = (await order(a)).order!;
    await expect(order(b)).rejects.toThrow(/slot_full/);
    await db.rpc(shop.owner, 'owner_set_status', { p_order: first.id, p_to: 'rejected', p_reason: 'Too busy' });
    const second = (await order(b)).order!;
    await db.rpc(b, 'cancel_my_order', { p_order: second.id, p_reason: '' });
    expect((await order(a)).result).toBe('ok');
  });
});
