/** Phase 6: complaints and the customer's rights over their data (DPDP). Real queries, real Postgres. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { customer, customerShop, firstSlot, freshDb, type OrderJson, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db);
});

async function placeOrder(c: { uid: string; anonymous: boolean }, note = '') {
  const r = await db.rpc<PlaceResult>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop',
      note, lines: [{ product_id: shop.salt, qty: 1000 }] },
  });
  return r.order!;
}

async function staffActor() {
  const staff = await db.account({ email: 's@x.in' });
  await db.pg.query(`insert into users (id, shop_id, auth_user_id, name, role) values (gen_random_uuid(), $1, $2, 'Staff', 'staff')`, [shop.shopId, staff.uid]);
  return staff;
}

type Complaint = { id: string; status: string; text: string; reply: string; order_no: string | null; name?: string; phone?: string; deleted?: boolean };

describe('complaints', () => {
  it('a customer complains about their own order; only the owner sees and answers it; the customer is told', async () => {
    const c = await customer(db, shop.shopId);
    const o = await placeOrder(c);
    const made = await db.rpc<Complaint>(c, 'submit_complaint', { p_shop: shop.shopId, p_category: 'order', p_text: 'Salt packet was torn', p_order: o.id });
    expect(made).toMatchObject({ status: 'open', order_no: o.order_no });
    expect(made).not.toHaveProperty('phone');

    // checks on input
    await expect(db.rpc(c, 'submit_complaint', { p_shop: shop.shopId, p_category: 'order', p_text: 'bad' })).rejects.toThrow(/bad_text/);
    await expect(db.rpc(c, 'submit_complaint', { p_shop: shop.shopId, p_category: 'spam', p_text: 'Hello there' })).rejects.toThrow(/bad_request/);
    const other = await customer(db, shop.shopId, '9811111111', 'Mohan');
    await expect(db.rpc(other, 'submit_complaint', { p_shop: shop.shopId, p_category: 'order', p_text: 'Not my order at all', p_order: o.id }))
      .rejects.toThrow(/not_found/);
    // nobody without name, phone and consent
    const guest = await db.account({ anonymous: true });
    await expect(db.rpc(guest, 'submit_complaint', { p_shop: shop.shopId, p_category: 'other', p_text: 'Hello there' })).rejects.toThrow(/no_profile/);
    await expect(db.rpc(null, 'submit_complaint', { p_shop: shop.shopId, p_category: 'other', p_text: 'Hello there' })).rejects.toThrow();

    // the owner is told and sees name and phone; others' lists are separate
    const r = await db.pg.query<{ kind: string }>(`select kind from private.push_outbox where kind = 'new_complaint'`);
    expect(r.rows).toHaveLength(1);
    expect(await db.rpc<Complaint[]>(other, 'my_complaints', { p_shop: shop.shopId })).toEqual([]);
    const list = await db.rpc<Complaint[]>(shop.owner, 'owner_list_complaints', {});
    expect(list[0]).toMatchObject({ id: made.id, name: 'Ramesh', phone: '9876543210', deleted: false });

    // staff and customers cannot read or answer complaints through the owner functions
    const staff = await staffActor();
    await expect(db.rpc(staff, 'owner_list_complaints', {})).rejects.toThrow(/forbidden/);
    await expect(db.rpc(c, 'owner_answer_complaint', { p_id: made.id, p_status: 'resolved', p_reply: 'x' })).rejects.toThrow(/forbidden/);
    // a customer cannot change a complaint directly either
    await expect(db.as(c, (tx) => tx.query(`update public.complaints set status = 'resolved'`))).rejects.toThrow(/permission denied/);

    const answered = await db.rpc<Complaint>(shop.owner, 'owner_answer_complaint', { p_id: made.id, p_status: 'resolved', p_reply: 'Sorry! We will replace it.' });
    expect(answered.status).toBe('resolved');
    const mine = await db.rpc<Complaint[]>(c, 'my_complaints', { p_shop: shop.shopId });
    expect(mine[0]).toMatchObject({ status: 'resolved', reply: 'Sorry! We will replace it.' });
    const told = await db.pg.query<{ kind: string; payload: { message: string } }>(`select kind, payload from private.push_outbox where kind = 'complaint_reply'`);
    expect(told.rows[0]!.payload.message).toBe('Sorry! We will replace it.');
  });

  it('at most 3 complaints a day', async () => {
    const c = await customer(db, shop.shopId);
    for (let i = 0; i < 3; i++) await db.rpc(c, 'submit_complaint', { p_shop: shop.shopId, p_category: 'other', p_text: `Complaint number ${i}` });
    await expect(db.rpc(c, 'submit_complaint', { p_shop: shop.shopId, p_category: 'other', p_text: 'One more complaint' })).rejects.toThrow(/rate_limited/);
  });
});

describe('my data', () => {
  it('download: everything about me and nothing about others or the shop\'s costs', async () => {
    const c = await customer(db, shop.shopId);
    const other = await customer(db, shop.shopId, '9811111111', 'Mohan');
    const o = await placeOrder(c, 'Ring the bell');
    await placeOrder(other);
    await db.rpc(c, 'submit_complaint', { p_shop: shop.shopId, p_category: 'product', p_text: 'Please stock Tata salt lite' });

    const data = await db.rpc<Record<string, unknown> & { account: { name: string; phone: string }; orders: OrderJson[]; consents: unknown[]; complaints: unknown[] }>(
      c, 'export_my_data', { p_shop: shop.shopId });
    expect(data.account).toMatchObject({ name: 'Ramesh', phone: '9876543210' });
    expect(data.orders.map((x) => x.id)).toEqual([o.id]);
    expect(data.consents).toHaveLength(1);
    expect(data.complaints).toHaveLength(1);
    const text = JSON.stringify(data);
    expect(text).not.toContain('Mohan');
    expect(text).not.toContain('purchase_price');
    expect(text).not.toContain('flag_note');

    const log = await db.rpc<{ kind: string }[]>(shop.owner, 'owner_privacy_log', {});
    expect(log.map((l) => l.kind)).toEqual(['export']);
    await expect(db.rpc(null, 'export_my_data', { p_shop: shop.shopId })).rejects.toThrow();
  });

  it('withdraw consent: no new orders until accepted again', async () => {
    const c = await customer(db, shop.shopId);
    await db.rpc(c, 'withdraw_consent', { p_shop: shop.shopId });
    await expect(placeOrder(c)).rejects.toThrow(/no_profile/);
    const p = await db.rpc<{ consent: unknown }>(c, 'get_profile', { p_shop: shop.shopId });
    expect(p.consent).toBeNull();
    await db.rpc(c, 'save_profile', { p_shop: shop.shopId, p_name: 'Ramesh', p_phone: '9876543210', p_lang: 'en', p_consent: { version: 'v2', lang: 'en', text_hash: 'x' } });
    expect((await placeOrder(c)).status).toBe('placed');
  });

  it('delete: refused while an order is open; then name, phone and notes are gone but the sale stays', async () => {
    const c = await customer(db, shop.shopId);
    const o = await placeOrder(c, 'Near the temple, house 12');
    await db.rpc(c, 'submit_complaint', { p_shop: shop.shopId, p_category: 'privacy', p_text: 'Please delete my number' });
    await db.rpc(c, 'add_stock_alert', { p_shop: shop.shopId, p_product: shop.rice });
    await expect(db.rpc(c, 'delete_my_data', { p_shop: shop.shopId })).rejects.toThrow(/open_orders/);

    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'ready' });
    await db.rpc(shop.owner, 'owner_collect_order', { p_order: o.id, p_code: o.pickup_code, p_payments: [{ method: 'cash', amount: o.grand_total }] });

    expect(await db.rpc(c, 'delete_my_data', { p_shop: shop.shopId })).toEqual({ ok: true });

    const row = (await db.pg.query<Record<string, unknown>>(`select contact_name, contact_phone, note, grand_total, bill_id from public.orders where id = $1`, [o.id])).rows[0]!;
    expect(row).toMatchObject({ contact_name: 'Deleted customer', contact_phone: '', note: '' });
    expect(Number(row.grand_total)).toBe(o.grand_total);
    expect(row.bill_id).not.toBeNull();
    const acct = (await db.pg.query<Record<string, unknown>>(`select name, phone, deleted_at from public.customer_accounts where auth_user_id = $1`, [c.uid])).rows[0]!;
    expect(acct).toMatchObject({ name: '', phone: '' });
    expect(acct.deleted_at).not.toBeNull();
    expect((await db.pg.query(`select 1 from public.stock_alerts`)).rows).toHaveLength(0);
    expect((await db.pg.query(`select 1 from public.consents where withdrawn_at is null`)).rows).toHaveLength(0);
    const comp = await db.rpc<Complaint[]>(shop.owner, 'owner_list_complaints', {});
    expect(comp[0]).toMatchObject({ text: "(deleted at the customer's request)", name: '', phone: '', deleted: true });
    expect(JSON.stringify(await db.rpc(shop.owner, 'owner_list_orders', { p_group: 'done' }).catch(() => []))).not.toContain('9876543210');

    // the old account is closed for good: it can't read or save anything
    expect(await db.rpc(c, 'get_profile', { p_shop: shop.shopId })).toBeNull();
    expect(await db.rpc(c, 'get_my_orders', { p_shop: shop.shopId, p_limit: 10 })).toEqual([]);
    await expect(db.rpc(c, 'save_profile', { p_shop: shop.shopId, p_name: 'Ramesh', p_phone: '9876543210', p_lang: 'en', p_consent: { version: 'v1', lang: 'en', text_hash: 'x' } }))
      .rejects.toThrow(/deleted/);
    await expect(db.rpc(c, 'export_my_data', { p_shop: shop.shopId })).rejects.toThrow(/no_profile/);
    // a fresh guest account on the same phone starts clean
    const again = await customer(db, shop.shopId);
    expect(await db.rpc(again, 'get_my_orders', { p_shop: shop.shopId, p_limit: 10 })).toEqual([]);

    const log = await db.rpc<{ kind: string }[]>(shop.owner, 'owner_privacy_log', {});
    expect(log.map((l) => l.kind)).toEqual(['delete']);
  });
});

describe('keeping only what is needed', () => {
  it('clears old scan & pay location distances and old back-in-stock requests', async () => {
    const c = await customer(db, shop.shopId);
    const o = await placeOrder(c);
    await db.pg.query(`update public.order_checks set distance_m = 40, device_hint = 'Android' where order_id = $1`, [o.id]);
    await db.pg.query(`update public.orders set created_at = now() - interval '100 days' where id = $1`, [o.id]);
    await db.pg.query(`insert into public.stock_alerts(shop_id, account_id, product_id, created_at, notified_at)
      select $1, id, $2, now() - interval '60 days', now() - interval '40 days' from public.customer_accounts limit 1`, [shop.shopId, shop.rice]);
    const r = await db.pg.query<{ r: { checks_cleared: number; alerts_removed: number } }>(`select private.purge_old() r`);
    expect(r.rows[0]!.r).toMatchObject({ checks_cleared: 1, alerts_removed: 1 });
    const k = (await db.pg.query<{ distance_m: number | null; device_hint: string }>(`select distance_m, device_hint from public.order_checks where order_id = $1`, [o.id])).rows[0]!;
    expect(k).toEqual({ distance_m: null, device_hint: '' });
  });
});
