/** 0013: Google-signed-in customers are trusted more, guests less, and customers who miss pickups pay first. */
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
type Order = OrderJson & { payment_choice: string; paid_online_at: string | null; slot_start: string; no_shows?: number };
type Rules = { google: boolean; regular: boolean; open_limit: number; no_shows: number; prepay: boolean; prepay_available: boolean };

const guest = (phone: string) => customer(db, shop.shopId, phone);
const googled = async (phone: string): Promise<Who> => ({ ...(await customer(db, shop.shopId, phone)), google: true });
async function order(c: Who) {
  return db.rpc<PlaceResult & { order?: Order }>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop',
      lines: [{ product_id: shop.rice, qty: 250 }] },
  });
}
const rules = (c: Who) => db.rpc<Rules>(c, 'my_order_rules', { p_shop: shop.shopId });
const limits = (p: Record<string, number>) => db.rpc(shop.owner, 'owner_save_order_guard', { p });
/** The time limit runs out and the scheduler closes what is due. */
async function timePasses(orderId: string) {
  await db.pg.query('update public.orders set expires_at = now() - interval \'1 minute\' where id = $1', [orderId]);
  await db.pg.query('select private.expire_due()');
}
/** Order, shop gets it ready, customer never comes. */
async function noShow(c: Who) {
  const o = (await order(c)).order!;
  await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });
  await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'ready' });
  await timePasses(o.id);
  return o;
}
async function collect(o: Order) {
  await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });
  await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'ready' });
  await db.rpc(shop.owner, 'owner_collect_order', { p_order: o.id, p_code: o.pickup_code, p_payments: [{ method: 'cash', amount: o.grand_total }] });
}

describe('guests and Google', () => {
  it('a guest gets 1 open order, a Google customer the usual 2; Google is remembered on the account', async () => {
    const g = await guest('9500000001');
    expect(await rules(g)).toMatchObject({ google: false, regular: false, open_limit: 1, prepay: false });
    expect((await order(g)).result).toBe('ok');
    await expect(order(g)).rejects.toThrow(/guest_limit/);

    const v = await googled('9500000002');
    expect(await rules(v)).toMatchObject({ google: true, regular: true, open_limit: 2 });
    expect((await order(v)).result).toBe('ok');
    expect((await order(v)).result).toBe('ok');
    await expect(order(v)).rejects.toThrow(/too_many_open/);
    const [acct] = await db.rows<{ google_at: string | null }>('service', `select google_at from customer_accounts where phone = '9500000002'`);
    expect(acct!.google_at).toBeTruthy();

    // the owner can allow guests more
    await limits({ max_open_per_guest: 2 });
    expect((await order(g)).result).toBe('ok');
  });

  it('an email sign-in is not Google: it is treated as a guest', async () => {
    const e = { ...(await customer(db, shop.shopId, '9500000003')), anonymous: false };
    expect(await rules(e)).toMatchObject({ google: false, open_limit: 1 });
    expect((await order(e)).result).toBe('ok');
    await expect(order(e)).rejects.toThrow(/guest_limit/);
  });

  it('Google customers never use up the new-customer places, and a guest typing their phone is still a guest', async () => {
    await limits({ max_open_new_customers: 1 });
    expect((await order(await guest('9500000010'))).result).toBe('ok');
    await expect(order(await guest('9500000011'))).rejects.toThrow(/busy_new/);
    const v = await googled('9500000012');
    expect((await order(v)).result).toBe('ok');
    // same number, but a new guest account without Google: not trusted
    await expect(order(await guest('9500000012'))).rejects.toThrow(/guest_limit|busy_new/);
  });
});

