/**
 * From a checked bill to a purchase. Until Confirm only the unfinished bill is saved; Confirm saves everything in one go,
 * or nothing: purchase, stock, costs, new items, what was learned, and the pictures. It works without internet.
 */
import { db } from '../db/db';
import type { DraftPurchaseScan, Product, Purchase, PurchaseDocument, PurchaseImage } from '../db/types';
import { getShopId, insert, tx } from '../db/write';
import { buildCatalog, canRemember, matchSupplier } from '../lib/billMatch';
import { layoutKey, parseBill, type Columns } from '../lib/billParse';
import { fingerprint, isOutdated, makeReview, noSetup, resolve, summarize, type Context, type Item, type Review } from '../lib/billReview';
import { istDate, nowIso } from '../lib/dates';
import type { Milli, Paise } from '../lib/money';
import { normalizeUnit } from '../lib/packs';
import { aliasesOf, layoutsOf, rememberAlias, rememberLayout, rememberPack } from './billMemoryService';
import { chooseSupplierOf, choicesOf } from './billMatchService';
import { pagesOf } from './billPageService';
import { finishDraft, getDraft, saveDraft } from './draftService';
import { changeLabels, labelsFor } from './labelService';
import { attachPhoto } from './photoService';
import { createProduct, listProducts } from './productService';
import { createPurchase } from './purchaseService';
import { listSuppliers, updateSupplier } from './supplierService';

export const reviewOf = (d: DraftPurchaseScan | null | undefined): Review | null => (d?.state.review as Review | undefined) ?? null;

/**
 * Makes the review from the pages, or brings it up to date after a page was added, removed or read again.
 * Returns the supplier if it was recognised just now. Does nothing while a page is still unread.
 */
export async function refreshReview(draftId: string, shopName: string): Promise<{ recognised: string | null }> {
  const nothing = { recognised: null };
  const pages = await pagesOf(draftId);
  const d = await getDraft(draftId);
  if (!d || !pages.length || pages.some((p) => !p.words)) return nothing;
  const marks = pages.map((p) => ({ id: p.id, mark: `${p.w}x${p.h} ${p.words!.length} ${Math.round(p.words!.reduce((s, w) => s + w.conf + w.x0 + w.y0, 0))}` }));
  if (!isOutdated(reviewOf(d), marks)) return nothing;

  const words = pages.map((p) => ({ words: p.words!, w: p.w, h: p.h }));
  let bill = parseBill(words, { shopName });
  const known = d.supplier_id ? null : matchSupplier(bill, await listSuppliers());
  const supplierId = d.supplier_id ?? known?.id ?? null;
  const columns = supplierId ? (await layoutsOf(supplierId)).map((l) => l.hints as unknown as Columns) : [];
  if (columns.length) bill = parseBill(words, { shopName, columns });

  if (known) await chooseSupplierOf(draftId, known.id);
  await editReview(draftId, (old) => makeReview(bill, marks, old), true);
  return { recognised: known?.name ?? null };
}

/** Autosave: every change goes straight into the unfinished bill. False if it was finished or thrown away meanwhile. */
export async function editReview(draftId: string, change: (r: Review) => Review): Promise<boolean>;
export async function editReview(draftId: string, change: (r: Review | null) => Review, create: true): Promise<boolean>;
export async function editReview(draftId: string, change: (r: never) => Review, create = false): Promise<boolean> {
  return tx(['draft_purchase_scans'], async () => {
    const d = await getDraft(draftId), r = reviewOf(d);
    if (!d || (!r && !create)) return false;
    return saveDraft(draftId, { state: { ...d.state, review: change(r as never) } });
  });
}

// ---------------------------------------------------------------- what the rules need to know about the shop

export type ShopFacts = Pick<Context, 'packs' | 'usual'> & { products: Product[] };

export async function shopFacts(): Promise<ShopFacts> {
  const packs = new Map<string, Milli>();
  for (const p of await db().product_pack_conversions.toArray()) if (!p.deleted) packs.set(`${p.product_id} ${p.purchase_unit}`, p.pieces_per_unit);
  const most = new Map<string, { n: number; max: Milli }>();
  for (const i of await db().purchase_items.toArray()) {
    if (i.is_free) continue;
    const m = most.get(i.product_id);
    most.set(i.product_id, { n: (m?.n ?? 0) + 1, max: Math.max(m?.max ?? 0, i.qty) });
  }
  return { products: await listProducts(), packs, usual: new Map([...most].filter(([, m]) => m.n >= 2).map(([id, m]) => [id, m.max])) };
}

/** An earlier purchase that looks like this very bill. Cancelled purchases do not count. */
export async function findDuplicate(supplierId: string | null, invoiceNo: string | null, date: string | null, total: Paise): Promise<Purchase | null> {
  if (!supplierId) return null;
  const no = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const same = (await db().purchases.where('supplier_id').equals(supplierId).toArray()).filter((p) => !p.deleted
    && (no(invoiceNo) && no(p.invoice_no) ? no(p.invoice_no) === no(invoiceNo) : !!date && p.invoice_date === date && p.total === total));
  for (const p of same) if (!(await db().purchase_voids.where('purchase_id').equals(p.id).count())) return p;
  return null;
}

// ---------------------------------------------------------------- confirm

export class ConfirmError extends Error {
  constructor(public code: 'gone' | 'not-ready' | 'changed') { super(code); }
}

const round = (percent: number | null): number | null => (percent === null ? null : Math.round(percent * 100));

/**
 * `seen`: fingerprint of what was on the screen. If anything is different now, nothing is saved and the owner looks again.
 * `pictures`: small copies of the pages, made before, because a picture cannot be drawn in the middle of saving.
 */
