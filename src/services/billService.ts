/**
 * Billing: checkout, held bills, cancellation, bill numbers, most-sold items.
 * A bill, its items, payments, stock movements and khata credit are written in ONE transaction:
 * either everything is saved or nothing is.
 */
import { db } from '../db/db';
import type {
  Bill, BillItem, BillSource, CartLine, Customer, HeldCart, KhataEntry, Payment, PaymentMethod, Product,
} from '../db/types';
import { audit, currentUserId, getSetting, insert, nextCounter, tx, update } from '../db/write';
import { billTotals, validatePayments, type BillTotals } from '../lib/billing';
import { istDate, istDayRange, addDays, nowIso } from '../lib/dates';
import { publicCode, uuid } from '../lib/ids';
import type { Milli, Paise } from '../lib/money';
import { tierOf } from '../lib/membership';
import { billSavings, DEFAULT_RULES, memberPriceOf, priceFor, tierPrice, type BillSavings, type PriceTier, type PricingRules } from '../lib/pricing';
import { deviceId } from './device';
import { getShop } from './shopService';
import { memberInfo } from './membershipService';
import { recordMovement } from './stockService';
import { guardKhata, type KhataOverride } from './khataService';
import { displayName } from './productService';

// ---------- cart helpers ----------

export interface LinePricing { rules: PricingRules; tier: PriceTier }
const REGULAR: LinePricing = { rules: DEFAULT_RULES, tier: 'regular' };

export function lineFromProduct(p: Product, qty: Milli = 1000, lang: 'en' | 'hi' = 'en', pricing: LinePricing = REGULAR): CartLine {
  return {
    key: uuid(),
    product_id: p.id,
    name: displayName(p, lang),
    unit: p.unit,
    qty,
    unit_price: priceFor(p, pricing.rules, pricing.tier),
    discount: 0,
    cost_price: p.purchase_price,
    gst_rate: p.gst_rate,
    is_loose: p.is_loose,
    regular_price: p.selling_price,
    member_price: memberPriceOf(p, pricing.rules),
    is_perishable: !!p.is_perishable,
  };
}

/** Add a product to the cart: packed items stack on the same line, loose items get their own line. */
export function addToCart(lines: CartLine[], p: Product, lang: 'en' | 'hi' = 'en', qty?: Milli, pricing: LinePricing = REGULAR): CartLine[] {
  if (!p.is_loose) {
    const i = lines.findIndex((l) => l.product_id === p.id && l.unit_price === priceFor(p, pricing.rules, pricing.tier) && l.discount === 0
      && !l.price_edited && (l.regular_price ?? p.selling_price) === p.selling_price);
    if (i >= 0) {
      const next = [...lines];
      next[i] = { ...next[i]!, qty: next[i]!.qty + (qty ?? 1000) };
      // move to top so the latest scan is visible
      next.unshift(next.splice(i, 1)[0]!);
      return next;
    }
  }
  return [lineFromProduct(p, qty ?? 1000, lang, pricing), ...lines];
}

// ---------- bill numbers ----------

function dayCode(day: string): string {
  return day.slice(2).replace(/-/g, ''); // 2026-12-10 → 261210
}

/** The number the next bill will get (shown on the UPI QR before saving). */
export async function peekNextBillNo(): Promise<string> {
  const shop = await getShop();
  const day = istDate();
  const n = (await getSetting<number>(`bill_seq_${day}`, 0)) + 1;
  return `${shop.bill_prefix}-${dayCode(day)}-${String(n).padStart(4, '0')}`;
}

async function takeBillNo(prefix: string): Promise<{ bill_no: string; day: string }> {
  const day = istDate();
  for (;;) {
    const n = await nextCounter(`bill_seq_${day}`);
    const bill_no = `${prefix}-${dayCode(day)}-${String(n).padStart(4, '0')}`;
    if (!(await db().bills.where('bill_no').equals(bill_no).count())) return { bill_no, day };
  }
}

// ---------- checkout ----------

export interface CheckoutInput {
  lines: CartLine[];
  payments: { method: PaymentMethod; amount: Paise; upi_ref?: string | null; confirmed?: boolean }[];
  customer_id?: string | null;
  source?: BillSource;
  /** The owner confirmed khata although the limit is crossed or a khata bill is late. It is logged. Never works for non-members. */
  khataOverride?: boolean;
}

export interface CheckoutResult { bill: Bill; items: BillItem[]; payments: Payment[]; totals: BillTotals }

/** The bill's prices don't fit the customer any more (e.g. the membership ended while the bill was open). */
export class PriceTierError extends Error {
  constructor() { super('Prices changed for this customer. Check the new total and try again.'); }
}

