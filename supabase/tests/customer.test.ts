/** Phase 1b: customer catalogue, orders, one true stock, self checkout, and who can see what. Real queries, real Postgres. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { customer, customerShop, firstSlot, freshDb, push, type OrderJson, type PlaceResult, type TestDb } from './harness';

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
beforeEach(async () => {
  db = await freshDb();
  shop = await customerShop(db);
});

type Cat = { id: string; availability: string; selling_price: number; [k: string]: unknown };
const catalogue = async (actor: Parameters<TestDb['rpc']>[0] = null) =>
  db.rpc<Cat[]>(actor, 'get_catalogue', { p_shop: shop.shopId });
const label = async (id: string) => (await catalogue()).find((p) => p.id === id)?.availability;

async function order(c: { uid: string; anonymous: boolean }, lines: { product_id: string; qty: number; price?: number }[], extra: Record<string, unknown> = {}) {
  return db.rpc<PlaceResult>(c, 'place_order', {
    p_shop: shop.shopId,
    p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), payment_choice: 'at_shop', lines, ...extra },
  });
}

describe('public catalogue', () => {
  it('anyone can read it, and it never shows cost price, stock numbers or hidden items', async () => {
    const rows = await catalogue(null);
    expect(rows.map((r) => r.id).sort()).toEqual([shop.salt, shop.rice].sort());
    for (const r of rows) {
      expect(r).not.toHaveProperty('purchase_price');
      expect(r).not.toHaveProperty('stock_qty');
      expect(r).not.toHaveProperty('hold_back_qty');
    }
    const cols = await db.rows<{ column_name: string }>('service',
      `select column_name from information_schema.columns where table_name = 'public_catalogue'`);
    expect(cols.map((c) => c.column_name)).not.toEqual(expect.arrayContaining(['purchase_price']));
    expect(cols.map((c) => c.column_name)).not.toEqual(expect.arrayContaining(['stock_qty']));
    // the view is the only way in: the products table itself stays closed
    await expect(db.rows(null, 'select * from products')).rejects.toThrow(/permission denied/);
    expect(await db.rows(null, 'select id from public_catalogue')).toHaveLength(2);
    await expect(db.rows(null, `update public_catalogue set selling_price = 1`)).rejects.toThrow(/permission denied|cannot update/);
  });

  it('shop details are public', async () => {
    const s = await db.rpc<{ shop: { name: string }; settings: { accepting_orders: boolean }; open_now: boolean }>(null, 'get_shop_public', { p_shop: shop.shopId });
    expect(s.shop.name).toBe('Chaman Kirana Stores');
    expect(s.settings.accepting_orders).toBe(true);
    expect(s.open_now).toBe(true);
  });

  it('labels: In stock → Few left → Out of stock, keeping the hold-back', async () => {
    // salt: 10 in stock, hold back 1 → 9 available, few-left level 3
    expect(await label(shop.salt)).toBe('in');
    const c = await customer(db, shop.shopId);
    expect((await order(c, [{ product_id: shop.salt, qty: 6000 }])).result).toBe('ok'); // 3 left
    expect(await label(shop.salt)).toBe('few');
    const c2 = await customer(db, shop.shopId, '9876500000');
    expect((await order(c2, [{ product_id: shop.salt, qty: 3000 }])).result).toBe('ok'); // 0 left (1 held back)
    expect(await label(shop.salt)).toBe('out');
  });
});

describe('placing a pickup order', () => {
  it('uses the price in the database, not the one the phone sends', async () => {
    const c = await customer(db, shop.shopId);
    const res = await order(c, [{ product_id: shop.salt, qty: 2000, price: 1 }]);
    expect(res.result).toBe('changed');
    expect(res.changes![0]).toMatchObject({ change: 'price' });
    expect(await db.rows('service', 'select * from orders')).toHaveLength(0);

    const ok = await order(c, [{ product_id: shop.salt, qty: 2000 }, { product_id: shop.rice, qty: 750 }]);
    expect(ok.result).toBe('ok');
    // 2 × ₹27 + 0.75 kg × ₹60 = ₹54 + ₹45 = ₹99
    expect(ok.order!.subtotal).toBe(9900);
    expect(ok.order!.grand_total).toBe(9900);
    expect(ok.order!.pickup_code).toMatch(/^\d{4}$/);
  });

  it('is idempotent: the same request twice makes one order and one set of reservations', async () => {
    const c = await customer(db, shop.shopId);
    const req = { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), lines: [{ product_id: shop.salt, qty: 1000 }] };
    const a = await db.rpc<PlaceResult>(c, 'place_order', { p_shop: shop.shopId, p_request: req });
    const b = await db.rpc<PlaceResult>(c, 'place_order', { p_shop: shop.shopId, p_request: req });
    expect(b.repeat).toBe(true);
    expect(b.order!.id).toBe(a.order!.id);
    expect(await db.rows('service', 'select * from orders')).toHaveLength(1);
    expect(await db.rows('service', 'select * from stock_reservations')).toHaveLength(1);
  });

  it('two customers racing for the last units: only one gets them', async () => {
    const a = await customer(db, shop.shopId, '9000000001');
    const b = await customer(db, shop.shopId, '9000000002');
    // 9 available. Both ask for 6 at the same moment.
    const [ra, rb] = await Promise.all([order(a, [{ product_id: shop.salt, qty: 6000 }]), order(b, [{ product_id: shop.salt, qty: 6000 }])]);
    expect([ra.result, rb.result].sort()).toEqual(['changed', 'ok']);
    const loser = ra.result === 'changed' ? ra : rb;
    expect(loser.changes![0]).toMatchObject({ product_id: shop.salt, change: 'short' });
    const [held] = await db.rows<{ sum: string }>('service', `select sum(qty) from stock_reservations where status = 'active'`);
    expect(Number(held!.sum)).toBe(6000);
  });

  it('refuses when ordering is off, the slot is full, the profile is missing, or a visitor calls', async () => {
    const c = await customer(db, shop.shopId);
    await db.rpc(shop.owner, 'owner_save_settings', { p: { max_orders_per_slot: 1 } });
    expect((await order(c, [{ product_id: shop.salt, qty: 1000 }])).result).toBe('ok');
    await expect(order(c, [{ product_id: shop.salt, qty: 1000 }])).rejects.toThrow(/slot_full/);

    await db.rpc(shop.owner, 'owner_save_settings', { p: { accepting_orders: false } });
    await expect(order(c, [{ product_id: shop.salt, qty: 1000 }])).rejects.toThrow(/not_accepting/);

    const noProfile = await db.account({ anonymous: true });
    await db.rpc(shop.owner, 'owner_save_settings', { p: { accepting_orders: true, max_orders_per_slot: 50 } });
    await expect(order(noProfile, [{ product_id: shop.salt, qty: 1000 }])).rejects.toThrow(/no_profile/);
    await expect(db.rpc(null, 'place_order', { p_shop: shop.shopId, p_request: {} })).rejects.toThrow(/permission denied/);
  });

  it('rejects bad input: fractions of a packet, tiny loose amounts, hidden products', async () => {
    const c = await customer(db, shop.shopId);
    await expect(order(c, [{ product_id: shop.salt, qty: 1500 }])).rejects.toThrow(/bad_qty/);
    await expect(order(c, [{ product_id: shop.rice, qty: 10 }])).rejects.toThrow(/bad_qty/);
    await expect(order(c, [{ product_id: shop.salt, qty: -1000 }])).rejects.toThrow(/bad_qty/);
    const r = await order(c, [{ product_id: shop.hidden, qty: 1000 }]);
    expect(r).toMatchObject({ result: 'changed', changes: [{ change: 'gone' }] });
  });

  it('rate limits order attempts per customer', async () => {
    const c = await customer(db, shop.shopId);
    await db.rpc(shop.owner, 'owner_save_settings', { p: { max_orders_per_slot: 50 } });
    // the open-orders limit (0012) would stop this first; raise it to reach the hourly rate limit
    await db.rpc(shop.owner, 'owner_save_order_guard', { p: { max_open_per_customer: 20, max_open_per_guest: 20 } });
    for (let i = 0; i < 5; i++) expect((await order(c, [{ product_id: shop.rice, qty: 250 }])).result).toBe('ok');
    await expect(order(c, [{ product_id: shop.rice, qty: 250 }])).rejects.toThrow(/rate_limited/);
  });

  it('needs consent before saving name and phone, and checks the phone number', async () => {
    const c = await db.account({ anonymous: true });
    await expect(db.rpc(c, 'save_profile', { p_shop: shop.shopId, p_name: 'Ram', p_phone: '9876543210' })).rejects.toThrow(/consent_required/);
    await expect(db.rpc(c, 'save_profile', { p_shop: shop.shopId, p_name: 'Ram', p_phone: '12345', p_consent: { version: 'v1', lang: 'hi' } }))
      .rejects.toThrow(/bad_phone/);
    const p = await db.rpc<{ phone: string }>(c, 'save_profile', { p_shop: shop.shopId, p_name: 'Ram', p_phone: '+91 98765 43210', p_consent: { version: 'v1', lang: 'hi' } });
    expect(p.phone).toBe('9876543210');
    const [consent] = await db.rows<{ lang: string; accepted_at: string }>('service', 'select * from consents');
    expect(consent).toMatchObject({ lang: 'hi' });
    expect(consent!.accepted_at).toBeTruthy();
  });
});

describe('reservations expire', () => {
  it('an order not collected in time expires and its stock comes back', async () => {
    const c = await customer(db, shop.shopId);
    const r = await order(c, [{ product_id: shop.salt, qty: 9000 }]);
    expect(await label(shop.salt)).toBe('out');
    await db.pg.exec(`update orders set expires_at = now() - interval '1 second'; update stock_reservations set expires_at = now() - interval '1 second'`);
    // even before the scheduler runs, expired holds don't count
    expect(await label(shop.salt)).toBe('in');
    await expect(db.rpc(c, 'expire_reservations')).rejects.toThrow(/permission denied/);
    expect(await db.rpc('service', 'expire_reservations')).toBe(1);
    const o = await db.rpc<OrderJson>(c, 'get_order', { p_order: r.order!.id });
    expect(o.status).toBe('expired');
    expect(o.events.at(-1)).toMatchObject({ to: 'expired', actor: 'system' });
  });
});

describe('owner handles a pickup order to a normal bill', () => {
  it('accept → weigh (small change) → weigh (over 10%, customer confirms) → ready → collect → bill, stock, pull', async () => {
    const c = await customer(db, shop.shopId);
    const placed = (await order(c, [{ product_id: shop.salt, qty: 2000 }, { product_id: shop.rice, qty: 1000 }])).order!;
    expect(placed.grand_total).toBe(11400); // 54 + 60
    const riceItem = placed.items.find((i) => i.product_id === shop.rice)!;

    await db.rpc(shop.owner, 'owner_set_status', { p_order: placed.id, p_to: 'accepted' });
    // the customer can still cancel now… but not after packing starts
    await db.rpc(shop.owner, 'owner_set_status', { p_order: placed.id, p_to: 'packing' });
    await expect(db.rpc(c, 'cancel_my_order', { p_order: placed.id })).rejects.toThrow(/too_late/);

    // weighed 1.050 kg: ₹63, total ₹117 (+2.6%) → just a notice
    let o = await db.rpc<OrderJson>(shop.owner, 'owner_edit_order', { p_order: placed.id, p_edits: [{ item_id: riceItem.id, qty: 1050 }] });
    expect(o.status).toBe('packing');
    expect(o.grand_total).toBe(11700);
    // weighed 1.300 kg: ₹78, total ₹132 (+15.8%) → customer must confirm
    o = await db.rpc<OrderJson>(shop.owner, 'owner_edit_order', { p_order: placed.id, p_edits: [{ item_id: riceItem.id, qty: 1300 }] });
    expect(o.status).toBe('awaiting_confirmation');
    await expect(db.rpc(shop.owner, 'owner_set_status', { p_order: placed.id, p_to: 'ready' })).rejects.toThrow(/bad_state/);
    o = await db.rpc<OrderJson>(c, 'confirm_revised_total', { p_order: placed.id, p_accept: true });
    expect(o.status).toBe('packing');
    expect(o.confirmed_total).toBe(13200);

    await db.rpc(shop.owner, 'owner_set_status', { p_order: placed.id, p_to: 'ready' });
    await expect(db.rpc(shop.owner, 'owner_collect_order', { p_order: placed.id, p_code: '0000' === placed.pickup_code ? '1111' : '0000', p_payments: [{ method: 'cash', amount: 13200 }] }))
      .rejects.toThrow(/bad_code/);
    await expect(db.rpc(shop.owner, 'owner_collect_order', { p_order: placed.id, p_code: placed.pickup_code, p_payments: [{ method: 'cash', amount: 100 }] }))
      .rejects.toThrow(/bad_payment/);
    o = await db.rpc<OrderJson>(shop.owner, 'owner_collect_order', {
      p_order: placed.id, p_code: placed.pickup_code, p_payments: [{ method: 'cash', amount: 10000 }, { method: 'upi', amount: 3200 }],
    });
    expect(o.status).toBe('collected');
    expect(o.bill_no).toMatch(/^CK-\d{6}-W001$/);

    const [bill] = await db.rows<{ source: string; status: string; grand_total: string; order_id: string }>('service', 'select * from bills');
    expect(bill).toMatchObject({ source: 'online_pickup', status: 'paid', order_id: placed.id });
    expect(Number(bill!.grand_total)).toBe(13200);
    const items = await db.rows<{ qty: string; cost_price_snapshot: string }>('service', 'select * from bill_items order by qty');
    expect(items.map((i) => Number(i.qty))).toEqual([1300, 2000]);
    expect(items.map((i) => Number(i.cost_price_snapshot)).sort()).toEqual([2200, 5000]);
    expect(await db.rows('service', 'select * from payments')).toHaveLength(2);
    const stock = await db.rows<{ id: string; stock_qty: string }>('service', 'select id, stock_qty from products');
    expect(Number(stock.find((p) => p.id === shop.salt)!.stock_qty)).toBe(8000);
    expect(Number(stock.find((p) => p.id === shop.rice)!.stock_qty)).toBe(18_700);
    expect(await db.rows('service', `select * from stock_reservations where status = 'consumed'`)).toHaveLength(2);

    // the owner's phone pulls the online bill like any other row
    const pull = await db.rpc<{ rows: { t: string }[] }>(shop.owner, 'sync_pull', { p_since: 0 });
    const tables = pull.rows.map((r) => r.t);
    expect(tables).toEqual(expect.arrayContaining(['bills', 'bill_items', 'payments', 'stock_movements']));
  });

  it('a substitute replaces an item and its reservation', async () => {
    const c = await customer(db, shop.shopId);
    const placed = (await order(c, [{ product_id: shop.salt, qty: 1000 }])).order!;
    const o = await db.rpc<OrderJson>(shop.owner, 'owner_edit_order', {
      p_order: placed.id, p_edits: [{ substitute_for: placed.items[0]!.id, product_id: shop.rice, qty: 500 }],
    });
    expect(o.grand_total).toBe(3000);
    const res = await db.rows<{ product_id: string; status: string }>('service', 'select product_id, status from stock_reservations order by created_at');
    expect(res).toEqual([{ product_id: shop.salt, status: 'released' }, { product_id: shop.rice, status: 'active' }]);
  });

  it('reject needs a reason and gives the stock back', async () => {
    const c = await customer(db, shop.shopId);
    const placed = (await order(c, [{ product_id: shop.salt, qty: 9000 }])).order!;
    await expect(db.rpc(shop.owner, 'owner_set_status', { p_order: placed.id, p_to: 'rejected' })).rejects.toThrow(/reason_required/);
    await db.rpc(shop.owner, 'owner_set_status', { p_order: placed.id, p_to: 'rejected', p_reason: 'Out of stock' });
    expect(await label(shop.salt)).toBe('in');
  });
});

describe('self checkout', () => {
  async function tokens() {
    return db.rpc<{ poster_token: string; daily_token: string }>(shop.owner, 'owner_get_settings');
  }
  async function scanPay(c: { uid: string; anonymous: boolean }, token: string, lines: { product_id: string; qty: number }[]) {
    return db.rpc<PlaceResult>(c, 'place_order', { p_shop: shop.shopId, p_request: { client_request_id: randomUUID(), kind: 'self_checkout', token, lines } });
  }

  it('needs the shop QR token; one open cart; claim → owner verifies → self_checkout bill', async () => {
    const c = await customer(db, shop.shopId);
    await expect(scanPay(c, 'wrong', [{ product_id: shop.salt, qty: 1000 }])).rejects.toThrow(/bad_token/);
    const t = await tokens();
    const r = await scanPay(c, t.poster_token, [{ product_id: shop.salt, qty: 2000 }]);
    expect(r.order!.status).toBe('awaiting_payment');
    expect(r.order!.exit_code).toMatch(/^[A-Z2-9]{6}$/);
    await expect(scanPay(c, t.daily_token, [{ product_id: shop.salt, qty: 1000 }])).rejects.toThrow(/open_cart/);

    const claimed = await db.rpc<OrderJson>(c, 'claim_paid', { p_order: r.order!.id, p_upi_ref: '4123 5678 9012' });
    expect(claimed.status).toBe('payment_claimed');
    const queue = await db.rpc<OrderJson[]>(shop.owner, 'owner_list_orders', { p_group: 'self_checkout' });
    expect(queue.map((o) => o.id)).toEqual([r.order!.id]);

    const v = await db.rpc<OrderJson>(shop.owner, 'owner_review_self_checkout', { p_order: r.order!.id, p_action: 'verify' });
    expect(v.status).toBe('verified');
    const [bill] = await db.rows<{ source: string; status: string; public_code: string }>('service', 'select * from bills');
    expect(bill).toMatchObject({ source: 'self_checkout', status: 'verified', public_code: r.order!.exit_code });
    const [pay] = await db.rows<{ method: string; upi_ref: string; confirmed_by_owner: boolean }>('service', 'select * from payments');
    expect(pay).toMatchObject({ method: 'upi', upi_ref: '412356789012', confirmed_by_owner: true });
    // after verification a new cart is allowed
    expect((await scanPay(c, t.poster_token, [{ product_id: shop.salt, qty: 1000 }])).result).toBe('ok');
  });

  it('the app can check a scanned QR before the customer starts (yes/no only)', async () => {
    const t = await tokens();
    expect(await db.rpc(null, 'check_scan_token', { p_shop: shop.shopId, p_token: t.poster_token })).toEqual({ ok: true, enabled: true });
    expect(await db.rpc(null, 'check_scan_token', { p_shop: shop.shopId, p_token: t.daily_token })).toEqual({ ok: true, enabled: true });
    expect(await db.rpc(null, 'check_scan_token', { p_shop: shop.shopId, p_token: 'old' })).toEqual({ ok: false, enabled: true });
  });

  it('in the shop, the customer can buy what they hold even past the online hold-back; the price is still checked', async () => {
    const c = await customer(db, shop.shopId);
    const t = await tokens();
    // 10 salt in stock, 1 held back for online: a pickup order for 10 is refused, scan & pay for 10 is fine
    const pickup = await db.rpc<PlaceResult>(c, 'place_order', { p_shop: shop.shopId, p_request: {
      client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(db, shop.shopId), lines: [{ product_id: shop.salt, qty: 10000 }] } });
    expect(pickup.result).toBe('changed');
    const wrongPrice = await db.rpc<PlaceResult>(c, 'place_order', { p_shop: shop.shopId, p_request: {
      client_request_id: randomUUID(), kind: 'self_checkout', token: t.poster_token, lines: [{ product_id: shop.salt, qty: 10000, price: 2500 }] } });
    expect(wrongPrice.result).toBe('changed');
    const r = await scanPay(c, t.poster_token, [{ product_id: shop.salt, qty: 10000 }]);
    expect(r.result).toBe('ok');
    expect(r.order!.grand_total).toBe(27000);
  });

  it('rotating the QR makes old tokens useless', async () => {
    const c = await customer(db, shop.shopId);
    const old = await tokens();
    await db.rpc(shop.owner, 'owner_rotate_qr');
    await expect(scanPay(c, old.poster_token, [{ product_id: shop.salt, qty: 1000 }])).rejects.toThrow(/bad_token/);
  });

  it('daily value cap per phone', async () => {
    await db.rpc(shop.owner, 'owner_save_settings', { p: { self_checkout_daily_cap: 10000 } });
    const c = await customer(db, shop.shopId);
    const t = await tokens();
    const r = await scanPay(c, t.poster_token, [{ product_id: shop.salt, qty: 3000 }]); // ₹81
    await db.rpc(shop.owner, 'owner_review_self_checkout', { p_order: r.order!.id, p_action: 'verify' });
    await expect(scanPay(c, t.poster_token, [{ product_id: shop.salt, qty: 1000 }])).rejects.toThrow(/cap/);
  });

  it('owner can reject (with reason) or flag; unpaid carts expire after 15 minutes', async () => {
    const c = await customer(db, shop.shopId);
    const t = await tokens();
    const r = await scanPay(c, t.poster_token, [{ product_id: shop.salt, qty: 1000 }]);
    await db.rpc(shop.owner, 'owner_review_self_checkout', { p_order: r.order!.id, p_action: 'flag', p_note: 'amount looked wrong' });
    const o = await db.rpc<OrderJson & { checks: { flagged: boolean } }>(shop.owner, 'get_order', { p_order: r.order!.id });
    expect(o.checks.flagged).toBe(true);
    // the customer's view of the same order has no owner-only checks
    expect(await db.rpc(c, 'get_order', { p_order: r.order!.id })).not.toHaveProperty('checks');
    await db.pg.query(`update orders set expires_at = now() - interval '1 second'`);
    await db.rpc('service', 'expire_reservations');
    expect((await db.rpc<OrderJson>(c, 'get_order', { p_order: r.order!.id })).status).toBe('expired');
  });
});

describe('privacy between customers, and owner-only functions', () => {
  it('a customer sees only their own orders, never order checks or reservations', async () => {
    const a = await customer(db, shop.shopId, '9000000001', 'Asha');
    const b = await customer(db, shop.shopId, '9000000002', 'Bina');
    const oa = (await order(a, [{ product_id: shop.salt, qty: 1000 }])).order!;
    await order(b, [{ product_id: shop.salt, qty: 1000 }]);

    expect(await db.rows(a, 'select * from orders')).toHaveLength(1);
    expect(await db.rows(b, 'select * from order_items where order_id = $1', [oa.id])).toHaveLength(0);
    expect(await db.rows(b, 'select * from order_events where order_id = $1', [oa.id])).toHaveLength(0);
    expect(await db.rows(b, 'select * from customer_accounts')).toHaveLength(1);
    await expect(db.rpc(b, 'get_order', { p_order: oa.id })).rejects.toThrow(/not_found/);
    await expect(db.rpc(b, 'cancel_my_order', { p_order: oa.id })).rejects.toThrow(/not_found/);
    expect(await db.rows(a, 'select * from order_checks')).toHaveLength(0);
    expect(await db.rows(a, 'select * from stock_reservations')).toHaveLength(0);
    expect(await db.rows(a, 'select * from shop_settings')).toHaveLength(0);
    expect((await db.rpc<OrderJson[]>(a, 'get_my_orders', { p_shop: shop.shopId })).map((o) => o.id)).toEqual([oa.id]);
    // the owner sees both
    expect(await db.rows(shop.owner, 'select * from orders')).toHaveLength(2);
  });

  it('customers cannot write tables or call owner functions', async () => {
    const a = await customer(db, shop.shopId);
    const oa = (await order(a, [{ product_id: shop.salt, qty: 1000 }])).order!;
    await expect(db.rows(a, `update orders set grand_total = 1 where id = $1`, [oa.id])).rejects.toThrow(/permission denied/);
    await expect(db.rows(a, `insert into orders (id) values (gen_random_uuid())`)).rejects.toThrow(/permission denied/);
    await expect(db.rows(a, `delete from order_items`)).rejects.toThrow(/permission denied/);
    await expect(db.rpc(a, 'owner_set_status', { p_order: oa.id, p_to: 'accepted' })).rejects.toThrow(/forbidden/);
    await expect(db.rpc(a, 'owner_collect_order', { p_order: oa.id, p_code: oa.pickup_code, p_payments: [] })).rejects.toThrow(/forbidden/);
    await expect(db.rpc(a, 'owner_save_settings', { p: { accepting_orders: false } })).rejects.toThrow(/forbidden/);
    await expect(db.rpc(a, 'owner_get_settings')).rejects.toThrow(/forbidden/);
    await expect(push(db, a, [])).rejects.toThrow(/Not signed in as owner/);
  });

  it('staff can handle orders but not change shop settings', async () => {
    const staff = await db.account({ email: 's@x.in' });
    await db.pg.query(`insert into users (id, shop_id, auth_user_id, name, role) values (gen_random_uuid(), $1, $2, 'Staff', 'staff')`, [shop.shopId, staff.uid]);
    const a = await customer(db, shop.shopId);
    const oa = (await order(a, [{ product_id: shop.salt, qty: 1000 }])).order!;
    expect((await db.rpc<OrderJson>(staff, 'owner_set_status', { p_order: oa.id, p_to: 'accepted' })).status).toBe('accepted');
    await expect(db.rpc(staff, 'owner_save_settings', { p: { accepting_orders: false } })).rejects.toThrow(/forbidden/);
    expect(await db.rows(staff, 'select * from shop_settings')).toHaveLength(0);
  });
});

describe('money math in SQL matches the app', () => {
  it('rounds the same way as src/lib/money.ts', async () => {
    const { priceTimesQty, inclusiveTax, roundToRupee } = await import('../../src/lib/money');
    const cases: [number, number][] = [[2700, 1000], [6000, 1050], [4599, 333], [4599, 250], [1, 500], [1, 499], [9999, 1], [12345, 12345]];
    for (const [price, qty] of cases) {
      const { rows: [r] } = await db.pg.query<{ a: string; t: string; r: string }>(
        'select private.line_amount($1, $2) a, private.inclusive_tax($1, 1800) t, private.round_rupee($1) r', [price, qty]);
      expect(Number(r!.a), `${price}×${qty}`).toBe(priceTimesQty(price, qty));
      expect(Number(r!.t)).toBe(inclusiveTax(price, 1800));
      expect(Number(r!.r)).toBe(roundToRupee(price).total);
    }
  });
});

describe('finding the shop', () => {
  it('visitors can ask which shop this cloud serves', async () => {
    expect(await db.rpc(null, 'get_default_shop')).toBe(shop.shopId);
  });
});
