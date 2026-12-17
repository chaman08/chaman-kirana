/** Compares what the app read with the answers written down by hand (tests/fixtures/bills-private/truth.txt). */
import type { ParsedBill, ParsedLine } from '../../src/lib/billParse';

export interface TrueLine { text: string; hsn: string; qty: number; unit: string; mrp: number | null; rate: number; gst: number | null; amount: number }
export interface TrueBill { page: number; supplier: string; gstin: string; invoiceNo: string; date: string; total: number | null; tax: number | null; lines: TrueLine[] }

const paise = (s: string | undefined) => (s ? Math.round(Number(s) * 100) : null);
export function readTruth(text: string): TrueBill[] {
  const out: TrueBill[] = [];
  for (const row of text.split(/\r?\n/)) {
    if (!row.trim() || row.startsWith('#')) continue;
    const f = row.split('|');
    if (row.startsWith('@')) {
      out.push({ page: Number(f[0]!.slice(1)), supplier: f[1]!, gstin: f[2]!, invoiceNo: f[3]!, date: f[4]!, total: paise(f[5]), tax: paise(f[6]), lines: [] });
    } else {
      out.at(-1)!.lines.push({ text: f[0]!, hsn: f[1]!, qty: Number(f[2]) * 1000, unit: f[3]!, mrp: paise(f[4]), rate: paise(f[5])!, gst: f[6] ? Number(f[6]) : null, amount: paise(f[7])! });
    }
  }
  return out;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** 0–1: share of letter pairs two texts have in common. */
export function alike(a: string, b: string): number {
  const pairs = (s: string) => { const p = plain(s); return Array.from({ length: Math.max(0, p.length - 1) }, (_, i) => p.slice(i, i + 2)); };
  const x = pairs(a), bag = pairs(b), all = x.length + bag.length;
  let same = 0;
  for (const p of x) { const i = bag.indexOf(p); if (i >= 0) { same++; bag.splice(i, 1); } }
  return all ? (2 * same) / all : 0;
}

/** Pairs the lines in order, so one missing or extra line does not make all the others wrong. */
export function pairUp(t: TrueLine[], p: ParsedLine[]): [TrueLine, ParsedLine | null][] {
  const fit = t.map((a) => p.map((b) => 0.2 + alike(a.text, b.text) + (a.amount === b.amount ? 1 : 0) + (a.qty === b.qty ? 0.3 : 0)));
  const best = Array.from({ length: t.length + 1 }, () => new Array<number>(p.length + 1).fill(0));
  for (let i = t.length - 1; i >= 0; i--) for (let j = p.length - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, best[i + 1]![j + 1]! + fit[i]![j]!);
  const out: [TrueLine, ParsedLine | null][] = [];
  for (let i = 0, j = 0; i < t.length;) {
    if (j < p.length && best[i]![j] === best[i + 1]![j + 1]! + fit[i]![j]!) out.push([t[i++]!, p[j++]!]);
    else if (j < p.length && best[i]![j] === best[i]![j + 1]) j++;
    else out.push([t[i++]!, null]);
  }
  return out;
}

/** 'cost': quantity and amount are both right, so stock and cost price would be right. */
export const FIELDS = ['found', 'name', 'qty', 'rate', 'amount', 'gst', 'mrp', 'unit', 'hsn', 'cost'] as const;
type Field = (typeof FIELDS)[number];
export interface Score {
  page: number;
  hits: Record<Field, number>;
  of: Record<Field, number>;
  extra: number;
  /** Lines the app says are right, and how many of those are not. */
  proved: number;
  provedWrong: number;
  /** Of those: a wrong quantity, or an amount that is off by more than 0.5% (a paisa does not matter). */
  provedBad: number;
  head: Record<'supplier' | 'gstin' | 'invoiceNo' | 'date' | 'total' | 'tax', boolean | null>;
  problems: string[];
}

export function score(t: TrueBill, b: ParsedBill): Score {
  const zero = () => Object.fromEntries(FIELDS.map((f) => [f, 0])) as Record<Field, number>;
  const s: Score = {
    page: t.page, hits: zero(), of: zero(), extra: 0, proved: 0, provedWrong: 0, provedBad: 0, problems: [],
    head: {
      supplier: alike(t.supplier, b.supplier ?? '') >= 0.7, gstin: t.gstin ? t.gstin === b.gstin : null, invoiceNo: plain(t.invoiceNo) === plain(b.invoiceNo ?? ''),
      date: t.date ? t.date === b.date : null, total: t.total !== null ? t.total === b.total : null, tax: t.tax !== null ? t.tax === b.tax : null,
    },
  };
  for (const [k, ok] of Object.entries(s.head)) if (ok === false) s.problems.push(`${k}: ${String(t[k as keyof TrueBill])} ≠ ${String(b[k as keyof ParsedBill])}`);
  const pairs = pairUp(t.lines, b.lines);
  s.extra = b.lines.length - pairs.filter((x) => x[1]).length;
  for (const [a, l] of pairs) {
    const same = (x: unknown, y: unknown) => (x === null || x === '' ? null : x === y);
    const good: Record<Field, boolean | null> = {
      found: !!l, name: !!l && alike(a.text, l.text) >= 0.7, qty: a.qty === l?.qty, rate: a.rate === l?.rate, amount: a.amount === l?.amount,
      gst: same(a.gst, l?.gst), mrp: same(a.mrp, l?.mrp), unit: same(a.unit, l?.unit), hsn: same(a.hsn, l?.hsn), cost: a.qty === l?.qty && a.amount === l.amount,
    };
    for (const f of FIELDS) { if (good[f] !== null) s.of[f]++; if (good[f]) s.hits[f]++; }
    if (!l) { s.problems.push(`MISSING ${a.text}`); continue; }
    if (l.status === 'ok') { s.proved++; if (!good.cost) s.provedWrong++; if (!good.qty || Math.abs(a.amount - (l.amount ?? 0)) > a.amount * 0.005) s.provedBad++; }
    const off = FIELDS.filter((f) => good[f] === false && f !== 'cost' && f !== 'name').map((f) => `${f} ${String(a[f as keyof TrueLine])}≠${String(l[f as keyof ParsedLine])}`);
    if (off.length || !good.name) s.problems.push(`${l.status === 'ok' ? 'ok   ' : 'CHECK'} ${a.text} → "${l.text}": ${off.join(', ')}`);
  }
  return s;
}

export function report(all: Score[], detail = true): string {
  const sum = (f: (s: Score) => number) => all.reduce((n, s) => n + f(s), 0);
  const pct = (n: number, m: number) => `${n} of ${m} (${m ? Math.round((n / m) * 100) : 0}%)`;
  const heads = ['supplier', 'gstin', 'invoiceNo', 'date', 'total', 'tax'] as const;
  const row = (s: Score) => `page ${String(s.page).padStart(2)}: ${['found', 'name', 'qty', 'amount', 'cost'].map((f) => `${f} ${s.hits[f as Field]}`).join('  ')}  of ${s.of.found}${s.extra ? `  EXTRA ${s.extra}` : ''}`;
  return [
    ...all.map((s) => [row(s), ...(detail ? s.problems.map((p) => `      ${p}`) : [])].join('\n')), '',
    ...heads.map((h) => `${h.padEnd(10)} ${pct(all.filter((s) => s.head[h]).length, all.filter((s) => s.head[h] !== null).length)}`),
    ...FIELDS.map((f) => `${f.padEnd(10)} ${pct(sum((s) => s.hits[f]), sum((s) => s.of[f]))}`),
    `extra lines ${sum((s) => s.extra)}`,
    `marked right by the app ${pct(sum((s) => s.proved), sum((s) => s.of.found))}; of these wrong: ${sum((s) => s.provedWrong)}`,
  ].join('\n');
}
