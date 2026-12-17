import { db } from '../db/db';
import type { Category, Product, ProductBarcode } from '../db/types';
import { audit, insert, nextCounter, softDelete, tx, update } from '../db/write';
import { barcodeVariants, detectFormat, formatInternalCode } from '../lib/barcode';
import type { Milli, Paise } from '../lib/money';
import type { Unit } from '../lib/qty';
import { buildSearchKeys, queryKeys } from '../lib/search';
import { changeLabels, labelsFor } from './labelService';
import { recordMovement } from './stockService';

export interface ProductInput {
  name_en: string;
  name_hi?: string;
  category_id?: string | null;
  unit: Unit;
  is_loose?: boolean;
  mrp?: Paise;
  purchase_price?: Paise;
  selling_price: Paise;
  gst_rate?: number;
  opening_stock?: Milli;
  low_stock_level?: Milli;
  expiry_date?: string | null;
  barcodes?: string[];
  default_supplier_id?: string | null;
  parent_product_id?: string | null;
  parent_conversion_qty?: Milli | null;
  /** Give this item our own CK code (for items with no barcode). */
  with_internal_code?: boolean;
  is_public?: boolean;
  hold_back_qty?: Milli | null;
  offer_label?: string;
  shelf_no?: number | null;
  member_price?: Paise | null;
  is_perishable?: boolean;
  pre_order_only?: boolean;
  perishable_margin_bp?: number | null;
  /** Made from a supplier's bill, to be finished later. */
  needs_details?: boolean;
  hsn?: string;
  brand?: string;
}

export function displayName(p: Pick<Product, 'name_en' | 'name_hi'>, lang: 'en' | 'hi' = 'en'): string {
  if (lang === 'hi') return p.name_hi || p.name_en;
  return p.name_en || p.name_hi;
}

export async function createProduct(input: ProductInput): Promise<Product> {
  if (!input.name_en.trim() && !input.name_hi?.trim()) throw new Error('Name is required');
  if (!Number.isSafeInteger(input.selling_price) || input.selling_price < 0) throw new Error('Selling price is invalid');
  const barcodes = [...new Set((input.barcodes ?? []).map((b) => b.trim()).filter(Boolean))];
  return tx(['products', 'product_barcodes', 'stock_movements', 'settings'], async () => {
    for (const b of barcodes) {
      const existing = await findByBarcode(b);
      if (existing) throw new Error(`Barcode ${b} already belongs to "${existing.name_en || existing.name_hi}"`);
    }
    const internal_code = input.with_internal_code ? formatInternalCode(await nextCounter('internal_code_seq')) : null;
    const nameEn = input.name_en.trim();
    const nameHi = input.name_hi?.trim() ?? '';
    const product = await insert<Product>('products', {
      name_en: nameEn,
      name_hi: nameHi,
      search_keys: buildSearchKeys(nameEn, nameHi),
      category_id: input.category_id ?? null,
      unit: input.unit,
      is_loose: input.is_loose ?? false,
      mrp: input.mrp ?? input.selling_price,
      purchase_price: input.purchase_price ?? 0,
      selling_price: input.selling_price,
      gst_rate: input.gst_rate ?? 0,
      stock_qty: 0,
      low_stock_level: input.low_stock_level ?? 0,
      expiry_date: input.expiry_date ?? null,
      internal_code,
      default_supplier_id: input.default_supplier_id ?? null,
      parent_product_id: input.parent_product_id ?? null,
      parent_conversion_qty: input.parent_conversion_qty ?? null,
      is_public: input.is_public ?? true,
      hold_back_qty: input.hold_back_qty ?? null,
      few_left_qty: null,
      offer_label: input.offer_label?.trim() ?? '',
      shelf_no: input.shelf_no ?? null,
      member_price: input.member_price ?? null,
      is_perishable: input.is_perishable ?? false,
      pre_order_only: input.pre_order_only ?? false,
      perishable_margin_bp: input.perishable_margin_bp ?? null,
      ...(input.needs_details && { needs_details: true }),
      ...(input.hsn && { hsn: input.hsn }),
      ...(input.brand?.trim() && { brand: input.brand.trim() }),
    });
    for (const b of barcodes) {
      await insert<ProductBarcode>('product_barcodes', { product_id: product.id, barcode: b, format: detectFormat(b) });
    }
    if (internal_code) {
      await insert<ProductBarcode>('product_barcodes', { product_id: product.id, barcode: internal_code, format: 'internal' });
    }
    if (input.opening_stock) {
      await recordMovement({ product_id: product.id, qty_change: input.opening_stock, reason: 'opening', note: 'Opening stock' });
    }
    return (await db().products.get(product.id))!;
  });
}

