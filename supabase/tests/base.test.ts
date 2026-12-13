/** Phase 1a: cloud copy of the phone tables, sync, and owner/staff security. Real queries, real Postgres. */
import { beforeEach, describe, expect, it } from 'vitest';
import { base, freshDb, movementRow, ownedShop, productRow, push, shopRow, type TestDb } from './harness';

let db: TestDb;
beforeEach(async () => { db = await freshDb(); });

describe('first-time cloud setup (claim_shop)', () => {
  it('refuses visitors and guest customers, accepts a real account once', async () => {
    const shop = shopRow();
    const ownerRow = base(shop.id as string, { name: 'O', phone: '', role: 'owner', active: true, auth_user_id: null });
    await expect(db.rpc(null, 'claim_shop', { p_shop: shop, p_owner: ownerRow })).rejects.toThrow(/permission denied/);
    const guest = await db.account({ anonymous: true });
    await expect(db.rpc(guest, 'claim_shop', { p_shop: shop, p_owner: ownerRow })).rejects.toThrow(/owner account/);

    const owner = await db.account({ email: 'o@x.in' });
    expect(await db.rpc(owner, 'claim_shop', { p_shop: shop, p_owner: ownerRow })).toMatchObject({ ok: true });
    // same owner again: fine (retry after a dropped connection)
    expect(await db.rpc(owner, 'claim_shop', { p_shop: shop, p_owner: ownerRow })).toMatchObject({ ok: true });
    // anyone else: refused
    const other = await db.account({ email: 'x@x.in' });
    const shop2 = shopRow();
    await expect(db.rpc(other, 'claim_shop', { p_shop: shop2, p_owner: { ...ownerRow, shop_id: shop2.id } })).rejects.toThrow(/already set up/);
    expect(await db.rpc(owner, 'whoami')).toMatchObject({ shop_id: shop.id, role: 'owner' });
  });

  it('forces the owner role and links the sign-in, whatever the phone sent', async () => {
    const owner = await db.account({ email: 'o@x.in' });
    const shop = shopRow();
    await db.rpc(owner, 'claim_shop', { p_shop: shop, p_owner: base(shop.id as string, { name: 'O', role: 'staff', active: false }) });
    const [u] = await db.rows<{ role: string; active: boolean; auth_user_id: string }>('service', 'select * from users');
    expect(u).toMatchObject({ role: 'owner', active: true, auth_user_id: owner.uid });
  });
});

