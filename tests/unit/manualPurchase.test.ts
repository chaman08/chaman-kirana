/** Bill scanning, phase 8: cancelling a purchase, and typing one by hand quickly. */
import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import type { Product } from '../../src/db/types';
import { istDate } from '../../src/lib/dates';
import { idFrom } from '../../src/lib/ids';
import { addPage, pagesOf } from '../../src/services/billPageService';
import { shopFacts } from '../../src/services/billReviewService';
import { getDraft, listDrafts } from '../../src/services/draftService';
import { finishTyped, itemsAgain, saveTyped, typedOf, usualFrom, type Typed } from '../../src/services/manualPurchaseService';
import { createProduct, updateProduct } from '../../src/services/productService';
import { allSupplierDues, beforeVoid, costHistory, createPurchase, findDuplicate, listPurchases, supplierLedger, voidPurchase } from '../../src/services/purchaseService';
import { cashFlowFor, saveClosing } from '../../src/services/reportService';
import { createShop } from '../../src/services/shopService';
import { adjustStock, recomputeStock } from '../../src/services/stockService';
import { createSupplier } from '../../src/services/supplierService';

let n = 0, salt: Product, tea: Product, sup: string;
const jpeg = () => new Blob(['x'], { type: 'image/jpeg' });
const now = async (p: Product) => (await db().products.get(p.id))!;
const buy = (lines: { p: Product; qty: number; cost: number; free?: boolean; mrp?: number; sell?: number; exp?: string }[], more: { paid?: number; no?: string; supplier?: string } = {}) => createPurchase({
  supplier_id: more.supplier ?? sup, invoice_no: more.no ?? '', paid_amount: more.paid ?? 0, paid_from_cash: true,
  lines: lines.map((l) => ({ product_id: l.p.id, qty: l.qty, cost_price: l.cost, is_free: l.free, new_mrp: l.mrp, new_selling_price: l.sell, ...(l.exp && { bill: { expiry_date: l.exp } }) })),
});

beforeEach(async () => {
  await useTestDb(`test-manual-${n++}`);
  await createShop({ name: 'Chaman', phone: '9876543210' });
  sup = (await createSupplier({ name: 'Gupta Traders' })).id;
  salt = await createProduct({ name_en: 'Salt', unit: 'packet', mrp: 2800, selling_price: 2800, purchase_price: 2000, opening_stock: 10_000 });
  tea = await createProduct({ name_en: 'Tea', unit: 'pcs', mrp: 9000, selling_price: 9000, purchase_price: 7000 });
});

describe('cancelling a purchase', () => {
  it('takes back stock, cost, prices, money owed and cash, and keeps the purchase', async () => {
    const p = await buy([{ p: salt, qty: 10_000, cost: 2400, mrp: 3000, sell: 3000, exp: '2027-03-01' }, { p: salt, qty: 2000, cost: 0, free: true }, { p: tea, qty: 5000, cost: 7500 }], { paid: 20_000, no: 'G-1' });
    expect(await now(salt)).toMatchObject({ stock_qty: 22_000, purchase_price: 2400, mrp: 3000, expiry_date: '2027-03-01' });
    expect((await cashFlowFor(istDate())).cash_supplier_payments).toBe(20_000);

    await voidPurchase(p.id, 'Entered twice');
    expect(await now(salt)).toMatchObject({ stock_qty: 10_000, purchase_price: 2000, mrp: 2800, selling_price: 2800, expiry_date: null, avg_cost: null });
    expect(await now(tea)).toMatchObject({ stock_qty: 0, purchase_price: 7000 });
    expect(await recomputeStock(salt.id)).toBe(10_000); // the movements say the same
    expect((await supplierLedger(sup))).toMatchObject({ owed: 0, rows: [{ kind: 'purchase', change: 41_500 }, { kind: 'void', change: -41_500, balance: 0 }] });
    expect((await allSupplierDues()).get(sup) ?? 0).toBe(0);
    expect((await cashFlowFor(istDate())).cash_supplier_payments).toBe(0);
    expect(await costHistory(salt.id)).toEqual([]);
    expect(await findDuplicate(sup, 'G-1', null, 0)).toBeNull(); // it may be entered again
    expect((await listPurchases())[0]).toMatchObject({ id: p.id, total: 61_500, voided: true });
    expect(await db().purchase_items.where('purchase_id').equals(p.id).count()).toBe(3);
    expect((await db().audit_log.where('entity_id').equals(p.id).toArray()).map((a) => a.action)).toEqual(['voided']);
    expect((await db().sync_queue.toArray()).some((q) => q.table_name === 'purchase_voids')).toBe(true);
  });

  it('only once; the ids are the same on every phone', async () => {
    const p = await buy([{ p: salt, qty: 1000, cost: 2000 }]);
    await voidPurchase(p.id);
    await expect(voidPurchase(p.id)).rejects.toMatchObject({ code: 'already' });
    await expect(voidPurchase('nothing')).rejects.toMatchObject({ code: 'gone' });
    const item = (await db().purchase_items.where('purchase_id').equals(p.id).first())!;
    expect(await db().purchase_voids.get(idFrom('void', p.id))).toBeTruthy();
    expect(await db().stock_movements.get(idFrom('void', item.id))).toMatchObject({ qty_change: -1000, reason: 'purchase', ref_id: p.id });
  });

  it('does nothing while a part of the purchase is still missing on this phone', async () => {
    const p = await buy([{ p: salt, qty: 1000, cost: 2000 }, { p: tea, qty: 1000, cost: 7000 }]);
    const [first] = await db().purchase_items.where('purchase_id').equals(p.id).toArray();
    await db().purchase_items.delete(first!.id);
    const before = await db().stock_movements.count();
    await expect(voidPurchase(p.id)).rejects.toMatchObject({ code: 'incomplete' });
    expect([await db().stock_movements.count(), await db().purchase_voids.count()]).toEqual([before, 0]);
  });

  it('leaves what was set later, and finds the right old cost whatever is cancelled first', async () => {
    const a = await buy([{ p: salt, qty: 1000, cost: 2200 }]), b = await buy([{ p: salt, qty: 1000, cost: 2500 }]);
    await voidPurchase(a.id);
    expect((await now(salt)).purchase_price).toBe(2500); // the newer purchase decides
    await voidPurchase(b.id);
    expect((await now(salt)).purchase_price).toBe(2000); // not 2200, which was a mistake too

    const c = await buy([{ p: salt, qty: 1000, cost: 2200 }]);
    await buy([{ p: salt, qty: 1000, cost: 2200 }]);
    await voidPurchase(c.id);
    expect((await now(salt)).purchase_price).toBe(2200); // bought again at that cost

    const d = await buy([{ p: tea, qty: 1000, cost: 7000, sell: 9500 }]);
    await updateProduct(tea.id, { selling_price: 9900 });
    await voidPurchase(d.id);
    expect((await now(tea)).selling_price).toBe(9900);
  });

  it('works out the average cost again without it', async () => {
    const a = await buy([{ p: salt, qty: 10_000, cost: 3000 }]); // (10×20 + 10×30) / 20 = 25
    const b = await buy([{ p: salt, qty: 20_000, cost: 3500 }]); // (20×25 + 20×35) / 40 = 30
    expect((await now(salt)).avg_cost).toBe(3000);
    await adjustStock(salt.id, 'damage', -5000);
    await voidPurchase(a.id);
    expect((await now(salt)).avg_cost).toBe(3000); // (10×20 + 20×35) / 30
    await voidPurchase(b.id);
    expect((await now(salt)).avg_cost).toBeNull();
  });

  it('warns when some is already sold or the day is closed, but still allows it', async () => {
    const p = await buy([{ p: tea, qty: 5000, cost: 7000 }], { paid: 35_000 });
    expect(await beforeVoid(p.id)).toEqual({ short: [], dayClosed: false });
    await adjustStock(tea.id, 'damage', -2000);
    await saveClosing(istDate(), 0);
    expect(await beforeVoid(p.id)).toEqual({ short: [{ name: 'Tea', left: -2000, unit: 'pcs' }], dayClosed: true });
    await voidPurchase(p.id);
    expect((await now(tea)).stock_qty).toBe(-2000);
  });
});

