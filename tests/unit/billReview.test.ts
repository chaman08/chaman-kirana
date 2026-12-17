/** Bill scanning, phase 6: checking the bill, and Confirm: everything is saved, or nothing. All bills here are made up. */
import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import type { BillWord, Product } from '../../src/db/types';
import { getShopId } from '../../src/db/write';
import { buildCatalog } from '../../src/lib/billMatch';
import type { ParsedBill } from '../../src/lib/billParse';
import { boxOf } from '../../src/lib/billTable';
import { canMerge, costPlus, editLine, emptyLine, fingerprint, knownPack, makeReview, mergeLines, resolve, summarize, tidyName, unmerge, type Choices, type Context, type Review, type ReviewLine } from '../../src/lib/billReview';
import { addDays, istDate } from '../../src/lib/dates';
import { choicesOf, choose, chooseSupplierOf } from '../../src/services/billMatchService';
import { aliasesOf, findAlias, findPack, layoutsOf, rememberPack } from '../../src/services/billMemoryService';
import { addPage, pagesOf } from '../../src/services/billPageService';
import { confirmBill, editReview, refreshReview, reviewOf, shopFacts } from '../../src/services/billReviewService';
import { getDraft } from '../../src/services/draftService';
import { createProduct, updateProduct } from '../../src/services/productService';
import { averageCost, costHistory, createPurchase, findDuplicate, supplierLedger } from '../../src/services/purchaseService';
import { cashFlowFor } from '../../src/services/reportService';
import { createShop } from '../../src/services/shopService';
import { createSupplier } from '../../src/services/supplierService';
import { billPictures, uploadBillPictures, type PictureStore } from '../../src/sync/billPictures';
import { linkCloud, push, type CloudApi } from '../../src/sync/engine';
import { freshDb } from '../../supabase/tests/harness';

const line = (id: string, e: Partial<ReviewLine>): ReviewLine => ({ ...emptyLine(id), unit: 'pcs', ...e });
const review = (lines: ReviewLine[], e: Partial<Review> = {}): Review => ({
  read: {}, supplier: null, gstin: null, gstinSeen: [], invoiceNo: 'A-1', date: '2026-12-10', total: null, tax: null, columns: null, warnings: [], addsGst: false,
  edited: [], lines, gapOk: null, dupOk: null, pay: 'full', paid: null, fromCash: true, ...e,
});
const product = (e: Partial<Product>): Product => ({ id: 'p1', name_en: 'Parle-G 800 g', name_hi: '', unit: 'pcs', is_loose: false, mrp: 8000, selling_price: 8000, purchase_price: 6500, stock_qty: 0, ...e }) as Product;
const context = (products: Product[], e: Partial<Context> = {}): Context => ({
  products: new Map(products.map((p) => [p.id, p])), catalog: buildCatalog(products), aliases: [], packs: new Map(), usual: new Map(), choices: {}, today: '2026-12-17', ...e,
});
const one = (l: Partial<ReviewLine>, p: Partial<Product> | null = {}, e: Partial<Context> = {}) =>
  resolve(review([line('a', { text: 'PARLE G 800G', qty: 12_000, total: 78_000, ...l })]), context(p ? [product(p)] : [], e))[0]!;

const parsed = (texts: string[], total: number, page = 0): ParsedBill['lines'] => texts.map((text, i) => ({
  text, hsn: null, qty: 1000, unit: 'pcs', mrp: null, rate: total, gst: null, amount: total, total, status: 'ok', mended: [], page, box: boxOf([{ x0: 0, y0: 100 * i, x1: 900, y1: 100 * i + 20 }]),
}));
const bill = (lines: ParsedBill['lines'], total: number | null): ParsedBill => ({
  supplier: null, gstin: null, gstinSeen: [], invoiceNo: 'X1', date: null, total, tax: null, roundOff: null, carried: null, lines, columns: null, gap: null, warnings: [],
});