describe('push: phone → cloud', () => {
  it('ignores the stock number a phone sends; stock = sum of movements', async () => {
    const { owner, shopId } = await ownedShop(db);
    const p = productRow(shopId, { stock_qty: 999_000 });
    const res = await push(db, owner, [['products', p], ['stock_movements', movementRow(shopId, p.id as string, 10_000)]]);
    expect(res.every((r) => r.ok)).toBe(true);
    const stock = async () => (await db.rows<{ stock_qty: string }>('service', 'select stock_qty from products where id=$1', [p.id]))[0]!.stock_qty;
    expect(Number(await stock())).toBe(10_000);

    // a later product edit that carries a stale stock number doesn't touch stock
    await push(db, owner, [['products', { ...p, selling_price: 2800, stock_qty: 1, updated_at: '2026-12-02T00:00:00Z' }]]);
    expect(Number(await stock())).toBe(10_000);
    await push(db, owner, [['stock_movements', movementRow(shopId, p.id as string, -3_000, 'sale')]]);
    expect(Number(await stock())).toBe(7_000);
  });

  it('movements that arrive before their product still count', async () => {
    const { owner, shopId } = await ownedShop(db);
    const p = productRow(shopId);
    await push(db, owner, [['stock_movements', movementRow(shopId, p.id as string, 5_000)]]);
    await push(db, owner, [['products', p]]);
    const [row] = await db.rows<{ stock_qty: string }>('service', 'select stock_qty from products');
    expect(Number(row!.stock_qty)).toBe(5_000);
  });

  it('pushing the same movement twice counts it once', async () => {
    const { owner, shopId } = await ownedShop(db);
    const p = productRow(shopId);
    const m = movementRow(shopId, p.id as string, 2_000);
    await push(db, owner, [['products', p], ['stock_movements', m]]);
    await push(db, owner, [['stock_movements', m]]);
    const [row] = await db.rows<{ stock_qty: string }>('service', 'select stock_qty from products');
    expect(Number(row!.stock_qty)).toBe(2_000);
  });

  it('master data: newer edit wins, older edit is ignored', async () => {
    const { owner, shopId } = await ownedShop(db);
    const p = productRow(shopId);
    await push(db, owner, [['products', { ...p, selling_price: 3000, updated_at: '2026-12-05T00:00:00Z' }]]);
    await push(db, owner, [['products', { ...p, selling_price: 2500, updated_at: '2026-12-04T00:00:00Z' }]]);
    let [row] = await db.rows<{ selling_price: string }>('service', 'select selling_price from products');
    expect(Number(row!.selling_price)).toBe(3000);
    await push(db, owner, [['products', { ...p, selling_price: 3200, updated_at: '2026-12-06T00:00:00Z' }]]);
    [row] = await db.rows<{ selling_price: string }>('service', 'select selling_price from products');
    expect(Number(row!.selling_price)).toBe(3200);
  });

  it('bills are append-only except for cancelling, and a cancelled bill stays cancelled', async () => {
    const { owner, shopId } = await ownedShop(db);
    const bill = base(shopId, {
      bill_no: 'CK-261201-0001', public_code: 'K7M2QX', source: 'counter', status: 'paid', business_date: '2026-12-01',
      customer_id: null, subtotal: 5000, discount_total: 0, tax_total: 0, round_off: 0, grand_total: 5000,
      cancel_reason: null, cancelled_at: null, cancelled_by: null, created_by: null, device_id: 'd1',
    });
    await push(db, owner, [['bills', bill]]);
    await push(db, owner, [['bills', { ...bill, grand_total: 1, updated_at: '2026-12-02T00:00:00Z' }]]);
    let [b] = await db.rows<{ grand_total: string; status: string }>('service', 'select * from bills');
    expect(Number(b!.grand_total)).toBe(5000);
    await push(db, owner, [['bills', { ...bill, status: 'cancelled', cancel_reason: 'wrong', updated_at: '2026-12-03T00:00:00Z' }]]);
    await push(db, owner, [['bills', { ...bill, status: 'paid', updated_at: '2026-12-04T00:00:00Z' }]]);
    [b] = await db.rows<{ grand_total: string; status: string }>('service', 'select * from bills');
    expect(b!.status).toBe('cancelled');
  });

  it('rejects rows for another shop, one row at a time', async () => {
    const { owner, shopId } = await ownedShop(db);
    const good = productRow(shopId);
    const bad = productRow('00000000-0000-4000-8000-000000000000');
    const res = await push(db, owner, [['products', good], ['products', bad], ['not_a_table', good]]);
    expect(res.map((r) => r.ok)).toEqual([true, false, false]);
    expect(await db.rows('service', 'select id from products')).toHaveLength(1);
  });

  it('a phone cannot unlink its own sign-in or change roles through sync', async () => {
    const { owner, ownerUser } = await ownedShop(db);
    const res = await push(db, owner, [['users', { ...ownerUser, name: 'Chaman P', role: 'staff', auth_user_id: null, updated_at: '2026-12-09T00:00:00Z' }]]);
    expect(res[0]!.ok).toBe(true);
    const [u] = await db.rows<{ name: string; role: string; auth_user_id: string }>('service', 'select * from users');
    expect(u).toMatchObject({ name: 'Chaman P', role: 'owner', auth_user_id: owner.uid });
  });

  it('visitors and guest customers cannot push at all', async () => {
    const { shopId } = await ownedShop(db);
    await expect(push(db, null, [['products', productRow(shopId)]])).rejects.toThrow(/permission denied/);
    const guest = await db.account({ anonymous: true });
    await expect(push(db, guest, [['products', productRow(shopId)]])).rejects.toThrow(/Not signed in as owner/);
  });
});

