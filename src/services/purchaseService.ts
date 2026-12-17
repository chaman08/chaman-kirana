/**
 * Purchases from suppliers, supplier payments and the supplier ledger,
 * plus stock lists (low stock, expiring soon, reorder).
 */
import { db } from '../db/db';
import type { Product, Purchase, PurchaseItem, Supplier, SupplierPayment } from '../db/types';
import { audit, insert, tx, update } from '../db/write';
import { daysUntil, istDate } from '../lib/dates';
import { divRound, priceTimesQty, type Milli, type Paise } from '../lib/money';
import { recordMovement } from './stockService';

export interface PurchaseLineInput {
  product_id: string;
  qty: Milli;
  cost_price: Paise; // per unit
  /** Optional new selling price to set at the same time. */
  new_selling_price?: Paise | null;
  // From a supplier's bill:
  /** What the line costs as printed. cost_price is rounded to a paisa, so it cannot give this back. */
  line_total?: Paise;
  new_mrp?: Paise | null;
  /** Comes free: adds stock, and the item's last cost stays as it is. */
  is_free?: boolean;
  bill?: Pick<PurchaseItem, 'bill_text' | 'bill_qty' | 'bill_unit' | 'pieces_per_unit' | 'mrp' | 'gst_rate' | 'batch_no' | 'expiry_date'>;
}

export interface PurchaseInput {
  supplier_id: string | null;
  invoice_no?: string;
  purchase_date?: string; // YYYY-MM-DD
  lines: PurchaseLineInput[];
  paid_amount: Paise;
  paid_from_cash?: boolean;
  note?: string;
  /** The total printed on the bill. The difference to the lines is saved as round-off. */
  total?: Paise;
  bill?: Pick<Purchase, 'invoice_date' | 'source' | 'tax_total'>;
}

const lineTotal = (l: PurchaseLineInput): Paise => (l.is_free ? 0 : l.line_total ?? priceTimesQty(l.cost_price, l.qty));
export function purchaseTotal(lines: readonly PurchaseLineInput[]): Paise {
  return lines.reduce((s, l) => s + lineTotal(l), 0);
}

/** Weighted average of what is in stock and what comes in. Only shown; the last cost decides profit and member prices. */
export function averageCost(p: Pick<Product, 'stock_qty' | 'avg_cost' | 'purchase_price'>, qty: Milli, total: Paise): Paise {
  const old = p.avg_cost ?? p.purchase_price;
  const have = old > 0 ? Math.max(0, p.stock_qty) : 0; // nothing left, or never had a cost: only the new goods count
  const value = priceTimesQty(old, have) + total;
  return divRound(value * 1000, have + qty);
}