describe('one line', () => {
  it('what goes into stock and what one costs, with GST', () => {
    expect(one({})).toMatchObject({ state: 'name', pieces: 12_000, cost: 6500, todo: [], warn: [] });
    expect(knownPack('Dz', 'pcs')).toBe(12_000);
    expect(knownPack('kg', 'g')).toBe(1_000_000);
    expect([knownPack('case', 'pcs'), knownPack('bag', 'kg'), knownPack('pcs', 'kg')]).toEqual([null, null, null]); // never guessed
  });
  it('a case has to be explained once, then it is known', () => {
    expect(one({ unit: 'case', qty: 2000 })).toMatchObject({ pieces: null, todo: ['pack'] });
    expect(one({ unit: 'case', qty: 2000, pack: 24_000 })).toMatchObject({ pieces: 48_000, todo: [] });
    expect(one({ unit: 'case', qty: 2000 }, {}, { packs: new Map([['p1 case', 24_000]]) })).toMatchObject({ pieces: 48_000, todo: [] });
    expect(one({ qty: 1500 }).todo).toEqual(['whole']);
  });
  it('a corrected quantity or rate changes the total; a typed total is taken as it is', () => {
    const l = line('a', { qty: 12_000, rate: 6250, total: 78_750, ratio: 1.05, gst: 5, doubt: true });
    expect(editLine(l, { qty: 10_000 }, true)).toMatchObject({ total: 65_625, doubt: false, touched: true });
    expect(editLine(l, { total: 70_000 }, true)).toMatchObject({ total: 70_000, qty: 12_000 });
    expect(editLine(line('b', { qty: 1000, rate: 10_000, gst: 18 }), { qty: 2000 }, true).total).toBe(23_600);
    expect(editLine(line('b', { qty: 1000, rate: 10_000, gst: 18 }), { qty: 2000 }, false).total).toBe(20_000);
    expect(one({ rate: 6500, total: 70_000 }).warn).toEqual([{ k: 'sum' }]);
  });
  it('a rate printed per case with the quantity in pieces', () => {
    const b: ParsedBill = { ...bill([{ ...parsed(['FIVE STAR'], 420_779)[0]!, total: 24_545, gst: 5 }], null) };
    const l = makeReview(b, [{ id: 'p1', mark: '1' }], null).lines[0]!;
    expect(resolve(review([l]), context([]))[0]!.warn).toEqual([]);
    expect(editLine(l, { qty: 2000 }, false).total).toBe(49_090);
  });
  it('doubtful, unknown and unfinished lines hold up the bill', () => {
    expect(one({ doubt: true }).todo).toEqual(['doubt']);
    expect(one({}, null)).toMatchObject({ state: 'none', todo: ['item'] }); // a new item is never made without asking
    expect(one({ qty: null, total: null }).todo).toEqual(['qty', 'total']);
  });
  it('a new item: name tidied, sold at MRP, or cost + 10% if the bill has none', () => {
    const choices: Choices = { 'parle g 800g': { text: 'PARLE G 800G', product_id: null } };
    expect(one({ mrp: 8000 }, null, { choices })).toMatchObject({ isNew: true, name: 'Parle G 800G', sell: 8000, mrp: 8000, todo: [] });
    expect(one({}, null, { choices }).sell).toBe(7200); // 65.00 + 10% = 71.50
    expect(one({ mrp: 8000, sell: 8100 }, null, { choices }).todo).toEqual(['sellAboveMrp']);
    expect(costPlus(7600, 8000)).toBe(8000);
    expect(tidyName('GOOD DAY CASHEW 10/-')).toBe('Good Day Cashew 10/-');
  });
  it('suggests a price, but changes nothing by itself', () => {
    expect(one({ mrp: 8500 })).toMatchObject({ suggest: { sell: 8500, newMrp: true }, sell: null }); // was sold at MRP
    expect(one({ mrp: 8500 }, { selling_price: 7800 }).suggest).toBeNull(); // has its own price
    expect(one({ mrp: 7500 }, { selling_price: 7800 }).suggest).toEqual({ sell: 7500, newMrp: true }); // never above the MRP
    expect(one({ total: 90_000 }, { mrp: 9000, selling_price: 7000 }).suggest).toEqual({ sell: 8300, newMrp: false });
    expect(one({ sell: 8100 }).todo).toEqual(['sellAboveMrp']);
    expect(one({ mrp: 8500, sell: 8500, newMrp: true }).todo).toEqual([]);
  });
  it('warns in plain cases', () => {
    const kinds = (l: Partial<ReviewLine>, p = {}, e = {}) => one(l, p, e).warn.map((w) => w.k);
    expect(one({ total: 93_600 }, { mrp: 0, selling_price: 9900 }).warn).toEqual([{ k: 'dearer', n: 20 }]);
    expect(kinds({ total: 46_800 })).toEqual(['cheaper']);
    expect(kinds({ total: 120_000 })).toEqual(['dearer', 'aboveMrp']);
    expect(kinds({}, { selling_price: 6000 })).toEqual(['aboveSell']);
    expect(kinds({}, {}, { usual: new Map([['p1', 2000]]) })).toEqual(['muchQty']);
    expect(kinds({ expiry: '2026-12-01' })).toEqual(['expired']);
    expect(kinds({ expiry: '2027-01-10' })).toEqual(['expirySoon']);
    expect(kinds({ free: true, total: 0 })).toEqual([]);
  });
});