describe('missed pickups: pay first', () => {
  it('without a payment company, a customer with 2 missed pickups is asked to order at the shop', async () => {
    const c = await googled('9600000001');
    await noShow(c);
    expect(await rules(c)).toMatchObject({ no_shows: 1, prepay: false });
    await noShow(c);
    expect(await rules(c)).toMatchObject({ no_shows: 2, prepay: true, prepay_available: false });
    await expect(order(c)).rejects.toThrow(/prepay_unavailable/);
    // switched off by the owner: back to normal
    await limits({ prepay_after_no_shows: 0 });
    expect((await order(c)).result).toBe('ok');
  });

  it('with a payment company: the order waits unseen until paid, then reaches the shop already paid', async () => {
    await db.rpc(shop.owner, 'owner_save_settings', { p: { payment_gateway: 'razorpay' } });
    const c = await googled('9600000002');
    await noShow(c);
    await noShow(c);
    expect(await rules(c)).toMatchObject({ prepay: true, prepay_available: true });

    const o = (await order(c)).order!;
    expect(o).toMatchObject({ status: 'awaiting_prepayment', payment_choice: 'upi_now' });
    const active = await db.rpc<Order[]>(shop.owner, 'owner_list_orders', { p_group: 'active' });
    expect(active.map((x) => x.id)).not.toContain(o.id);
    expect((await db.rpc<Order>(shop.owner, 'get_order', { p_order: o.id })).no_shows).toBe(2);
    // a customer's own word ("I paid by UPI") is not paying first
    await expect(db.rpc(c, 'claim_paid', { p_order: o.id, p_upi_ref: '123456' })).rejects.toThrow(/bad_state/);

    const s = await db.rpc<{ payment_id: string; amount: number; gateway_order_id: string | null }>(c, 'payment_start', { p_order: o.id });
    expect(s.amount).toBe(o.grand_total);
    await db.rpc('service', 'payment_attach', { p_payment: s.payment_id, p_gateway_order: 'order_pf1' });
    expect((await db.rpc<Order>(c, 'get_order', { p_order: o.id })).status).toBe('awaiting_prepayment');
    expect(await db.rpc('service', 'payment_confirm', { p_gateway: 'razorpay', p_gateway_order: 'order_pf1', p_gateway_payment: 'pay_pf1', p_amount: o.grand_total, p_method: 'upi' }))
      .toMatchObject({ result: 'paid', order_id: o.id });

    const paid = await db.rpc<Order>(shop.owner, 'get_order', { p_order: o.id });
    expect(paid.status).toBe('placed');
    expect(paid.paid_online_at).toBeTruthy();
    expect((await db.rpc<Order[]>(shop.owner, 'owner_list_orders', { p_group: 'active' })).map((x) => x.id)).toContain(o.id);
    const pushes = await db.pg.query<{ kind: string }>(`select kind from private.push_outbox where to_owner and payload->>'order_id' = $1`, [o.id]);
    expect(pushes.rows.map((p) => p.kind)).toEqual(['new_order']);

    // paid first, then collected: the slate is clean again
    await collect(paid);
    expect(await rules(c)).toMatchObject({ no_shows: 0, prepay: false });
    expect((await order(c)).order!.status).toBe('placed');
  });

  it('an unpaid pay-first order lets go of its slot and items after 20 minutes, or when cancelled; that is not a no-show', async () => {
    await db.rpc(shop.owner, 'owner_save_settings', { p: { payment_gateway: 'cashfree' } });
    const c = await googled('9600000003');
    await noShow(c);
    await noShow(c);
    // the two missed orders still hold their places in the first slot: leave exactly one free
    await db.rpc(shop.owner, 'owner_save_settings', { p: { max_orders_per_slot: 3 } });
    const o = (await order(c)).order!;
    expect(o.status).toBe('awaiting_prepayment');
    const minutes = (Date.parse((await db.rows<{ e: string }>('service', 'select expires_at e from orders where id = $1', [o.id]))[0]!.e) - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(18);
    expect(minutes).toBeLessThanOrEqual(20);
    await expect(order(await googled('9600000004'))).rejects.toThrow(/slot_full/);

    await timePasses(o.id);
    expect((await db.rpc<Order>(c, 'get_order', { p_order: o.id })).status).toBe('expired');
    expect((await db.rows<{ n: number }>('service', `select count(*)::int n from stock_reservations where order_id = $1 and status = 'active'`, [o.id]))[0]!.n).toBe(0);
    expect(await rules(c)).toMatchObject({ no_shows: 2 });
    const next = (await order(c)).order!;   // the slot is free again
    expect(next.status).toBe('awaiting_prepayment');
    expect((await db.rpc<Order>(c, 'cancel_my_order', { p_order: next.id, p_reason: '' })).status).toBe('cancelled');
    expect((await order(await googled('9600000004'))).result).toBe('ok');
  });

  it('payment arriving after the order lapsed is flagged for refund, not turned into an order', async () => {
    await db.rpc(shop.owner, 'owner_save_settings', { p: { payment_gateway: 'razorpay' } });
    const c = await googled('9600000005');
    await noShow(c);
    await noShow(c);
    const o = (await order(c)).order!;
    const s = await db.rpc<{ payment_id: string }>(c, 'payment_start', { p_order: o.id });
    await db.rpc('service', 'payment_attach', { p_payment: s.payment_id, p_gateway_order: 'order_late' });
    await timePasses(o.id);
    expect(await db.rpc('service', 'payment_confirm', { p_gateway: 'razorpay', p_gateway_order: 'order_late', p_gateway_payment: 'pay_late', p_amount: o.grand_total, p_method: 'upi' }))
      .toMatchObject({ result: 'refund_needed' });
    expect((await db.rpc<Order>(c, 'get_order', { p_order: o.id })).status).toBe('expired');
  });

  it('the owner can change both numbers, within their ranges', async () => {
    await expect(limits({ max_open_per_guest: 0 })).rejects.toThrow(/bad_request/);
    await expect(limits({ prepay_after_no_shows: 11 })).rejects.toThrow(/bad_request/);
    expect(await limits({ max_open_per_guest: 3, prepay_after_no_shows: 0 })).toMatchObject({ max_open_per_guest: 3, prepay_after_no_shows: 0 });
    await expect(db.rpc(await guest('9600000009'), 'owner_save_order_guard', { p: { max_open_per_guest: 20 } })).rejects.toThrow(/forbidden/);
  });
});
