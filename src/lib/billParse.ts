/** A whole supplier's bill from the words on its pages: who, when, which number, the items (billTable.ts) and the total. */
import { amountInWords, editDistance, findDate, findGstins } from './billNumbers';
import { median, type Layout, type Row, type RowWord } from './billRows';
import { cellsOf, letters, tableOf, withTax, type Cell, type Columns, type PageWords, type ParsedLine, type Table } from './billTable';
import type { Paise } from './money';

export type { Columns, PageWords, ParsedLine } from './billTable';

export interface ParsedBill {
  supplier: string | null;
  gstin: string | null;
  /** Everything that looks like a GST number, also if it was misread: good enough to recognise a known supplier. */
  gstinSeen: string[];
  invoiceNo: string | null;
  /** YYYY-MM-DD */
  date: string | null;
  total: Paise | null;
  tax: Paise | null;
  roundOff: Paise | null;
  /** Brought forward from a page that comes before this one. */
  carried: Paise | null;
  lines: ParsedLine[];
  /** Where the columns are, to find them faster on this supplier's next bill. */
  columns: Columns | null;
  /** Printed total minus the lines (with GST), or null when no total was found. Less than ₹1 is rounding. */
  gap: Paise | null;
  warnings: ('pages-differ' | 'page-missing' | 'no-lines')[];
}

interface Seg { text: string; x0: number; x1: number; y: number; h: number; words: RowWord[] }
/** Words of a row that belong together: a wide gap starts a new piece. */
function segments(l: Layout): Seg[] {
  return l.rows.flatMap((r) => {
    const out: RowWord[][] = [];
    for (const w of r.words) {
      const last = out.at(-1)?.at(-1);
      if (last && w.fx0 - last.fx1 < Math.max(l.size, r.h) * 1.6) out.at(-1)!.push(w); else out.push([w]);
    }
    return out.map((ws) => ({ text: ws.map((w) => w.text).join(' '), x0: ws[0]!.fx0, x1: ws.at(-1)!.fx1, y: r.y, h: median(ws.map((w) => w.y1 - w.y0)), words: ws }));
  });
}

/** What stands behind a label, next to it, or under it. */
function near(all: Seg[], at: Seg, label: RegExp, size: number): string[] {
  const tail = at.text.slice((label.exec(at.text)?.index ?? 0) + (label.exec(at.text)?.[0].length ?? 0));
  const beside = all.filter((s) => s !== at && Math.abs(s.y - at.y) < size * 0.8 && s.x0 > at.x0).sort((a, b) => a.x0 - b.x0);
  const below = all.filter((s) => s.y > at.y + size * 0.5 && s.y < at.y + size * 4.5 && s.x0 < at.x1 && s.x1 > at.x0 - size).sort((a, b) => a.y - b.y);
  return [tail, ...beside.slice(0, 2).map((s) => s.text), ...below.slice(0, 2).map((s) => s.text)].filter((t) => /\d/.test(t));
}

const BUYER = /buyer|bill(ed)? ?to|ship(ped)? ?to|party|customer|cust\b|m\/s|consignee/i;
const TITLE = /^(\W*(tax|gst|e-?|retail|credit|cash|bill of supply|invoice|original|duplicate|copy|recipient|transporter|for|memo|bill|page|no|of|\d+)\W*)+$/i;
const BUSINESS = /enterprise|agenc|trad|provision|pvt|p\.? ?ltd|\bltd|limited|distribut|marketing|\bsons\b|brothers|\bco\b|stores?\b|wholesale|estimate|sales|foods|products|company/i;
const NOT_A_NAME = /invoice|gstin|phone|tel\b|e-?mail|@|dated?\b|fssai|licen[cs]e|\d{6}/i;

