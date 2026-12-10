/** Pure bill math. Everything is integer paise and milli-quantities. */
import type { CartLine, PaymentMethod } from '../db/types';
import { inclusiveTax, priceTimesQty, roundToRupee, type Paise } from './money';

export interface LineTotals { gross: Paise; discount: Paise; total: Paise; tax: Paise }
export interface BillTotals {
  lines: LineTotals[];
  subtotal: Paise;
  discount_total: Paise;
  tax_total: Paise;
  taxByRate: { rate: number; taxable: Paise; tax: Paise }[];
  round_off: Paise;
  grand_total: Paise;
  itemCount: number;
}

export function lineTotals(l: Pick<CartLine, 'unit_price' | 'qty' | 'discount' | 'gst_rate'>, gst: boolean): LineTotals {
  const gross = priceTimesQty(l.unit_price, l.qty);
  const discount = Math.min(Math.max(0, l.discount), Math.max(0, gross));
  const total = gross - discount;
  return { gross, discount, total, tax: gst ? inclusiveTax(total, l.gst_rate) : 0 };
}

export function billTotals(lines: readonly CartLine[], opts: { gst: boolean; roundOff: boolean }): BillTotals {
  const lt = lines.map((l) => lineTotals(l, opts.gst));
  const subtotal = lt.reduce((s, l) => s + l.gross, 0);
  const discount_total = lt.reduce((s, l) => s + l.discount, 0);
  const net = lt.reduce((s, l) => s + l.total, 0);
  const tax_total = lt.reduce((s, l) => s + l.tax, 0);
  const byRate = new Map<number, { taxable: Paise; tax: Paise }>();
  if (opts.gst) {
    lines.forEach((l, i) => {
      const cur = byRate.get(l.gst_rate) ?? { taxable: 0, tax: 0 };
      cur.taxable += lt[i]!.total - lt[i]!.tax;
      cur.tax += lt[i]!.tax;
      byRate.set(l.gst_rate, cur);
    });
  }
  const r = opts.roundOff ? roundToRupee(net) : { total: net, roundOff: 0 };
  return {
    lines: lt,
    subtotal,
    discount_total,
    tax_total,
    taxByRate: [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, ...v })),
    round_off: r.roundOff,
    grand_total: r.total,
    itemCount: lines.length,
  };
}

export interface PaymentPart { method: PaymentMethod; amount: Paise }

/** Payments must be positive and add up exactly to the bill total. */
export function validatePayments(parts: readonly PaymentPart[], total: Paise): string | null {
  if (!parts.length) return 'No payment';
  for (const p of parts) {
    if (!Number.isSafeInteger(p.amount) || p.amount <= 0) return 'Each payment must be more than zero';
  }
  const sum = parts.reduce((s, p) => s + p.amount, 0);
  if (sum !== total) return `Payments add up to ${sum} but the bill is ${total}`;
  return null;
}

/** Change to give back for a cash payment (never negative). */
export function cashChange(received: Paise, due: Paise): Paise {
  return Math.max(0, received - due);
}

/** Quantity for "₹20 worth of sugar at ₹46/kg" → 0.435 kg. Rounded to the gram. */
export function qtyForAmount(amount: Paise, unitPrice: Paise): number {
  if (unitPrice <= 0) return 0;
  return Math.round((amount * 1000) / unitPrice);
}