export type ProductEditable = Partial<Pick<Product,
  'name_en' | 'name_hi' | 'category_id' | 'unit' | 'is_loose' | 'mrp' | 'purchase_price' | 'selling_price' | 'gst_rate'
  | 'low_stock_level' | 'expiry_date' | 'default_supplier_id' | 'parent_product_id' | 'parent_conversion_qty' | 'is_public'
  | 'hold_back_qty' | 'offer_label' | 'shelf_no' | 'image_path' | 'member_price' | 'is_perishable' | 'pre_order_only' | 'perishable_margin_bp' | 'needs_details' | 'brand'>>;

export async function updateProduct(id: string, changes: ProductEditable): Promise<Product> {
  return tx(['products'], async () => {
    const p = await db().products.get(id);
    if (!p) throw new Error('Product not found');
    const next: Partial<Product> = { ...changes };
    if (changes.name_en !== undefined || changes.name_hi !== undefined) {
      next.search_keys = buildSearchKeys(changes.name_en ?? p.name_en, changes.name_hi ?? p.name_hi);
    }
    const saved = await update('products', p, next);
    const priceFields = ['mrp', 'purchase_price', 'selling_price', 'member_price', 'is_perishable', 'perishable_margin_bp'] as const;
    const changed = priceFields.filter((f) => changes[f] !== undefined && changes[f] !== (p[f] ?? (f === 'is_perishable' ? false : null)));
    if (changed.length) {
      await audit('product', id, 'price_changed',
        Object.fromEntries(changed.map((f) => [f, p[f] ?? null])),
        Object.fromEntries(changed.map((f) => [f, changes[f]])));
    }
    return saved;
  });
}

export async function deleteProduct(id: string): Promise<void> {
  await tx(['products'], async () => {
    const p = await db().products.get(id);
    if (!p) return;
    await softDelete('products', p);
    await audit('product', id, 'deleted', { name: p.name_en });
  });
}

export async function addBarcode(productId: string, code: string): Promise<void> {
  const b = code.trim();
  await tx(['products', 'product_barcodes'], async () => {
    const existing = await findByBarcode(b);
    if (existing && existing.id !== productId) throw new Error(`Barcode already belongs to "${existing.name_en}"`);
    if (existing) return;
    await insert<ProductBarcode>('product_barcodes', { product_id: productId, barcode: b, format: detectFormat(b) });
  });
}

export async function removeBarcode(barcodeId: string): Promise<void> {
  await tx(['product_barcodes'], async () => {
    const row = await db().product_barcodes.get(barcodeId);
    if (row) await softDelete('product_barcodes', row);
  });
}

export async function barcodesOf(productId: string): Promise<ProductBarcode[]> {
  return (await db().product_barcodes.where('product_id').equals(productId).toArray()).filter((b) => !b.deleted);
}

export async function giveInternalCode(productId: string): Promise<string> {
  return tx(['products', 'product_barcodes', 'settings'], async () => {
    const p = await db().products.get(productId);
    if (!p) throw new Error('Product not found');
    if (p.internal_code) return p.internal_code;
    const code = formatInternalCode(await nextCounter('internal_code_seq'));
    await update('products', p, { internal_code: code });
    await insert<ProductBarcode>('product_barcodes', { product_id: p.id, barcode: code, format: 'internal' });
    return code;
  });
}

// ---------- items made from a bill, finished later ----------

export interface Details { name: string; brand: string; category_id: string | null; mrp: Paise; selling_price: Paise; barcode: string; own_code: boolean; is_public: boolean }