function supplierOf(l: Layout, segs: Seg[], shop: RegExp | null): string | null {
  // without the financial year that Tally prints behind the name
  const clean = (t: string) => t.replace(/\s*\(?\b20\d\d\s?(-|to)\s?\d{2,4}.*$/i, '').replace(/^[^\p{L}]+|[^\p{L}\d).]+$/gu, '').trim();
  const signed = segs.filter((s) => s.y > l.h * 0.35).map((s) => /\bfor:?\s+(.{5,})$/i.exec(s.text)?.[1])
    .filter((t): t is string => !!t && !/transporter|recipient/i.test(t)).map(clean);
  const buyers = segs.filter((s) => BUYER.test(s.text) && s.y > l.size * 4);
  let best: string | null = null, top = -Infinity;
  for (const s of segs) {
    const t = clean(s.text);
    if (s.y > l.h * 0.35 || letters(t).length < 4 || TITLE.test(s.text) || shop?.test(t) || BUYER.test(s.text) || NOT_A_NAME.test(s.text)) continue;
    if (median(s.words.map((w) => w.conf)) < 45) continue;
    if (buyers.some((b) => s.y > b.y && s.y < b.y + l.size * 6 && Math.abs(s.x0 - b.x0) < l.w * 0.2)) continue;
    const again = signed.some((x) => editDistance(x.toLowerCase().slice(0, 14), t.toLowerCase().slice(0, 14), 4) <= 3);
    const score = Math.min(3, s.h / l.size) * 2 + (BUSINESS.test(t) ? 3 : 0) + (/\b(pvt|ltd|llp)\b/i.test(t) ? 4 : 0) + (again ? 4 : 0) - (s.y / l.h) * 6;
    if (score > top) { top = score; best = t; }
  }
  return best ?? signed[0] ?? null;
}

