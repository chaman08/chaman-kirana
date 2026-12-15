/** 0014: member prices in the cloud are the same as on the phone, and the cost price never reaches a customer. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_RULES, memberPriceOf, type PricedItem } from '../../src/lib/pricing';
import { base, customer, customerShop, firstSlot, freshDb, productRow, push, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
beforeEach(async () => { db = await freshDb(); shop = await customerShop(db); });

const rulesRow = (x: Record<string, unknown>) => ({ ...base(shop.shopId, { id: shop.shopId }), ...x });
const membership = (customer_id: string) => base(shop.shopId, { customer_id, plan_id: null, start_date: '2026-12-01', paid_until: '2026-12-31', cancelled_at: null });

describe('member price', () => {
  it('SQL and the phone work out the same price', async () => {
    const items: (PricedItem & { id: string })[] = [];
    for (const purchase_price of [0, 1, 6, 801, 2720, 99_999]) {
      for (const unit of ['pcs', 'kg', 'g'] as const) {
        for (const is_perishable of [false, true]) {
          for (const [member_price, perishable_margin_bp] of [[null, null], [null, 1234], [null, 0], [700, null]] as const) {
            items.push({ id: randomUUID(), purchase_price, selling_price: Math.max(8, Math.round(purchase_price * 1.2)), unit, is_perishable, member_price, perishable_margin_bp });
          }
        }
      }
    }
    const sent = await push(db, shop.owner, items.map((i) => ['products', productRow(shop.shopId, { ...i })]));
    expect(sent.every((r) => r.ok)).toBe(true);
    for (const rules of [DEFAULT_RULES, { perishable_margin_bp: 733, member_round_to: 100, grace_days: 3 }]) {
      if (rules !== DEFAULT_RULES) expect(await push(db, shop.owner, [['shop_rules', rulesRow({ ...rules })]])).toMatchObject([{ ok: true }]);
      const rows = await db.rows<{ id: string; member_price: string }>(null, 'select id, member_price from public_catalogue');
      const sql = new Map(rows.map((r) => [r.id, Number(r.member_price)]));
      for (const i of items) expect(sql.get(i.id), JSON.stringify(i)).toBe(memberPriceOf(i, rules));
    }
  });

  it('a customer sees the member price, never the cost, margin or who is a member', async () => {
    await push(db, shop.owner, [['memberships', membership(randomUUID())]]);
    const guest = await customer(db, shop.shopId);
    for (const who of [null, guest]) {
      const [row] = await db.rows(who, 'select * from public_catalogue where id = $1', [shop.salt]);
      expect(Number(row!.member_price)).toBe(2200);
      expect(Object.keys(row!).filter((k) => /cost|purchase|margin|perishable/.test(k))).toEqual([]);
    }
    for (const t of ['shop_rules', 'membership_plans', 'memberships', 'membership_payments']) {
      expect(await db.rows(guest, `select id from ${t}`), t).toEqual([]);
      await expect(db.rows(null, `select id from ${t}`), t).rejects.toThrow(/permission denied/);
      await expect(db.rows(shop.owner, `delete from ${t}`), t).rejects.toThrow(/permission denied/);
    }
  });
});

describe('target income (0019)', () => {
  it('starts at ₹50,000, reaches the owner\'s other phones, and nobody else can read it', async () => {
    await push(db, shop.owner, [['shop_rules', rulesRow({})]]);
    const read = async () => Number((await db.rows<{ target_income: number }>(shop.owner, 'select target_income from shop_rules'))[0]!.target_income);
    expect(await read()).toBe(5_000_000);
    const later = (n: number, s: number) => ({ ...rulesRow({ target_income: n }), updated_at: new Date(Date.now() + s * 1000).toISOString() });
    expect(await push(db, shop.owner, [['shop_rules', later(3_000_000, 5)]])).toMatchObject([{ ok: true }]);
    expect(await read()).toBe(3_000_000);
    expect(JSON.stringify(await db.rpc(shop.owner, 'sync_pull', { p_since: 0 }))).toContain('"target_income":3000000');
    expect(await push(db, shop.owner, [['shop_rules', later(0, 9)]])).toMatchObject([{ ok: false }]);
    const guest = await customer(db, shop.shopId);
    expect(await db.rows(guest, 'select target_income from shop_rules')).toEqual([]);
    await expect(db.rows(null, 'select target_income from shop_rules')).rejects.toThrow(/permission denied/);
    for (const who of [null, guest]) expect(JSON.stringify(await db.rpc(who, 'get_shop_public', { p_shop: shop.shopId }))).not.toContain('target');
  });
});

describe('sync and online bills', () => {
  it('memberships and payments arrive; a payment cannot be changed afterwards', async () => {
    const m = membership(randomUUID());
    const pay = base(shop.shopId, { membership_id: m.id, customer_id: m.customer_id, plan_id: null, receipt_no: 'M-1', amount: 9900, method: 'cash',
      paid_on: '2026-12-01', period_from: '2026-12-01', period_to: '2026-12-31', note: '' });
    expect((await push(db, shop.owner, [['memberships', m], ['membership_payments', pay]])).every((r) => r.ok)).toBe(true);
    await push(db, shop.owner, [['membership_payments', { ...pay, amount: 100, updated_at: '2026-12-05T10:00:00.000Z' }]]);
    const [row] = await db.rows<{ amount: string }>('service', 'select amount from membership_payments');
    expect(Number(row!.amount)).toBe(9900);
  });

  it('an online order is billed at the regular price and remembers both prices', async () => {
    const c = await customer(db, shop.shopId);
    const placed = await db.rpc<PlaceResult>(c, 'place_order', { p_shop: shop.shopId, p_request: {
      client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop', lines: [{ product_id: shop.salt, qty: 1000 }] } });
    const o = placed.order!;
    const full = await db.rpc<{ pickup_code: string }>(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'accepted' });
    expect(full).toBeTruthy();
    await db.rpc(shop.owner, 'owner_set_status', { p_order: o.id, p_to: 'ready' });
    await db.rpc(shop.owner, 'owner_collect_order', { p_order: o.id, p_code: o.pickup_code, p_payments: [{ method: 'cash', amount: 2700 }] });
    const [it] = await db.rows('service', 'select i.*, b.price_tier from bill_items i join bills b on b.id = i.bill_id');
    expect(it).toMatchObject({ price_tier: 'regular', is_perishable: false });
    expect([it!.unit_price, it!.regular_price, it!.member_price].map(Number)).toEqual([2700, 2700, 2200]);
  });
});
