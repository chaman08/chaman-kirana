/**
 * The customer's cart: pure functions (tested) over a list of lines. Kept on the phone (see cartStore.ts).
 * Prices here are what the customer was shown; the cloud always recomputes the real price when ordering.
 */
import { priceTimesQty, roundToRupee, type Milli, type Paise } from '../lib/money';
import type { Unit } from '../lib/qty';
import type { CatalogueItem } from './catalogue';

export type IfUnavailable = 'skip' | 'call';
export type LineIssue = 'out' | 'short' | null;

export interface CartLine {
  product_id: string;
  name_en: string;
  name_hi: string;
  unit: Unit;
  is_loose: boolean;
  qty: Milli;
  price: Paise; // per unit, as last shown
  mrp: Paise;
  note: string;
  if_unavailable: IfUnavailable;
  issue: LineIssue;
}

/** Same limits as the cloud's place_order. */
export const MAX_QTY: Milli = 50_000;
export const MIN_LOOSE: Milli = 50;

export function validQty(qty: Milli, isLoose: boolean): boolean {
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty > MAX_QTY) return false;
  return isLoose ? qty >= MIN_LOOSE : qty % 1000 === 0;
}

/** Add an item. The same product goes on one line (loose amounts add up: 500 g + 500 g = 1 kg). */
export function addItem(lines: readonly CartLine[], item: CatalogueItem, qty: Milli = 1000): CartLine[] {
  const i = lines.findIndex((l) => l.product_id === item.id);
  if (i >= 0) {
    const next = [...lines];
    const merged = Math.min(MAX_QTY, next[i]!.qty + qty);
    next[i] = { ...next[i]!, qty: merged, price: item.selling_price, mrp: item.mrp };
    return next;
  }
  return [...lines, {
    product_id: item.id, name_en: item.name_en, name_hi: item.name_hi, unit: item.unit, is_loose: item.is_loose,
    qty: Math.min(MAX_QTY, qty), price: item.selling_price, mrp: item.mrp, note: '', if_unavailable: 'skip', issue: null,
  }];
}

/** Change a line's amount. 0 (or less) removes it. */
export function setQty(lines: readonly CartLine[], productId: string, qty: Milli): CartLine[] {
  if (qty <= 0) return lines.filter((l) => l.product_id !== productId);
  return lines.map((l) => (l.product_id === productId ? { ...l, qty: Math.min(MAX_QTY, qty), issue: null } : l));
}

export function updateLine(lines: readonly CartLine[], productId: string, changes: Partial<Pick<CartLine, 'note' | 'if_unavailable'>>): CartLine[] {
  return lines.map((l) => (l.product_id === productId ? { ...l, ...changes, note: (changes.note ?? l.note).slice(0, 140) } : l));
}

export function qtyIn(lines: readonly CartLine[], productId: string): Milli {
  return lines.find((l) => l.product_id === productId)?.qty ?? 0;
}

export interface CartTotals { subtotal: Paise; roundOff: Paise; total: Paise; items: number; hasLoose: boolean; savings: Paise }

/** A delivery charge, when there is one, is added before rounding (the cloud does the same). Same maths as a bill: line = price × qty rounded to the paisa, total rounded to the rupee if the shop does that. */
export function cartTotals(lines: readonly CartLine[], roundOff: boolean, fee: Paise = 0): CartTotals {
  const ok = lines.filter((l) => l.issue !== 'out');
  const subtotal = ok.reduce((s, l) => s + priceTimesQty(l.price, l.qty), 0);
  const savings = ok.reduce((s, l) => s + Math.max(0, priceTimesQty(l.mrp, l.qty) - priceTimesQty(l.price, l.qty)), 0);
  const r = roundOff ? roundToRupee(subtotal + fee) : { total: subtotal + fee, roundOff: 0 };
  return { subtotal, roundOff: r.roundOff, total: r.total, items: ok.length, hasLoose: ok.some((l) => l.is_loose), savings };
}

/** One result per line from the cloud's check_cart(). */
export interface CheckResult {
  product_id: string;
  state: 'ok' | 'short' | 'out' | 'hidden';
  price?: Paise;
  mrp?: Paise;
  name_en?: string;
  name_hi?: string;
}

export interface CartChange {
  product_id: string;
  name_en: string;
  name_hi: string;
  kind: 'price_up' | 'price_down' | 'out' | 'short' | 'gone' | 'back';
  old?: Paise;
  new?: Paise;
}

/** Apply a fresh check: new prices, out of stock / not enough, items no longer sold. Returns what changed, to tell the customer. */
export function applyCheck(lines: readonly CartLine[], results: readonly CheckResult[]): { lines: CartLine[]; changes: CartChange[] } {
  const byId = new Map(results.map((r) => [r.product_id, r]));
  const changes: CartChange[] = [];
  const next: CartLine[] = [];
  for (const l of lines) {
    const r = byId.get(l.product_id);
    if (!r) { next.push(l); continue; }
    const named = { product_id: l.product_id, name_en: r.name_en ?? l.name_en, name_hi: r.name_hi ?? l.name_hi };
    if (r.state === 'hidden') { changes.push({ ...named, kind: 'gone' }); continue; }
    let line: CartLine = { ...l, name_en: named.name_en, name_hi: named.name_hi };
    if (r.price !== undefined && r.price !== l.price) {
      changes.push({ ...named, kind: r.price > l.price ? 'price_up' : 'price_down', old: l.price, new: r.price });
      line = { ...line, price: r.price, mrp: r.mrp ?? line.mrp };
    }
    const issue: LineIssue = r.state === 'out' ? 'out' : r.state === 'short' ? 'short' : null;
    if (issue && issue !== l.issue) changes.push({ ...named, kind: issue });
    if (!issue && l.issue) changes.push({ ...named, kind: 'back' });
    next.push({ ...line, issue });
  }
  return { lines: next, changes };
}

/** Lines to send for a check or an order. */
export function checkPayload(lines: readonly CartLine[]): { product_id: string; qty: Milli; price: Paise }[] {
  return lines.map((l) => ({ product_id: l.product_id, qty: l.qty, price: l.price }));
}
