/** Bill scanning, phase 1: units and packs, what is remembered per supplier, drafts, and all of it through the real cloud rules. */
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, KiranaDB, useTestDb } from '../../src/db/db';
import { getShopId, tx } from '../../src/db/write';
import { idFrom } from '../../src/lib/ids';
import { priceTimesQty } from '../../src/lib/money';
import { billTextKey, normalizeUnit, packLabel, toStockQty, unitCost } from '../../src/lib/packs';
import { exportBackup, parseBackup, restoreBackup } from '../../src/services/backupService';
import { aliasesOf, findAlias, findPack, forgetAlias, layoutsOf, rememberAlias, rememberLayout, rememberPack } from '../../src/services/billMemoryService';
import { createDraft, discardDraft, finishDraft, getDraft, listDrafts, saveDraft } from '../../src/services/draftService';
import { createProduct, deleteProduct } from '../../src/services/productService';
import { createShop } from '../../src/services/shopService';
import { createSupplier } from '../../src/services/supplierService';
import { linkCloud, push, restoreFromCloud, type CloudApi } from '../../src/sync/engine';
import { freshDb } from '../../supabase/tests/harness';

let n = 0;
beforeEach(async () => { await useTestDb(`test-billmem-${n++}`); await createShop({ name: 'Chaman', phone: '9876543210' }); });
const item = (name: string) => createProduct({ name_en: name, unit: 'pcs', selling_price: 1000 });

