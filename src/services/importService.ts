/**
 * Bulk import of items from CSV / Excel rows. New items are added; items the shop already has (same barcode, or
 * exactly the same name) get the prices in the file and nothing else: never their stock, unit or name. Column names are matched loosely (case, spaces, Hindi headers ignored).
 */
import { db } from '../db/db';
import { parseDate } from '../lib/dates';
import type { Product } from '../db/types';
import { paiseToInput, parseRupees, type Paise } from '../lib/money';
import { parseQty, UNITS, type Unit } from '../lib/qty';
import { createCategory, createProduct, findByBarcode, listCategories, updateProduct, type ProductEditable, type ProductInput } from './productService';

export const TEMPLATE_HEADER = [
  'name_en', 'name_hi', 'barcode', 'category', 'unit', 'mrp', 'cost_price', 'regular_price', 'member_price', 'perishable', 'stock', 'low_stock_level', 'expiry_date', 'gst_rate',
];
export const TEMPLATE_ROWS = [
  ['Toor Dal', 'तूर दाल', '', 'Dal & Pulses', 'kg', '165', '140', '160', '', 'no', '25', '5', '', '0'],
  ['Iodised Salt 1 kg', 'नमक 1 किलो', '8901234567890', 'Sugar & Salt', 'packet', '28', '22', '28', '', 'no', '24', '6', '31/12/2027', '0'],
];

const ALIASES: Record<string, string> = {
  name: 'name_en', 'name english': 'name_en', item: 'name_en', 'item name': 'name_en', product: 'name_en',
  'name hindi': 'name_hi', hindi: 'name_hi', 'hindi name': 'name_hi',
  'bar code': 'barcode', ean: 'barcode', code: 'barcode',
  cost: 'purchase_price', 'cost price': 'purchase_price', 'purchase price': 'purchase_price', 'buying price': 'purchase_price',
  'regular price': 'selling_price', regular: 'selling_price', 'member price': 'member_price', member: 'member_price',
  'is perishable': 'perishable', margin: 'perishable_margin', 'margin %': 'perishable_margin', 'perishable margin %': 'perishable_margin',
  price: 'selling_price', 'selling price': 'selling_price', 'sale price': 'selling_price', rate: 'selling_price',
  qty: 'stock', quantity: 'stock', 'opening stock': 'stock',
  'low stock': 'low_stock_level', 'reorder level': 'low_stock_level', 'low stock level': 'low_stock_level',
  expiry: 'expiry_date', 'expiry date': 'expiry_date', gst: 'gst_rate', 'gst %': 'gst_rate', 'gst rate': 'gst_rate',
};

function normHeader(h: string): string {
  const k = h.trim().toLowerCase().replace(/[_]+/g, ' ').replace(/\s+/g, ' ').replace(/\(.*\)/, '').trim();
  return ALIASES[k] ?? k.replace(/ /g, '_');
}

export interface ImportRow { row: number; input: ProductInput; category: string }
export interface ImportError { row: number; problems: string[] }
export interface ImportUpdate { row: number; product: Product; changes: ProductEditable }
export interface ImportPreview {
  /** New items. */
  ok: ImportRow[];
  errors: ImportError[];
  /** Items the shop already has that get new prices. */
  updates: ImportUpdate[];
  /** Items the shop already has, with exactly these prices. */
  unchanged: number;
}

const YES = new Set(['yes', 'y', 'true', '1', 'हाँ', 'हां', 'ha', 'haan']);
const NO = new Set(['no', 'n', 'false', '0', 'नहीं', 'nahi']);
const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

type Prices = Pick<ProductEditable, 'mrp' | 'purchase_price' | 'selling_price' | 'member_price' | 'is_perishable' | 'perishable_margin_bp'>;

