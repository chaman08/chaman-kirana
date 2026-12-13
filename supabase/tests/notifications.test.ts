/** Phase 5: push notification outbox, phone subscriptions and back-in-stock alerts. Real queries, real Postgres. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { customer, customerShop, firstSlot, freshDb, movementRow, push, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db);
});

const sub = (n = 1) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/abc${n}`,
  keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
});

async function outbox() {
  const r = await db.pg.query<{ kind: string; to_owner: boolean; account_id: string | null; payload: Record<string, unknown>; sent_at: string | null }>(
    `select kind, to_owner, account_id, payload, sent_at from private.push_outbox order by id`);
  return r.rows;
}

async function placeOrder(c: { uid: string; anonymous: boolean }, qty = 1000) {
  const r = await db.rpc<PlaceResult>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop',
      lines: [{ product_id: shop.salt, qty }] },
  });
  return r.order!;
}

describe('order events become messages', () => {
  it('tells the owner about new and cancelled orders, and the customer about status changes', async () => {
    const c = await customer(db, shop.shopId);
    const o = await placeOrder(c);
    expect((await outbox()).map((m) => [m.kind, m.to_owner])).toEqual([['new_order', true]]);

    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'packing' }); // not worth a buzz
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'ready' });
    const msgs = await outbox();
    expect(msgs.map((m) => [m.kind, m.payload.status])).toEqual([['new_order', 'placed'], ['order_status', 'accepted'], ['order_status', 'ready']]);
    const mine = msgs.filter((m) => !m.to_owner);
    const acct = (await db.pg.query<{ id: string }>(`select id from public.customer_accounts where auth_user_id = $1`, [c.uid])).rows[0]!.id;
    expect(mine.every((m) => m.account_id === acct)).toBe(true);
    expect(mine[0]!.payload).toMatchObject({ order_no: o.order_no, order_kind: 'pickup' });

    const c2 = await customer(db, shop.shopId, '9876500000', 'Sita');
    const o2 = await placeOrder(c2);
    await db.rpc(c2, 'cancel_my_order', { p_order: o2.id });
    expect((await outbox()).slice(-1)[0]).toMatchObject({ kind: 'order_cancelled', to_owner: true });
  });

  it('a big weight change asks the customer to confirm', async () => {
    const c = await customer(db, shop.shopId);
    const r = await db.rpc<PlaceResult>(c, 'place_order', {
      p_shop: shop.shopId,
      p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop',
        lines: [{ product_id: shop.rice, qty: 1000 }] },
    });
    await db.rpc(shop.owner, 'owner_set_status', { p_order: r.order!.id, p_to: 'accepted' });
    await db.rpc(shop.owner, 'owner_edit_order', { p_order: r.order!.id, p_edits: [{ item_id: r.order!.items[0]!.id, qty: 1500 }] });
    expect((await outbox()).map((m) => m.kind)).toContain('confirm_total');
  });
});

describe('phone subscriptions', () => {
  it('the owner saves the shop phone; a customer saves their own; bad input is refused', async () => {
    expect(await db.rpc(shop.owner, 'save_push_subscription', { p_shop: shop.shopId, p_sub: sub(1) })).toMatchObject({ for: 'owner' });
    const c = await customer(db, shop.shopId);
    expect(await db.rpc(c, 'save_push_subscription', { p_shop: shop.shopId, p_sub: sub(2) })).toMatchObject({ for: 'customer' });

    await expect(db.rpc(c, 'save_push_subscription', { p_shop: shop.shopId, p_sub: { ...sub(3), endpoint: 'http://evil.example/x' } }))
      .rejects.toThrow(/bad_request/);
    await expect(db.rpc(c, 'save_push_subscription', { p_shop: shop.shopId, p_sub: { ...sub(3), keys: { p256dh: 'x', auth: 'y' } } }))
      .rejects.toThrow(/bad_request/);
    await expect(db.rpc(null, 'save_push_subscription', { p_shop: shop.shopId, p_sub: sub(4) })).rejects.toThrow();

    // nobody outside the shop can list subscriptions
    const seen = await db.as(c, (tx) => tx.query(`select * from public.push_subscriptions`));
    expect(seen.rows).toHaveLength(0);

    // a stranger cannot delete someone else's
    const stranger = await customer(db, shop.shopId, '9811111111', 'Mohan');
    await db.rpc(stranger, 'delete_push_subscription', { p_endpoint: sub(2).endpoint });
    expect((await db.pg.query(`select 1 from public.push_subscriptions`)).rows).toHaveLength(2);
    await db.rpc(c, 'delete_push_subscription', { p_endpoint: sub(2).endpoint });
    expect((await db.pg.query(`select 1 from public.push_subscriptions`)).rows).toHaveLength(1);
  });
});

describe('sending (Edge Function only)', () => {
  it('only the service role can take and mark messages; each goes to the right phones', async () => {
    const c = await customer(db, shop.shopId);
    await db.rpc(shop.owner, 'save_push_subscription', { p_shop: shop.shopId, p_sub: sub(1) });
    await db.rpc(c, 'save_push_subscription', { p_shop: shop.shopId, p_sub: sub(2) });
    const o = await placeOrder(c);
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });

    for (const who of [null, c, shop.owner]) {
      await expect(db.rpc(who, 'push_take', {})).rejects.toThrow(/permission denied/);
      await expect(db.rpc(who, 'push_done', { p_results: {} })).rejects.toThrow(/permission denied/);
    }

    type Msg = { id: number; kind: string; lang: string; shop_name: string; subs: { id: string; endpoint: string }[] };
    const taken = await db.rpc<Msg[]>('service', 'push_take', { p_limit: 10 });
    expect(taken.map((m) => m.kind)).toEqual(['new_order', 'order_status']);
    expect(taken[0]!.subs.map((s) => s.endpoint)).toEqual([sub(1).endpoint]);
    expect(taken[1]!.subs.map((s) => s.endpoint)).toEqual([sub(2).endpoint]);
    expect(taken[1]!.lang).toBe('en');

    await db.rpc('service', 'push_done', { p_results: { sent: [taken[0]!.id], gone: [taken[1]!.subs[0]!.id] } });
    expect((await outbox()).map((m) => m.sent_at !== null)).toEqual([true, false]);
    expect((await db.pg.query(`select 1 from public.push_subscriptions`)).rows).toHaveLength(1);

    // unsent messages come back, at most 5 tries
    for (let i = 0; i < 6; i++) await db.rpc('service', 'push_take', {});
    expect(await db.rpc<Msg[]>('service', 'push_take', {})).toEqual([]);
  });
});

describe('back in stock', () => {
  it('a customer asks about an item that ran out and is told once when it comes back', async () => {
    await push(db, shop.owner, [['stock_movements', movementRow(shop.shopId, shop.salt, -10_000, 'damage')]]);
    const c = await customer(db, shop.shopId);
    await db.rpc(c, 'add_stock_alert', { p_shop: shop.shopId, p_product: shop.salt });
    await db.rpc(c, 'add_stock_alert', { p_shop: shop.shopId, p_product: shop.salt }); // twice is fine
    await expect(db.rpc(c, 'add_stock_alert', { p_shop: shop.shopId, p_product: shop.hidden })).rejects.toThrow(/not_found/);
    await expect(db.rpc(null, 'add_stock_alert', { p_shop: shop.shopId, p_product: shop.salt })).rejects.toThrow();
    expect(await db.rpc<unknown[]>(c, 'my_stock_alerts', { p_shop: shop.shopId })).toHaveLength(1);

    // still out: nothing queued
    expect(await db.rpc<unknown[]>('service', 'push_take', {})).toEqual([]);

    await push(db, shop.owner, [['stock_movements', movementRow(shop.shopId, shop.salt, 24_000)]]);
    const taken = await db.rpc<{ kind: string; payload: { product_id: string; name_en: string } }[]>('service', 'push_take', {});
    expect(taken).toHaveLength(1);
    expect(taken[0]).toMatchObject({ kind: 'back_in_stock', payload: { product_id: shop.salt, name_en: 'Tata Salt 1kg' } });
    const alerts = await db.rpc<{ notified_at: string | null }[]>(c, 'my_stock_alerts', { p_shop: shop.shopId });
    expect(alerts[0]!.notified_at).not.toBeNull();

    // only queued once
    await db.rpc('service', 'push_take', {});
    expect((await outbox()).filter((m) => m.kind === 'back_in_stock')).toHaveLength(1);

    // remove works only for open alerts of your own
    await db.rpc(c, 'add_stock_alert', { p_shop: shop.shopId, p_product: shop.rice });
    const other = await customer(db, shop.shopId, '9822222222', 'Geeta');
    await db.rpc(other, 'remove_stock_alert', { p_shop: shop.shopId, p_product: shop.rice });
    expect((await db.pg.query(`select 1 from public.stock_alerts where notified_at is null`)).rows).toHaveLength(1);
    await db.rpc(c, 'remove_stock_alert', { p_shop: shop.shopId, p_product: shop.rice });
    expect((await db.pg.query(`select 1 from public.stock_alerts where notified_at is null`)).rows).toHaveLength(0);
  });
});