describe('units and packs', () => {
  it('knows the ways suppliers print a unit, and keeps words it does not know', () => {
    expect(['Pcs.', 'UNT', 'PKTS', 'Ctn', 'Case', 'Dz', 'Patta', 'KG', 'Ltr'].map(normalizeUnit))
      .toEqual(['pcs', 'pcs', 'packet', 'case', 'case', 'dozen', 'patta', 'kg', 'litre']);
    expect(normalizeUnit('Tokri')).toBe('tokri');
    expect(normalizeUnit(' . ')).toBe('');
  });

  it('a printed name gives the same key whatever its case, spacing and punctuation, but different sizes stay apart', () => {
    expect(billTextKey('GD CASHW MRP 10/- 84 PK EXTRA')).toBe('gd cashw mrp 10 84 pk extra');
    expect(billTextKey(' gd  cashw. MRP 10/-84 PK EXTRA ')).toBe('gd cashw mrp 10 84 pk extra');
    expect(billTextKey('KHATTA MEETHA 28.50GM 5.00')).toBe('khatta meetha 28.50gm 5.00');
    expect(billTextKey('A.B. 1.2.3')).toBe('a b 1.2.3');
    expect(billTextKey('पारले-जी 56 ग्राम')).toBe('पारले जी 56 ग्राम');
    expect(billTextKey('Parle-G 56 g')).not.toBe(billTextKey('Parle-G 800 g'));
  });

  it('turns cases into pieces and refuses nonsense', () => {
    expect(toStockQty(2000, 24_000)).toBe(48_000);
    expect(toStockQty(500, 24_000)).toBe(12_000);
    expect(packLabel(2000, 'case', 24_000, 'pcs')).toBe('2 case = 48 pcs');
    expect(() => toStockQty(1000, 0)).toThrow(/more than zero/);
    expect(() => toStockQty(1000, -5)).toThrow(/more than zero/);
    expect(() => toStockQty(900_000_000, 24_000)).toThrow(/too large/);
  });

  it('the cost of one piece is rounded, so it cannot replace the printed line total', () => {
    expect(unitCost(16364, 36_000)).toBe(455); // ₹163.64 for 36
    expect(priceTimesQty(455, 36_000)).toBe(16380); // not what the bill says
    expect(() => unitCost(100, 0)).toThrow();
  });

  it('ids made from the same parts are the same, valid and different for different parts', () => {
    expect(idFrom('a', 'b')).toBe(idFrom('a', 'b'));
    expect(idFrom('ab', 'c')).not.toBe(idFrom('a', 'bc'));
    const ids = new Set(Array.from({ length: 20_000 }, (_, i) => idFrom('pack', 'shop', String(i))));
    expect(ids.size).toBe(20_000);
    for (const id of [...ids].slice(0, 50)) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('supplier memory', () => {
  it('remembers a line per supplier, gets surer each time, and starts over when corrected', async () => {
    const [a, b] = [await createSupplier({ name: 'A R Trade Link', gstin: ' 22abefa9717b1zw ' }), await createSupplier({ name: 'Vikash' })];
    expect(a.gstin).toBe('22ABEFA9717B1ZW');
    const [cashew, rusk] = [await item('Good Day Cashew 10'), await item('Rusk')];
    await rememberAlias({ supplier_id: a.id, bill_text: 'GD CASHW MRP 10/-', product_id: cashew.id, purchase_unit: 'Ctn', pieces_per_unit: 84_000 });
    await rememberAlias({ supplier_id: a.id, bill_text: 'gd cashw mrp 10/-', product_id: cashew.id });
    expect(await findAlias(a.id, 'GD  CASHW  MRP 10')).toMatchObject({ product_id: cashew.id, times_confirmed: 2 });
    expect(await findAlias(b.id, 'GD CASHW MRP 10/-')).toBeNull();
    expect(await aliasesOf(a.id)).toHaveLength(1);

    await rememberAlias({ supplier_id: a.id, bill_text: 'GD CASHW MRP 10/-', product_id: rusk.id });
    expect(await findAlias(a.id, 'GD CASHW MRP 10/-')).toMatchObject({ product_id: rusk.id, times_confirmed: 1 });

    const row = (await aliasesOf(a.id))[0]!;
    await forgetAlias(row.id);
    expect(await findAlias(a.id, 'GD CASHW MRP 10/-')).toBeNull();
    await rememberAlias({ supplier_id: a.id, bill_text: 'GD CASHW MRP 10/-', product_id: cashew.id }); // learned again after forgetting
    expect(await findAlias(a.id, 'GD CASHW MRP 10/-')).toMatchObject({ id: row.id, product_id: cashew.id, times_confirmed: 1 });
    await deleteProduct(cashew.id);
    expect(await findAlias(a.id, 'GD CASHW MRP 10/-')).toBeNull();
    await expect(rememberAlias({ supplier_id: a.id, bill_text: ' -- ', product_id: rusk.id })).rejects.toThrow(/empty/);
  });

  it('remembers pieces per case for a product, whatever the unit is called, and several bill designs', async () => {
    const p = await item('Bhujia 10');
    await rememberPack(p.id, 'Case', 264_000);
    expect(await findPack(p.id, 'CTN')).toBe(264_000);
    expect(await findPack(p.id, 'box')).toBeNull();
    await rememberPack(p.id, 'ctn', 240_000); // the company changed the case
    expect(await findPack(p.id, 'case')).toBe(240_000);
    expect(await db().product_pack_conversions.count()).toBe(1);
    await expect(rememberPack(p.id, '', 1000)).rejects.toThrow(/unit/);

    const s = await createSupplier({ name: 'Vikash' });
    await rememberLayout(s.id, 'old', { qty: 0.4 });
    await rememberLayout(s.id, 'new', { qty: 0.5 });
    await rememberLayout(s.id, 'new', { qty: 0.51 });
    expect((await layoutsOf(s.id)).map((l) => [l.layout_key, l.times_used, l.hints])).toEqual([['new', 2, { qty: 0.51 }], ['old', 1, { qty: 0.4 }]]);
  });

  it('is undone together with the purchase if saving fails halfway', async () => {
    const [s, p] = [await createSupplier({ name: 'A' }), await item('Salt')];
    await expect(tx(['supplier_item_aliases', 'product_pack_conversions'], async () => {
      await rememberAlias({ supplier_id: s.id, bill_text: 'SALT', product_id: p.id });
      await rememberPack(p.id, 'case', 10_000);
      throw new Error('power cut');
    })).rejects.toThrow('power cut');
    expect(await findAlias(s.id, 'SALT')).toBeNull();
    expect(await findPack(p.id, 'case')).toBeNull();
  });
});

describe('drafts', () => {
  it('autosave keeps the work and leaves one upload waiting however often it saves', async () => {
    const d = await createDraft({ lines: [] });
    for (let i = 1; i <= 30; i++) await saveDraft(d.id, { state: { lines: [i] } });
    expect((await getDraft(d.id))?.state).toEqual({ lines: [30] });
    expect(await db().sync_queue.where('row_id').equals(d.id).count()).toBe(1);
    const later = await createDraft();
    expect((await listDrafts()).map((x) => x.id)).toEqual([later.id, d.id]);
  });

  it('a draft becomes a purchase only once, and a late autosave cannot bring it back', async () => {
    const d = await createDraft({ lines: [1] });
    await finishDraft(d.id, getShopId());
    expect(await saveDraft(d.id, { state: { lines: [2] } })).toBe(false);
    await expect(finishDraft(d.id, getShopId())).rejects.toThrow(/already closed/);
    expect(await getDraft(d.id)).toBeNull();
    expect((await db().draft_purchase_scans.get(d.id))!.state).toEqual({}); // nothing left taking up space
    const e = await createDraft();
    await discardDraft(e.id);
    expect(await listDrafts()).toEqual([]);
  });
});

describe('cloud, backup and app update', () => {
  it('everything reaches the cloud and comes back on a new phone; two phones that learned the same thing share one row', async () => {
    const cloud = await freshDb();
    const owner = await cloud.account({ email: 'owner@example.com' });
    const api: CloudApi = { rpc: <T,>(fn: string, args: Record<string, unknown> = {}) => cloud.rpc<T>(owner, fn, args) };
    const [s, p] = [await createSupplier({ name: 'Krishna', gstin: '22AXDPA8675P1Z3' }), await item('KK MM')];
    await linkCloud(api);
    expect((await push(api)).failed).toBe(0);
    const phone1 = `test-billmem-${n - 1}`;

    await useTestDb(`test-billmem-${n++}`);
    await restoreFromCloud(api);
    await rememberPack(p.id, 'case', 300_000);
    await rememberAlias({ supplier_id: s.id, bill_text: 'KK MM 18G RS 5', product_id: p.id });
    const d = await createDraft({ lines: [{ text: 'नमक', qty: 1000 }] }, s.id);
    await saveDraft(d.id, { state: { lines: [{ text: 'नमक', qty: 2000 }] } });
    await rememberLayout(s.id, 'k1', { columns: ['name', 'qty'] });
    expect(await push(api)).toMatchObject({ failed: 0, remaining: 0 });

    // the first phone was offline and learned the same two things
    db().close();
    const { db: reopened } = await reopen(phone1);
    expect(await reopened.suppliers.count()).toBe(1);
    await rememberPack(p.id, 'ctn', 180_000);
    await rememberAlias({ supplier_id: s.id, bill_text: 'kk mm 18g rs 5', product_id: p.id });
    expect(await push(api)).toMatchObject({ failed: 0, remaining: 0 });
    const packs = await cloud.rows<{ pieces_per_unit: string }>('service', 'select pieces_per_unit from product_pack_conversions');
    expect(packs.map((x) => Number(x.pieces_per_unit))).toEqual([180_000]); // the newer one wins
    expect(await cloud.rows('service', 'select id from supplier_item_aliases')).toHaveLength(1);

    await useTestDb(`test-billmem-${n++}`);
    await restoreFromCloud(api);
    expect(await findPack(p.id, 'case')).toBe(180_000);
    expect(await findAlias(s.id, 'KK MM 18G RS 5')).toMatchObject({ product_id: p.id });
    expect((await getDraft(d.id))?.state).toEqual({ lines: [{ text: 'नमक', qty: 2000 }] });
    expect((await layoutsOf(s.id))[0]).toMatchObject({ layout_key: 'k1', hints: { columns: ['name', 'qty'] } });
    expect((await db().suppliers.get(s.id))!.gstin).toBe('22AXDPA8675P1Z3');
  });

  it('is in the backup file, and a backup made before this version still restores', async () => {
    const p = await item('Salt');
    await rememberPack(p.id, 'case', 10_000);
    const b = await exportBackup();
    await useTestDb(`test-billmem-${n++}`);
    await restoreBackup(parseBackup(JSON.stringify(b)));
    expect(await db().product_pack_conversions.toArray()).toEqual(b.tables.product_pack_conversions);

    const old = { ...b, version: 2, tables: { ...b.tables } };
    for (const t of ['purchase_documents', 'purchase_voids', 'supplier_item_aliases', 'supplier_layout_profiles', 'product_pack_conversions', 'draft_purchase_scans', 'product_barcode_cache']) delete old.tables[t];
    await restoreBackup(parseBackup(JSON.stringify(old)));
    expect(await db().products.count()).toBe(1);
    expect(await db().product_pack_conversions.count()).toBe(0);
  });

  it('updating the app keeps every row already on the phone', async () => {
    const name = `test-billmem-old-${n}`;
    const v3 = new Dexie(name);
    v3.version(3).stores({ products: 'id, updated_at', purchases: 'id, supplier_id, purchase_date, created_at, updated_at', settings: 'key' });
    await v3.table('purchases').add({ id: 'p1', supplier_id: 's1', invoice_no: 'A-1', total: 5000 });
    v3.close();
    const now = new KiranaDB(name);
    expect(await now.purchases.get('p1')).toMatchObject({ invoice_no: 'A-1', total: 5000 });
    expect(await now.draft_purchase_scans.count()).toBe(0);
    now.close();
  });
});

/** Open an existing test database again without emptying it (useTestDb always starts fresh). */
async function reopen(name: string) {
  const copy = new KiranaDB(name);
  await copy.open();
  const rows = new Map<string, unknown[]>();
  for (const t of copy.tables) rows.set(t.name, await t.toArray());
  copy.close();
  const fresh = await useTestDb(`${name}-again`);
  for (const [t, r] of rows) if (r.length) await fresh.table(t).bulkAdd(r);
  return { db: fresh };
}
