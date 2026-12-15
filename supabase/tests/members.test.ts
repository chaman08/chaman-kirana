/** 0015: joining, linking an app account to a member, and member prices online. The database decides, never the phone. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, istDate } from '../../src/lib/dates';
import { base, customer, customerShop, firstSlot, freshDb, push, type Actor, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
let plan: Record<string, unknown>;
const today = istDate();
beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db);
  plan = base(shop.shopId, { name: 'Monthly', monthly_fee: 29900, active: true });
  await push(db, shop.owner, [['membership_plans', plan]]);
});

interface Me { status: string; linked: boolean; paid_until?: string; member_until?: string; cancelled?: boolean; saved_month?: number; saved_total?: number; member_code?: string; request: { status: string; reason: string; fee: number } | null }
const me = (c: Actor) => db.rpc<Me | null>(c, 'my_membership', { p_shop: shop.shopId });
const ask = (c: Actor, kind = 'join') => db.rpc<Me>(c, 'request_membership', { p_shop: shop.shopId, p_kind: kind, p_plan: kind === 'join' ? plan.id : null });
const requests = () => db.rpc<{ id: string; name: string; phone: string; kind: string }[]>(shop.owner, 'owner_join_requests');
const price = async (c: Actor) => (await db.rpc<{ price: number }[]>(c, 'check_cart', { p_shop: shop.shopId, p_lines: [{ product_id: shop.salt, qty: 1000 }] }))[0]!.price;
const order = async (c: Actor, qty = 1000) => db.rpc<PlaceResult>(c, 'place_order', { p_shop: shop.shopId, p_request: {
  client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop', lines: [{ product_id: shop.salt, qty }] } });

/** The shop's own customer record with a membership, sent from the owner's phone. */
async function member(paid_until = addDays(today, 20), phone = '9876543210') {
  const cust = base(shop.shopId, { name: 'Ramesh', phone, address: '', credit_limit: null, notes: '', member_code: 'CKMABCDEFGH' });
  const ship = base(shop.shopId, { customer_id: cust.id, plan_id: plan.id, start_date: addDays(today, -40), paid_until, cancelled_at: null, cycle_day: 10 });
  expect((await push(db, shop.owner, [['customers', cust], ['memberships', ship]])).every((r) => r.ok)).toBe(true);
  return { cust, ship };
}
async function joined(paid_until?: string) {
  const c = await customer(db, shop.shopId);
  const rec = await member(paid_until);
  await ask(c);
  await db.rpc(shop.owner, 'owner_decide_join', { p_request: (await requests())[0]!.id, p_action: 'approve', p_customer: rec.cust.id });
  return { c, ...rec };
}

describe('joining', () => {
  it('ask → owner approves → member prices in the cart and in the order', async () => {
    const c = await customer(db, shop.shopId);
    await expect(me(null)).rejects.toThrow(/permission denied/); // not signed in
    expect(await me(c)).toMatchObject({ status: 'none', linked: false, request: null });
    expect((await ask(c)).request).toMatchObject({ status: 'pending', fee: 29900 });
    await ask(c); // twice: still one request
    expect(await requests()).toMatchObject([{ name: 'Ramesh', phone: '9876543210', kind: 'join' }]);
    expect(await price(c)).toBe(2700);

    const { cust } = await member();
    expect(await price(c)).toBe(2700); // same phone number, but the owner has not said yes
    await db.rpc(shop.owner, 'owner_decide_join', { p_request: (await requests())[0]!.id, p_action: 'approve', p_customer: cust.id });
    expect(await requests()).toEqual([]);
    expect(await me(c)).toMatchObject({ status: 'active', linked: true, paid_until: addDays(today, 20), member_until: addDays(today, 23), member_code: 'CKMABCDEFGH', request: null });
    expect(await price(c)).toBe(2200);
    expect(await price(null)).toBe(2700);
    const placed = await order(c, 2000);
    expect(placed.order!.grand_total).toBe(4400);
  });

  it('refusing shows the reason; a customer can take a request back; an old plan is refused', async () => {
    const c = await customer(db, shop.shopId);
    await ask(c);
    await db.rpc(shop.owner, 'owner_decide_join', { p_request: (await requests())[0]!.id, p_action: 'reject', p_reason: 'Please come to the shop' });
    expect((await me(c))!.request).toMatchObject({ status: 'rejected', reason: 'Please come to the shop' });
    await ask(c, 'link');
    expect(await requests()).toMatchObject([{ kind: 'link' }]);
    const id = (await requests())[0]!.id;
    await db.rpc(c, 'cancel_membership_request', { p_shop: shop.shopId });
    expect(await requests()).toEqual([]);
    await expect(db.rpc(shop.owner, 'owner_decide_join', { p_request: id, p_action: 'approve', p_customer: (await member()).cust.id })).rejects.toThrow(/took this request back/);
    await push(db, shop.owner, [['membership_plans', { ...plan, active: false, updated_at: new Date().toISOString() }]]);
    await expect(ask(c)).rejects.toThrow(/bad_plan/);
  });

  it('only the owner can see and decide requests, and only for their own customers', async () => {
    const c = await customer(db, shop.shopId);
    await ask(c);
    const id = (await requests())[0]!.id;
    const stranger = await db.account({ email: 'stranger@example.com' });
    for (const who of [null, c, stranger]) {
      await expect(db.rpc(who, 'owner_join_requests')).rejects.toThrow();
      await expect(db.rpc(who, 'owner_decide_join', { p_request: id, p_action: 'approve', p_customer: randomUUID() })).rejects.toThrow();
      await expect(db.rpc(who, 'owner_unlink_account', { p_account: randomUUID() })).rejects.toThrow();
      await expect(db.rows(who, 'select * from join_requests')).rejects.toThrow(/permission denied/);
    }
    // a customer record of some other shop is refused (one this cloud has not seen yet may still be on its way from the phone)
    const foreign = { shop: randomUUID(), customer: randomUUID() };
    await db.pg.query("insert into shops select (jsonb_populate_record(s, jsonb_build_object('id', $1::text, 'shop_id', $1::text))).* from shops s limit 1", [foreign.shop]);
    const mine = await member();
    await db.pg.query("insert into customers select (jsonb_populate_record(c, jsonb_build_object('id', $1::text, 'shop_id', $2::text))).* from customers c where c.id = $3", [foreign.customer, foreign.shop, mine.cust.id]);
    await expect(db.rpc(shop.owner, 'owner_decide_join', { p_request: id, p_action: 'approve', p_customer: foreign.customer })).rejects.toThrow(/not_found/);
    await expect(ask(null)).rejects.toThrow();
  });

  it('the owner can disconnect an app account', async () => {
    const { c, cust } = await joined();
    const [link] = await db.rpc<{ id: string }[]>(shop.owner, 'owner_member_links', { p_customer: cust.id });
    await db.rpc(shop.owner, 'owner_unlink_account', { p_account: link!.id });
    expect(await me(c)).toMatchObject({ status: 'none', linked: false });
    expect(await price(c)).toBe(2700);
  });
});