describe('pull: cloud → phone', () => {
  it('returns rows after the cursor, and only moves the cursor past rows older than a minute', async () => {
    const { owner, shopId } = await ownedShop(db);
    await push(db, owner, [['products', productRow(shopId)], ['products', productRow(shopId)]]);
    type Pull = { rows: { t: string; s: number; r: Record<string, unknown> }[]; next: number; last: number; more: boolean };
    let res = await db.rpc<Pull>(owner, 'sync_pull', { p_since: 0 });
    expect(res.rows.filter((r) => r.t === 'products')).toHaveLength(2);
    expect(res.rows[0]!.r).not.toHaveProperty('server_seq');
    expect(res.next).toBe(0); // everything is brand new
    await db.pg.exec(`set session_replication_role = replica; update products set server_updated_at = now() - interval '5 minutes'; update shops set server_updated_at = now() - interval '5 minutes'; update users set server_updated_at = now() - interval '5 minutes'; set session_replication_role = origin`);
    res = await db.rpc<Pull>(owner, 'sync_pull', { p_since: 0 });
    expect(res.next).toBe(res.last);
    res = await db.rpc<Pull>(owner, 'sync_pull', { p_since: res.next });
    expect(res.rows).toHaveLength(0);
  });

  it('staff do not receive purchase or expense data', async () => {
    const { owner, shopId } = await ownedShop(db);
    const staff = await db.account({ email: 's@x.in' });
    await db.pg.query(`insert into users (id, shop_id, auth_user_id, name, role) values (gen_random_uuid(), $1, $2, 'Staff', 'staff')`, [shopId, staff.uid]);
    const purchase = base(shopId, { supplier_id: null, invoice_no: '1', purchase_date: '2026-12-01', total: 100, paid_amount: 100, due_amount: 0, paid_from_cash: true, note: '' });
    await push(db, owner, [['purchases', purchase], ['products', productRow(shopId)]]);
    const res = await db.rpc<{ rows: { t: string }[] }>(staff, 'sync_pull', { p_since: 0 });
    const tables = new Set(res.rows.map((r) => r.t));
    expect(tables.has('products')).toBe(true);
    expect(tables.has('purchases')).toBe(false);
    const res2 = await push(db, staff, [['purchases', base(shopId, { ...purchase, id: undefined })]]);
    expect(res2[0]!.ok).toBe(false);
  });
});

describe('row level security on the copied tables', () => {
  it('owner reads own shop; guests and visitors read nothing; nobody writes tables directly', async () => {
    const { owner, shopId } = await ownedShop(db);
    await push(db, owner, [['products', productRow(shopId)]]);
    expect(await db.rows(owner, 'select * from products')).toHaveLength(1);

    const guest = await db.account({ anonymous: true });
    expect(await db.rows(guest, 'select * from products')).toHaveLength(0);
    expect(await db.rows(guest, 'select * from users')).toHaveLength(0);
    await expect(db.rows(null, 'select * from products')).rejects.toThrow(/permission denied/);

    await expect(db.rows(owner, `update products set selling_price = 1`)).rejects.toThrow(/permission denied/);
    await expect(db.rows(owner, `delete from products`)).rejects.toThrow(/permission denied/);
    await expect(db.rows(guest, `insert into bills (id, shop_id, bill_no, public_code, business_date) values (gen_random_uuid(), $1, 'X', 'X', '2026-12-01')`, [shopId]))
      .rejects.toThrow(/permission denied/);
  });

  it('every synced table has RLS switched on', async () => {
    const rows = await db.rows<{ relname: string; relrowsecurity: boolean }>('service',
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`);
    expect(rows.length).toBeGreaterThanOrEqual(18);
    for (const r of rows) expect(r.relrowsecurity, r.relname).toBe(true);
  });

  it('private helper functions cannot be called by visitors', async () => {
    await expect(db.rows(null, 'select private.me()')).rejects.toThrow(/permission denied/);
  });
});
