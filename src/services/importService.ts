/**
 * Bulk import of items from CSV / Excel rows. Column names are matched loosely (case, spaces, Hindi headers ignored).
 */
import { db } from '../db/db';
import { parseDate } from '../lib/dates';
import { parseRupees } from '../lib/money';
import { parseQty, UNITS, type Unit } from '../lib/qty';
import { createCategory, createProduct, findByBarcode, listCategories, type ProductInput } from './productService';

export const TEMPLATE_HEADER = [
  'name_en', 'name_hi', 'barcode', 'category', 'unit', 'mrp', 'purchase_price', 'selling_price', 'stock', 'low_stock_level', 'expiry_date', 'gst_rate',
];
export const TEMPLATE_ROWS = [
  ['Toor Dal', 'तूर दाल', '', 'Dal & Pulses', 'kg', '165', '140', '160', '25', '5', '', '0'],
  ['Iodised Salt 1 kg', 'नमक 1 किलो', '8901234567890', 'Sugar & Salt', 'packet', '28', '22', '28', '24', '6', '31/12/2027', '0'],
];

const ALIASES: Record<string, string> = {
  name: 'name_en', 'name english': 'name_en', item: 'name_en', 'item name': 'name_en', product: 'name_en',
  'name hindi': 'name_hi', hindi: 'name_hi', 'hindi name': 'name_hi',
  'bar code': 'barcode', ean: 'barcode', code: 'barcode',
  cost: 'purchase_price', 'cost price': 'purchase_price', 'purchase price': 'purchase_price', 'buying price': 'purchase_price',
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
export interface ImportPreview { ok: ImportRow[]; errors: ImportError[]; duplicates: { row: number; barcode: string }[] }

/** Check every row. Problems are reported as string keys for translation. */
export async function previewImport(rows: unknown[][]): Promise<ImportPreview> {
  const [header, ...body] = rows;
  if (!header) return { ok: [], errors: [], duplicates: [] };
  const cols = header.map((h) => normHeader(String(h ?? '')));
  const ok: ImportRow[] = [];
  const errors: ImportError[] = [];
  const duplicates: { row: number; barcode: string }[] = [];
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
    if (!nameEn && !nameHi) problems.push('import.errName');
    const sell = parseRupees(rec.selling_price ?? '');
    if (sell === null) problems.push('import.errPrice');
    const unitRaw = (rec.unit || 'pcs').toLowerCase().replace(/^(pc|piece|pieces|nos)$/, 'pcs').replace(/^(l|ltr|liter)$/, 'litre').replace(/^(kgs)$/, 'kg').replace(/^(pkt|pack)$/, 'packet');
    const unit = UNITS.includes(unitRaw as Unit) ? (unitRaw as Unit) : null;
    if (!unit) problems.push('import.errUnit');
    const stock = rec.stock ? parseQty(rec.stock) : 0;
    const low = rec.low_stock_level ? parseQty(rec.low_stock_level) : 0;
    if (stock === null || low === null) problems.push('import.errQty');
    const expiry = rec.expiry_date ? parseDate(rec.expiry_date) : null;
    if (rec.expiry_date && !expiry) problems.push('import.errDate');
    const barcode = (rec.barcode ?? '').replace(/\.0$/, '').replace(/\s/g, '');
    if (barcode && seenBarcodes.has(barcode)) problems.push('import.errDup');
    if (problems.length) { errors.push({ row: rowNo, problems }); continue; }
    if (barcode) {
      seenBarcodes.add(barcode);
      if (await findByBarcode(barcode)) { duplicates.push({ row: rowNo, barcode }); continue; }
    }
    const gstPct = parseRupees(rec.gst_rate ?? '') ?? 0; // "5" → 500 = 5% in basis points
    ok.push({
      row: rowNo,
      category: rec.category ?? '',
      input: {
        name_en: nameEn, name_hi: nameHi, unit: unit!, is_loose: unit === 'kg' || unit === 'litre',
        selling_price: sell!, mrp: parseRupees(rec.mrp ?? '') ?? sell!, purchase_price: parseRupees(rec.purchase_price ?? '') ?? 0,
        opening_stock: stock!, low_stock_level: low!, expiry_date: expiry, gst_rate: gstPct,
        barcodes: barcode ? [barcode] : [], with_internal_code: !barcode,
      },
    });
  }
  return { ok, errors, duplicates };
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

export async function productCount(): Promise<number> {
  return (await db().products.toArray()).filter((p) => !p.deleted).length;
}