export const listNeedsDetails = async (): Promise<Product[]> => (await listProducts()).filter((p) => p.needs_details);

/** The barcode printed by the maker, not our own CK code. */
export const makersBarcode = async (id: string): Promise<ProductBarcode | undefined> => (await barcodesOf(id)).find((b) => b.format !== 'internal');

/** Saves what was filled in. `done` false: it stays hidden and on the "Needs details" list. All or nothing. */
export async function saveDetails(id: string, d: Details, done: boolean): Promise<void> {
  await tx(['products', 'product_barcodes', 'settings'], async () => {
    const p = await db().products.get(id);
    if (!p || p.deleted) throw new Error('Product not found');
    const old = await makersBarcode(id), code = d.barcode.trim();
    if (code !== (old?.barcode ?? '')) {
      if (code) await addBarcode(id, code);
      if (old) await softDelete('product_barcodes', old);
    }
    if (d.own_code && !p.internal_code) {
      await giveInternalCode(id);
      await changeLabels(id, () => labelsFor(p.unit, p.stock_qty));
    }
    const name = d.name.trim();
    await updateProduct(id, {
      ...(name && (p.name_en || !p.name_hi ? { name_en: name } : { name_hi: name })),
      brand: d.brand.trim(), category_id: d.category_id, mrp: d.mrp, selling_price: d.selling_price, needs_details: !done, ...(done && { is_public: d.is_public }),
    });
  });
}

/** Look up a product by any of its barcodes or its CK internal code. */
export async function findByBarcode(code: string): Promise<Product | null> {
  const rows = await db().product_barcodes.where('barcode').anyOf(barcodeVariants(code)).toArray();
  for (const r of rows) {
    if (r.deleted) continue;
    const p = await db().products.get(r.product_id);
    if (p && !p.deleted) return p;
  }
  return null;
}

export async function getProduct(id: string): Promise<Product | undefined> {
  return db().products.get(id);
}

export async function listProducts(): Promise<Product[]> {
  const all = await db().products.toArray();
  return all.filter((p) => !p.deleted).sort((a, b) => a.name_en.localeCompare(b.name_en));
}

/**
 * Search by English, Hindi or Hinglish name, or by barcode / CK code.
 * Every word typed must match the start of some word in the name.
 */
export async function searchProducts(query: string, limit = 30): Promise<Product[]> {
  const q = query.trim();
  if (!q) return [];
  if (/^[\dA-Za-z]{6,}$/.test(q) && /\d{4,}/.test(q)) {
    const byCode = await findByBarcode(q.toUpperCase().startsWith('CK') ? q.toUpperCase() : q);
    if (byCode) return [byCode];
  }
  const words = queryKeys(q);
  if (!words.length) return [];
  let ids = null as Set<string> | null;
  for (const w of words) {
    const found = new Set<string>(await db().products.where('search_keys').startsWith('p:' + w.phonetic).primaryKeys());
    if (w.skeleton.length >= 3) {
      for (const id of await db().products.where('search_keys').startsWith('s:' + w.skeleton).primaryKeys()) found.add(id);
    }
    ids = ids === null ? found : new Set([...ids].filter((id) => found.has(id)));
    if (!ids.size) return [];
  }
  const products = (await db().products.bulkGet([...(ids ?? [])])).filter((p): p is Product => !!p && !p.deleted);
  const first = words[0]!.phonetic;
  const rank = (p: Product): number => (p.search_keys.some((k) => k === 'p:' + first) ? 0 : 1);
  return products.sort((a, b) => rank(a) - rank(b) || a.name_en.localeCompare(b.name_en)).slice(0, limit);
}

// ---------- categories ----------

export async function listCategories(): Promise<Category[]> {
  return (await db().categories.orderBy('sort_order').toArray()).filter((c) => !c.deleted);
}

export async function createCategory(name_en: string, name_hi = ''): Promise<Category> {
  return tx(['categories'], async () => {
    const count = await db().categories.count();
    return insert<Category>('categories', { name_en: name_en.trim(), name_hi: name_hi.trim(), sort_order: count + 1 });
  });
}