/** Save a purchase: stock goes up, cost price is recorded per purchase and becomes the item's current cost. */
export async function createPurchase(input: PurchaseInput): Promise<Purchase> {
  const lines = input.lines.filter((l) => l.qty > 0);
  if (!lines.length) throw new Error('Add at least one item');
  for (const l of lines) {
    if (!Number.isSafeInteger(l.cost_price) || l.cost_price < 0 || !Number.isSafeInteger(lineTotal(l)) || lineTotal(l) < 0) throw new Error('Cost price is invalid');
  }
  const sum = purchaseTotal(lines), total = input.total ?? sum;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('The bill total is invalid');
  if (input.paid_amount < 0 || input.paid_amount > total) throw new Error('Paid amount must be between 0 and the bill total');
  if (input.paid_amount < total && !input.supplier_id) throw new Error('Choose a supplier to record money owed');

  return tx(['purchases', 'purchase_items', 'products', 'stock_movements', 'suppliers'], async () => {
    const purchase = await insert<Purchase>('purchases', {
      supplier_id: input.supplier_id,
      invoice_no: input.invoice_no?.trim() ?? '',
      purchase_date: input.purchase_date ?? istDate(),
      total,
      paid_amount: input.paid_amount,
      due_amount: total - input.paid_amount,
      paid_from_cash: input.paid_from_cash ?? true,
      note: input.note?.trim() ?? '',
      ...input.bill,
      ...(input.total !== undefined && { round_off: total - sum }),
    });
    for (const l of lines) {
      const p = await db().products.get(l.product_id);
      if (!p) throw new Error('Product not found');
      await insert<PurchaseItem>('purchase_items', {
        purchase_id: purchase.id, product_id: l.product_id, qty: l.qty, cost_price: l.is_free ? 0 : l.cost_price, line_total: lineTotal(l),
        ...l.bill, ...(l.is_free && { is_free: true }),
      });
      await recordMovement({ product_id: l.product_id, qty_change: l.qty, reason: 'purchase', ref_type: 'purchase', ref_id: purchase.id });
      const fresh = (await db().products.get(l.product_id))!;
      const changes: Partial<Product> = {};
      if (!l.is_free && l.cost_price !== fresh.purchase_price) changes.purchase_price = l.cost_price;
      if (l.new_mrp && l.new_mrp !== fresh.mrp) changes.mrp = l.new_mrp;
      if (l.new_selling_price !== undefined && l.new_selling_price !== null && l.new_selling_price !== fresh.selling_price) {
        changes.selling_price = l.new_selling_price;
      }
      const other: Partial<Product> = {}; // not prices: nothing for the audit log
      const avg_cost = averageCost(p, l.qty, lineTotal(l));
      if (avg_cost !== fresh.avg_cost) other.avg_cost = avg_cost;
      // the item has one expiry date: the one that comes first among what is in stock
      const exp = l.bill?.expiry_date;
      if (exp && (p.stock_qty <= 0 || !fresh.expiry_date || exp < fresh.expiry_date)) other.expiry_date = exp;
      if (Object.keys(changes).length || Object.keys(other).length) await update<Product>('products', fresh, { ...changes, ...other });
      if (Object.keys(changes).length) {
        await audit('product', fresh.id, 'price_changed',
          Object.fromEntries(Object.keys(changes).map((k) => [k, fresh[k as keyof Product]])), { ...changes, purchase_id: purchase.id });
      }
    }
    return purchase;
  });
}

export async function paySupplier(supplierId: string, amount: Paise, method: SupplierPayment['method'] = 'cash', note = ''): Promise<SupplierPayment> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Amount must be more than zero');
  return tx(['supplier_payments', 'suppliers'], async () => {
    if (!(await db().suppliers.get(supplierId))) throw new Error('Supplier not found');
    return insert<SupplierPayment>('supplier_payments', { supplier_id: supplierId, amount, method, note: note.trim() });
  });
}

export interface LedgerRow {
  id: string;
  date: string; // ISO
  kind: 'purchase' | 'payment';
  description: string;
  /** + you owe more, − you owe less */
  change: Paise;
  balance: Paise;
}

/** Supplier ledger with running balance. Positive balance = you owe the supplier. */
export async function supplierLedger(supplierId: string): Promise<{ rows: LedgerRow[]; owed: Paise }> {
  const purchases = (await db().purchases.where('supplier_id').equals(supplierId).toArray()).filter((p) => !p.deleted);
  const payments = (await db().supplier_payments.where('supplier_id').equals(supplierId).toArray()).filter((p) => !p.deleted);
  const events = [
    ...purchases.map((p) => ({ id: p.id, date: p.created_at, kind: 'purchase' as const, description: p.invoice_no ? `Invoice ${p.invoice_no}` : 'Purchase', change: p.due_amount, total: p.total })),
    ...payments.map((p) => ({ id: p.id, date: p.created_at, kind: 'payment' as const, description: p.note || p.method.toUpperCase(), change: -p.amount, total: p.amount })),
  ].sort((a, b) => (a.date < b.date ? -1 : 1));
  let bal = 0;
  const rows = events.map((e) => { bal += e.change; return { id: e.id, date: e.date, kind: e.kind, description: e.description, change: e.change, balance: bal }; });
  return { rows, owed: bal };
}

export async function allSupplierDues(): Promise<Map<string, Paise>> {
  const m = new Map<string, Paise>();
  for (const p of await db().purchases.toArray()) if (!p.deleted && p.supplier_id) m.set(p.supplier_id, (m.get(p.supplier_id) ?? 0) + p.due_amount);
  for (const p of await db().supplier_payments.toArray()) if (!p.deleted) m.set(p.supplier_id, (m.get(p.supplier_id) ?? 0) - p.amount);
  return m;
}