describe('the dates decide', () => {
  it('active, grace, ended', async () => {
    const { c, ship } = await joined(today);
    const until = async (paid_until: string, n: number, cancelled_at: string | null = null) => {
      await push(db, shop.owner, [['memberships', { ...ship, paid_until, cancelled_at, updated_at: new Date(Date.now() + n * 60_000).toISOString() }]]);
      return [(await me(c))!.status, await price(c)];
    };
    expect([(await me(c))!.status, await price(c)]).toEqual(['active', 2200]);
    expect(await until(addDays(today, -1), 1)).toEqual(['grace', 2200]);
    expect(await until(addDays(today, -3), 2)).toEqual(['grace', 2200]);
    expect(await until(addDays(today, -4), 3)).toEqual(['expired', 2700]);
    expect(await until(addDays(today, -1), 4, new Date().toISOString())).toEqual(['expired', 2700]); // cancelled: no grace days
  });

  it('a customer cancels: prices stay until the paid date, and an old copy from a phone cannot undo it', async () => {
    const { c, ship } = await joined();
    expect(await db.rpc<Me>(c, 'cancel_my_membership', { p_shop: shop.shopId })).toMatchObject({ status: 'active', cancelled: true, member_until: addDays(today, 20) });
    expect(await price(c)).toBe(2200);
    const later = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
    await push(db, shop.owner, [['memberships', { ...ship, last_reminded_on: today, updated_at: later(1) }]]);
    expect(await me(c)).toMatchObject({ cancelled: true });
    await push(db, shop.owner, [['memberships', { ...ship, paid_until: addDays(today, 50), updated_at: later(2) }]]); // a new fee
    expect(await me(c)).toMatchObject({ cancelled: false, paid_until: addDays(today, 50) });
    const other = await customer(db, shop.shopId, '9811111111', 'Sita');
    await expect(db.rpc(other, 'cancel_my_membership', { p_shop: shop.shopId })).rejects.toThrow(/not_member/);
  });
});

describe('orders and savings', () => {
  it('the bill is in the member\'s name with both prices, and the saving is counted', async () => {
    const { c, cust } = await joined();
    const o = (await order(c, 2000)).order!;
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'ready' });
    await db.rpc(shop.owner, 'owner_collect_order', { p_order: o.id, p_code: o.pickup_code, p_payments: [{ method: 'cash', amount: 4400 }] });
    const [row] = await db.rows('service', 'select b.price_tier, b.customer_id, i.unit_price, i.regular_price, i.member_price from bills b join bill_items i on i.bill_id = b.id');
    expect(row).toMatchObject({ price_tier: 'member', customer_id: cust.id });
    expect([row!.unit_price, row!.regular_price, row!.member_price].map(Number)).toEqual([2200, 2700, 2200]);
    expect(await me(c)).toMatchObject({ saved_month: 1000, saved_total: 1000 });
  });

  it('an order keeps its prices when the membership ends before pickup', async () => {
    const { c, ship } = await joined();
    const o = (await order(c)).order!;
    await push(db, shop.owner, [['memberships', { ...ship, paid_until: addDays(today, -30), updated_at: new Date(Date.now() + 60_000).toISOString() }]]);
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });
    const [row] = await db.rows<{ grand_total: string; price_tier: string }>('service', 'select grand_total, price_tier from orders');
    expect([Number(row!.grand_total), row!.price_tier]).toEqual([2200, 'member']);
  });
});

describe('privacy', () => {
  it('my data includes the membership; deleting disconnects it and keeps the shop\'s fee records', async () => {
    const { c } = await joined();
    expect(JSON.stringify(await db.rpc(c, 'export_my_data', { p_shop: shop.shopId }))).toContain(addDays(today, 20));
    await db.rpc(c, 'delete_my_data', { p_shop: shop.shopId });
    expect(await me(c)).toBeNull();
    expect(await price(c)).toBe(2700);
    expect(await db.rows('service', 'select id from join_requests')).toEqual([]);
    expect(await db.rows('service', 'select id from memberships')).toHaveLength(1);
  });
  it('the plans on offer are public; nothing else about members is', async () => {
    const pub = await db.rpc<{ plans: unknown[] }>(null, 'get_shop_public', { p_shop: shop.shopId });
    expect(pub.plans).toEqual([{ id: plan.id, name: 'Monthly', monthly_fee: 29900 }]);
    expect(JSON.stringify(pub)).not.toMatch(/margin|grace|purchase|cost/);
  });
});
