/**
 * Phase 8: online payment gateways. Only the server (service role, after checking the gateway's signature) can mark a
 * payment as paid; customers can only start payments for their own orders. Real queries, real Postgres.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { customer, customerShop, firstSlot, freshDb, type OrderJson, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db, { payment_gateway: 'razorpay', pay_now_enabled: true });
});

type Start = { payment_id: string; gateway: string; amount: number; order_no: string; name: string; phone: string; shop_name: string; gateway_order_id: string | null };
type Order = OrderJson & { paid_online_at: string | null; online_payment: { status: string; payment_ref: string; amount: number; problem?: string } | null };

async function scanCart(c: { uid: string; anonymous: boolean }) {
  const token = (await db.rpc<{ poster_token: string }>(shop.owner, 'owner_get_settings')).poster_token;
  const r = await db.rpc<PlaceResult>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'self_checkout', token, lines: [{ product_id: shop.rice, qty: 500 }] },
  });
  return r.order!;
}
async function readyPickup(c: { uid: string; anonymous: boolean }, pay: 'upi_now' | 'at_shop' = 'upi_now') {
  const r = await db.rpc<PlaceResult>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: pay,
      lines: [{ product_id: shop.salt, qty: 2000 }] },
  });
  await db.rpc(shop.owner, 'owner_set_status', { p_order: r.order!.id, p_to: 'accepted' });
  return db.rpc<Order>(shop.owner, 'owner_set_status', { p_order: r.order!.id, p_to: 'ready' });
}
/** What the Edge Function does after the customer taps "Pay": start as the customer, then attach the gateway's order id. */
async function start(c: { uid: string; anonymous: boolean }, orderId: string, gid = 'order_' + randomUUID().slice(0, 8)) {
  const s = await db.rpc<Start>(c, 'payment_start', { p_order: orderId });
  if (!s.gateway_order_id) await db.rpc('service', 'payment_attach', { p_payment: s.payment_id, p_gateway_order: gid });
  return { ...s, gateway_order_id: s.gateway_order_id ?? gid };
}
const confirm = (gid: string, amount: number, ref = 'pay_' + randomUUID().slice(0, 8)) =>
  db.rpc<{ result: string; order_id?: string }>('service', 'payment_confirm',
    { p_gateway: 'razorpay', p_gateway_order: gid, p_gateway_payment: ref, p_amount: amount, p_method: 'upi' });