export async function confirmBill(draftId: string, seen: string, pictures: { page_no: number; blob: Blob }[]): Promise<Purchase> {
  return tx(['draft_purchase_scans', 'purchases', 'purchase_items', 'purchase_voids', 'purchase_documents', 'products', 'product_barcodes', 'stock_movements', 'suppliers',
    'supplier_item_aliases', 'supplier_layout_profiles', 'product_pack_conversions', 'settings', 'bill_pages', 'purchase_images', 'product_photos'], async () => {
    const d = await getDraft(draftId), r = reviewOf(d);
    if (!d || !r) throw new ConfirmError('gone');
    const supplierId = d.supplier_id;
    const facts = await shopFacts();
    const items = resolve(r, {
      ...facts, products: new Map(facts.products.map((p) => [p.id, p])), catalog: buildCatalog(facts.products),
      aliases: supplierId ? await aliasesOf(supplierId) : [], choices: choicesOf(d), today: istDate(),
    });
    const duplicate = await findDuplicate(supplierId, r.invoiceNo, r.date, r.total ?? items.reduce((s, i) => s + (i.total ?? 0), 0));
    const s = summarize(r, items, supplierId, duplicate?.id ?? null);
    if (fingerprint(items, s) !== seen) throw new ConfirmError('changed');
    if (s.todo.length) throw new ConfirmError('not-ready');

    const made = new Map<string, string>(); // the same new name on two lines is one item
    const idOf = async (i: Item): Promise<string> => {
      if (i.product) return i.product.id;
      const old = made.get(i.key);
      if (old) return old;
      const setup = i.line.setup ?? noSetup;
      const p = await createProduct({
        name_en: i.name, unit: i.stockUnit, is_loose: unitIsLoose(i), mrp: i.mrp ?? i.sell!, selling_price: i.sell!, gst_rate: round(i.line.gst) ?? 0,
        default_supplier_id: supplierId, hsn: i.line.hsn ?? '',
        is_public: setup.done && setup.isPublic, needs_details: !setup.done, brand: setup.brand, category_id: setup.category,
        barcodes: [setup.barcode], with_internal_code: setup.own,
      });
      if (setup.own) await changeLabels(p.id, () => labelsFor(i.stockUnit, items.reduce((s, x) => s + (x.key === i.key ? x.pieces ?? 0 : 0), 0)));
      if (setup.photo) await attachPhoto(setup.photo, p.id);
      made.set(i.key, p.id);
      return p.id;
    };
    const ids: string[] = [];
    for (const i of items) ids.push(await idOf(i));

    const gst = items.reduce((sum, i) => sum + (i.line.gst && i.total ? i.total - i.total / (1 + i.line.gst / 100) : 0), 0);
    const purchase = await createPurchase({
      supplier_id: supplierId, invoice_no: r.invoiceNo ?? '', total: s.payable, paid_amount: s.paid, paid_from_cash: s.paid > 0 && r.fromCash,
      bill: { invoice_date: r.date, source: 'bill_scan', tax_total: r.tax ?? Math.round(gst) },
      lines: items.map((i, n) => ({
        product_id: ids[n]!, qty: i.pieces!, cost_price: i.cost!, line_total: i.total!, is_free: i.line.free,
        new_selling_price: i.product ? i.line.sell : null, new_mrp: i.product && i.line.newMrp ? i.line.mrp : null,
        bill: {
          bill_text: i.line.text, bill_qty: i.line.qty, bill_unit: normalizeUnit(i.line.unit), pieces_per_unit: i.pack, mrp: i.line.mrp, gst_rate: round(i.line.gst),
          batch_no: i.line.batch.trim(), expiry_date: i.line.expiry,
        },
      })),
    });

    // only now is it certain, so only now is it remembered
    const learned = new Set<string>();
    for (const [n, i] of items.entries()) {
      const unit = normalizeUnit(i.line.unit);
      if (supplierId && canRemember(i.line.text) && !learned.has(i.key)) {
        learned.add(i.key);
        await rememberAlias({ supplier_id: supplierId, bill_text: i.line.text, product_id: ids[n]!, purchase_unit: unit, pieces_per_unit: i.pack });
      }
      // "1 pcs = 12" is how one supplier writes it; "1 case = 24" belongs to the item
      if (i.line.pack && unit && unit !== i.stockUnit && unit !== 'pcs' && unit !== 'packet') await rememberPack(ids[n]!, unit, i.line.pack);
    }
    if (supplierId) {
      if (r.columns) await rememberLayout(supplierId, layoutKey(r.columns), { ...r.columns });
      const all = await listSuppliers();
      if (r.gstin && !all.some((x) => x.gstin === r.gstin) && !all.find((x) => x.id === supplierId)?.gstin) await updateSupplier(supplierId, { gstin: r.gstin });
    }

    for (const { page_no, blob } of pictures) {
      const path = `${getShopId()}/${purchase.id}/${page_no}.jpg`;
      const doc = await insert<PurchaseDocument>('purchase_documents', { purchase_id: purchase.id, page_no, storage_path: path });
      await db().purchase_images.add({ id: doc.id, purchase_id: purchase.id, page_no, path, blob, uploaded: 0, created_at: nowIso() } satisfies PurchaseImage);
    }
    await finishDraft(draftId, purchase.id);
    await db().bill_pages.where('draft_id').equals(draftId).delete();
    return purchase;
  });
}

const unitIsLoose = (i: Item): boolean => i.stockUnit !== 'pcs' && i.stockUnit !== 'packet';
