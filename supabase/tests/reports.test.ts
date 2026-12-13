/** Phase 7: online-order report, abandoned carts, and who may upload product photos. Real queries, real Postgres. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { customer, customerShop, firstSlot, freshDb, ownedShop, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db);
});

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // India date

async function pickup(c: { uid: string; anonymous: boolean }, qty = 1000) {
  const r = await db.rpc<PlaceResult>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop',
      lines: [{ product_id: shop.salt, qty }] },
  });
  return r.order!;
}
async function scanCart(c: { uid: string; anonymous: boolean }) {
  const token = (await db.rpc<{ poster_token: string }>(shop.owner, 'owner_get_settings')).poster_token;
  const r = await db.rpc<PlaceResult>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'self_checkout', token, lines: [{ product_id: shop.rice, qty: 500 }] },
  });
  return r.order!;
}
const collect = async (o: { id: string; pickup_code: string | null; grand_total: number }) => {
  await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });
  await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'ready' });
  await db.rpc(shop.owner, 'owner_collect_order', { p_order: o.id, p_code: o.pickup_code, p_payments: [{ method: 'cash', amount: o.grand_total }] });
};

type Report = {
  pickup: Record<string, number | null>; scan: Record<string, number>; customers: number; returning: number;
  hours: { hour: number; orders: number }[]; top_items: { name_en: string; qty: number; amount: number }[]; complaints: { new: number; open_now: number };
};

describe('online report', () => {
  it('counts pickup and scan & pay outcomes, money, returning customers and top items', async () => {
    const a = await customer(db, shop.shopId);
    const b = await customer(db, shop.shopId, '9811111111', 'Mohan');
    const first = await pickup(a, 2000);
    await collect(first);
    // "yesterday's" order makes Ramesh a returning customer
    await db.pg.query(`update public.orders set created_at = now() - interval '3 days' where id = $1`, [first.id]);
    await collect(await pickup(a));
    const cancelled = await pickup(b);
    await db.rpc(b, 'cancel_my_order', { p_order: cancelled.id });
    const left = await scanCart(b);
    await db.rpc(b, 'cancel_my_order', { p_order: left.id });
    await db.rpc(a, 'submit_complaint', { p_shop: shop.shopId, p_category: 'other', p_text: 'More biscuits please' });

    const r = await db.rpc<Report>(shop.owner, 'owner_online_report', { p_from: today(), p_to: today() });
    expect(r.pickup).toMatchObject({ placed: 2, collected: 1, cancelled: 1, rejected: 0, expired: 0, open: 0, sales: 2700 });
    expect(r.scan).toMatchObject({ started: 1, abandoned: 1, verified: 0, sales: 0 });
    expect(r.customers).toBe(1);
    expect(r.returning).toBe(1);
    expect(r.top_items).toEqual([expect.objectContaining({ name_en: 'Tata Salt 1kg', qty: 1000, amount: 2700 })]);
    expect(r.hours.reduce((s, h) => s + h.orders, 0)).toBe(3);
    expect(r.complaints).toEqual({ new: 1, open_now: 1 });

    // the whole week includes the older order too
    const week = await db.rpc<Report>(shop.owner, 'owner_online_report', {
      p_from: new Date(Date.now() - 6 * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10), p_to: today() });
    expect(week.pickup).toMatchObject({ placed: 3, collected: 2, sales: 8100 });
    expect(week.returning).toBe(0);

    await expect(db.rpc(shop.owner, 'owner_online_report', { p_from: today(), p_to: '2020-01-01' })).rejects.toThrow(/bad_request/);
  });

  it('abandoned: scan & pay carts left unpaid and pickup orders nobody collected', async () => {
    const a = await customer(db, shop.shopId);
    const cart = await scanCart(a);
    await db.rpc(a, 'cancel_my_order', { p_order: cart.id });
    const noShow = await pickup(a);
    await db.pg.query(`update public.orders set status = 'expired' where id = $1`, [noShow.id]);
    await pickup(a); // still open: not abandoned
    const list = await db.rpc<{ order_no: string; kind: string; name: string; phone: string; items: number }[]>(shop.owner, 'owner_abandoned', { p_days: 7 });
    expect(list.map((x) => x.kind).sort()).toEqual(['pickup', 'self_checkout']);
    expect(list[0]).toMatchObject({ name: 'Ramesh', phone: '9876543210', items: 1 });
  });

  it('only the owner can see these', async () => {
    const c = await customer(db, shop.shopId);
    const staff = await db.account({ email: 's@x.in' });
    await db.pg.query(`insert into users (id, shop_id, auth_user_id, name, role) values (gen_random_uuid(), $1, $2, 'Staff', 'staff')`, [shop.shopId, staff.uid]);
    for (const who of [c, staff]) {
      await expect(db.rpc(who, 'owner_online_report', { p_from: today(), p_to: today() })).rejects.toThrow(/forbidden/);
      await expect(db.rpc(who, 'owner_abandoned', {})).rejects.toThrow(/forbidden/);
    }
    await expect(db.rpc(null, 'owner_abandoned', {})).rejects.toThrow(/permission denied/);
  });
});

describe('product photos (Storage)', () => {
  const put = (actor: Parameters<TestDb['as']>[0], name: string) =>
    db.as(actor, (tx) => tx.query(`insert into storage.objects(bucket_id, name) values ('product-images', $1)`, [name]));

  it('owner and staff upload into their own shop folder only; customers and strangers cannot', async () => {
    const bucket = await db.pg.query<{ public: boolean; allowed_mime_types: string[] }>(`select public, allowed_mime_types from storage.buckets where id = 'product-images'`);
    expect(bucket.rows[0]).toMatchObject({ public: true, allowed_mime_types: ['image/jpeg', 'image/webp'] });

    await put(shop.owner, `${shop.shopId}/${shop.salt}-1.jpg`);
    const staff = await db.account({ email: 's@x.in' });
    await db.pg.query(`insert into users (id, shop_id, auth_user_id, name, role) values (gen_random_uuid(), $1, $2, 'Staff', 'staff')`, [shop.shopId, staff.uid]);
    await put(staff, `${shop.shopId}/${shop.rice}-1.jpg`);

    const other = await ownedShop(db).catch(() => null);
    const stranger = other?.owner ?? await db.account({ email: 'x@y.in' });
    await expect(put(stranger, `${shop.shopId}/${shop.salt}-2.jpg`)).rejects.toThrow(/row-level security/);
    await expect(put(await customer(db, shop.shopId), `${shop.shopId}/${shop.salt}-3.jpg`)).rejects.toThrow(/row-level security/);
    await expect(put(null, `${shop.shopId}/${shop.salt}-4.jpg`)).rejects.toThrow(/row-level security/);
    await expect(put(shop.owner, `elsewhere/${shop.salt}.jpg`)).rejects.toThrow(/row-level security/);
    await expect(put(shop.owner, `${shop.salt}.jpg`)).rejects.toThrow(/row-level security/);

    // a stranger cannot delete or overwrite the shop's photos either
    const del = await db.as(stranger, (tx) => tx.query(`delete from storage.objects where bucket_id = 'product-images'`));
    expect(del.affectedRows).toBe(0);
    expect((await db.pg.query(`select 1 from storage.objects`)).rows).toHaveLength(2);
    const mine = await db.as(shop.owner, (tx) => tx.query(`delete from storage.objects where name = $1`, [`${shop.shopId}/${shop.salt}-1.jpg`]));
    expect(mine.affectedRows).toBe(1);
  });
});