describe('typing a purchase', () => {
  const typed = (over: Partial<Typed> = {}): Typed => ({ invoice: 'H-7', date: istDate(), paid: null, fromCash: true, lines: [{ product_id: salt.id, qty: '12', cost: '21', sell: '' }], ...over });

  it('is kept while typing and becomes one purchase, with the photos of the bill', async () => {
    const id = (await saveTyped(null, typed(), sup))!;
    const page = await addPage(id, { kind: 'photo', original: jpeg(), clean: jpeg(), w: 10, h: 10, quad: [], turn: 0, words: null });
    expect(page.draft_id).toBe(id);
    await saveTyped(id, typed({ invoice: 'H-8' }), sup);
    expect(await getDraft(id)).toMatchObject({ supplier_id: sup, state: { pages: 1, typed: { invoice: 'H-8' } } });
    expect((await now(salt)).stock_qty).toBe(10_000); // nothing in stock before saving

    const input = { supplier_id: sup, invoice_no: 'H-8', paid_amount: 25_200, lines: [{ product_id: salt.id, qty: 12_000, cost_price: 2100 }] };
    await expect(finishTyped(id, { ...input, lines: [] }, [])).rejects.toThrow();
    expect(typedOf(await getDraft(id))?.lines).toHaveLength(1); // a failed try loses nothing
    const p = await finishTyped(id, input, [{ page_no: 1, blob: jpeg() }]);
    expect((await now(salt)).stock_qty).toBe(22_000);
    expect([await listDrafts(), await pagesOf(id)]).toEqual([[], []]);
    expect(await db().purchase_documents.toArray()).toMatchObject([{ purchase_id: p.id, page_no: 1 }]);
    await expect(finishTyped(id, input, [])).rejects.toThrow('gone'); // a second tap
    expect(await saveTyped(id, typed(), sup)).toBeNull(); // a late autosave
    expect(await db().purchases.count()).toBe(1);
  });

  it('knows what this supplier usually brings, and their last purchase; cancelled ones do not count', async () => {
    const other = (await createSupplier({ name: 'Other' })).id;
    await buy([{ p: salt, qty: 10_000, cost: 2100 }, { p: tea, qty: 2000, cost: 7000 }]);
    const last = await buy([{ p: salt, qty: 12_000, cost: 2200 }, { p: salt, qty: 3000, cost: 2200 }, { p: salt, qty: 1000, cost: 0, free: true }]);
    await buy([{ p: tea, qty: 9000, cost: 1 }], { supplier: other });
    const wrong = await buy([{ p: tea, qty: 900_000, cost: 1 }]);
    await voidPurchase(wrong.id);

    const u = await usualFrom(sup);
    expect(u.last!.id).toBe(last.id);
    expect(u.items.map((i) => [i.product.name_en, i.qty, i.cost, i.times])).toEqual([['Salt', 15_000, 2200, 2], ['Tea', 2000, 7000, 1]]);
    expect(await itemsAgain(last.id)).toEqual([{ product_id: salt.id, qty: 15_000, cost: 2200 }]);
    expect((await shopFacts()).usual.get(tea.id)).toBe(9000); // not 900 from the cancelled one
  });
});
