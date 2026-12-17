/** 0020: what the shop pays its suppliers, and pictures of their bills, are for the owner only. */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { base, customer, customerShop, freshDb, movementRow, productRow, push, type Actor, type TestDb } from './harness';

const TABLES = ['purchase_documents', 'purchase_voids', 'supplier_item_aliases', 'supplier_layout_profiles', 'product_pack_conversions',
  'draft_purchase_scans', 'product_barcode_cache'] as const;

let db: TestDb;
let shop: Awaited<ReturnType<typeof customerShop>>;
let staff: Actor;
const rows = {} as Record<(typeof TABLES)[number], Record<string, unknown>>;

beforeAll(async () => {
  db = await freshDb();
  shop = await customerShop(db);
  const s = await db.account({ email: 's@x.in' });
  await db.pg.query(`insert into users (id, shop_id, auth_user_id, name, role) values (gen_random_uuid(), $1, $2, 'Staff', 'staff')`, [shop.shopId, s.uid]);
  staff = s;
  const [sup, pur] = [randomUUID(), randomUUID()];
  const b = (x: Record<string, unknown>) => base(shop.shopId, x);
  rows.purchase_documents = b({ purchase_id: pur, page_no: 1, storage_path: `${shop.shopId}/${pur}/1.jpg` });
  rows.purchase_voids = b({ purchase_id: pur, reason: 'typed twice', created_by: null });
  rows.supplier_item_aliases = b({ supplier_id: sup, bill_text: 'SALT', bill_key: 'salt', product_id: shop.salt, purchase_unit: 'case', pieces_per_unit: 24000, times_confirmed: 1 });
  rows.supplier_layout_profiles = b({ supplier_id: sup, layout_key: 'a', hints: { qty: 0.5 }, times_used: 1 });
  rows.product_pack_conversions = b({ product_id: shop.salt, purchase_unit: 'case', pieces_per_unit: 24000 });
  rows.draft_purchase_scans = b({ status: 'draft', supplier_id: sup, purchase_id: null, state: { lines: [1] } });
  rows.product_barcode_cache = b({ barcode: '8900000000001', source: 'off', found: true, name: 'Salt', brand: '', quantity: '', image_url: '', fetched_at: '2026-12-01T10:00:00Z' });
});

describe('who may read and write', () => {
  it('the owner can send and read every new table', async () => {
    const res = await push(db, shop.owner, TABLES.map((t) => [t, rows[t]]));
    expect(res.filter((r) => !r.ok)).toEqual([]);
    for (const t of TABLES) expect(await db.rows(shop.owner, `select id from ${t}`), t).toHaveLength(1);
  });

  it('staff, customers and visitors can neither read nor write them', async () => {
    const guest = await customer(db, shop.shopId);
    for (const t of TABLES) {
      expect(await db.rows(staff, `select id from ${t}`), t).toHaveLength(0);
      expect(await db.rows(guest, `select id from ${t}`), t).toHaveLength(0);
      await expect(db.rows(null, `select id from ${t}`), t).rejects.toThrow(/permission denied/);
      await expect(db.rows(shop.owner, `delete from ${t}`), t).rejects.toThrow(/permission denied/); // only through sync
    }
    const res = await push(db, staff, TABLES.map((t) => [t, { ...rows[t], id: randomUUID() }]));
    expect(res.every((r) => !r.ok && /Not allowed for staff/.test(r.error ?? ''))).toBe(true);
    const pulled = await db.rpc<{ rows: { t: string }[] }>(staff, 'sync_pull', { p_since: 0 });
    expect(pulled.rows.filter((r) => (TABLES as readonly string[]).includes(r.t))).toEqual([]);
  });

  it('customers never see average cost or that an item is unfinished', async () => {
    const id = randomUUID();
    await push(db, shop.owner, [['products', productRow(shop.shopId, { id, name_en: 'Half done', is_public: false, needs_details: true, avg_cost: 2150 })]]);
    const guest = await customer(db, shop.shopId);
    const seen = await db.rows(guest, 'select * from public_catalogue');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.map((r) => r.id)).not.toContain(id);
    expect(Object.keys(seen[0]!)).not.toEqual(expect.arrayContaining(['avg_cost']));
    expect(Object.keys(seen[0]!)).not.toEqual(expect.arrayContaining(['needs_details']));
  });
});

