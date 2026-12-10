/**
 * Money helpers. ALL money is integer paise (₹1 = 100 paise). Never use floats for money.
 * Quantities are integer thousandths of a unit ("milli"): 0.250 kg = 250, 3 pcs = 3000.
 */
export type Paise = number;
export type Milli = number;

/** Anything above ₹100 crore is treated as a typing mistake. */
export const MAX_PAISE = 100_00_00_000_00;

const groupFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export function assertInt(n: number, what = 'value'): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${what} must be a whole number, got ${n}`);
}

/** Divide and round half away from zero, using integers only. */
export function divRound(numerator: number, denominator: number): number {
  assertInt(numerator, 'numerator');
  assertInt(denominator, 'denominator');
  if (denominator === 0) throw new Error('division by zero');
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  const q = Math.floor(n / d);
  const r = n - q * d;
  return sign * (r * 2 >= d ? q + 1 : q) || 0;
}

/** Price per unit (paise) × quantity (milli-units) → line amount in paise. */
export function priceTimesQty(unitPrice: Paise, qty: Milli): Paise {
  assertInt(unitPrice, 'price');
  assertInt(qty, 'quantity');
  const product = unitPrice * qty;
  if (Number.isSafeInteger(product)) return divRound(product, 1000);
  // Very large numbers: do it exactly with BigInt instead of overflowing.
  const big = BigInt(unitPrice) * BigInt(qty);
  const neg = big < 0n;
  const abs = neg ? -big : big;
  const q = abs / 1000n;
  const r = abs % 1000n;
  const res = r * 2n >= 1000n ? q + 1n : q;
  return Number(neg ? -res : res);
}

/** Percentage given in basis points (5% = 500). */
export function percentOf(amount: Paise, basisPoints: number): Paise {
  assertInt(amount, "amount");
  assertInt(basisPoints, "rate");
  return divRound(amount * basisPoints, 10000);
}

/** Tax contained inside a GST-inclusive amount. rate in basis points (18% = 1800). */
export function inclusiveTax(grossAmount: Paise, rateBp: number): Paise {
  assertInt(grossAmount, "amount");
  assertInt(rateBp, "rate");
  if (rateBp <= 0) return 0;
  return divRound(grossAmount * rateBp, 10000 + rateBp);
}

/** Round a total to the nearest rupee. Returns the rounded total and the round-off (may be negative). */
export function roundToRupee(total: Paise): { total: Paise; roundOff: Paise } {
  const rounded = divRound(total, 100) * 100;
  return { total: rounded, roundOff: rounded - total };
}

/** ₹1,23,456.50 (Indian grouping). `withSymbol=false` gives 1,23,456.50 */
export function formatINR(paise: Paise, opts: { withSymbol?: boolean; hideZeroPaise?: boolean } = {}): string {
  assertInt(paise, 'paise');
  const { withSymbol = true, hideZeroPaise = false } = opts;
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  let s = groupFmt.format(rupees);
  if (!(hideZeroPaise && p === 0)) s += '.' + String(p).padStart(2, '0');
  return (neg ? '-' : '') + (withSymbol ? '₹' : '') + s;
}

/** Paise → plain "123.50" for input boxes and CSV. */
export function paiseToInput(paise: Paise): string {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const p = abs % 100;
  const r = Math.floor(abs / 100);
  return (neg ? '-' : '') + r + (p ? '.' + String(p).padStart(2, '0') : '');
}

/**
 * Parse what a person typed ("45", "45.5", "₹1,234.50", " 12 ") into paise.
 * Returns null if it is not a valid amount. Never goes through floating point.
 */
export function parseRupees(input: string | number | null | undefined): Paise | null {
  if (input === null || input === undefined) return null;
  let s = String(input).trim().replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  if (s === '') return null;
  let neg = false;
  if (s.startsWith('-')) { neg = true; s = s.slice(1); }
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m) return null;
  const whole = m[1] ?? '';
  let frac = m[2] ?? '';
  if (whole === '' && frac === '') return null;
  if (frac.length > 2) {
    // round half up on the third decimal
    const extra = frac.charCodeAt(2) - 48;
    frac = frac.slice(0, 2);
    const base = Number(whole || '0') * 100 + Number(frac.padEnd(2, '0'));
    const v = base + (extra >= 5 ? 1 : 0);
    if (!Number.isSafeInteger(v) || v > MAX_PAISE) return null;
    return neg ? -v : v;
  }
  const v = Number(whole || '0') * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(v) || v > MAX_PAISE) return null;
  return neg ? -v : v;
}

export function sumPaise(values: readonly Paise[]): Paise {
  let t = 0;
  for (const v of values) { assertInt(v, 'amount'); t += v; }
  return t;
}
