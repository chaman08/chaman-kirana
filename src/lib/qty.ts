import type { Milli } from './money';

/** 10 lakh units is the most one line can hold; more is a typing mistake (e.g. a scanner typing into the box). */
export const MAX_QTY = 1_000_000_000;

export type Unit = 'pcs' | 'kg' | 'g' | 'litre' | 'ml' | 'packet';
export const UNITS: readonly Unit[] = ['pcs', 'kg', 'g', 'litre', 'ml', 'packet'];

/** Units that are normally sold in fractions (0.250 kg). */
export function unitAllowsDecimals(unit: Unit): boolean {
  return unit === 'kg' || unit === 'litre';
}

/** "0.250" → 250, "2" → 2000. Max 3 decimals. Returns null if invalid. */
export function parseQty(input: string | number | null | undefined): Milli | null {
  if (input === null || input === undefined) return null;
  const s = String(input).trim().replace(/,/g, '');
  const m = /^(\d*)(?:\.(\d{0,3}))?$/.exec(s);
  if (!m) return null;
  const whole = m[1] ?? '';
  const frac = m[2] ?? '';
  if (whole === '' && frac === '') return null;
  const v = Number(whole || '0') * 1000 + Number(frac.padEnd(3, '0'));
  return Number.isSafeInteger(v) && v <= MAX_QTY ? v : null;
}

/** 250 → "0.25", 2000 → "2", 1500 → "1.5" */
export function qtyToInput(qty: Milli): string {
  const neg = qty < 0;
  const a = Math.abs(qty);
  const w = Math.floor(a / 1000);
  const f = a % 1000;
  const fs = f ? '.' + String(f).padStart(3, '0').replace(/0+$/, '') : '';
  return (neg ? '-' : '') + w + fs;
}

export function formatQty(qty: Milli, unit: Unit): string {
  return `${qtyToInput(qty)} ${unit}`;
}

export const ONE: Milli = 1000;