describe('scan & pay paid online', () => {
  it('the gateway confirmation makes the bill at once; repeats change nothing', async () => {
    const c = await customer(db, shop.shopId);
    const cart = await scanCart(c);
    const s = await start(c, cart.id);
    expect(s).toMatchObject({ gateway: 'razorpay', amount: cart.grand_total, order_no: cart.order_no, name: 'Ramesh', phone: '9876543210', shop_name: 'Chaman Kirana Stores' });

    // tapping Pay again reuses the same attempt (no second order at the gateway)
    const again = await db.rpc<Start>(c, 'payment_start', { p_order: cart.id });
    expect(again.payment_id).toBe(s.payment_id);
    expect(again.gateway_order_id).toBe(s.gateway_order_id);

    expect(await confirm(s.gateway_order_id, cart.grand_total, 'pay_ABC123')).toMatchObject({ result: 'paid', order_id: cart.id });
    const o = await db.rpc<Order>(c, 'get_order', { p_order: cart.id });
    expect(o.status).toBe('verified');
    expect(o.bill_no).toMatch(/^CK-\d{6}-W001$/);
    expect(o.paid_online_at).not.toBeNull();
    expect(o.online_payment).toMatchObject({ status: 'paid', payment_ref: 'pay_ABC123', amount: cart.grand_total });
    expect(o.online_payment).not.toHaveProperty('problem'); // owner-only detail

    const bill = await db.rows<{ source: string; status: string; grand_total: string }>('service', 'select source, status, grand_total from public.bills where order_id = $1', [cart.id]);
    expect(bill).toEqual([{ source: 'self_checkout', status: 'verified', grand_total: cart.grand_total }]);
    const pays = await db.rows<{ method: string; upi_ref: string }>('service', 'select p.method, p.upi_ref from public.payments p join public.bills b on b.id = p.bill_id where b.order_id = $1', [cart.id]);
    expect(pays).toEqual([{ method: 'upi', upi_ref: 'pay_ABC123' }]);
    const customerPush = (await db.pg.query<{ kind: string }>(`select kind from private.push_outbox where account_id is not null and payload->>'order_id' = $1`, [cart.id])).rows;
    expect(customerPush.map((r) => r.kind)).toContain('order_status');

    // the webhook and the "check" both arrive: still one bill
    expect(await confirm(s.gateway_order_id, cart.grand_total, 'pay_ABC123')).toMatchObject({ result: 'already', status: 'paid' });
    expect(await db.rows('service', 'select 1 from public.bills where order_id = $1', [cart.id])).toHaveLength(1);
    await expect(db.rpc(c, 'payment_start', { p_order: cart.id })).rejects.toThrow(/bad_state|already_paid/);
  });

  it('a payment for the wrong amount is not billed and asks the owner to refund', async () => {
    const c = await customer(db, shop.shopId);
    const cart = await scanCart(c);
    const s = await start(c, cart.id);
    expect(await confirm(s.gateway_order_id, cart.grand_total - 100)).toMatchObject({ result: 'refund_needed' });
    const o = await db.rpc<Order>(shop.owner, 'get_order', { p_order: cart.id });
    expect(o.status).toBe('awaiting_payment');
    expect(o.online_payment).toMatchObject({ status: 'refund_needed' });
    expect(o.online_payment!.problem).toMatch(/Paid \d+ paise but the bill is \d+ paise/);
    const owner = (await db.pg.query<{ kind: string }>(`select kind from private.push_outbox where to_owner and kind = 'refund_needed'`)).rows;
    expect(owner).toHaveLength(1);
  });

  it('money for a cancelled cart is not billed; the owner records the refund', async () => {
    const c = await customer(db, shop.shopId);
    const cart = await scanCart(c);
    const s = await start(c, cart.id);
    await db.rpc(c, 'cancel_my_order', { p_order: cart.id, p_reason: '' });
    expect(await confirm(s.gateway_order_id, cart.grand_total)).toMatchObject({ result: 'refund_needed' });
    expect(await db.rows('service', 'select 1 from public.bills where order_id = $1', [cart.id])).toHaveLength(0);

    const list = await db.rpc<{ needs_refund: number; items: { id: string; status: string; problem: string; name: string }[] }>(shop.owner, 'owner_online_payments', {});
    expect(list.needs_refund).toBe(1);
    expect(list.items[0]).toMatchObject({ status: 'refund_needed', name: 'Ramesh', problem: 'Payment arrived when the order was cancelled' });
    expect(await db.rpc(shop.owner, 'owner_mark_refunded', { p_payment: list.items[0]!.id, p_note: 'Refunded in Razorpay' }))
      .toMatchObject({ status: 'refunded', note: 'Refunded in Razorpay' });
    await expect(db.rpc(shop.owner, 'owner_mark_refunded', { p_payment: list.items[0]!.id })).rejects.toThrow(/not_found/);
    expect((await db.rpc<{ needs_refund: number }>(shop.owner, 'owner_online_payments', {})).needs_refund).toBe(0);
  });

  it('an expired cart that is then paid is still billed (the owner verify rule)', async () => {
    const c = await customer(db, shop.shopId);
    const cart = await scanCart(c);
    const s = await start(c, cart.id);
    await db.pg.query(`update public.orders set expires_at = now() - interval '1 minute' where id = $1`, [cart.id]);
    await db.pg.query('select private.expire_due()');
    expect((await db.rpc<Order>(c, 'get_order', { p_order: cart.id })).status).toBe('expired');
    expect(await confirm(s.gateway_order_id, cart.grand_total)).toMatchObject({ result: 'paid' });
    expect((await db.rpc<Order>(c, 'get_order', { p_order: cart.id })).status).toBe('verified');
  });
});