const NUMBER = /inv(oice)?\.?\s*(no|nc|num(ber)?)\b\W*|inv(oice)?\s*[#®]\W*|bill\s*no\b\W*/i;
const DATE = /\b(inv(oice)?\.?\s*)?dated?\b\W*/i;

function headerOf(l: Layout, shop: RegExp | null) {
  const segs = segments(l);
  const upper = segs.filter((s) => s.y < l.h * 0.5);

  let gstin: string | null = null;
  const gstinSeen: string[] = [];
  for (const r of l.rows) {
    if (/cust|party|buyer/i.test(r.text)) continue;
    const ws = r.words.map((w) => w.text.replace(/[^0-9A-Za-z]/g, ''));
    const joined = ws.flatMap((_, i) => [1, 2, 3].map((n) => ws.slice(i, i + n).join(''))).filter((t) => t.length >= 14 && t.length <= 17 && /^.?.?.?[0-9OIlSB]{2}/.test(t) && /[A-Za-z]{3}/.test(t) && /\d{3}/.test(t));
    gstinSeen.push(...joined.map((t) => t.toUpperCase()));
    gstin ??= joined.flatMap(findGstins).find((g) => g.ok)?.gstin ?? null;
  }

  let invoiceNo: string | null = null;
  for (const s of upper.filter((x) => NUMBER.test(x.text))) {
    for (const t of near(upper, s, NUMBER, l.size)) {
      const word = t.split(/\s+/).map((x) => x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).find((x) => /\d/.test(x) && x.length >= 2);
      if (word && !findDate(word)) { invoiceNo = word; break; }
    }
    if (invoiceNo) break;
  }

  let date: string | null = null;
  const dated = upper.filter((s) => DATE.test(s.text) && !/order date|due|ack|delivery|reference|printed/i.test(s.text))
    .sort((a, b) => Number(/inv/i.test(b.text)) - Number(/inv/i.test(a.text)) || a.y - b.y);
  for (const s of dated) date ??= near(upper, s, DATE, l.size).map(findDate).find(Boolean) ?? null;
  date ??= upper.filter((s) => !/order|due|ack|printed|from/i.test(s.text)).map((s) => findDate(s.text)).find(Boolean) ?? null;
  return { gstin, gstinSeen, invoiceNo, date, supplier: supplierOf(l, segs, shop) };
}

const value = (c: Cell) => (c.point ? c.v : Number(c.digits));

/** The total that most things agree on: its label, the amount in words, and the sum of the lines. */
function totalOf(tables: Table[], sum: Paise): { total: Paise | null; tail: number[] } {
  const votes = new Map<number, number>();
  const tail: number[] = [];
  const vote = (v: number, n: number) => { if (v > 0) votes.set(v, (votes.get(v) ?? 0) + n); };
  for (const { layout: { rows, size }, end } of tables) {
    const money = (r: Row) => cellsOf(r, size).filter((c) => !c.percent && c.digits.length >= 3 && c.v);
    for (let i = end; i < rows.length; i++) {
      const r = rows[i]!;
      tail.push(...money(r).map(value));
      const words = /hundred|thousand|lakh|only/i.test(r.text) && !/tax/i.test(r.text) ? amountInWords(r.text) : null;
      if (words && words >= 100) vote(words, 5);
      const label = /payab?p?le|grand total|net total|invoice val|bill amount|net amount/i.test(r.text) ? 4
        : /\btotal\b/i.test(r.text) && !/taxable|tax|value|page|class/i.test(r.text) ? 2 : 0;
      if (!label) continue;
      const near = [rows[i - 1], r, rows[i + 1]].filter((x): x is Row => !!x && Math.abs(x.y - r.y) < size * 1.3).flatMap(money).map(value);
      if (near.length) vote(Math.max(...near), label); // the total is the biggest number next to its label
    }
  }
  for (const v of new Set(tail)) if (sum > 0 && Math.abs(v - sum) < 100) vote(v, v % 100 === 0 ? 5 : 4);
  const best = [...votes].sort((a, b) => b[1] - a[1])[0];
  return { total: best && best[1] >= 2 ? best[0] : null, tail };
}

/** One doubtful line left, and the printed sum of all lines is known: what is missing from the sum is that line. */
function lastDoubt(lines: ParsedLine[], carried: Paise, total: Paise, tail: number[], taxInside: boolean): void {
  const l = lines.find((x) => x.status === 'check');
  if (!l?.rate || lines.length < 2 || lines.filter((x) => x.status === 'check').length > 1) return;
  const others = carried + lines.reduce((s, x) => s + (x === l ? 0 : x.total ?? 0), 0);
  const was = { qty: l.qty, amount: l.amount };
  let qty = 0, amount = 0;
  if (taxInside) {
    const left = [...new Set(tail)].filter((v) => v !== total && Math.abs(v - total) < 100).map((v) => v - others).filter((v) => v > 0);
    qty = left.length === 1 ? Math.round(left[0]! / l.rate) : 0;
    amount = left[0] ?? 0;
    if (Math.abs(amount - qty * l.rate) > 2 + qty * 0.6) return;
  } else {
    // GST comes at the end: only the rounded total is known, so the line must also look like what was read
    const one = l.rate * (1 + (l.gst ?? 0) / 100);
    qty = Math.round((total - others) / one);
    amount = qty * l.rate;
    if (one < 250 || Math.abs(total - others - qty * one) > 60 || editDistance(String(amount), String(l.amount ?? ''), 2) > 1) return;
  }
  if (qty < 1) return;
  if (was.amount !== amount) l.mended.push('amount');
  if (was.qty !== qty * 1000) l.mended.push('qty');
  Object.assign(l, { amount, qty: qty * 1000, status: 'ok' });
  l.total = withTax(l, taxInside);
}

/** One supplier can have several bill designs: told apart by which columns there are, and roughly where. */
export const layoutKey = (c: Columns): string => (['q', 'r', 'pk', 'd'] as const).map((k) => (c[k] === undefined ? '-' : `${k}${Math.round(c[k] * 10)}`)).join('');

export function parseBill(pages: PageWords[], opts: { shopName?: string; columns?: readonly Columns[] } = {}): ParsedBill {
  const own = (opts.shopName ?? '').split(/[^\p{L}\p{N}]+/u).find((w) => w.length >= 4);
  const shop = own ? new RegExp(own, 'iu') : null;
  const tables = pages.map((p, i) => tableOf(p, i, opts.columns));
  const heads = tables.map((t) => headerOf(t.layout, shop));
  const lines = tables.flatMap((t) => t.lines);
  const missing = tables[0]?.carried ?? null;
  let carried = missing?.length ? Math.max(...missing) : null;
  const sum = () => lines.reduce((s, l) => s + (l.total ?? 0), 0) + (carried ?? 0);
  // the line "Total from page 1" has several numbers: the right one makes the sum come out
  const ends = tables.flatMap((t) => t.layout.rows.slice(t.end).flatMap((r) => cellsOf(r, t.layout.size).map(value)));
  const own1 = sum() - (carried ?? 0);
  carried = missing?.find((c) => ends.some((e) => Math.abs(own1 + c - e) < 100)) ?? carried;
  const { total, tail } = totalOf(tables, sum());
  const inside = tables[0]?.taxInside ?? true;
  const fits = () => total !== null && Math.abs(total - sum()) < 100;
  if (total !== null && tables.every((t) => t.taxInside === inside)) {
    // Doubtful corrections are taken together, and only if the whole bill then adds up. One of them may be wrong.
    const before = lines.map((l) => ({ ...l, mended: [...l.mended] }));
    const offers = tables.flatMap((t) => [...t.offers]);
    for (const skip of [null, ...offers.map(([l]) => l)]) {
      for (const [l, o] of offers) if (l !== skip) { Object.assign(l, o, { mended: [...o.mended] }); l.total = withTax(l, inside); }
      lastDoubt(lines, carried ?? 0, total, tail, inside);
      if (fits()) break;
      lines.forEach((l, i) => Object.assign(l, before[i], { mended: [...before[i]!.mended] }));
    }
    // the GST is only printed below the lines, not on them
    if (inside && !fits() && lines.every((l) => !l.gst)) {
      const g = [5, 12, 18, 28, 40].find((p) => Math.abs(sum() * (1 + p / 100) - total) < 100);
      if (g) for (const l of lines) { l.gst = g; l.total = withTax(l, false); }
    }
  }
  // a corrected amount is only believed if the bill adds up with it
  if (!fits()) for (const l of lines) if (l.mended.includes('amount')) l.status = 'check';

  const tax = lines.reduce((s, l) => s + (l.total && l.gst ? l.total - l.total / (1 + l.gst / 100) : 0), 0);
  // printed as one number, or as two equal halves (CGST and SGST)
  const printedTax = tax > 0 ? [...tail, ...tail.map((t) => t * 2)].sort((a, b) => Math.abs(a - tax) - Math.abs(b - tax))[0] : undefined;
  const gap = total === null ? null : total - sum();
  const warnings: ParsedBill['warnings'] = [];
  if (new Set(heads.map((h) => h.invoiceNo).filter(Boolean)).size > 1) warnings.push('pages-differ');
  if (missing) warnings.push('page-missing');
  if (!lines.length) warnings.push('no-lines');
  const first = <K extends keyof (typeof heads)[number]>(k: K) => heads.map((h) => h[k]).find((v) => v !== null) ?? null;
  return {
    supplier: first('supplier'), gstin: first('gstin'), gstinSeen: [...new Set(heads.flatMap((h) => h.gstinSeen))], invoiceNo: first('invoiceNo'), date: first('date'),
    total, tax: printedTax !== undefined && Math.abs(printedTax - tax) <= 20 ? printedTax : null,
    roundOff: gap !== null && Math.abs(gap) < 100 ? gap : null, carried, lines, columns: tables.find((t) => t.columns)?.columns ?? null, gap, warnings,
  };
}
