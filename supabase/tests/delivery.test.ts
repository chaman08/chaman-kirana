/** 0017: home delivery. Slot capacity, the charge (decided from the membership dates), the owner's steps, and what a helper may do. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, istDate } from '../../src/lib/dates';
import { base, customer, customerShop, firstSlot, freshDb, push, type Actor, type OrderJson, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
const today = istDate();
const SLOTS = [['00:00', '08:00'], ['08:00', '23:59']];

type Order = OrderJson & {
  fulfilment: string; delivery_fee: number; delivery_address: string; slot_start: string; slot_end: string; payment_choice: string;
  helper?: { id: string; name: string } | null; helper_id?: string; no_shows?: number; expires_at: string;
};
interface HelperView {
  name: string; shop: { name: string; upi_id: string }; cash_today: number; upi_today: number;
  open: { id: string; status: string; name: string; phone: string; address: string; total: number; items: Record<string, unknown>[] }[];
  done: { id: string; phone: string; address: string; method: string }[];
}
interface HelperRow { id: string; name: string; active: boolean; open: number; delivered_today: number; cash_today: number; upi_today: number }

beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db, { delivery_enabled: true, delivery_slots: SLOTS, delivery_cutoff_minutes: 0, delivery_days_ahead: 2 });
});

const settings = (p: Record<string, unknown>) => db.rpc<Record<string, unknown>>(shop.owner, 'owner_save_settings', { p });
const slots = () => db.rpc<{ start: string; end: string; remaining: number }[]>(null, 'get_delivery_slots', { p_shop: shop.shopId });
const homeOf = (c: Actor, house = 'B-12', block = 'Block C') => db.rpc(c, 'save_address', { p_shop: shop.shopId, p_house: house, p_block: block });
async function buyer(phone = '9876543210', name = 'Ramesh') {
  const c = await customer(db, shop.shopId, phone, name);
  await homeOf(c);
  return c;
}
async function place(c: Actor, extra: Record<string, unknown> = {}, qty = 1000) {
  return db.rpc<PlaceResult & { order?: Order }>(c, 'place_order', { p_shop: shop.shopId, p_request: {
    client_request_id: randomUUID(), kind: 'pickup', fulfilment: 'delivery', delivery_fee: 2000, slot_start: (await slots())[0]?.start, payment_choice: 'at_shop',
    lines: [{ product_id: shop.salt, qty }], ...extra } });
}
const step = (id: string, to: string, reason = '') => db.rpc<Order>(shop.owner, 'owner_set_status', { p_order: id, p_to: to, p_reason: reason });
async function packed(c: Actor) {
  const o = (await place(c)).order!;
  await step(o.id, 'accepted');
  return step(o.id, 'ready');
}
async function helper(email = 'rahul@example.com', name = 'Rahul') {
  const who = await db.account({ email });
  const list = await db.rpc<HelperRow[]>(shop.owner, 'owner_add_helper', { p_user: who.uid, p_email: email, p_name: name, p_phone: '9811111111' });
  return { who, id: list.find((h) => h.name === name)!.id };
}
const assign = (id: string, h: string | null) => db.rpc<Order>(shop.owner, 'owner_assign_delivery', { p_order: id, p_helper: h });
const deliveries = (h: Actor) => db.rpc<HelperView | null>(h, 'helper_deliveries');
async function makeMember(c: { uid: string }, paidUntil: string, cancelled = false) {
  const plan = base(shop.shopId, { name: 'Monthly', monthly_fee: 29900, active: true });
  const cust = base(shop.shopId, { name: 'Ramesh', phone: '9876543210', address: '', credit_limit: null, notes: '', member_code: 'CKMABCDEFGH' });
  const ship = base(shop.shopId, { customer_id: cust.id, plan_id: plan.id, start_date: addDays(today, -40), paid_until: paidUntil,
    cancelled_at: cancelled ? new Date().toISOString() : null, cycle_day: 10 });
  expect((await push(db, shop.owner, [['membership_plans', plan], ['customers', cust], ['memberships', ship]])).every((r) => r.ok)).toBe(true);
  await db.pg.query('update public.customer_accounts set customer_id = $1 where auth_user_id = $2', [cust.id, c.uid]);
  return cust.id as string;
}

describe('slots', () => {
  it('shows the slots of the coming days, takes orders up to the limit, then hides the slot and refuses', async () => {
    await settings({ delivery_max_orders: 2 });
    const before = await slots();
    const first = before[0]!.start;
    expect(before[0]!.remaining).toBe(2);
    const a = (await place(await buyer('9876543210'), { slot_start: first })).order!;
    expect(a).toMatchObject({ fulfilment: 'delivery', delivery_address: 'B-12, Block C', pickup_code: null, status: 'placed' });
    expect(a.order_no).toMatch(/^D-\d{6}-001$/);
    expect((await slots())[0]).toMatchObject({ start: first, remaining: 1 });
    await place(await buyer('9876543211'), { slot_start: first });
    expect((await slots()).some((s) => s.start === first)).toBe(false); // full: hidden
    const late = await buyer('9876543212');
    await expect(place(late, { slot_start: first })).rejects.toThrow(/slot_full/);
    // one is cancelled: its place comes back; pickup times were never touched
    await step(a.id, 'rejected', 'No stock');
    expect((await slots())[0]).toMatchObject({ start: first, remaining: 1 });
    await place(late, { slot_start: first });
    expect((await db.rows<{ n: number }>('service', 'select coalesce(sum(booked), 0)::int n from pickup_slots'))[0]!.n).toBe(0);
  });

  it('ordering closes before the slot starts, and closed days have none', async () => {
    const all = (await slots()).length;
    await settings({ delivery_cutoff_minutes: 1440 });
    const fewer = await slots();
    expect(fewer.length).toBeLessThan(all);
    for (const s of fewer) expect(Date.parse(s.start) - Date.now()).toBeGreaterThanOrEqual(1440 * 60_000 - 5000);
    await settings({ opening_hours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), []])) });
    expect(await slots()).toEqual([]);
  });

  it('settings: wrong times are refused, and off means off', async () => {
    for (const bad of [[], [['10:00', '08:00']], [['8am', '10am']], [['08:00', '10:00'], ['08:00', '11:00']], [['08:00']], 'x']) {
      await expect(settings({ delivery_slots: bad })).rejects.toThrow();
    }
    await expect(settings({ delivery_fee: -1 })).rejects.toThrow();
    const c = await buyer();
    const slot = (await slots())[0]!.start;
    const pub = await db.rpc<{ settings: Record<string, unknown> }>(null, 'get_shop_public', { p_shop: shop.shopId });
    expect(pub.settings).toMatchObject({ delivery_enabled: true, delivery_members_only: false, delivery_fee: 2000 });
    await settings({ delivery_enabled: false });
    expect(await slots()).toEqual([]);
    await expect(place(c, { slot_start: slot })).rejects.toThrow(/no_delivery/);
  });
});

describe('the charge', () => {
  it('a non-member pays it as its own line, on the order and on the bill', async () => {
    const c = await buyer();
    const o = (await place(c)).order!;
    expect(o).toMatchObject({ subtotal: 2700, delivery_fee: 2000, grand_total: 4700, payment_choice: 'at_shop' });
    await step(o.id, 'accepted');
    await step(o.id, 'ready');
    const done = await db.rpc<Order>(shop.owner, 'owner_deliver_order', { p_order: o.id, p_payments: [{ method: 'cash', amount: 4700 }] });
    expect(done.status).toBe('collected');
    const [bill] = await db.rows<Record<string, unknown>>(shop.owner, 'select * from bills where id = $1', [done.bill_id]);
    expect(bill).toMatchObject({ source: 'online_delivery', status: 'paid' });
    expect([bill!.subtotal, bill!.round_off, bill!.grand_total].map(Number)).toEqual([4700, 0, 4700]);
    const items = await db.rows<Record<string, unknown>>(shop.owner, 'select * from bill_items where bill_id = $1 order by line_total', [done.bill_id]);
    expect(items.map((i) => [i.name_snapshot, Number(i.line_total), Number(i.cost_price_snapshot), i.product_id === null]))
      .toEqual([['Home delivery', 2000, 0, true], ['Tata Salt 1kg', 2700, 2200, false]]);
    // stock moved once, pressed twice makes one bill
    const again = await db.rpc<Order>(shop.owner, 'owner_deliver_order', { p_order: o.id, p_payments: [{ method: 'cash', amount: 4700 }] });
    expect(again.bill_id).toBe(done.bill_id);
    expect((await db.rows<{ n: number }>(shop.owner, 'select count(*)::int n from bills'))[0]!.n).toBe(1);
    expect((await db.rows<{ q: string }>(shop.owner, 'select stock_qty q from products where id = $1', [shop.salt]))[0]!.q).toBe(9000);
  });

  it('free for an active member and in grace days; charged again after that or once a cancelled month ends', async () => {
    const cases: [string, boolean, number][] = [
      [addDays(today, 5), false, 0], [today, false, 0], [addDays(today, -3), false, 0], // last grace day
      [addDays(today, -4), false, 2000], [addDays(today, -1), true, 2000], [addDays(today, 1), true, 0],
    ];
    for (const [until, cancelled, fee] of cases) {
      db = await freshDb();
      shop = await customerShop(db, { delivery_enabled: true, delivery_slots: SLOTS, delivery_cutoff_minutes: 0, delivery_days_ahead: 2 });
      const c = await buyer();
      await makeMember(c, until, cancelled);
      const o = (await place(c, { delivery_fee: fee })).order!;
      expect([until, o.delivery_fee]).toEqual([until, fee]);
      expect(o.grand_total).toBe(fee ? 4700 : 2200); // member price too
    }
  });

  it('never charges something the customer was not shown', async () => {
    const c = await buyer();
    await expect(place(c, { delivery_fee: 0 })).rejects.toThrow(/fee_changed/);
    await expect(place(c, { delivery_fee: undefined })).rejects.toThrow(/fee_changed/);
    expect((await db.rows<{ n: number }>('service', 'select count(*)::int n from orders'))[0]!.n).toBe(0);
  });

  it('members only: others are refused', async () => {
    await settings({ delivery_members_only: true });
    const c = await buyer();
    await expect(place(c)).rejects.toThrow(/delivery_members/);
    await makeMember(c, addDays(today, 5));
    expect((await place(c, { delivery_fee: 0 })).result).toBe('ok');
  });

  it('an order with only the charge left is empty; the +10% rule uses the whole total', async () => {
    const o = (await place(await buyer(), {}, 2000)).order!;
    await expect(db.rpc(shop.owner, 'owner_edit_order', { p_order: o.id, p_edits: [{ item_id: o.items[0]!.id, qty: 0 }] })).rejects.toThrow(/empty/);
    const less = await db.rpc<Order>(shop.owner, 'owner_edit_order', { p_order: o.id, p_edits: [{ item_id: o.items[0]!.id, qty: 1000 }] });
    expect(less).toMatchObject({ subtotal: 2700, delivery_fee: 2000, grand_total: 4700 });
  });
});

describe('address', () => {
  it('is needed, is saved in the profile, and the order keeps the one it was placed with', async () => {
    const c = await customer(db, shop.shopId);
    await expect(place(c)).rejects.toThrow(/no_address/);
    await expect(homeOf(c, '  ')).rejects.toThrow(/bad_address/);
    await homeOf(c, ' A-1 ', '');
    expect(await db.rpc(c, 'get_profile', { p_shop: shop.shopId })).toMatchObject({ house: 'A-1', block: '' });
    const o = (await place(c)).order!;
    await homeOf(c, 'Z-9');
    expect((await db.rpc<Order>(c, 'get_order', { p_order: o.id })).delivery_address).toBe('A-1');
    // my data: exported, and deleted everywhere
    expect(JSON.stringify(await db.rpc(c, 'export_my_data', { p_shop: shop.shopId }))).toContain('Z-9');
    await db.rpc(c, 'cancel_my_order', { p_order: o.id });
    await db.rpc(c, 'delete_my_data', { p_shop: shop.shopId });
    const left = await db.rows('service', 'select (select max(delivery_address) from orders) a, (select max(addr_house || addr_block) from customer_accounts) b');
    expect(left[0]).toEqual({ a: '', b: '' });
  });
});

describe('owner steps', () => {
  it('packed → out → could not deliver → out → delivered; the customer is told, and is not blamed as a no-show', async () => {
    const c = await buyer();
    const o = (await place(c)).order!;
    await expect(step(o.id, 'out_for_delivery')).rejects.toThrow(/bad_state/); // not packed yet
    await step(o.id, 'accepted');
    await step(o.id, 'ready');
    await expect(db.rpc(shop.owner, 'owner_collect_order', { p_order: o.id, p_code: '', p_payments: [{ method: 'cash', amount: 4700 }] })).rejects.toThrow(/home delivery/);
    expect((await step(o.id, 'out_for_delivery')).status).toBe('out_for_delivery');
    await expect(db.rpc(c, 'cancel_my_order', { p_order: o.id })).rejects.toThrow(/too_late/);
    // still on the owner's list, and time running out does not close it
    expect((await db.rpc<Order[]>(shop.owner, 'owner_list_orders', { p_group: 'active' })).map((x) => x.id)).toEqual([o.id]);
    await db.pg.query(`update public.orders set expires_at = now() - interval '1 minute' where id = $1`, [o.id]);
    await db.pg.query('select private.expire_due()');
    const back = await step(o.id, 'ready', 'Nobody at home');
    expect(back.status).toBe('ready');
    expect(back.events.at(-1)).toMatchObject({ message: 'Could not deliver: Nobody at home' });
    await db.pg.query('select private.expire_due()');
    await step(o.id, 'out_for_delivery');
    await db.rpc(shop.owner, 'owner_deliver_order', { p_order: o.id, p_payments: [{ method: 'upi', amount: 4700 }] });
    const kinds = await db.pg.query<{ s: string }>(`select payload->>'status' s from private.push_outbox where account_id is not null order by id`);
    expect(kinds.rows.map((r) => r.s)).toEqual(['accepted', 'out_for_delivery', 'out_for_delivery', 'collected']);

    // a packed delivery that lapses is the shop's doing
    const p = await packed(await buyer('9876500000'));
    await db.pg.query(`update public.orders set expires_at = now() - interval '1 minute' where id = $1`, [p.id]);
    await db.pg.query('select private.expire_due()');
    expect(await db.rpc<Order>(shop.owner, 'get_order', { p_order: p.id })).toMatchObject({ status: 'expired', no_shows: 0 });
  });

  it('pickup works as before', async () => {
    const c = await customer(db, shop.shopId);
    const r = await db.rpc<PlaceResult & { order?: Order }>(c, 'place_order', { p_shop: shop.shopId, p_request: { client_request_id: randomUUID(), kind: 'pickup',
      slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop', lines: [{ product_id: shop.salt, qty: 1000 }] } });
    expect(r.order).toMatchObject({ fulfilment: 'pickup', delivery_fee: 0, grand_total: 2700 });
    expect(r.order!.pickup_code).toMatch(/^\d{4}$/);
    await step(r.order!.id, 'accepted');
    await step(r.order!.id, 'ready');
    await expect(step(r.order!.id, 'out_for_delivery')).rejects.toThrow(/bad_state/);
    await expect(db.rpc(shop.owner, 'owner_deliver_order', { p_order: r.order!.id, p_payments: [{ method: 'cash', amount: 2700 }] })).rejects.toThrow(/bad_state/);
    await expect(assign(r.order!.id, null)).rejects.toThrow(/bad_state/);
  });
});

describe('helper', () => {
  it('sees only assigned deliveries, with what is needed at the door and nothing about costs', async () => {
    const h = await helper();
    const c = await buyer();
    const o = await packed(c);
    await packed(await buyer('9876500001', 'Suresh')); // not assigned
    expect((await deliveries(h.who))!.open).toEqual([]);
    expect((await assign(o.id, h.id)).helper).toEqual({ id: h.id, name: 'Rahul' });
    const v = (await deliveries(h.who))!;
    expect(v).toMatchObject({ name: 'Rahul', shop: { upi_id: 'chaman@upi' }, cash_today: 0 });
    expect(v.open).toMatchObject([{ id: o.id, name: 'Ramesh', phone: '9876543210', address: 'B-12, Block C', total: 4700 }]);
    expect(Object.keys(v.open[0]!.items[0]!).sort()).toEqual(['is_loose', 'line_total', 'name_en', 'name_hi', 'qty', 'unit']);
    expect(JSON.stringify(v)).not.toMatch(/cost|purchase|margin|khata/i);
    // the customer is not told who the helper is
    expect(JSON.stringify(await db.rpc(c, 'get_order', { p_order: o.id }))).not.toMatch(/Rahul|helper_id|delivered_by/);
  });

  it('takes it out, delivers it and records the money; the bill and the totals follow', async () => {
    const h = await helper();
    const a = await packed(await buyer());
    const b = await packed(await buyer('9876500001', 'Suresh'));
    for (const o of [a, b]) await assign(o.id, h.id);
    await db.rpc(h.who, 'helper_set_status', { p_order: a.id, p_to: 'out_for_delivery' });
    await expect(db.rpc(h.who, 'helper_deliver', { p_order: a.id, p_method: 'khata' })).rejects.toThrow(/bad_payment/);
    let v = await db.rpc<HelperView>(h.who, 'helper_deliver', { p_order: a.id, p_method: 'cash' });
    v = await db.rpc<HelperView>(h.who, 'helper_deliver', { p_order: a.id, p_method: 'cash' }); // twice: one bill
    expect(v).toMatchObject({ cash_today: 4700, upi_today: 0 });
    expect(v.done).toMatchObject([{ id: a.id, phone: '', address: '', method: 'cash' }]);
    await db.rpc(h.who, 'helper_set_status', { p_order: b.id, p_to: 'out_for_delivery' });
    v = await db.rpc<HelperView>(h.who, 'helper_deliver', { p_order: b.id, p_method: 'upi' });
    expect(v).toMatchObject({ cash_today: 4700, upi_today: 4700, open: [] });
    const pays = await db.rows<{ method: string; confirmed_by_owner: boolean }>(shop.owner, 'select method, confirmed_by_owner from payments order by method');
    expect(pays).toEqual([{ method: 'cash', confirmed_by_owner: true }, { method: 'upi', confirmed_by_owner: false }]); // the owner still checks the UPI app
    expect((await db.rows<{ created_by: string }>(shop.owner, 'select created_by from bills'))[0]!.created_by).toBe(h.id);
    expect(await db.rpc<HelperRow[]>(shop.owner, 'owner_helpers')).toMatchObject([{ name: 'Rahul', open: 0, delivered_today: 2, cash_today: 4700, upi_today: 4700 }]);
  });

  it('cannot touch other orders, the shop data, reports, khata or owner functions', async () => {
    const h = await helper();
    const o = await packed(await buyer());
    const not = /not yours|forbidden|permission denied|Not signed in|Not allowed/;
    await expect(db.rpc(h.who, 'helper_set_status', { p_order: o.id, p_to: 'out_for_delivery' })).rejects.toThrow(not);
    await expect(db.rpc(h.who, 'helper_deliver', { p_order: o.id, p_method: 'cash' })).rejects.toThrow(not);
    await assign(o.id, h.id);
    await expect(db.rpc(h.who, 'helper_set_status', { p_order: o.id, p_to: 'rejected' })).rejects.toThrow(/bad_state/);
    for (const [fn, args] of [
      ['sync_pull', { p_since: 0 }], ['sync_push', { p_rows: [] }], ['owner_get_settings', {}], ['owner_helpers', {}], ['owner_online_report', { p_from: today, p_to: today }],
      ['owner_set_status', { p_order: o.id, p_to: 'rejected', p_reason: 'x' }], ['owner_edit_order', { p_order: o.id, p_edits: [{ item_id: o.items[0]!.id, qty: 0 }] }],
      ['owner_deliver_order', { p_order: o.id, p_payments: [] }], ['owner_assign_delivery', { p_order: o.id, p_helper: h.id }],
      ['owner_add_helper', { p_user: h.who.uid, p_email: 'rahul@example.com', p_name: 'X' }], ['owner_set_helper', { p_helper: h.id, p_active: true }],
      ['owner_join_requests', {}],
    ] as [string, Record<string, unknown>][]) await expect(db.rpc(h.who, fn, args), fn).rejects.toThrow(not);
    await expect(db.rpc(h.who, 'get_order', { p_order: o.id })).rejects.toThrow(/not_found/);
    expect(await db.rpc<unknown[]>(h.who, 'owner_list_orders', { p_group: 'active' })).toEqual([]);
    expect(await db.rpc(h.who, 'whoami')).toMatchObject({ role: null, shop_id: null });
    for (const t of ['products', 'bills', 'bill_items', 'payments', 'customers', 'khata_entries', 'expenses', 'cash_closings', 'orders', 'order_items', 'users', 'shops', 'memberships', 'shop_rules']) {
      expect([t, await db.rows(h.who, `select * from public.${t}`)]).toEqual([t, []]);
    }
    for (const t of ['helpers', 'delivery_slot_counts', 'gateway_payments', 'join_requests']) {
      await expect(db.rows(h.who, `select * from public.${t}`).then((r) => { if (r.length) throw new Error('leak'); throw new Error('permission denied'); })).rejects.toThrow(/permission denied/);
    }
  });

  it('a stopped helper is out at once and their open deliveries are free again; allowing brings them back', async () => {
    const h = await helper();
    const o = await packed(await buyer());
    await assign(o.id, h.id);
    expect(await db.rpc<HelperRow[]>(shop.owner, 'owner_set_helper', { p_helper: h.id, p_active: false })).toMatchObject([{ active: false, open: 0 }]);
    expect(await deliveries(h.who)).toBeNull();
    await expect(db.rpc(h.who, 'helper_deliver', { p_order: o.id, p_method: 'cash' })).rejects.toThrow(/forbidden/);
    await expect(assign(o.id, h.id)).rejects.toThrow(/Helper not found/);
    await db.rpc(shop.owner, 'owner_set_helper', { p_helper: h.id, p_active: true });
    expect(await deliveries(h.who)).toMatchObject({ name: 'Rahul', open: [] });
  });

  it('only a real login with that email can be added, and only once; strangers get nothing', async () => {
    const who = await db.account({ email: 'x@example.com' });
    const add = (p_user: string, p_email: string) => db.rpc(shop.owner, 'owner_add_helper', { p_user, p_email, p_name: 'X' });
    await expect(add(randomUUID(), 'x@example.com')).rejects.toThrow(/not_found/);
    await expect(add(who.uid, 'other@example.com')).rejects.toThrow(/not_found/);
    await expect(add((shop.owner as { uid: string }).uid, 'owner@example.com')).rejects.toThrow(/taken/);
    await add(who.uid, 'X@example.com');
    await expect(add(who.uid, 'x@example.com')).rejects.toThrow(/taken/);
    expect(await deliveries(await db.account({ email: 'y@example.com' }))).toBeNull();
    await expect(deliveries(null)).rejects.toThrow(/permission denied/);
  });
});