describe('the picture of a line', () => {
  it('follows a page that is not straight, so it never shows the line above', () => {
    const words = (slope: number) => [50, 250, 450, 700, 900, 1100, 1300].map((x) => ({ x0: x, x1: x + 100, y0: 500 + (x + 50) * slope - 10, y1: 500 + (x + 50) * slope + 10 }));
    for (const slope of [0, 0.03, -0.05]) {
      const b = boxOf([...words(slope), { x0: 600, x1: 610, y0: 300, y1: 340 }]); // and a speck high above
      expect(b.h).toBe(20);
      for (const p of b.halves) {
        expect(p.slope).toBeCloseTo(slope, 2);
        expect(Math.abs(p.y - (500 + (p.x + b.half / 2) * slope))).toBeLessThan(3);
      }
    }
  });
});

describe('the whole bill', () => {
  const two = [line('a', { text: 'PARLE G 800G', qty: 12_000, total: 78_000 }), line('b', { text: 'PARLE G 800G', qty: 6000, total: 39_000 })];
  it('the same item twice can be added up, and taken apart again', () => {
    const ctx = context([product({})]);
    expect(resolve(review(two), ctx)[1]).toMatchObject({ warn: [{ k: 'twice' }], twin: 'a' });
    const merged = mergeLines(two, 'a', 'b');
    const items = resolve(review(merged), ctx);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ pieces: 18_000, total: 117_000 });
    expect(resolve(review(unmerge(merged, 'a')), ctx).map((i) => i.total)).toEqual([78_000, 39_000]);
    expect(canMerge(two[0]!, { ...two[1]!, free: true })).toBe(false);
  });
  it('is ready only when totals, payment and supplier are settled', () => {
    const items = resolve(review(two), context([product({})]));
    const todo = (e: Partial<Review>, sup: string | null = 's', dup: string | null = null) => summarize(review(two, e), items, sup, dup).todo;
    expect(todo({ total: 117_040 })).toEqual([]); // rounding
    expect(todo({ total: 120_000 })).toEqual(['gap']);
    expect(todo({ total: 120_000, gapOk: 3000 })).toEqual([]);
    expect(todo({ total: 121_000, gapOk: 3000 })).toEqual(['gap']); // another difference has to be accepted again
    expect(todo({ pay: null })).toEqual(['pay']);
    expect(todo({ pay: 'none' }, null)).toEqual(['supplier']);
    expect(todo({ pay: 'part', paid: 117_000 })).toEqual(['part']);
    expect(todo({}, 's', 'old')).toEqual(['duplicate']);
    expect(todo({ dupOk: 'old' }, 's', 'old')).toEqual([]);
    expect(summarize(review([]), [], null, null).todo).toEqual(['none']);
  });

  it('another page, or a page read again, keeps what the owner typed on the others', () => {
    let r = makeReview(bill(parsed(['SALT', 'SUGAR'], 1000), 2000), [{ id: 'p1', mark: '1' }], null);
    r = { ...r, total: 2500, edited: ['total'], lines: [...r.lines.map((l) => (l.text === 'SALT' ? editLine(l, { qty: 3000 }, false) : l)), line('mine', { touched: true, qty: 1000, total: 5 })] };
    const both = [...parsed(['SALT', 'SUGAR'], 1100), ...parsed(['TEA'], 700, 1)];
    const more = makeReview(bill(both, 2900), [{ id: 'p1', mark: '1' }, { id: 'p2', mark: '1' }], r);
    expect(more.lines.map((l) => [l.text, l.qty, l.total])).toEqual([['SALT', 3000, 3000], ['SUGAR', 1000, 1100], ['TEA', 1000, 700], ['', 1000, 5]]);
    expect(more.total).toBe(2500);
    const again = makeReview(bill(both, 2900), [{ id: 'p1', mark: '2' }, { id: 'p2', mark: '1' }], more);
    expect(again.lines[0]).toMatchObject({ text: 'SALT', qty: 1000, total: 1100 });
  });
  it('lines that were added up come apart when one of their pages is read again', () => {
    const pages = [{ id: 'p1', mark: '1' }, { id: 'p2', mark: '1' }], b = bill([...parsed(['SALT'], 1000), ...parsed(['SALT'], 1000, 1)], 2000);
    const r = makeReview(b, pages, null), merged = { ...r, lines: mergeLines(r.lines, r.lines[0]!.id, r.lines[1]!.id) };
    for (const [m1, m2] of [['2', '1'], ['1', '2']] as const) {
      const next = makeReview(b, [{ id: 'p1', mark: m1 }, { id: 'p2', mark: m2 }], merged);
      expect(next.lines.map((l) => [l.qty, l.mergedInto])).toEqual([[1000, null], [1000, null]]);
    }
    expect(makeReview(b, pages, merged).lines[0]!.qty).toBe(2000);
  });
});

