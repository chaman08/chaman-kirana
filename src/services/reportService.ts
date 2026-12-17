/**
 * Reports: sales, profit, payment split, best/slow sellers, dead stock, categories,
 * daily cash closing, expenses, monthly profit and CSV exports.
 * Dates are Indian business dates "YYYY-MM-DD"; ranges are inclusive. Cancelled bills never count.
 */
import { db } from '../db/db';
import type { Bill, BillItem, BillSource, CashClosing, Expense, ExpenseCategory, PaymentMethod, Product } from '../db/types';
import { audit, insert, softDelete, tx, update } from '../db/write';
import { addDays, formatDate, formatTime, istDate, istDayRange } from '../lib/dates';
import { DELIVERY_LINE } from '../lib/delivery';
import { feesBetween } from './membershipService';
import { voidedPurchases } from './purchaseService';
import { inclusiveTax, priceTimesQty, type Milli, type Paise } from '../lib/money';

// ---------- dates ----------

/** "2026-12" → ["2026-12-01", "2026-12-31"] */
export function monthRange(month: string): [string, string] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${month}-01`, `${month}-${String(last).padStart(2, '0')}`];
}

/** Month before/after "YYYY-MM". */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export type Period = 'today' | 'yesterday' | 'week' | 'month';

export function periodRange(p: Period, today = istDate()): [string, string] {
  switch (p) {
    case 'today': return [today, today];
    case 'yesterday': { const y = addDays(today, -1); return [y, y]; }
    case 'week': return [addDays(today, -6), today];
    case 'month': return [`${today.slice(0, 7)}-01`, today];
  }
}

// ---------- reading bills ----------

export interface BillWithItems { bill: Bill; items: BillItem[] }

/** Paid bills (not cancelled) with business date in [from, to]. */
export async function billsBetween(from: string, to: string): Promise<Bill[]> {
  const rows = await db().bills.where('business_date').between(from, to, true, true).toArray();
  return rows.filter((b) => !b.deleted && b.status !== 'cancelled' && b.status !== 'draft' && b.status !== 'awaiting_payment');
}

async function itemsOf(bills: readonly Bill[]): Promise<BillItem[]> {
  if (!bills.length) return [];
  const items = await db().bill_items.where('bill_id').anyOf(bills.map((b) => b.id)).toArray();
  return items.filter((i) => !i.deleted);
}

export function itemCost(it: Pick<BillItem, 'cost_price_snapshot' | 'qty'>): Paise {
  return priceTimesQty(it.cost_price_snapshot, it.qty);
}

// ---------- sales summary ----------

export interface SalesSummary {
  bills: number;
  sales: Paise; // what customers paid (incl. GST)
  gst: Paise;
  cost: Paise; // purchase cost of what was sold
  profit: Paise; // sales − GST − cost
  discount: Paise;
  byMethod: Record<PaymentMethod, Paise>;
  cancelled: number;
  unconfirmedUpi: Paise;
  /** Counter, online pickup and scan & pay sales (only non-zero ones matter on screen). */
  bySource: Record<BillSource, { sales: Paise; bills: number }>;
}

export async function salesSummary(from: string, to: string): Promise<SalesSummary> {
  const all = await db().bills.where('business_date').between(from, to, true, true).toArray();
  const bills = all.filter((b) => !b.deleted && b.status !== 'cancelled' && b.status !== 'draft' && b.status !== 'awaiting_payment');
  const items = await itemsOf(bills);
  const payments = bills.length ? await db().payments.where('bill_id').anyOf(bills.map((b) => b.id)).toArray() : [];
  const byMethod: Record<PaymentMethod, Paise> = { cash: 0, upi: 0, khata: 0 };
  let unconfirmedUpi = 0;
  for (const p of payments) {
    if (p.deleted) continue;
    byMethod[p.method] += p.amount;
    if (p.method === 'upi' && !p.confirmed_by_owner) unconfirmedUpi += p.amount;
  }
  const bySource: Record<BillSource, { sales: Paise; bills: number }> = {
    counter: { sales: 0, bills: 0 }, online_pickup: { sales: 0, bills: 0 }, online_delivery: { sales: 0, bills: 0 }, self_checkout: { sales: 0, bills: 0 },
  };
  for (const b of bills) { const k = bySource[b.source ?? 'counter'] ?? bySource.counter; k.sales += b.grand_total; k.bills += 1; }
  const sales = bills.reduce((s, b) => s + b.grand_total, 0);
  const gst = bills.reduce((s, b) => s + b.tax_total, 0);
  const cost = items.reduce((s, it) => s + itemCost(it), 0);
  return {
    bills: bills.length,
    sales,
    gst,
    cost,
    profit: sales - gst - cost,
    discount: bills.reduce((s, b) => s + b.discount_total, 0),
    byMethod,
    cancelled: all.filter((b) => b.status === 'cancelled').length,
    unconfirmedUpi,
    bySource,
  };
}

/** Sales per day (for the small bar chart), every day in the range, zeros included. */
export async function dailySales(from: string, to: string): Promise<{ day: string; sales: Paise; bills: number }[]> {
  const bills = await billsBetween(from, to);
  const map = new Map<string, { sales: Paise; bills: number }>();
  for (const b of bills) {
    const cur = map.get(b.business_date) ?? { sales: 0, bills: 0 };
    cur.sales += b.grand_total;
    cur.bills += 1;
    map.set(b.business_date, cur);
  }
  const out: { day: string; sales: Paise; bills: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ day: d, ...(map.get(d) ?? { sales: 0, bills: 0 }) });
  return out;
}

// ---------- items ----------

export interface ItemSales {
  key: string;
  product_id: string | null;
  name: string;
  unit: string;
  qty: Milli;
  amount: Paise;
  profit: Paise;
}

/** Each item sold in the range: quantity, money taken and profit. Sorted by money taken, highest first. */
export async function itemSales(from: string, to: string): Promise<ItemSales[]> {
  const bills = await billsBetween(from, to);
  const items = await itemsOf(bills);
  const map = new Map<string, ItemSales>();
  for (const it of items) {
    if (!it.product_id && it.name_snapshot === DELIVERY_LINE) continue; // a charge, not something sold off the shelf
    const key = it.product_id ?? `name:${it.name_snapshot}`;
    const cur = map.get(key) ?? { key, product_id: it.product_id, name: it.name_snapshot, unit: it.unit, qty: 0, amount: 0, profit: 0 };
    const tax = inclusiveTax(it.line_total, it.gst_rate); // gst_rate is saved as 0 when GST was off
    cur.qty += it.qty;
    cur.amount += it.line_total;
    cur.profit += it.line_total - tax - itemCost(it);
    map.set(key, cur);
  }
  const rows = [...map.values()];
  // Use the current name for items that still exist (names may have been corrected since)
  const products = await db().products.bulkGet(rows.map((r) => r.product_id ?? ''));
  rows.forEach((r, i) => { const p = products[i]; if (p && !p.deleted) r.name = p.name_en; });
  return rows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

export interface SlowItem { product: Product; soldQty: Milli; stockValue: Paise; lastSold: string | null }

/** Items in stock, from slowest-selling (in the last `days`) upwards. */
export async function slowSellers(days = 30, today = istDate()): Promise<SlowItem[]> {
  const sold = await itemSales(addDays(today, -(days - 1)), today);
  const qtyById = new Map(sold.filter((s) => s.product_id).map((s) => [s.product_id!, s.qty]));
  const last = await lastSoldDates();
  const products = (await db().products.toArray()).filter((p) => !p.deleted && p.stock_qty > 0);
  return products
    .map((p) => ({ product: p, soldQty: qtyById.get(p.id) ?? 0, stockValue: priceTimesQty(p.purchase_price, p.stock_qty), lastSold: last.get(p.id) ?? null }))
    .sort((a, b) => a.soldQty - b.soldQty || b.stockValue - a.stockValue || a.product.name_en.localeCompare(b.product.name_en));
}

/** Last day (IST) each product was sold, from bill items. */
async function lastSoldDates(): Promise<Map<string, string>> {
  const last = new Map<string, string>();
  const cancelled = new Set((await db().bills.where('status').equals('cancelled').primaryKeys()) as string[]);
  await db().bill_items.each((it) => {
    if (!it.product_id || it.deleted || cancelled.has(it.bill_id)) return;
    const prev = last.get(it.product_id);
    if (!prev || it.created_at > prev) last.set(it.product_id, it.created_at);
  });
  for (const [k, v] of last) last.set(k, istDate(v));
  return last;
}

/** Dead stock: items with stock that have not sold for `days` days (and have been in the shop that long). */
export async function deadStock(days = 30, today = istDate()): Promise<{ items: SlowItem[]; value: Paise }> {
  const cutoff = addDays(today, -days);
  const last = await lastSoldDates();
  const items = (await db().products.toArray())
    .filter((p) => !p.deleted && p.stock_qty > 0)
    .filter((p) => {
      const ls = last.get(p.id);
      return ls ? ls <= cutoff : istDate(p.created_at) <= cutoff;
    })
    .map((p) => ({ product: p, soldQty: 0, stockValue: priceTimesQty(p.purchase_price, p.stock_qty), lastSold: last.get(p.id) ?? null }))
    .sort((a, b) => b.stockValue - a.stockValue);
  return { items, value: items.reduce((s, i) => s + i.stockValue, 0) };
}

export interface CategorySales { category_id: string | null; name_en: string; name_hi: string; amount: Paise; profit: Paise }

export async function salesByCategory(from: string, to: string): Promise<CategorySales[]> {
  const rows = await itemSales(from, to);
  const products = await db().products.bulkGet(rows.map((r) => r.product_id ?? ''));
  const cats = new Map((await db().categories.toArray()).map((c) => [c.id, c]));
  const map = new Map<string, CategorySales>();
  rows.forEach((r, i) => {
    const catId = products[i]?.category_id ?? null;
    const c = catId ? cats.get(catId) : undefined;
    const key = c ? c.id : '';
    const cur = map.get(key) ?? { category_id: c?.id ?? null, name_en: c?.name_en ?? 'Other', name_hi: c?.name_hi ?? 'अन्य', amount: 0, profit: 0 };
    cur.amount += r.amount;
    cur.profit += r.profit;
    map.set(key, cur);
  });
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

// ---------- expenses ----------

export const EXPENSE_CATEGORIES: ExpenseCategory[] = ['rent', 'electricity', 'salary', 'other'];

export interface ExpenseInput { category: ExpenseCategory; amount: Paise; expense_date: string; note?: string; paid_from_cash: boolean }

export async function addExpense(input: ExpenseInput): Promise<Expense> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('Amount must be more than zero');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expense_date)) throw new Error('Date is invalid');
  return tx(['expenses'], async () => insert<Expense>('expenses', {
    category: input.category,
    amount: input.amount,
    expense_date: input.expense_date,
    note: input.note?.trim() ?? '',
    paid_from_cash: input.paid_from_cash,
  }));
}

/** Expenses are hidden, never erased; the audit trail keeps what was removed. */
export async function deleteExpense(id: string): Promise<void> {
  await tx(['expenses'], async () => {
    const e = await db().expenses.get(id);
    if (!e || e.deleted) return;
    await softDelete<Expense>('expenses', e);
    await audit('expense', id, 'expense_deleted', { amount: e.amount, category: e.category, date: e.expense_date }, null);
  });
}

export async function expensesBetween(from: string, to: string): Promise<Expense[]> {
  const rows = await db().expenses.where('expense_date').between(from, to, true, true).toArray();
  return rows.filter((e) => !e.deleted).sort((a, b) => (a.expense_date === b.expense_date ? (a.created_at < b.created_at ? 1 : -1) : a.expense_date < b.expense_date ? 1 : -1));
}

// ---------- daily cash closing ----------

export interface CashFlow {
  day: string;
  opening_cash: Paise;
  cash_sales: Paise;
  cash_khata_repayments: Paise;
  /** Membership fees taken in cash. */
  cash_fees: Paise;
  cash_expenses: Paise;
  /** Cash paid to suppliers that day: supplier payments plus purchases paid from the drawer. */
  cash_supplier_payments: Paise;
  expected_cash: Paise;
  saved: CashClosing | null;
}

export function expectedCash(f: Pick<CashFlow, 'opening_cash' | 'cash_sales' | 'cash_khata_repayments' | 'cash_fees' | 'cash_expenses' | 'cash_supplier_payments'>): Paise {
  return f.opening_cash + f.cash_sales + f.cash_khata_repayments + f.cash_fees - f.cash_expenses - f.cash_supplier_payments;
}

export async function closingFor(day: string): Promise<CashClosing | null> {
  const c = await db().cash_closings.where('closing_date').equals(day).first();
  return c && !c.deleted ? c : null;
}

/** Opening cash = what was counted at the last closing before this day (0 if none). */
export async function suggestedOpening(day: string): Promise<Paise> {
  const prev = await db().cash_closings.where('closing_date').below(day).reverse().filter((c) => !c.deleted).first();
  return prev?.counted_cash ?? 0;
}

/** How much cash should be in the drawer at the end of `day`. */
export async function cashFlowFor(day: string, openingOverride?: Paise): Promise<CashFlow> {
  const [start, end] = istDayRange(day);
  const saved = await closingFor(day);
  const opening_cash = openingOverride ?? saved?.opening_cash ?? (await suggestedOpening(day));

  const bills = await billsBetween(day, day);
  const payments = bills.length ? await db().payments.where('bill_id').anyOf(bills.map((b) => b.id)).toArray() : [];
  const cash_sales = payments.filter((p) => !p.deleted && p.method === 'cash').reduce((s, p) => s + p.amount, 0);

  const repayments = await db().khata_entries.where('created_at').between(start, end, true, false).toArray();
  const cash_khata_repayments = repayments
    .filter((e) => !e.deleted && e.type === 'repayment' && e.method === 'cash')
    .reduce((s, e) => s + e.amount, 0);

  const cash_fees = (await feesBetween(day, day)).cash;

  const cash_expenses = (await expensesBetween(day, day)).filter((e) => e.paid_from_cash).reduce((s, e) => s + e.amount, 0);

  const supPays = await db().supplier_payments.where('created_at').between(start, end, true, false).toArray();
  const purchases = await db().purchases.where('purchase_date').equals(day).toArray(), cancelled = await voidedPurchases();
  const cash_supplier_payments =
    supPays.filter((p) => !p.deleted && p.method === 'cash').reduce((s, p) => s + p.amount, 0) +
    purchases.filter((p) => !p.deleted && p.paid_from_cash && !cancelled.has(p.id)).reduce((s, p) => s + p.paid_amount, 0);

  const flow = { day, opening_cash, cash_sales, cash_khata_repayments, cash_fees, cash_expenses, cash_supplier_payments, saved };
  return { ...flow, expected_cash: expectedCash(flow) };
}

/** Save (or redo) the day's closing with the cash you counted. */
export async function saveClosing(day: string, counted: Paise, opts: { opening?: Paise; note?: string } = {}): Promise<CashClosing> {
  if (!Number.isSafeInteger(counted) || counted < 0) throw new Error('Counted cash is invalid');
  const f = await cashFlowFor(day, opts.opening);
  const fields = {
    closing_date: day,
    opening_cash: f.opening_cash,
    cash_sales: f.cash_sales,
    cash_khata_repayments: f.cash_khata_repayments,
    cash_fees: f.cash_fees,
    cash_expenses: f.cash_expenses,
    cash_supplier_payments: f.cash_supplier_payments,
    expected_cash: f.expected_cash,
    counted_cash: counted,
    difference: counted - f.expected_cash,
    note: opts.note?.trim() ?? '',
  };
  return tx(['cash_closings'], async () => {
    const existing = await db().cash_closings.where('closing_date').equals(day).first();
    if (existing) {
      const next = await update<CashClosing>('cash_closings', existing, { ...fields, deleted: false });
      await audit('cash_closing', existing.id, 'closing_redone', { counted_cash: existing.counted_cash, difference: existing.difference }, { counted_cash: counted, difference: fields.difference });
      return next;
    }
    return insert<CashClosing>('cash_closings', fields);
  });
}

export async function recentClosings(limit = 30): Promise<CashClosing[]> {
  const rows = await db().cash_closings.orderBy('closing_date').reverse().limit(limit * 2).toArray();
  return rows.filter((c) => !c.deleted).slice(0, limit);
}

// ---------- monthly profit ----------

export interface MonthProfit {
  month: string; // YYYY-MM
  sales: Paise;
  gst: Paise;
  cost: Paise;
  grossProfit: Paise;
  expenses: Paise;
  expensesBy: Record<ExpenseCategory, Paise>;
  netProfit: Paise;
  bills: number;
}

export async function monthProfit(month: string): Promise<MonthProfit> {
  const [from, to] = monthRange(month);
  const s = await salesSummary(from, to);
  const exp = await expensesBetween(from, to);
  const expensesBy: Record<ExpenseCategory, Paise> = { rent: 0, electricity: 0, salary: 0, other: 0 };
  for (const e of exp) expensesBy[e.category] += e.amount;
  const expenses = exp.reduce((t, e) => t + e.amount, 0);
  return { month, sales: s.sales, gst: s.gst, cost: s.cost, grossProfit: s.profit, expenses, expensesBy, netProfit: s.profit - expenses, bills: s.bills };
}

/** The last `count` months, newest first. */
export async function recentMonths(count = 6, today = istDate()): Promise<MonthProfit[]> {
  const cur = today.slice(0, 7);
  const out: MonthProfit[] = [];
  for (let i = 0; i < count; i++) out.push(await monthProfit(addMonths(cur, -i)));
  return out;
}

// ---------- CSV exports (amounts in rupees, plain numbers, so Excel can add them up) ----------

const r2 = (p: Paise): string => (p / 100).toFixed(2);
const q3 = (m: Milli): string => String(m / 1000);

export async function billsCsvRows(from: string, to: string): Promise<string[][]> {
  const all = (await db().bills.where('business_date').between(from, to, true, true).toArray()).filter((b) => !b.deleted);
  all.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const payments = all.length ? await db().payments.where('bill_id').anyOf(all.map((b) => b.id)).toArray() : [];
  const custs = new Map((await db().customers.toArray()).map((c) => [c.id, c.name]));
  const rows = [['Bill no', 'Date', 'Time', 'Customer', 'Items total', 'Discount', 'GST', 'Round off', 'Total', 'Cash', 'UPI', 'Khata', 'Status', 'Cancel reason']];
  for (const b of all) {
    const pm = { cash: 0, upi: 0, khata: 0 };
    for (const p of payments) if (p.bill_id === b.id && !p.deleted) pm[p.method] += p.amount;
    rows.push([
      b.bill_no, formatDate(b.business_date), formatTime(b.created_at), b.customer_id ? custs.get(b.customer_id) ?? '' : '',
      r2(b.subtotal), r2(b.discount_total), r2(b.tax_total), r2(b.round_off), r2(b.grand_total),
      r2(pm.cash), r2(pm.upi), r2(pm.khata), b.status, b.cancel_reason ?? '',
    ]);
  }
  return rows;
}

export async function itemsCsvRows(from: string, to: string): Promise<string[][]> {
  const rows = [['Item', 'Unit', 'Quantity sold', 'Sales', 'Profit']];
  for (const r of await itemSales(from, to)) rows.push([r.name, r.unit, q3(r.qty), r2(r.amount), r2(r.profit)]);
  return rows;
}

export async function expensesCsvRows(from: string, to: string): Promise<string[][]> {
  const rows = [['Date', 'Type', 'Amount', 'Paid from cash drawer', 'Note']];
  for (const e of [...(await expensesBetween(from, to))].reverse()) {
    rows.push([formatDate(e.expense_date), e.category, r2(e.amount), e.paid_from_cash ? 'yes' : 'no', e.note]);
  }
  return rows;
}

export async function closingsCsvRows(from: string, to: string): Promise<string[][]> {
  const rows = [['Date', 'Opening cash', 'Cash sales', 'Cash khata payments', 'Cash membership fees', 'Cash expenses', 'Cash to suppliers', 'Expected', 'Counted', 'Difference', 'Note']];
  const list = (await db().cash_closings.where('closing_date').between(from, to, true, true).toArray()).filter((c) => !c.deleted);
  list.sort((a, b) => (a.closing_date < b.closing_date ? -1 : 1));
  for (const c of list) {
    rows.push([formatDate(c.closing_date), r2(c.opening_cash), r2(c.cash_sales), r2(c.cash_khata_repayments), r2(c.cash_fees ?? 0), r2(c.cash_expenses),
      r2(c.cash_supplier_payments), r2(c.expected_cash), r2(c.counted_cash), r2(c.difference), c.note]);
  }
  return rows;
}