/** The price columns that have something in them (an empty cell leaves things as they are). Problems are collected. */
function readPrices(rec: Record<string, string>, problems: string[]): Prices {
  const out: Prices = {};
  const read = (v: string | undefined, problem: string, max = Infinity): Paise | undefined => {
    if (!v) return undefined;
    const n = parseRupees(v);
    if (n === null || n < 0 || n > max) { problems.push(problem); return undefined; }
    return n;
  };
  const sell = read(rec.selling_price, 'import.errPrice');
  const cost = read(rec.purchase_price, 'import.errCost');
  const mrp = read(rec.mrp, 'import.errCost');
  // "auto" goes back to the automatic member price
  const member = /^auto/i.test(rec.member_price ?? '') ? null : read(rec.member_price, 'import.errMember');
  const margin = read(rec.perishable_margin?.replace('%', ''), 'import.errMargin', 10000); // "5" → 500 = 5% in basis points
  if (sell !== undefined) out.selling_price = sell;
  if (cost !== undefined) out.purchase_price = cost;
  if (mrp !== undefined) out.mrp = mrp;
  if (member !== undefined) out.member_price = member;
  if (margin !== undefined) out.perishable_margin_bp = margin;
  const perish = (rec.perishable ?? '').toLowerCase();
  if (YES.has(perish)) out.is_perishable = true;
  else if (NO.has(perish)) out.is_perishable = false;
  else if (perish) problems.push('import.errYesNo');
  return out;
}

/** Check every row. Problems are reported as string keys for translation. */
export async function previewImport(rows: unknown[][]): Promise<ImportPreview> {
  const [header, ...body] = rows;
  if (!header) return { ok: [], errors: [], updates: [], unchanged: 0 };
  const cols = header.map((h) => normHeader(String(h ?? '')));
  const ok: ImportRow[] = [];
  const errors: ImportError[] = [];
  const updates: ImportUpdate[] = [];
  let unchanged = 0;
  const seenProducts = new Set<string>();
  const byName = new Map<string, Product[]>();
  for (const p of await db().products.toArray()) {
    if (p.deleted) continue;
    for (const k of new Set([nameKey(p.name_en), nameKey(p.name_hi)])) if (k) byName.set(k, [...(byName.get(k) ?? []), p]);
  }
  const seenBarcodes = new Set<string>();

  for (let i = 0; i < body.length; i++) {
    const raw = body[i]!;
    const rec: Record<string, string> = {};
    cols.forEach((c, j) => {
      const v = raw[j];
      rec[c] = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').trim();
    });
    if (Object.values(rec).every((v) => !v)) continue;
    const rowNo = i + 2; // as seen in Excel (header is row 1)
    const problems: string[] = [];
    const nameEn = rec.name_en ?? '';
    const nameHi = rec.name_hi ?? '';
    // Excel likes to turn a long barcode into "8.90123E+12": the digits are lost, so go by the name instead
    const barcode = /e\+/i.test(rec.barcode ?? '') ? '' : (rec.barcode ?? '').replace(/\.0$/, '').replace(/\s/g, '');
    const prices = readPrices(rec, problems);
    const same = barcode ? [] : byName.get(nameKey(nameEn || nameHi)) ?? [];
    const known = (barcode ? await findByBarcode(barcode) : undefined) ?? (same.length === 1 ? same[0] : undefined);
    if (known || same.length > 1) {
      // two items with this name and no barcode to tell them apart: ask rather than guess
      if (!known) problems.push('import.errSameName');
      else if (seenProducts.has(known.id)) problems.push('import.errDup');
      if (problems.length || !known) { errors.push({ row: rowNo, problems: [...new Set(problems)] }); continue; }
      seenProducts.add(known.id);
      const changes = Object.fromEntries(Object.entries(prices).filter(([k, v]) =>
        v !== (known[k as keyof Product] ?? (k === 'is_perishable' ? false : null)))) as ProductEditable;
      if (Object.keys(changes).length) updates.push({ row: rowNo, product: known, changes });
      else unchanged++;
      continue;
    }

    if (!nameEn && !nameHi) problems.push('import.errName');
    const sell = prices.selling_price ?? null;
    if (sell === null && !problems.includes('import.errPrice')) problems.push('import.errPrice');
    const unitRaw = (rec.unit || 'pcs').toLowerCase().replace(/^(pc|piece|pieces|nos)$/, 'pcs').replace(/^(l|ltr|liter)$/, 'litre').replace(/^(kgs)$/, 'kg').replace(/^(pkt|pack)$/, 'packet');
    const unit = UNITS.includes(unitRaw as Unit) ? (unitRaw as Unit) : null;
    if (!unit) problems.push('import.errUnit');
    const stock = rec.stock ? parseQty(rec.stock) : 0;
    const low = rec.low_stock_level ? parseQty(rec.low_stock_level) : 0;
    if (stock === null || low === null) problems.push('import.errQty');
    const expiry = rec.expiry_date ? parseDate(rec.expiry_date) : null;
    if (rec.expiry_date && !expiry) problems.push('import.errDate');
    if (barcode && seenBarcodes.has(barcode)) problems.push('import.errDup');
    if (problems.length) { errors.push({ row: rowNo, problems }); continue; }
    if (barcode) seenBarcodes.add(barcode);
    const gstPct = parseRupees(rec.gst_rate ?? '') ?? 0; // "5" → 500 = 5% in basis points
    ok.push({
      row: rowNo,
      category: rec.category ?? '',
      input: {
        name_en: nameEn, name_hi: nameHi, unit: unit!, is_loose: unit === 'kg' || unit === 'litre',
        ...prices, selling_price: sell!,
        opening_stock: stock!, low_stock_level: low!, expiry_date: expiry, gst_rate: gstPct,
        barcodes: barcode ? [barcode] : [], with_internal_code: !barcode,
      },
    });
  }
  return { ok, errors, updates, unchanged };
}