describe('rules on the rows', () => {
  it('a purchase can be voided once only, and neither it nor its void can be changed later', async () => {
    const [again] = await push(db, shop.owner, [['purchase_voids', { ...rows.purchase_voids, id: randomUUID() }]]);
    expect(again!.ok).toBe(false);
    await push(db, shop.owner, [['purchase_voids', { ...rows.purchase_voids, reason: 'changed', updated_at: '2026-12-05T10:00:00Z' }]]);
    expect(await db.rows(shop.owner, 'select reason from purchase_voids')).toEqual([{ reason: 'typed twice' }]);
  });

  it('two phones that cancel the same purchase while offline take the stock back once, and neither gets stuck', async () => {
    const purchase = randomUUID(), undo = randomUUID(); // the app makes these ids from the purchase, so they are equal on both phones
    const rowsOf = (at: string) => [
      ['purchase_voids', base(shop.shopId, { id: rows.purchase_voids.id, purchase_id: rows.purchase_voids.purchase_id, reason: at, created_by: null })],
      ['stock_movements', { ...movementRow(shop.shopId, shop.salt, -3000), id: undo, reason: 'purchase', ref_type: 'purchase', ref_id: purchase }],
    ] as [string, Record<string, unknown>][];
    for (const phone of ['first', 'second']) expect((await push(db, shop.owner, rowsOf(phone))).map((r) => r.ok), phone).toEqual([true, true]);
    expect(await db.rows(shop.owner, `select qty_change from stock_movements where ref_id = '${purchase}'`)).toHaveLength(1);
  });

  it('refuses a pack of zero pieces, and keeps the newer of two versions', async () => {
    const [bad] = await push(db, shop.owner, [['product_pack_conversions', { ...rows.product_pack_conversions, id: randomUUID(), pieces_per_unit: 0 }]]);
    expect(bad!.ok).toBe(false);
    await push(db, shop.owner, [['product_pack_conversions', { ...rows.product_pack_conversions, pieces_per_unit: 12000, updated_at: '2026-11-01T10:00:00Z' }]]);
    expect(Number((await db.rows<{ n: string }>(shop.owner, 'select pieces_per_unit n from product_pack_conversions'))[0]!.n)).toBe(24000);
  });

  it('a phone with the previous version of the app can still send purchases; the new columns get their defaults', async () => {
    const id = randomUUID();
    const res = await push(db, shop.owner, [
      ['purchases', base(shop.shopId, { id, supplier_id: null, invoice_no: 'OLD-1', purchase_date: '2026-12-01', total: 5000, paid_amount: 5000, due_amount: 0, paid_from_cash: true, note: '' })],
      ['purchase_items', base(shop.shopId, { purchase_id: id, product_id: shop.salt, qty: 2000, cost_price: 2500, line_total: 5000 })],
      ['stock_movements', movementRow(shop.shopId, shop.salt, 2000)],
    ]);
    expect(res.every((r) => r.ok)).toBe(true);
    expect((await db.rows(shop.owner, 'select source, invoice_date, invoice_no from purchases where id = $1', [id]))[0])
      .toEqual({ source: 'manual', invoice_date: null, invoice_no: 'OLD-1' });
    expect((await db.rows(shop.owner, 'select is_free, bill_text from purchase_items where purchase_id = $1', [id]))[0]).toEqual({ is_free: false, bill_text: '' });
  });
});

describe('bill pictures (Storage)', () => {
  const put = (actor: Actor, name: string) =>
    db.as(actor, (tx) => tx.query(`insert into storage.objects(bucket_id, name) values ('purchase-bills', $1)`, [name]));
  const list = (actor: Actor) => db.rows(actor, `select name from storage.objects where bucket_id = 'purchase-bills'`);

  it('the bucket is private, and only the owner can add, see and remove pictures, in their own shop folder', async () => {
    const bucket = await db.pg.query<{ public: boolean }>(`select public from storage.buckets where id = 'purchase-bills'`);
    expect(bucket.rows[0]!.public).toBe(false);
    const path = `${shop.shopId}/bill/1.jpg`;
    await put(shop.owner, path);
    const guest = await customer(db, shop.shopId);
    for (const who of [staff, guest, null]) {
      await expect(put(who, `${shop.shopId}/bill/2.jpg`)).rejects.toThrow(/row-level security/);
      expect(await list(who)).toEqual([]);
    }
    await expect(put(shop.owner, `${randomUUID()}/bill/1.jpg`)).rejects.toThrow(/row-level security/);
    expect(await list(shop.owner)).toEqual([{ name: path }]);
    const del = await db.as(staff, (tx) => tx.query(`delete from storage.objects where bucket_id = 'purchase-bills'`));
    expect(del.affectedRows).toBe(0);
  });
});
