/**
 * Purchases from suppliers, supplier payments and the supplier ledger,
 * plus stock lists (low stock, expiring soon, reorder).
 */
import { db } from '../db/db';
import type { AuditEntry, Product, Purchase, PurchaseItem, PurchaseVoid, Supplier, SupplierPayment } from '../db/types';
import { audit, currentUserId, insert, tx, update } from '../db/write';
import { daysUntil, istDate } from '../lib/dates';
import { idFrom } from '../lib/ids';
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
      // the expiry date is written down too, so that cancelling the purchase can put the old one back
      if (other.expiry_date) changes.expiry_date = other.expiry_date;
      if (Object.keys(changes).length) {
        await audit('product', fresh.id, 'price_changed',
          Object.fromEntries(Object.keys(changes).map((k) => [k, fresh[k as keyof Product] ?? null])), { ...changes, purchase_id: purchase.id });
      }
    }
    return purchase;
  });
}

// ---------------------------------------------------------------- cancelled purchases ("void": entered by mistake)

/** Purchases that were cancelled. Everything that adds up purchases leaves these out. */
export async function voidedPurchases(): Promise<Map<string, PurchaseVoid>> {
  return new Map((await db().purchase_voids.toArray()).filter((v) => !v.deleted).map((v) => [v.purchase_id, v]));
}

/** An earlier purchase that looks like this very bill. Cancelled purchases do not count. */
export async function findDuplicate(supplierId: string | null, invoiceNo: string | null, date: string | null, total: Paise): Promise<Purchase | null> {
  if (!supplierId) return null;
  const no = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const gone = await voidedPurchases();
  return (await db().purchases.where('supplier_id').equals(supplierId).toArray()).find((p) => !p.deleted && !gone.has(p.id)
    && (no(invoiceNo) && no(p.invoice_no) ? no(p.invoice_no) === no(invoiceNo) : !!date && p.invoice_date === date && p.total === total)) ?? null;
}

/** What the owner should know before cancelling: items of which some are already sold, and whether that day's cash is already closed. */
export async function beforeVoid(purchaseId: string): Promise<{ short: { name: string; left: Milli; unit: Product['unit'] }[]; dayClosed: boolean }> {
  const p = await db().purchases.get(purchaseId);
  const qty = new Map<string, Milli>();
  for (const i of await db().purchase_items.where('purchase_id').equals(purchaseId).toArray()) qty.set(i.product_id, (qty.get(i.product_id) ?? 0) + i.qty);
  const short: { name: string; left: Milli; unit: Product['unit'] }[] = [];
  for (const [id, q] of qty) {
    const x = await db().products.get(id);
    if (x && x.stock_qty < q) short.push({ name: x.name_en || x.name_hi, left: x.stock_qty - q, unit: x.unit });
  }
  const dayClosed = !!p && p.paid_from_cash && p.paid_amount > 0 && (await db().cash_closings.where('closing_date').equals(p.purchase_date).count()) > 0;
  return { short, dayClosed };
}

export class VoidError extends Error {
  constructor(public code: 'gone' | 'already' | 'incomplete') { super(code); }
}

/**
 * Cancel a purchase that was entered by mistake. The purchase stays as it is; a void is written next to it, and stock
 * movements that take the goods out again. All ids are made from the purchase, so two phones cancelling it while
 * offline do it once, not twice.
 */
export async function voidPurchase(purchaseId: string, reason = ''): Promise<PurchaseVoid> {
  return tx(['purchases', 'purchase_items', 'purchase_voids', 'products', 'stock_movements'], async () => {
    const p = await db().purchases.get(purchaseId);
    if (!p || p.deleted) throw new VoidError('gone');
    if ((await voidedPurchases()).has(purchaseId)) throw new VoidError('already');
    const items = await db().purchase_items.where('purchase_id').equals(purchaseId).toArray();
    // on a phone that is still receiving this purchase, only a part of the stock would be taken back
    if (!items.length || items.reduce((s, i) => s + i.line_total, 0) + (p.round_off ?? 0) !== p.total) throw new VoidError('incomplete');

    const row = await insert<PurchaseVoid>('purchase_voids', { id: idFrom('void', purchaseId), purchase_id: purchaseId, reason: reason.trim(), created_by: currentUserId() });
    for (const i of items) {
      await recordMovement({ id: idFrom('void', i.id), product_id: i.product_id, qty_change: -i.qty, reason: 'purchase', ref_type: 'purchase', ref_id: purchaseId, note: 'void' });
    }
    const voided = new Set((await voidedPurchases()).keys());
    for (const id of new Set(items.map((i) => i.product_id))) await undoPrices(id, voided);
    await audit('purchase', purchaseId, 'voided', { total: p.total, due_amount: p.due_amount }, { reason: row.reason });
    return row;
  });
}

const UNDO = ['purchase_price', 'mrp', 'selling_price', 'expiry_date'] as const;