let n = 0;
/** The same rows as a supplier's computer would print them, as words on a page. */
const bill1 = (no = 'GT-4811'): BillWord[] => ([
  [[400, 'GUPTA TRADERS']], [[50, 'GSTIN 22AAAAA0000A1ZC'], [900, `Invoice No. ${no}`]], [[900, 'Date 21/08/2026']],
  ...[['PARLE G 800G', '12', '62.50', '5%', '787.50'], ['TATA SALT 1KG', '24', '22.00', '5%', '554.40'], ['GOOD DAY 10/-', '7', '8.64', '5%', '63.50']]
    .map(([name, q, r, g, a]) => [[50, name], [780 - q!.length * 10, q], [800, 'Pcs'], [1000 - r!.length * 10, r], [1120 - g!.length * 10, g], [1300 - a!.length * 10, a]]),
  [[50, 'Grand Total'], [1230, '1405.00']],
] as [number, string][][]).flatMap((cells, i) => cells.flatMap(([x, text]) => {
  let at = x;
  return text.split(' ').map((t) => { const x0 = at; at += t.length * 10 + 10; return { text: t, x0, y0: 60 + i * 40, x1: x0 + t.length * 10, y1: 80 + i * 40, conf: 92 }; });
}));
const jpeg = (s = 'x') => new Blob([s], { type: 'image/jpeg' });
const addBill = async (words = bill1()) => {
  const p = await addPage(null, { kind: 'photo', original: jpeg(), clean: jpeg(), w: 1400, h: 1800, quad: [], turn: 0, words });
  await refreshReview(p.draft_id, 'Chaman');
  return p.draft_id;
};
/** What the screen does when the button is pressed. */
const seen = async (id: string): Promise<string> => {
  const d = (await getDraft(id))!, r = reviewOf(d)!, f = await shopFacts();
  const items = resolve(r, { ...f, products: new Map(f.products.map((p) => [p.id, p])), catalog: buildCatalog(f.products), aliases: d.supplier_id ? await aliasesOf(d.supplier_id) : [], choices: choicesOf(d), today: istDate() });
  return fingerprint(items, summarize(r, items, d.supplier_id, null));
};
const counts = async () => ({ purchases: await db().purchases.count(), items: await db().purchase_items.count(), stock: await db().stock_movements.count(), products: await db().products.count(), aliases: await db().supplier_item_aliases.count(), pictures: await db().purchase_images.count(), docs: await db().purchase_documents.count() });