describe('pickup paid online', () => {
  it('marks the order paid, tells the owner, and the counter bill records the online payment', async () => {
    const c = await customer(db, shop.shopId);
    const o = await readyPickup(c);
    const s = await start(c, o.id);
    expect(await confirm(s.gateway_order_id, o.grand_total, 'pay_PICK1')).toMatchObject({ result: 'paid' });
    const paid = await db.rpc<Order>(shop.owner, 'get_order', { p_order: o.id });
    expect(paid.status).toBe('ready');
    expect(paid.paid_online_at).not.toBeNull();
    expect(paid.online_payment).toMatchObject({ status: 'paid', payment_ref: 'pay_PICK1' });
    expect(Date.parse((paid as unknown as { expires_at: string }).expires_at)).toBeGreaterThan(Date.now() + 2 * 86400_000);
    const ownerPush = (await db.pg.query<{ kind: string }>(`select kind from private.push_outbox where to_owner and payload->>'order_id' = $1`, [o.id])).rows;
    expect(ownerPush.map((r) => r.kind)).toContain('paid_online');

    // owner taps "cash" by mistake: the bill still says it was paid online (UPI, with the gateway's reference)
    const code = (await db.rpc<Order>(c, 'get_order', { p_order: o.id })).pickup_code;
    await db.rpc(shop.owner, 'owner_collect_order', { p_order: o.id, p_code: code, p_payments: [{ method: 'cash', amount: o.grand_total }] });
    const pays = await db.rows<{ method: string; upi_ref: string; amount: string }>('service',
      'select p.method, p.upi_ref, p.amount from public.payments p join public.bills b on b.id = p.bill_id where b.order_id = $1', [o.id]);
    expect(pays).toEqual([{ method: 'upi', upi_ref: 'pay_PICK1', amount: o.grand_total }]);
  });

  it('only a ready "pay now" order can be paid; the total of a paid order cannot change', async () => {
    // two open orders at once: signed in with Google (a guest may have only one, 0013)
    const c = { ...(await customer(db, shop.shopId)), google: true };
    const atShop = await readyPickup(c, 'at_shop');
    await expect(db.rpc(c, 'payment_start', { p_order: atShop.id })).rejects.toThrow(/bad_state/);
    const o = await readyPickup(c);
    const s = await start(c, o.id);
    await confirm(s.gateway_order_id, o.grand_total);
    await expect(db.pg.query('update public.orders set grand_total = grand_total + 100 where id = $1', [o.id])).rejects.toThrow(/paid_online/);
  });

  it('rejecting a paid order asks the owner to refund it', async () => {
    const c = await customer(db, shop.shopId);
    const o = await readyPickup(c);
    const s = await start(c, o.id);
    await confirm(s.gateway_order_id, o.grand_total);
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'rejected', p_reason: 'Item damaged' });
    const after = await db.rpc<Order>(shop.owner, 'get_order', { p_order: o.id });
    expect(after.online_payment).toMatchObject({ status: 'refund_needed', problem: 'Order rejected after it was paid online' });
  });
});