export async function listPurchases(limit = 100): Promise<(Purchase & { supplier_name: string })[]> {
  const rows = (await db().purchases.orderBy('created_at').reverse().limit(limit).toArray()).filter((p) => !p.deleted);
  const sup = new Map((await db().suppliers.toArray()).map((s) => [s.id, s.name]));
  return rows.map((p) => ({ ...p, supplier_name: (p.supplier_id && sup.get(p.supplier_id)) || '—' }));
}

export async function purchaseItems(purchaseId: string): Promise<(PurchaseItem & { name: string; unit: string })[]> {
  const items = await db().purchase_items.where('purchase_id').equals(purchaseId).toArray();
  const prods = await db().products.bulkGet(items.map((i) => i.product_id));
  return items.map((i, k) => ({ ...i, name: prods[k]?.name_en || prods[k]?.name_hi || '?', unit: prods[k]?.unit ?? '' }));
}

/** Cost price history for one item, newest first. */
export async function costHistory(productId: string): Promise<{ date: string; cost: Paise; qty: Milli; supplier: string }[]> {
  const items = (await db().purchase_items.where('product_id').equals(productId).toArray()).filter((i) => !i.is_free);
  const purchases = await db().purchases.bulkGet(items.map((i) => i.purchase_id));
  const sup = new Map((await db().suppliers.toArray()).map((s) => [s.id, s.name]));
  return items
    .map((i, k) => ({ date: purchases[k]?.purchase_date ?? i.created_at.slice(0, 10), cost: i.cost_price, qty: i.qty, supplier: (purchases[k]?.supplier_id && sup.get(purchases[k]!.supplier_id!)) || '' }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// ---------- stock lists ----------

export async function lowStock(): Promise<Product[]> {
  return (await db().products.toArray())
    .filter((p) => !p.deleted && p.stock_qty <= p.low_stock_level)
    .sort((a, b) => a.stock_qty - a.low_stock_level - (b.stock_qty - b.low_stock_level));
}

export async function expiringSoon(withinDays = 30): Promise<(Product & { days: number })[]> {
  const today = istDate();
  return (await db().products.where('expiry_date').aboveOrEqual('0000').toArray())
    .filter((p) => !p.deleted && p.expiry_date && p.stock_qty > 0)
    .map((p) => ({ ...p, days: daysUntil(p.expiry_date!, today) }))
    .filter((p) => p.days <= withinDays)
    .sort((a, b) => a.days - b.days);
}

/** Suggested order: bring stock up to twice the low-stock level (whole units). */
export function reorderQty(p: Pick<Product, 'stock_qty' | 'low_stock_level' | 'is_loose'>): Milli {
  const target = Math.max(p.low_stock_level * 2, 1000);
  const need = Math.max(0, target - p.stock_qty);
  return Math.ceil(need / 1000) * 1000;
}

export interface ReorderGroup { supplier: Supplier | null; items: { product: Product; qty: Milli }[] }

export async function reorderList(): Promise<ReorderGroup[]> {
  const low = await lowStock();
  const suppliers = new Map((await db().suppliers.toArray()).map((s) => [s.id, s]));
  const groups = new Map<string, ReorderGroup>();
  for (const p of low) {
    const key = p.default_supplier_id ?? '';
    if (!groups.has(key)) groups.set(key, { supplier: suppliers.get(key) ?? null, items: [] });
    groups.get(key)!.items.push({ product: p, qty: reorderQty(p) });
  }
  // Named suppliers A–Z, items with no supplier last
  return [...groups.values()].sort((a, b) => (!a.supplier ? 1 : !b.supplier ? -1 : a.supplier.name.localeCompare(b.supplier.name)));
}

export function reorderText(shopName: string, g: ReorderGroup): string {
  const lines = g.items.map((i, n) => `${n + 1}. ${i.product.name_en || i.product.name_hi} — ${i.qty / 1000} ${i.product.unit}`);
  return [`Order from ${shopName}`, g.supplier ? `To: ${g.supplier.name}` : '', '', ...lines, '', 'Please confirm. Thank you.'].filter((x, i) => x || i > 1).join('\n');
}

export function daysLeftLabel(days: number): 'expired' | 'today' | 'soon' {
  return days < 0 ? 'expired' : days === 0 ? 'today' : 'soon';
}
