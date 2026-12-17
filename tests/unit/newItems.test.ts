/** Bill scanning, phase 7: new items with barcode, photo and details; "Needs details"; barcode lookup. Nothing here uses the internet. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import { emptyLine, fingerprint, newItems, noSetup, resolve, summarize, type Review, type ReviewLine, type Setup } from '../../src/lib/billReview';
import { buildCatalog } from '../../src/lib/billMatch';
import { istDate } from '../../src/lib/dates';
import { guessBrand, guessCategory } from '../../src/lib/guess';
import { suggestionText } from '../../src/lib/openFoodFacts';
import { lookupBarcode } from '../../src/services/barcodeLookup';
import { choicesOf, choose } from '../../src/services/billMatchService';
import { cleanUpPages } from '../../src/services/billPageService';
import { confirmBill, editReview, reviewOf, shopFacts } from '../../src/services/billReviewService';
import { createDraft, discardDraft, getDraft } from '../../src/services/draftService';
import { changeLabels, labelQueue, labelsFor } from '../../src/services/labelService';
import { addDraftPhoto, isOffPhoto, photoOf, savePhoto } from '../../src/services/photoService';
import { barcodesOf, createCategory, createProduct, deleteProduct, findByBarcode, getProduct, listNeedsDetails, saveDetails, type Details } from '../../src/services/productService';
import { createShop } from '../../src/services/shopService';
import { linkCloud, push, type CloudApi } from '../../src/sync/engine';
import { removePhoto, uploadProductPhotos, type PhotoStore } from '../../src/sync/productPhotos';
import { freshDb } from '../../supabase/tests/harness';

const EAN = '8901234567890', EAN2 = '4006381333931';
const webp = (size = 10) => new Blob([new Uint8Array(size)], { type: 'image/webp' });

let n = 0;
beforeEach(async () => {
  await useTestDb(`new-items-${++n}`);
  await createShop({ name: 'Test Kirana', address: '', phone: '', upi_id: '' } as never);
});

describe('barcode lookup', () => {
  const asked: string[] = [];
  let answer: (url: string) => Response;
  beforeEach(() => {
    asked.length = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true, advanceTimeDelta: 400 });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', async (url: string) => { asked.push(url); return answer(url); });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const none = () => new Response(JSON.stringify({ status: 0 }), { status: 404 });
  const known = (product: object) => new Response(JSON.stringify({ status: 1, product }));

  it('asks each barcode once, sends only the number, and keeps the answer', async () => {
    answer = () => known({ product_name: 'Cream Cracker', brands: 'Acme, Other', quantity: '70 g', image_front_url: 'https://images.openfoodfacts.org/a.400.jpg' });
    const [a, b] = await Promise.all([lookupBarcode(EAN), lookupBarcode(EAN)]);
    expect(a).toMatchObject({ name: 'Cream Cracker', brand: 'Acme', quantity: '70 g', source: 'openfoodfacts', found: true, image_url: 'https://images.openfoodfacts.org/a.400.jpg' });
    expect(b).toEqual(a);
    expect(await lookupBarcode(EAN)).toEqual(a);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(`/product/${EAN}.json`);
    expect(asked[0]).not.toContain('Test');
    expect(suggestionText(a!)).toBe('Acme Cream Cracker 70 g');
  });
  it('tries the sites for other goods, and remembers "not known" too', async () => {
    answer = (url) => (url.includes('openbeautyfacts') ? known({ product_name_en: 'Soap', image_front_url: 'https://evil.example/x.jpg' }) : none());
    expect(await lookupBarcode(EAN)).toMatchObject({ name: 'Soap', source: 'openbeautyfacts', image_url: '' }); // pictures only from their own site
    answer = none;
    expect(await lookupBarcode(EAN2)).toBeNull();
    expect(asked).toHaveLength(6);
    expect(await lookupBarcode(EAN2)).toBeNull();
    expect(asked).toHaveLength(6);
  });
  it('no proper answer is not kept, and codes nobody else knows are never sent', async () => {
    answer = (url) => (url.includes('openfoodfacts') ? none() : new Response('busy', { status: 503 }));
    expect(await lookupBarcode(EAN)).toBeNull();
    expect(await db().product_barcode_cache.count()).toBe(0);
    asked.length = 0;
    for (const code of ['CK00042', '2012345678900', '12345', '8901234567894']) expect(await lookupBarcode(code)).toBeNull();
    vi.stubGlobal('navigator', { onLine: false });
    expect(await lookupBarcode(EAN)).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe('guesses', () => {
  const categories = [['s', 'Biscuits & Snacks'], ['h', 'Soap & Household'], ['t', 'Tea & Coffee'], ['m', 'Masala & Spices'], ['g', 'Rice, Atta & Grains']].map(([id, name_en]) => ({ id: id!, name_en: name_en!, name_hi: '' }));
  it('category from the words, or from what the brand is filed under in this shop', () => {
    const guess = (name: string, products: { name_en: string; category_id: string | null }[] = []) => guessCategory(name, products, categories);
    expect(['Good Day Cookies 60 g', 'Maggi Noodles 70g', 'Vim Bar Soap 5/-', 'Tata Agni Tea 250GR', 'Kasuri Methi 25GM', 'Silver Coin Chakki Atta'].map((x) => guess(x))).toEqual(['s', 's', 'h', 't', 'm', 'g']);
    expect(guess('Zzz 5/-')).toBeNull();
    expect(guess('Acme Curls', [{ name_en: 'Acme Wheel', category_id: 's' }])).toBe('s');
    expect(guess('Acme Thing', [{ name_en: 'Acme One', category_id: 's' }, { name_en: 'Acme Two', category_id: 'h' }])).toBeNull(); // says nothing
    expect(guessCategory('Maggi Noodles', [], [])).toBeNull();
  });
  it('brand', () => {
    expect([guessBrand('PARLE-G 90G'), guessBrand('Surf Excel 1kg'), guessBrand('Loose Rice'), guessBrand('Velvet Soap')]).toEqual(['Parle', 'Surf Excel', '', '']);
    expect(guessBrand('Acme Salt', [{ brand: 'Acme' }])).toBe('Acme');
  });
});

describe('new items on a bill', () => {
  const line = (id: string, text: string, setup?: Partial<Setup>): ReviewLine => ({ ...emptyLine(id), text, unit: 'pcs', qty: 12_000, total: 12_000, mrp: 2000, touched: true, ...(setup && { setup: { ...noSetup, ...setup } }) });
  async function draft(lines: ReviewLine[]): Promise<string> {
    const d = await createDraft({ pages: 0 }, null);
    const review: Review = { read: {}, supplier: null, gstin: null, gstinSeen: [], invoiceNo: 'A-1', date: null, total: null, tax: null, columns: null, warnings: [], addsGst: false, edited: [], lines, gapOk: null, dupOk: null, pay: 'full', paid: null, fromCash: true };
    await editReview(d.id, () => review, true);
    await choose(d.id, Object.fromEntries((await items(d.id)).map((i) => [i.key, { text: i.line.text, product_id: null }])));
    return d.id;
  }
  async function items(id: string) {
    const d = (await getDraft(id))!, facts = await shopFacts();
    return resolve(reviewOf(d)!, { ...facts, products: new Map(facts.products.map((p) => [p.id, p])), catalog: buildCatalog(facts.products), aliases: [], choices: choicesOf(d), today: istDate() });
  }
  const confirm = async (id: string) => { const i = await items(id); return confirmBill(id, fingerprint(i, summarize(reviewOf((await getDraft(id))!)!, i, null, null)), []); };
  const named = async (name: string) => (await db().products.toArray()).find((p) => p.name_en === name)!;

  it('finished ones are complete and visible, the rest wait under "Needs details"; stock is added for all', async () => {
    const cat = await createCategory('Snacks');
    const id = await draft([
      line('a', 'ACME CRACKER 70G', { done: true, barcode: EAN, brand: 'Acme', category: cat.id }),
      line('b', 'PLAIN SUGAR CANDY', { done: true, own: true, isPublic: false }),
      line('c', 'PLAIN SUGAR CANDY'), line('d', 'OTHER THING 5/-', { barcode: EAN2 }),
    ]);
    expect(newItems(await items(id)).map((i) => i.line.id)).toEqual(['a', 'b', 'd']); // the same name twice is one item
    const photo = await addDraftPhoto(id, webp(), true);
    await editReview(id, (r) => ({ ...r, lines: r.lines.map((l) => (l.id === 'a' ? { ...l, setup: { ...l.setup!, photo } } : l)) }));
    await confirm(id);

    const a = await named('Acme Cracker 70G'), b = await named('Plain Sugar Candy'), d = await named('Other Thing 5/-');
    expect(a.needs_details).toBeFalsy();
    expect(a).toMatchObject({ is_public: true, brand: 'Acme', category_id: cat.id, stock_qty: 12_000, internal_code: null });
    expect((await findByBarcode(EAN))!.id).toBe(a.id);
    expect(b).toMatchObject({ is_public: false, stock_qty: 24_000 });
    expect(b.needs_details).toBeFalsy();
    expect(b.internal_code).toMatch(/^CK\d{5}$/);
    expect(await labelQueue()).toEqual({ [b.id]: 24 }); // a sticker for each piece, from both lines
    expect(d).toMatchObject({ needs_details: true, is_public: false, stock_qty: 12_000 });
    expect((await findByBarcode(EAN2))!.id).toBe(d.id); // what was entered before "Finish later" is not lost
    expect((await listNeedsDetails()).map((p) => p.id)).toEqual([d.id]);
    const p = (await photoOf(a.id))!;
    expect(p).toMatchObject({ draft_id: null, uploaded: 0, off: true });
    expect(isOffPhoto(p.path)).toBe(true);
    expect(p.path).toMatch(/\.webp$/);
    await cleanUpPages(); // the bill is done, the photo stays
    expect(await photoOf(a.id)).toBeDefined();
  });

  it('a barcode that was given to another item meanwhile stops the whole bill', async () => {
    const id = await draft([line('a', 'ACME CRACKER 70G', { barcode: EAN, done: true })]);
    await createProduct({ name_en: 'Someone else', unit: 'pcs', selling_price: 100, barcodes: [EAN] });
    await expect(confirm(id)).rejects.toThrow(/Someone else/);
    expect(await db().purchases.count()).toBe(0);
    expect(await getDraft(id)).not.toBeNull();
  });

  it('photos of a bill that was thrown away are removed', async () => {
    const id = await draft([line('a', 'X 5/-')]);
    await addDraftPhoto(id, webp(), false);
    await cleanUpPages();
    expect(await db().product_photos.count()).toBe(1);
    await discardDraft(id);
    await cleanUpPages();
    expect(await db().product_photos.count()).toBe(0);
  });
});

describe('finishing an item later', () => {
  const details = (e: Partial<Details> = {}): Details => ({ name: '', brand: 'Acme', category_id: null, mrp: 2000, selling_price: 1900, barcode: '', own_code: false, is_public: true, ...e });
  const fresh = () => createProduct({ name_en: 'Cracker', unit: 'pcs', selling_price: 2000, opening_stock: 6000, needs_details: true, is_public: false });

  it('"Finish later" keeps it hidden and listed, "Done" does not', async () => {
    const p = await fresh();
    await saveDetails(p.id, details({ barcode: EAN }), false);
    expect(await getProduct(p.id)).toMatchObject({ name_en: 'Cracker', needs_details: true, is_public: false, brand: 'Acme', selling_price: 1900 });
    await saveDetails(p.id, details({ name: 'Acme Cracker', barcode: EAN2 }), true);
    expect(await getProduct(p.id)).toMatchObject({ name_en: 'Acme Cracker', needs_details: false, is_public: true });
    expect((await barcodesOf(p.id)).map((b) => b.barcode)).toEqual([EAN2]); // corrected, not added
    expect(await listNeedsDetails()).toEqual([]);
  });
  it('saves all or nothing', async () => {
    const p = await fresh();
    await createProduct({ name_en: 'Someone else', unit: 'pcs', selling_price: 100, barcodes: [EAN] });
    await expect(saveDetails(p.id, details({ barcode: EAN, own_code: true }), true)).rejects.toThrow(/Someone else/);
    expect(await getProduct(p.id)).toMatchObject({ needs_details: true, internal_code: null });
  });
  it('our own code waits for the printer, one sticker for each piece', async () => {
    const p = await fresh();
    await saveDetails(p.id, details({ own_code: true }), true);
    expect(await labelQueue()).toEqual({ [p.id]: 6 });
    await changeLabels(p.id, (x) => x - 6);
    expect(await labelQueue()).toEqual({});
    expect([labelsFor('kg', 25_000), labelsFor('pcs', 0), labelsFor('pcs', 9_000_000)]).toEqual([1, 1, 480]);
  });
});

describe('photos of items', () => {
  const files = new Map<string, Blob>();
  let broken = false;
  const store: PhotoStore = {
    upload: async (path, blob) => { if (broken) throw new Error('offline'); files.set(path, blob); },
    remove: async (path) => { files.delete(path); },
  };
  beforeEach(() => { files.clear(); broken = false; });

  it('wait for internet; the item points to the photo only once it is there; the old one is removed', async () => {
    const p = await createProduct({ name_en: 'Cracker', unit: 'pcs', selling_price: 2000 });
    await savePhoto(p.id, webp(), false);
    broken = true;
    expect(await uploadProductPhotos(store)).toEqual({ sent: 0, failed: 1 });
    expect((await getProduct(p.id))!.image_path ?? null).toBeNull();
    broken = false;
    expect(await uploadProductPhotos(store)).toEqual({ sent: 1, failed: 0 });
    const first = (await getProduct(p.id))!.image_path!;
    expect([...files.keys()]).toEqual([first]);
    expect(await uploadProductPhotos(store)).toEqual({ sent: 0, failed: 0 });

    await new Promise((r) => setTimeout(r, 5));
    await savePhoto(p.id, webp(20), true);
    await uploadProductPhotos(store);
    const second = (await getProduct(p.id))!.image_path!;
    expect(second).not.toBe(first);
    expect([...files.keys()]).toEqual([second]);
    expect(await photoOf(p.id)).toMatchObject({ uploaded: 1 }); // the phone's copy stays

    vi.stubGlobal('navigator', { onLine: true });
    await removePhoto(p.id, store);
    vi.unstubAllGlobals();
    expect(files.size).toBe(0);
    expect((await getProduct(p.id))!.image_path).toBeNull();
  });

  it('a photo that was replaced or removed while it was being sent does not come back', async () => {
    const p = await createProduct({ name_en: 'Cracker', unit: 'pcs', selling_price: 2000 });
    await savePhoto(p.id, webp(), false);
    await uploadProductPhotos({ ...store, upload: async (path, blob) => { files.set(path, blob); await db().product_photos.where('product_id').equals(p.id).delete(); } });
    expect(files.size).toBe(0);
    expect((await getProduct(p.id))!.image_path ?? null).toBeNull();
    await savePhoto(p.id, webp(), false);
    await deleteProduct(p.id);
    expect(await uploadProductPhotos(store)).toEqual({ sent: 0, failed: 0 });
    expect(await db().product_photos.count()).toBe(0);
  });
});

it('the cloud accepts the new details and the barcode answers', async () => {
  const p = await createProduct({ name_en: 'Cracker', unit: 'pcs', selling_price: 2000, needs_details: true, is_public: false, brand: 'Acme' });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ status: 1, product: { product_name: 'Cracker' } })));
  await lookupBarcode(EAN);
  vi.unstubAllGlobals();
  const cloud = await freshDb();
  const owner = await cloud.account({ email: 'owner@example.com' });
  const api: CloudApi = { rpc: <T,>(fn: string, args: Record<string, unknown> = {}) => cloud.rpc<T>(owner, fn, args) };
  await linkCloud(api);
  expect(await push(api)).toMatchObject({ failed: 0, remaining: 0 });
  await saveDetails(p.id, { name: '', brand: 'Acme', category_id: null, mrp: 2000, selling_price: 2000, barcode: EAN, own_code: false, is_public: true }, true);
  expect(await push(api)).toMatchObject({ failed: 0, remaining: 0 });
  expect(await cloud.rows('service', 'select brand, needs_details, is_public from products')).toEqual([{ brand: 'Acme', needs_details: false, is_public: true }]);
  expect(await cloud.rows('service', 'select barcode, name from product_barcode_cache')).toEqual([{ barcode: EAN, name: 'Cracker' }]);
});