export async function runImport(rows: ImportRow[], onProgress?: (done: number) => void): Promise<number> {
  const cats = new Map((await listCategories()).map((c) => [c.name_en.toLowerCase(), c.id]));
  let n = 0;
  for (const r of rows) {
    let category_id: string | null = null;
    if (r.category) {
      const key = r.category.toLowerCase();
      if (!cats.has(key)) cats.set(key, (await createCategory(r.category)).id);
      category_id = cats.get(key)!;
    }
    await createProduct({ ...r.input, category_id });
    n++;
    if (n % 10 === 0) onProgress?.(n);
  }
  return n;
}

export async function runUpdates(rows: ImportUpdate[]): Promise<number> {
  for (const r of rows) await updateProduct(r.product.id, r.changes);
  return rows.length;
}

/** Every item with its prices, in the same columns the import reads. */
export async function exportItemRows(): Promise<string[][]> {
  const products = (await db().products.toArray()).filter((p) => !p.deleted).sort((a, b) => a.name_en.localeCompare(b.name_en));
  const codes = new Map<string, string>();
  for (const b of await db().product_barcodes.toArray()) if (!b.deleted && !codes.has(b.product_id)) codes.set(b.product_id, b.barcode);
  const cats = new Map((await listCategories()).map((c) => [c.id, c.name_en]));
  return [
    ['name_en', 'name_hi', 'barcode', 'category', 'unit', 'mrp', 'cost_price', 'regular_price', 'member_price', 'perishable', 'perishable_margin'],
    ...products.map((p) => [
      p.name_en, p.name_hi, codes.get(p.id) ?? '', cats.get(p.category_id ?? '') ?? '', p.unit, paiseToInput(p.mrp), paiseToInput(p.purchase_price),
      paiseToInput(p.selling_price), p.member_price != null ? paiseToInput(p.member_price) : 'auto', p.is_perishable ? 'yes' : 'no',
      p.perishable_margin_bp != null ? paiseToInput(p.perishable_margin_bp) : '',
    ]),
  ];
}

export async function productCount(): Promise<number> {
  return (await db().products.toArray()).filter((p) => !p.deleted).length;
}
