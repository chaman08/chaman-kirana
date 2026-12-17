/** Bill scanning, phase 5: which of the shop's items is a line on the bill, who is the supplier, and what is remembered. */
import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import { buildCatalog, canRemember, compareSize, matchLine, matchSupplier, nameParts, type Alias, type MatchProduct } from '../../src/lib/billMatch';
import { parseBill, type PageWords } from '../../src/lib/billParse';
import { billTextKey } from '../../src/lib/packs';
import { aliasesOf, rememberAlias } from '../../src/services/billMemoryService';
import { choicesOf, choose, chooseSupplierOf } from '../../src/services/billMatchService';
import { lineKey } from '../../src/lib/billReview';
import { createDraft, discardDraft, getDraft } from '../../src/services/draftService';
import { createProduct } from '../../src/services/productService';
import { createShop } from '../../src/services/shopService';
import { createSupplier } from '../../src/services/supplierService';
import { CATALOG } from '../eval/catalog';
import { pairUp, readTruth } from '../eval/score';

const item = (name: string, mrp = 0, more: Partial<MatchProduct> = {}): MatchProduct => ({ id: `${name}|${mrp}`, name_en: name, name_hi: '', mrp: mrp * 100, is_loose: false, ...more });
const match = (text: string, items: MatchProduct[], mrp: number | null = null, aliases: Alias[] = []) =>
  matchLine({ text, mrp: mrp === null ? null : mrp * 100, hsn: null }, buildCatalog(items), aliases);
const alias = (bill_text: string, product_id: string): Alias => ({ bill_text, bill_key: billTextKey(bill_text), product_id, times_confirmed: 1 });

describe('a name taken apart', () => {
  it('size, price and words', () => {
    expect(nameParts('Colgate Paste 100g 73/-')).toEqual({ words: ['colgate', 'paste'], size: { of: 'g', n: 100 }, price: 7300 });
    expect(nameParts('GD CASHW MRP 10/- 84 PK EXTRA')).toEqual({ words: ['gd', 'cashw'], size: null, price: 1000 });
    expect(nameParts('BHUJIA SEV 17GM 5.00')).toEqual({ words: ['bhujia', 'sev'], size: { of: 'g', n: 17 }, price: 500 });
    expect(nameParts('Atta Chakki (1kg*30)').size).toEqual({ of: 'g', n: 1000 }); // a bag of 1 kg, 30 in the case
    expect(nameParts('HAPPY COOKIES 60 g + 20 g').size).toEqual({ of: 'g', n: 80 });
    expect(nameParts('Mustard Oil 1 L').size).toEqual({ of: 'ml', n: 1000 });
    expect(nameParts('LUX SOAP RS 10').price).toBe(1000);
    expect(nameParts('आटा 5kg').size).toEqual({ of: 'g', n: 5000 });
  });
  it('sizes: the same, nearly the same, or another pack', () => {
    const g = (n: number) => ({ of: 'g' as const, n });
    expect([compareSize(g(34.5), g(34.5)), compareSize(g(52), g(56)), compareSize(g(800), g(56)), compareSize(g(800), null)]).toEqual(['same', 'near', 'other', 'unknown']);
  });
});