/** Puts back what cancelled purchases changed on an item, unless something else has set it since. */
async function undoPrices(productId: string, voided: ReadonlySet<string>): Promise<void> {
  const p = await db().products.get(productId);
  if (!p) return;
  const byTime = <T extends { created_at: string }>(rows: T[]) => rows.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const log = byTime((await db().audit_log.where('entity_id').equals(productId).toArray()).filter((a) => !a.deleted && a.action === 'price_changed'));
  const bought = byTime((await db().purchase_items.where('product_id').equals(productId).toArray()).filter((i) => !voided.has(i.purchase_id)));
  const after = (a: AuditEntry) => (a.after ?? {}) as Partial<Product> & { purchase_id?: string };
  const isVoid = (a: AuditEntry) => voided.has(after(a).purchase_id ?? '');

  const changes: Partial<Product> = {};
  for (const f of UNDO) {
    let v: unknown = p[f] ?? null;
    for (const a of [...log].reverse()) {
      if (!isVoid(a) || after(a)[f] !== v) continue;
      const alsoSetLater = log.some((x) => !isVoid(x) && x.created_at > a.created_at && after(x)[f] === v)
        || (f === 'purchase_price' && bought.some((i) => !i.is_free && i.created_at > a.created_at && i.cost_price === v));
      if (alsoSetLater) break;
      v = (a.before as Partial<Product>)[f] ?? null;
    }
    if (v !== (p[f] ?? null)) Object.assign(changes, { [f]: v });
  }

  // the average again from the beginning, without the cancelled purchases
  const moves = (await db().stock_movements.where('product_id').equals(productId).toArray()).filter((m) => !m.deleted && !(m.ref_type === 'purchase' && voided.has(m.ref_id ?? '')));
  const first = log.find((a) => 'purchase_price' in after(a));
  let avg_cost: Paise | null = null;
  const purchase_price = (first?.before as Partial<Product> | undefined)?.purchase_price ?? changes.purchase_price ?? p.purchase_price;
  for (const i of bought) {
    const stock_qty = moves.reduce((s, m) => s + (m.created_at < i.created_at ? m.qty_change : 0), 0);
    avg_cost = averageCost({ stock_qty, avg_cost, purchase_price }, i.qty, i.line_total);
  }

  const restored = Object.keys(changes);
  if (restored.length || avg_cost !== (p.avg_cost ?? null)) await update<Product>('products', p, { ...changes, avg_cost });
  if (restored.length) await audit('product', productId, 'price_restored', Object.fromEntries(restored.map((k) => [k, p[k as keyof Product] ?? null])), changes);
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
  kind: 'purchase' | 'payment' | 'void';
  description: string;
  /** + you owe more, − you owe less */
  change: Paise;
  balance: Paise;
}

/** Supplier ledger with running balance. Positive balance = you owe the supplier. */
export async function supplierLedger(supplierId: string): Promise<{ rows: LedgerRow[]; owed: Paise }> {
  const purchases = (await db().purchases.where('supplier_id').equals(supplierId).toArray()).filter((p) => !p.deleted);
  const payments = (await db().supplier_payments.where('supplier_id').equals(supplierId).toArray()).filter((p) => !p.deleted);
  const voids = await voidedPurchases();
  const name = (p: Purchase) => (p.invoice_no ? `Invoice ${p.invoice_no}` : 'Purchase');
  const events = [
    ...purchases.flatMap((p) => { const v = voids.get(p.id); return v ? [{ id: v.id, date: v.created_at, kind: 'void' as const, description: name(p), change: -p.due_amount }] : []; }),
    ...purchases.map((p) => ({ id: p.id, date: p.created_at, kind: 'purchase' as const, description: name(p), change: p.due_amount })),
    ...payments.map((p) => ({ id: p.id, date: p.created_at, kind: 'payment' as const, description: p.note || p.method.toUpperCase(), change: -p.amount })),
  ].sort((a, b) => (a.date < b.date ? -1 : 1));
  let bal = 0;
  const rows = events.map((e) => { bal += e.change; return { id: e.id, date: e.date, kind: e.kind, description: e.description, change: e.change, balance: bal }; });
  return { rows, owed: bal };
}

export async function allSupplierDues(): Promise<Map<string, Paise>> {
  const m = new Map<string, Paise>(), gone = await voidedPurchases();
  for (const p of await db().purchases.toArray()) if (!p.deleted && p.supplier_id && !gone.has(p.id)) m.set(p.supplier_id, (m.get(p.supplier_id) ?? 0) + p.due_amount);
  for (const p of await db().supplier_payments.toArray()) if (!p.deleted) m.set(p.supplier_id, (m.get(p.supplier_id) ?? 0) - p.amount);
  return m;
}

export async function listPurchases(limit = 100): Promise<(Purchase & { supplier_name: string; voided: boolean })[]> {
  const rows = (await db().purchases.orderBy('created_at').reverse().limit(limit).toArray()).filter((p) => !p.deleted);
  const sup = new Map((await db().suppliers.toArray()).map((s) => [s.id, s.name]));
  const gone = await voidedPurchases();
  return rows.map((p) => ({ ...p, voided: gone.has(p.id), supplier_name: (p.supplier_id && sup.get(p.supplier_id)) || '—' }));
}

export async function purchaseItems(purchaseId: string): Promise<(PurchaseItem & { name: string; unit: string })[]> {
  const items = await db().purchase_items.where('purchase_id').equals(purchaseId).toArray();
  const prods = await db().products.bulkGet(items.map((i) => i.product_id));
  return items.map((i, k) => ({ ...i, name: prods[k]?.name_en || prods[k]?.name_hi || '?', unit: prods[k]?.unit ?? '' }));
}

/** Cost price history for one item, newest first. */
export async function costHistory(productId: string): Promise<{ date: string; cost: Paise; qty: Milli; supplier: string }[]> {
  const gone = await voidedPurchases();
  const items = (await db().purchase_items.where('product_id').equals(productId).toArray()).filter((i) => !i.is_free && !gone.has(i.purchase_id));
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