describe('confirm', () => {
  let parle: Product, salt: Product, supplier: string;
  beforeEach(async () => {
    await useTestDb(`test-billreview-${n++}`);
    await createShop({ name: 'Chaman', phone: '9876543210' });
    parle = await createProduct({ name_en: 'Parle-G 800 g', unit: 'pcs', mrp: 8000, selling_price: 8000, purchase_price: 6000, opening_stock: 12_000 });
    salt = await createProduct({ name_en: 'Tata Salt 1 kg', unit: 'packet', mrp: 2800, selling_price: 2800, purchase_price: 2200 });
    supplier = (await createSupplier({ name: 'Gupta Traders' })).id;
  });
  const ready = async (id: string, pay: Review['pay'] = 'none', paid: number | null = null) => {
    await choose(id, { 'good day 10': { text: 'GOOD DAY 10/-', product_id: null } });
    await editReview(id, (r) => ({ ...r, pay, paid, lines: r.lines.map((l) => (l.text.startsWith('GOOD') ? editLine(l, { mrp: 1000 }, true) : l)) }));
  };

  it('saves the purchase as printed: stock, cost, new item, money owed, memory, pictures; and closes the draft', async () => {
    const id = await addBill();
    expect((await getDraft(id))!.supplier_id).toBe(supplier); // recognised
    await ready(id, 'part', 40_000);
    expect(await counts()).toMatchObject({ purchases: 0, stock: 1, products: 2 }); // nothing before Confirm
    const p = await confirmBill(id, await seen(id), [{ page_no: 1, blob: jpeg() }]);

    expect(p).toMatchObject({ supplier_id: supplier, invoice_no: 'GT-4811', invoice_date: '2026-08-21', purchase_date: istDate(), source: 'bill_scan', total: 140_500, paid_amount: 40_000, due_amount: 100_500, round_off: -40 });
    const items = await db().purchase_items.where('purchase_id').equals(p.id).toArray();
    expect(items.reduce((s, i) => s + i.line_total, 0)).toBe(140_540);
    expect(items.find((i) => i.product_id === parle.id)).toMatchObject({ qty: 12_000, cost_price: 6563, line_total: 78_750, bill_text: 'PARLE G 800G', bill_qty: 12_000, bill_unit: 'pcs', gst_rate: 500 });
    expect(await db().products.get(parle.id)).toMatchObject({ stock_qty: 24_000, purchase_price: 6563, avg_cost: 6281, selling_price: 8000, mrp: 8000 });
    const fresh = (await db().products.toArray()).find((x) => x.name_en.startsWith('Good'))!;
    expect(fresh).toMatchObject({ name_en: 'Good Day 10/-', stock_qty: 7000, mrp: 1000, selling_price: 1000, purchase_price: 907, is_public: false, needs_details: true, gst_rate: 500 });
    expect((await supplierLedger(supplier)).owed).toBe(100_500);
    expect((await cashFlowFor(istDate())).cash_supplier_payments).toBe(40_000);

    expect(await findAlias(supplier, 'TATA SALT 1KG')).toMatchObject({ product_id: salt.id }); // the app's own guess, now confirmed
    expect(await findAlias(supplier, 'GOOD DAY 10/-')).toMatchObject({ product_id: fresh.id });
    expect((await db().suppliers.get(supplier))!.gstin).toBe('22AAAAA0000A1ZC');
    expect((await db().purchase_documents.toArray())[0]).toMatchObject({ purchase_id: p.id, storage_path: `${getShopId()}/${p.id}/1.jpg` });
    expect(await getDraft(id)).toBeNull();
    expect(await pagesOf(id)).toEqual([]);
    await expect(confirmBill(id, '', [])).rejects.toMatchObject({ code: 'gone' }); // a second tap saves nothing
    expect((await counts()).purchases).toBe(1);

    const next = await addBill(bill1('GT-4812')); // next bill: everything is known
    expect(resolve(reviewOf(await getDraft(next))!, { ...(await shopFacts()), ...context(await db().products.toArray()), aliases: await aliasesOf(supplier) }).map((i) => i.state)).toEqual(['memory', 'memory', 'memory']);
  });

  it('saves all or nothing', async () => {
    const id = await addBill();
    await expect(confirmBill(id, await seen(id), [])).rejects.toMatchObject({ code: 'not-ready' });
    await ready(id);
    const before = await counts(), was = await seen(id);
    await updateProduct(salt.id, { unit: 'kg' }); // changed on another phone meanwhile: 24 pcs is not 24 kg
    await expect(confirmBill(id, was, [])).rejects.toMatchObject({ code: 'changed' });
    await updateProduct(salt.id, { unit: 'packet' });
    // the very last step fails: the picture has no room
    const add = db().purchase_images.add;
    db().purchase_images.add = (() => Promise.reject(new Error('QuotaExceededError'))) as never;
    await expect(confirmBill(id, was, [{ page_no: 1, blob: jpeg() }])).rejects.toThrow(/Quota/);
    db().purchase_images.add = add;
    expect(await counts()).toEqual(before);
    expect(await db().products.get(parle.id)).toMatchObject({ stock_qty: 12_000, purchase_price: 6000 });
    expect(await getDraft(id)).not.toBeNull();
    await confirmBill(id, was, []);
  });

  it('cases, free goods, a discount on the bill and a new selling price', async () => {
    const id = await addBill();
    await ready(id, 'full');
    await editReview(id, (r) => ({ ...r, total: 135_000, gapOk: 135_000 - (78_750 + 55_440), lines: r.lines.map((l) => (l.text.startsWith('PARLE') ? editLine(l, { unit: 'case', qty: 1000, total: 78_750, pack: 12_000, sell: 8500, mrp: 8500, newMrp: true, expiry: '2027-03-01', batch: 'B7' }, true)
      : l.text.startsWith('GOOD') ? editLine(l, { free: true }, true) : l)) }));
    await choose(id, { 'good day 10': { text: 'GOOD DAY 10/-', product_id: salt.id } }); // free packets of something in the list
    const p = await confirmBill(id, await seen(id), []);
    expect(p).toMatchObject({ total: 135_000, paid_amount: 135_000, round_off: 810 });
    expect(await db().products.get(parle.id)).toMatchObject({ stock_qty: 24_000, mrp: 8500, selling_price: 8500, expiry_date: '2027-03-01' });
    expect(await db().products.get(salt.id)).toMatchObject({ stock_qty: 31_000, purchase_price: 2310, avg_cost: 1788 }); // 554.40 for 31
    expect(await costHistory(salt.id)).toHaveLength(1);
    expect(await findPack(parle.id, 'case')).toBe(12_000);
  });

  it('knows a bill that was saved before, also when it was typed in by hand, but not one that was cancelled', async () => {
    const old = await createPurchase({ supplier_id: supplier, invoice_no: 'gt 4811', lines: [{ product_id: salt.id, qty: 1000, cost_price: 2200 }], paid_amount: 2200 });
    const id = await addBill();
    await ready(id);
    await expect(confirmBill(id, await seen(id), [])).rejects.toMatchObject({ code: 'not-ready' });
    await editReview(id, (r) => ({ ...r, dupOk: old.id }));
    await confirmBill(id, await seen(id), []);
    expect(await findDuplicate(supplier, 'GT-9', '2026-08-21', 140_500)).toBeNull(); // another number: another bill
    expect(await findDuplicate(supplier, null, '2026-08-21', 140_500)).toMatchObject({ invoice_no: 'GT-4811' });
    await db().purchase_voids.bulkAdd((await db().purchases.toArray()).map((p) => ({ id: p.id, purchase_id: p.id, reason: '', created_by: null }) as never));
    expect(await findDuplicate(supplier, 'GT-4811', null, 1)).toBeNull();
  });

  it('the supplier can be chosen late, and a case learned for one item is used on the next bill', async () => {
    const id = (await addBill());
    await chooseSupplierOf(id, null);
    await ready(id);
    await expect(confirmBill(id, await seen(id), [])).rejects.toMatchObject({ code: 'not-ready' }); // money owed, but to whom?
    await chooseSupplierOf(id, supplier);
    await confirmBill(id, await seen(id), []);
    await rememberPack(parle.id, 'case', 24_000);
    expect((await shopFacts()).packs.get(`${parle.id} case`)).toBe(24_000);
    expect((await layoutsOf(supplier)).length).toBeLessThanOrEqual(1);
  });

  it('weighted average cost', () => {
    const p = { stock_qty: 10_000, avg_cost: 1000, purchase_price: 900 };
    expect(averageCost(p, 10_000, 20_000)).toBe(1500);
    expect(averageCost({ ...p, avg_cost: null }, 10_000, 20_000)).toBe(1450);
    expect(averageCost({ ...p, stock_qty: -5000 }, 10_000, 20_000)).toBe(2000); // sold more than was counted
    expect(averageCost({ stock_qty: 10_000, purchase_price: 0 }, 10_000, 20_000)).toBe(2000); // cost was never known
  });

  it('passes the real cloud rules, and pictures wait until they can be uploaded', async () => {
    const id = await addBill();
    await ready(id);
    await editReview(id, (r) => ({ ...r, lines: r.lines.map((l) => (l.text.startsWith('TATA') ? editLine(l, { expiry: addDays(istDate(), 90), batch: 'B1' }, true) : l)) }));
    const p = await confirmBill(id, await seen(id), [{ page_no: 1, blob: jpeg() }, { page_no: 2, blob: jpeg() }]);
    const cloud = await freshDb();
    const owner = await cloud.account({ email: 'owner@example.com' });
    const api: CloudApi = { rpc: <T,>(fn: string, args: Record<string, unknown> = {}) => cloud.rpc<T>(owner, fn, args) };
    await linkCloud(api);
    expect(await push(api)).toMatchObject({ failed: 0, remaining: 0 });
    const [row] = await cloud.rows<Record<string, unknown>>('service', 'select source, invoice_date::text, total::int, round_off::int from purchases');
    expect(row).toEqual({ source: 'bill_scan', invoice_date: '2026-08-21', total: 140_500, round_off: -40 });
    expect(await cloud.rows('service', 'select 1 from purchase_documents')).toHaveLength(2);

    const files = new Map<string, Blob>();
    let broken = true;
    const store: PictureStore = {
      upload: async (path, blob) => { if (broken && path.endsWith('1.jpg')) throw new Error('offline'); files.set(path, blob); },
      download: async (path) => { const b = files.get(path); if (!b) throw new Error('gone'); return b; },
    };
    expect(await uploadBillPictures(store)).toEqual({ sent: 1, failed: 1 });
    broken = false;
    expect(await uploadBillPictures(store)).toEqual({ sent: 1, failed: 0 });
    expect(await uploadBillPictures(store)).toEqual({ sent: 0, failed: 0 });
    expect([...files.keys()].sort()).toEqual([1, 2].map((k) => `${getShopId()}/${p.id}/${k}.jpg`));
    await db().purchase_images.toCollection().modify({ created_at: '2026-01-01T00:00:00.000Z' });
    await uploadBillPictures(store); // long ago and safe in the cloud: the phone's copy goes
    expect(await db().purchase_images.count()).toBe(0);
    expect((await billPictures(p.id, false, store)).map((x) => x.blob)).toEqual([null, null]);
    expect((await billPictures(p.id, true, store)).every((x) => x.blob)).toBe(true);
  });
});