describe('matching', () => {
  const PARLE = [item('Parle-G 56 g', 5), item('Parle-G 800 g', 90)];
  it('never takes another size', () => {
    expect(match('PARLE-G 800G', PARLE)).toMatchObject({ status: 'matched', productId: 'Parle-G 800 g|90', options: { length: 1 } });
    expect(match('PARLE-G 250G', PARLE)).toMatchObject({ status: 'new', options: [] });
    expect(match('PARLE-G 60G', PARLE)).toMatchObject({ status: 'suggested', productId: null }); // a few grams off: ask
    expect(match('PARLE-G', PARLE)).toMatchObject({ status: 'suggested', options: { length: 2 } }); // no size on the bill: ask
  });
  it('never takes another price', () => {
    const vim = [item('Vim Bar', 5), item('Vim Bar', 10)];
    expect(match('Vim Bar Soap 5/-', vim).productId).toBe('Vim Bar|5');
    expect(match('VIM BAR RS 10', vim).productId).toBe('Vim Bar|10');
    expect(match('Vim Bar 20/-', vim)).toMatchObject({ status: 'suggested', productId: null });
  });
  it('the same size at a new MRP is still the same item', () => {
    expect(match('HALDI POWDER 100G', [item('Haldi Powder 100g', 38)], 42)).toMatchObject({ status: 'matched', options: [{ price: 'other', size: 'same' }] });
  });
  it('short forms, initials, spelling and Hindi', () => {
    const shop = [item('Good Day Cashew', 10), item('Good Day Butter', 10), item('Cadbury Dairy Milk', 5), item('Tiger Cream Chocolate', 5), item('Tiger Cream Orange', 5),
      item('Kashmiri Mirch 100g', 126), item('Aloo Bhujia', 10), item('', 50, { id: 'atta', name_hi: 'सिल्वर आटा 1kg' })];
    const id = (text: string, mrp?: number) => match(text, shop, mrp ?? null).productId;
    expect(id('GD CASHW MRP 10/- 84 PK')).toBe('Good Day Cashew|10');
    expect(id('GOODDAY CASHEW NEW 10.00')).toBe('Good Day Cashew|10');
    expect(id('CDM 5.00', 360)).toBe('Cadbury Dairy Milk|5'); // the MRP column is for the whole box
    expect(id('TIGER CREM CHOCO MRP 5/- 144')).toBe('Tiger Cream Chocolate|5');
    expect(id('KASHMIRI CHILLI 100GM')).toBe('Kashmiri Mirch 100g|126');
    expect(id('ALU BHUJIA 10.00')).toBe('Aloo Bhujia|10');
    expect(id('SILVER ATTA 1KG')).toBe('atta');
  });
  it('asks when a word is left over that may be the one that matters', () => {
    expect(match('GOOD DAY PISTA 10/-', [item('Good Day Cashew', 10)])).toMatchObject({ productId: null });
    expect(match('CLINIC PLUS EGG 1/-', [item('Clinic Plus Shampoo', 1)])).toMatchObject({ status: 'suggested' });
    expect(match('DOVE SOAP 10/-', [item('Dove Shampoo', 10)]).productId).toBeNull();
    expect(match('SUGAR 50KG', [item('Sugar', 46, { is_loose: true })])).toMatchObject({ status: 'suggested' }); // bags to kilos: ask
  });
  it('nothing alike: new; no name read or no items: new, no crash', () => {
    expect(match('HARPIC 500ML', PARLE)).toEqual({ status: 'new', by: null, productId: null, options: [] });
    expect(match('5.00', PARLE).status).toBe('new');
    expect(match('PARLE-G 800G', []).status).toBe('new');
  });
  it('what the owner chose before comes first, also if a letter is read differently, but not with another number', () => {
    const shop = [item('Good Day Cashew', 10), item('Rusk', 10)], known = [alias('BRIT SPL CRUNCHY 10/- 64PK', 'Rusk|10')];
    expect(match('BRIT SPL CRUNCHY 10/- 64PK', shop, null, known)).toMatchObject({ status: 'matched', by: 'memory', productId: 'Rusk|10' });
    expect(match('BR1T SPL CRUNCHV 10/- 64PK', shop, null, known).productId).toBeNull(); // a digit inside a word is another number
    expect(match('BRlT SPL CRUNCHV 10/- 64PK', shop, null, known)).toMatchObject({ by: 'memory', productId: 'Rusk|10' });
    expect(match('BRIT SPL CRUNCHY 5/- 64PK', shop, null, known).productId).toBeNull();
    expect(match('BRIT SPL CRUNCHY 10/- 64PK', [shop[0]!], null, known).productId).toBeNull(); // that item was deleted
    expect(canRemember('5.00')).toBe(false);
    expect(match('5.00', shop, null, [alias('5.00', 'Rusk|10')]).productId).toBeNull();
  });
  it('is quick enough with 3000 items', () => {
    const many = buildCatalog(Array.from({ length: 3000 }, (_, i) => ({ ...CATALOG[i % CATALOG.length]!, id: `${i}`, brand: `Brand${i % 400}` })));
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) matchLine({ text: `TIGER CREAM ELAICHI MRP ${i + 1}/-144`, mrp: 500, hsn: null }, many);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe('the supplier', () => {
  const list = [{ id: 'v', name: 'Vikash', gstin: '' }, { id: 'g', name: 'Gupta Traders', gstin: '22AAAAA0000A1ZC' }, { id: 's', name: 'Sharma & Sons', gstin: '' }];
  const who = (supplier: string | null, gstin: string | null = null, gstinSeen: string[] = []) => matchSupplier({ supplier, gstin, gstinSeen }, list)?.id ?? null;
  it('by GST number, also when it was misread; by name, also when the owner typed a short one', () => {
    expect(who('something else', '22AAAAA0000A1ZC')).toBe('g');
    expect(who(null, null, ['22AAAAAG0008A1ZC'])).toBe('g');
    expect(who('VIKASH PROVISION AND AGENCIES')).toBe('v');
    expect(who('SHARMA AND SONS PVT LTD')).toBe('s');
    expect(who('Gupta Traderz')).toBe('g');
  });
  it('nobody when unsure', () => {
    expect(who('Verma Stores')).toBeNull();
    expect(who('Gupta Traders', '27BBBBB1111B1Z5')).toBeNull(); // same name, another GST number
    expect(who(null)).toBeNull();
    expect(matchSupplier({ supplier: 'Gupta Traders', gstin: null, gstinSeen: [] }, [list[1]!, { id: 'x', name: 'Gupta Trader', gstin: '' }])).toBeNull();
  });
});

describe('answers', () => {
  let n = 0;
  beforeEach(async () => { await useTestDb(`test-billmatch-${n++}`); await createShop({ name: 'Chaman', phone: '9876543210' }); });
  const product = (name: string) => createProduct({ name_en: name, unit: 'pcs', mrp: 1000, purchase_price: 800, selling_price: 1000 });
  it('are kept with the unfinished bill and remembered for the supplier, also if the supplier is chosen later', async () => {
    const [p, q, s] = [await product('Good Day Cashew'), await product('Rusk'), await createSupplier({ name: 'A R Trade' })];
    const d = await createDraft({ pages: 2 });
    const text = 'GD CASHW MRP 10/-', key = lineKey(text, 'page1:400');
    await choose(d.id, { [key]: { text, product_id: q.id } });
    expect(await aliasesOf(s.id)).toEqual([]);
    await chooseSupplierOf(d.id, s.id);
    expect((await aliasesOf(s.id)).map((a) => a.product_id)).toEqual([q.id]);
    await choose(d.id, { [key]: { text, product_id: p.id } }); // corrected
    expect((await aliasesOf(s.id)).map((a) => [a.product_id, a.times_confirmed])).toEqual([[p.id, 1]]);
    const now = (await getDraft(d.id))!;
    expect(now.state).toMatchObject({ pages: 2 });
    expect(choicesOf(now)).toEqual({ [key]: { text, product_id: p.id } });
    await choose(d.id, { [key]: { text, product_id: null } }); // a new item after all
    expect(await aliasesOf(s.id)).toEqual([]);
  });
  it('a line whose name was not read is answered for itself only and never remembered', async () => {
    const [p, s] = [await product('Dairy Milk'), await createSupplier({ name: 'Vikash' })];
    const d = await createDraft({}, s.id);
    expect(lineKey('5.00', 'a:1')).not.toBe(lineKey('5.00', 'a:2'));
    await choose(d.id, { [lineKey('5.00', 'a:1')]: { text: '5.00', product_id: p.id } });
    expect(await db().supplier_item_aliases.count()).toBe(0);
  });
  it('come too late for a bill that was thrown away', async () => {
    const [p, s] = [await product('Salt'), await createSupplier({ name: 'A' })];
    const d = await createDraft({}, s.id);
    await discardDraft(d.id);
    expect(await choose(d.id, { ['salt']: { text: 'SALT', product_id: p.id } })).toBe(false);
    expect(await aliasesOf(s.id)).toEqual([]);
  });
  it('do not wipe the pieces per case learned before', async () => {
    const [p, s] = [await product('Salt'), await createSupplier({ name: 'A' })];
    await rememberAlias({ supplier_id: s.id, bill_text: 'SALT', product_id: p.id, purchase_unit: 'case', pieces_per_unit: 24_000 });
    expect(await rememberAlias({ supplier_id: s.id, bill_text: 'SALT', product_id: p.id })).toMatchObject({ purchase_unit: 'case', pieces_per_unit: 24_000, times_confirmed: 2 });
  });
});

// Only on the owner's computer, with the private sample pages and a made-up item list (tests/eval/catalog.ts)
const REAL = 'tests/fixtures/bills-private/';
describe.skipIf(!existsSync(`${REAL}words.json`))('the sample pages', () => {
  it('no wrong automatic match, also when the right item is missing from the list', () => {
    const pages = JSON.parse(readFileSync(`${REAL}words.json`, 'utf8')) as (PageWords & { n: number })[];
    const all = buildCatalog(CATALOG);
    const wrong: string[] = [];
    let right = 0;
    for (const t of readTruth(readFileSync(`${REAL}truth.txt`, 'utf8'))) {
      for (const [l, p] of pairUp(t.lines, parseBill([pages.find((x) => x.n === t.page)!], { shopName: 'Chaman' }).lines)) {
        const meant = matchLine({ text: l.text, mrp: l.mrp, hsn: null }, all).options[0]?.id; // checked by eye
        if (!p || !meant) continue;
        const got = matchLine(p, all).productId;
        if (got === meant) right++; else if (got) wrong.push(`${p.text} → ${got}`);
        const other = matchLine(p, buildCatalog(CATALOG.filter((c) => c.id !== meant))).productId;
        if (other) wrong.push(`${p.text} → ${other} (right item missing)`);
      }
    }
    expect(wrong).toEqual([]);
    expect(right).toBeGreaterThanOrEqual(50);
  });
});