export async function checkout(input: CheckoutInput): Promise<CheckoutResult> {
  const lines = input.lines.filter((l) => l.qty > 0);
  if (!lines.length) throw new Error('The bill is empty');
  const shop = await getShop();
  const totals = billTotals(lines, { gst: shop.gst_enabled, roundOff: shop.round_off_enabled });
  if (totals.grand_total <= 0) throw new Error('Bill total must be more than zero');
  const parts = input.payments.filter((p) => p.amount !== 0);
  const err = validatePayments(parts, totals.grand_total);
  if (err) throw new Error(err);
  const khataAmount = parts.filter((p) => p.method === 'khata').reduce((s, p) => s + p.amount, 0);
  if (khataAmount > 0 && !input.customer_id) throw new Error('Choose a customer for khata');

  return tx(
    ['bills', 'bill_items', 'payments', 'stock_movements', 'products', 'khata_entries', 'customers', 'settings', 'shops', 'memberships', 'shop_rules', 'audit_log'],
    async () => {
      let customer: Customer | undefined;
      if (input.customer_id) {
        customer = await db().customers.get(input.customer_id);
        if (!customer) throw new Error('Customer not found');
      }
      // Member prices are decided here, from the membership dates, not by the screen.
      const price_tier: PriceTier = customer ? tierOf((await memberInfo(customer.id)).status) : 'regular';
      if (lines.some((l) => (tierPrice(l, price_tier) ?? l.unit_price) !== l.unit_price)) throw new PriceTierError();
      const allowed = customer && khataAmount > 0 ? await guardKhata(customer.id, khataAmount, !!input.khataOverride) : null;

      const { bill_no, day } = await takeBillNo(shop.bill_prefix);
      const bill = await insert<Bill>('bills', {
        bill_no,
        public_code: publicCode(),
        source: input.source ?? 'counter',
        status: 'paid',
        business_date: day,
        customer_id: input.customer_id ?? null,
        subtotal: totals.subtotal,
        discount_total: totals.discount_total,
        tax_total: totals.tax_total,
        round_off: totals.round_off,
        grand_total: totals.grand_total,
        cancel_reason: null,
        cancelled_at: null,
        cancelled_by: null,
        created_by: currentUserId(),
        device_id: deviceId(),
        price_tier,
      });

      const items: BillItem[] = [];
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i]!;
        const lt = totals.lines[i]!;
        items.push(await insert<BillItem>('bill_items', {
          bill_id: bill.id,
          product_id: l.product_id,
          name_snapshot: l.name,
          unit: l.unit,
          qty: l.qty,
          unit_price: l.unit_price,
          discount: lt.discount,
          line_total: lt.total,
          cost_price_snapshot: l.cost_price,
          gst_rate: shop.gst_enabled ? l.gst_rate : 0,
          regular_price: l.regular_price ?? null,
          member_price: l.member_price ?? null,
          is_perishable: l.is_perishable ?? false,
        }));
        if (l.product_id && (await db().products.get(l.product_id))) {
          await recordMovement({ product_id: l.product_id, qty_change: -l.qty, reason: 'sale', ref_type: 'bill', ref_id: bill.id });
        }
      }

      const payments: Payment[] = [];
      for (const p of parts) {
        payments.push(await insert<Payment>('payments', {
          bill_id: bill.id,
          method: p.method,
          amount: p.amount,
          upi_ref: p.upi_ref ?? null,
          confirmed_by_owner: p.method === 'upi' ? !!p.confirmed : true,
        }));
      }
      if (customer && khataAmount > 0) {
        await insert<KhataEntry>('khata_entries', {
          customer_id: customer.id, type: 'credit', amount: khataAmount, bill_id: bill.id, method: null, note: bill_no,
        });
        if (allowed) {
          await audit('customer', customer.id, 'khata_override', null, {
            bill_no, bill_id: bill.id, amount: khataAmount, balance_after: allowed.state.balance + khataAmount, limit: allowed.state.limit, overdue: allowed.state.overdue, reasons: allowed.check.reasons,
          } satisfies KhataOverride);
        }
      }
      return { bill, items, payments, totals };
    },
  );
}

// ---------- cancel ----------