describe('who may do what', () => {
  it('nobody but the server can confirm, attach or fail a payment', async () => {
    const c = await customer(db, shop.shopId);
    const cart = await scanCart(c);
    const s = await start(c, cart.id);
    for (const who of [c, shop.owner, null]) {
      await expect(db.rpc(who, 'payment_confirm', { p_gateway: 'razorpay', p_gateway_order: s.gateway_order_id, p_gateway_payment: 'pay_x', p_amount: cart.grand_total }))
        .rejects.toThrow(/permission denied/);
      await expect(db.rpc(who, 'payment_attach', { p_payment: s.payment_id, p_gateway_order: 'order_evil' })).rejects.toThrow(/permission denied/);
      await expect(db.rpc(who, 'payment_failed', { p_gateway: 'razorpay', p_gateway_order: s.gateway_order_id })).rejects.toThrow(/permission denied/);
    }
    // and nobody can read or write the table directly
    for (const who of [c, shop.owner]) {
      expect(await db.rows(who, 'select * from public.gateway_payments')).toEqual([]);
      await expect(db.rows(who, `update public.gateway_payments set status = 'paid' returning id`)).resolves.toEqual([]);
    }
    expect(await db.rows(null, 'select * from public.gateway_payments')).toEqual([]);
  });

  it('customers can start and look up only their own payments; the owner list is owner only', async () => {
    const c = await customer(db, shop.shopId);
    const other = await customer(db, shop.shopId, '9811111111', 'Mohan');
    const cart = await scanCart(c);
    await expect(db.rpc(other, 'payment_start', { p_order: cart.id })).rejects.toThrow(/not_found/);
    const s = await start(c, cart.id);
    expect(await db.rpc(c, 'payment_lookup', { p_payment: s.payment_id })).toMatchObject({ status: 'created', gateway_order_id: s.gateway_order_id });
    expect(await db.rpc(shop.owner, 'payment_lookup', { p_payment: s.payment_id })).toMatchObject({ status: 'created' });
    await expect(db.rpc(other, 'payment_lookup', { p_payment: s.payment_id })).rejects.toThrow(/not_found/);
    await expect(db.rpc(null, 'payment_lookup', { p_payment: s.payment_id })).rejects.toThrow(/permission denied/);
    await expect(db.rpc(c, 'owner_online_payments', {})).rejects.toThrow(/forbidden/);
    await expect(db.rpc(c, 'owner_mark_refunded', { p_payment: s.payment_id })).rejects.toThrow(/forbidden/);
    // a second server call can't move the attempt to another gateway order
    await db.rpc('service', 'payment_attach', { p_payment: s.payment_id, p_gateway_order: 'order_other' });
    expect((await db.rpc<{ gateway_order_id: string }>(c, 'payment_lookup', { p_payment: s.payment_id })).gateway_order_id).toBe(s.gateway_order_id);
  });

  it('nothing starts while the gateway is off, and starts are rate limited', async () => {
    const c = await customer(db, shop.shopId);
    const cart = await scanCart(c);
    await db.rpc(shop.owner, 'owner_save_settings', { p: { payment_gateway: 'none' } });
    await expect(db.rpc(c, 'payment_start', { p_order: cart.id })).rejects.toThrow(/gateway_off/);
    await db.rpc(shop.owner, 'owner_save_settings', { p: { payment_gateway: 'cashfree' } });
    expect((await db.rpc<Start>(c, 'payment_start', { p_order: cart.id })).gateway).toBe('cashfree');
    for (let i = 0; i < 11; i++) await db.rpc(c, 'payment_start', { p_order: cart.id });
    await expect(db.rpc(c, 'payment_start', { p_order: cart.id })).rejects.toThrow(/rate_limited/);
  });

  it('unknown gateway orders are ignored; a failed attempt can still succeed later', async () => {
    expect(await confirm('order_nobody', 100)).toEqual({ result: 'unknown' });
    const c = await customer(db, shop.shopId);
    const cart = await scanCart(c);
    const s = await start(c, cart.id);
    await db.rpc('service', 'payment_failed', { p_gateway: 'razorpay', p_gateway_order: s.gateway_order_id, p_reason: 'Bank declined' });
    expect(await db.rpc(c, 'payment_lookup', { p_payment: s.payment_id })).toMatchObject({ status: 'failed' });
    expect(await confirm(s.gateway_order_id, cart.grand_total)).toMatchObject({ result: 'paid' });
  });
});

it('0009 down puts the original functions back', async () => {
  const dir = join(import.meta.dirname, '..', 'migrations');
  await db.pg.exec(readFileSync(join(dir, '0009_payments.down.sql'), 'utf8'));
  const fns = await db.pg.query<{ f: string }>(`select n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.proname in ('order_json','order_json_0002','owner_collect_order','payment_start') order by 1`);
  expect(fns.rows.map((r) => r.f)).toEqual(['private.order_json', 'public.owner_collect_order']);
  // and ordering still works with the old functions
  const c = await customer(db, shop.shopId);
  const cart = await scanCart(c);
  expect(cart.status).toBe('awaiting_payment');
  expect(cart).not.toHaveProperty('online_payment');
});