/** Bills are never deleted. Cancelling puts stock back and reverses khata credit, with a reason. */
export async function cancelBill(billId: string, reason: string): Promise<Bill> {
  if (!reason.trim()) throw new Error('A reason is required to cancel a bill');
  return tx(['bills', 'bill_items', 'stock_movements', 'products', 'khata_entries'], async () => {
    const bill = await db().bills.get(billId);
    if (!bill) throw new Error('Bill not found');
    if (bill.status === 'cancelled') throw new Error('Bill is already cancelled');
    const items = await db().bill_items.where('bill_id').equals(billId).toArray();
    for (const it of items) {
      if (it.product_id && (await db().products.get(it.product_id))) {
        await recordMovement({ product_id: it.product_id, qty_change: it.qty, reason: 'sale_cancel', ref_type: 'bill', ref_id: bill.id, note: reason });
      }
    }
    const credits = (await db().khata_entries.where('bill_id').equals(billId).toArray()).filter((e) => e.type === 'credit' && !e.deleted);
    for (const c of credits) {
      await insert<KhataEntry>('khata_entries', {
        customer_id: c.customer_id, type: 'adjustment', amount: -c.amount, bill_id: bill.id, method: null, note: `Cancelled ${bill.bill_no}: ${reason}`,
      });
    }
    const next = await update<Bill>('bills', bill, {
      status: 'cancelled', cancel_reason: reason.trim(), cancelled_at: nowIso(), cancelled_by: currentUserId(),
    });
    await audit('bill', bill.id, 'bill_cancelled', { status: bill.status }, { status: 'cancelled', reason });
    return next;
  });
}

// ---------- reading bills ----------

export interface BillFull { bill: Bill; items: BillItem[]; payments: Payment[]; customer: Customer | null }

/** "You saved" (member) or "as a member you would have saved" (everyone else) for a saved bill. */
export function savingsOf(full: Pick<BillFull, 'bill' | 'items'>): BillSavings {
  const { bill, items } = full;
  const lines = items.map((i) => ({ ...i, price_edited: i.regular_price == null || (bill.price_tier !== 'member' && i.unit_price !== i.regular_price) }));
  return billSavings(lines, bill.price_tier ?? 'regular', bill.grand_total, bill.round_off !== 0 || bill.grand_total % 100 === 0);
}

export async function getBillFull(billId: string): Promise<BillFull | null> {
  const bill = await db().bills.get(billId);
  if (!bill) return null;
  const [items, payments, customer] = await Promise.all([
    db().bill_items.where('bill_id').equals(billId).toArray(),
    db().payments.where('bill_id').equals(billId).toArray(),
    bill.customer_id ? db().customers.get(bill.customer_id) : Promise.resolve(undefined),
  ]);
  items.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  return { bill, items, payments, customer: customer ?? null };
}

export async function billsOn(day: string): Promise<Bill[]> {
  const rows = await db().bills.where('business_date').equals(day).toArray();
  return rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export async function findBill(query: string): Promise<Bill | undefined> {
  const q = query.trim().toUpperCase();
  return (await db().bills.where('bill_no').equals(q).first()) ?? (await db().bills.where('public_code').equals(q).first());
}

/** Most-sold products in the last `days` days, for the quick-tap grid. */
export async function mostSold(limit = 12, days = 30): Promise<Product[]> {
  const [from] = istDayRange(addDays(istDate(), -days));
  const items = await db().bill_items.where('created_at').aboveOrEqual(from).toArray();
  const count = new Map<string, number>();
  for (const it of items) if (it.product_id) count.set(it.product_id, (count.get(it.product_id) ?? 0) + 1);
  let ids = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  if (ids.length < limit) {
    // New shop: fill with items that have stock, so the grid is useful from day one
    const extra = (await db().products.toArray())
      .filter((p) => !p.deleted && p.stock_qty > 0 && !count.has(p.id))
      .sort((a, b) => a.name_en.localeCompare(b.name_en)) // stable order: buttons stay where you expect them
      .map((p) => p.id);
    ids = [...ids, ...extra];
  }
  const products = await db().products.bulkGet(ids.slice(0, limit * 2));
  return products.filter((p): p is Product => !!p && !p.deleted).slice(0, limit);
}

// ---------- held bills ----------

export async function holdCart(lines: CartLine[], customer_id: string | null, label?: string): Promise<HeldCart> {
  const n = (await db().held_carts.count()) + 1;
  const cart: HeldCart = { id: uuid(), label: label?.trim() || `#${n}`, created_at: nowIso(), lines, customer_id };
  await db().held_carts.put(cart);
  return cart;
}

export async function listHeld(): Promise<HeldCart[]> {
  return db().held_carts.orderBy('created_at').toArray();
}

/** Take a held cart back (removes it from the held list). */
export async function resumeHeld(id: string): Promise<HeldCart | undefined> {
  const c = await db().held_carts.get(id);
  if (c) await db().held_carts.delete(id);
  return c;
}

export async function discardHeld(id: string): Promise<void> {
  await db().held_carts.delete(id);
}

// ---------- current cart (survives app restarts) ----------

export interface SavedCart { lines: CartLine[]; customer_id: string | null }
export async function saveCurrentCart(c: SavedCart): Promise<void> {
  await db().settings.put({ key: 'current_cart', value: c });
}
export async function loadCurrentCart(): Promise<SavedCart> {
  return (await getSetting<SavedCart | null>('current_cart', null)) ?? { lines: [], customer_id: null };
}
