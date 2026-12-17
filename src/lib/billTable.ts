/**
 * The item table of a supplier's bill, with plain rules and no AI. Columns are not found by their headings (those are
 * often unreadable) but by arithmetic: the right columns are the ones where quantity × rate = amount on most lines.
 * The same sum then proves a line right, puts back a lost decimal point, or works out a number under a pen tick.
 * What cannot be proved is marked "check" and never silently trusted.
 */
import type { BillWord } from '../db/types';
import { parseNum, type Num } from './billNumbers';
import { layoutOf, median, type Layout, type Row } from './billRows';
import type { Milli, Paise } from './money';
import { isUnit, normalizeUnit } from './packs';

export interface PageWords { words: BillWord[]; w: number; h: number }
/**
 * `halves`: the left and the right part of the line (each `half` wide), for showing it. Photos are never quite straight, so each
 * has its own height in the middle (y) and slope (down per pixel to the right). `h`: how high the letters are.
 */
export interface Box { x0: number; y0: number; x1: number; y1: number; h: number; half: number; halves: { x: number; y: number; slope: number }[] }

export function boxOf(ws: readonly Pick<BillWord, 'x0' | 'y0' | 'x1' | 'y1'>[]): Box {
  const x0 = Math.min(...ws.map((w) => w.x0)), x1 = Math.max(...ws.map((w) => w.x1)), half = (x1 - x0) * 0.53;
  const at = ws.map((w) => ({ x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2 }));
  const slopeOf = (ps: typeof at) => {
    const s = ps.flatMap((a, i) => ps.slice(i + 1).filter((b) => Math.abs(b.x - a.x) > (x1 - x0) * 0.1).map((b) => (b.y - a.y) / (b.x - a.x)));
    return s.length ? Math.max(-0.15, Math.min(0.15, median(s))) : null;
  };
  const whole = slopeOf(at) ?? 0;
  const halves = [x0 - half * 0.01, x1 - half * 0.99].map((x) => {
    const inside = at.filter((p) => p.x >= x && p.x <= x + half), mid = x + half / 2;
    const slope = (inside.length >= 4 ? slopeOf(inside) : null) ?? whole;
    return { x, y: median((inside.length ? inside : at).map((p) => p.y + (mid - p.x) * slope)), slope };
  });
  return { x0, y0: Math.min(...ws.map((w) => w.y0)), x1, y1: Math.max(...ws.map((w) => w.y1)), h: median(ws.map((w) => w.y1 - w.y0)), half, halves };
}
export type LineField = 'qty' | 'rate' | 'amount';

export interface ParsedLine {
  /** The name as printed. */
  text: string;
  hsn: string | null;
  qty: Milli | null;
  /** One of our unit words, or null if the bill does not say. */
  unit: string | null;
  mrp: Paise | null;
  /** The rate as printed (some suppliers print it per case). */
  rate: Paise | null;
  /** GST in percent. */
  gst: number | null;
  /** The amount as printed on the line. */
  amount: Paise | null;
  /** What the line costs with GST: the same as amount, unless this bill adds the GST at the end. */
  total: Paise | null;
  /** 'ok': the arithmetic of the line is right. */
  status: 'ok' | 'check';
  /** Fields that were corrected or worked out because the arithmetic asked for it. */
  mended: LineField[];
  page: number;
  /** Where the line is on the page picture. */
  box: Box;
}

const SLABS = [0, 5, 12, 18, 28, 40, 3];
export const letters = (s: string) => s.replace(/[^\p{L}]/gu, '');
const END = /^(grand|net|sub|total|round|rounded|less|[cs]?-?gst|discount|amount|class|rupees|taxable|roundoff|tax)$/i;
const JUNK_ROW = /freight|convenience|allocation|tier|shop any|% ?off|buy \d|get \d|additional/i;

export interface Cell extends Num { x0: number; x1: number; conf: number; percent: boolean }
interface Col { x0: number; x1: number; cells: (Cell | undefined)[]; label: string }

/** The numbers of a row, with "199 20" put together again as 199.20. */
export function cellsOf(row: Row, size: number): Cell[] {
  const out: Cell[] = [];
  const ws = row.words;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!, n = ws[i + 1];
    const base = { x0: w.fx0, x1: w.fx1, conf: w.conf, percent: /%/.test(w.text) || n?.text === '%' };
    const ct = /^\W*\d{1,3}\/(\d{1,4})\W*$/.exec(w.text); // "0/36": cartons/pieces
    if (ct) { out.push({ ...base, v: Number(ct[1]) * 100, point: false, digits: ct[1]!, mended: false }); continue; }
    const gap = n ? n.fx0 - w.fx1 : Infinity;
    const digits = /^\W*\d[\d,]*[.,]?$/.test(w.text);
    const cents = digits && gap < size * (i + 2 === ws.length && w.text.length >= 3 ? 1.8 : 1) && /^\.?\d{2}\W*$/.test(n!.text), rest = digits && gap < size * 0.9 && /^\d{1,3}\.\d{2}\W*$/.test(n!.text);
    if (n && (cents || rest)) {
      const joined = parseNum(cents ? `${w.text.replace(/[.,]$/, '')}.${n.text.replace('.', '')}` : w.text + n.text); // "199 20", "11 14.26"
      if (joined) { out.push({ ...base, ...joined, x1: n.fx1, conf: Math.min(w.conf, n.conf) }); i++; continue; }
    }
    const split = /^\W*(\d[\d,]*\.\d{2})(\W*[/\\(|[{]\W*\w{0,6}|\d{1,2})\W*$/.exec(w.text)?.[1]; // "18.00/Pcs", and "15.156" for 15.15
    const num = parseNum(split ?? w.text);
    if (num) { out.push({ ...base, ...num, x1: split ? w.fx0 + ((w.fx1 - w.fx0) * (w.text.indexOf(split) + split.length)) / w.text.length : w.fx1 }); continue; }
    const glued = /^\W*(\d{1,5}(?:\.\d{1,2})?)\W*([A-Za-z]{2,6})\W*$/.exec(w.text); // "60Pcs"
    const g = glued && isUnit(glued[2]!) ? parseNum(glued[1]!) : null;
    if (g) out.push({ ...base, ...g });
  }
  return out;
}

const LABELS: [string, RegExp][] = [
  ['other', /alt|base|gross|cess|\bsd\b|free|c\/s|central|state/], ['hsn', /hsn|sac/], ['mrp', /m\.?r\.?p/], ['gst', /gst|tax ?%/], ['disc', /disc|sch/],
  ['qty', /^\W*q.{0,2}[tr]y|quant|uantity/], ['pk', /cnv|\bpk\b|pack|conv/], ['amount', /amount|total|amt/], ['rate', /rate|price/], ['unit', /unit|uom|\bper\b/],
];
const labelOf = (t: string) => LABELS.find(([, re]) => re.test(t.toLowerCase()))?.[0] ?? '';

/** quantity × rate ÷ pieces per case × (1 − discount) × (1 + GST), in paise. q in hundredths. */
const product = (q: number, r: number, pk: number, d: number, g: number) => ((q * r) / 100 / pk) * (1 - d / 100) * (1 + g / 100);
/** Rates are printed rounded to a paisa, so the sum can be off by half a paisa for every piece. */
const slack = (q: number, pk: number) => 2.2 + ((q / 100) * 0.62) / pk;

/** Which column is what. −1: not on this bill. */
interface Model { q: number; r: number; a: number; pk: number; d: number; g: number; hits: number; agree: number; score: number }

/** A number without a decimal point in a column where the others have one has lost it. */
const valueIn = (col: Col | undefined, i: number): number | undefined => {
  const c = col?.cells[i];
  return c && !c.point && c.digits.length >= 3 && col!.cells.some((x) => x?.point) ? Number(c.digits) : c?.v;
};

/** `seen`: GST rates that are printed somewhere on the page. */
function findModel(cols: Col[], n: number, seen: Set<number>, expected: (m: Pick<Model, Role>) => number): Model | null {
  const at = (c: number, i: number) => (c < 0 ? undefined : valueIn(cols[c], i));
  const want = (c: number, label: string) => { const l = cols[c]!.label; return l === label ? 6 : l ? -6 : 0; };
  const rate = (q: number, r: number, a: number, pk: number, d: number): Model => {
    const bySlab = new Map<number, number>();
    const parts: number[] = [];
    let hits = 0, exact = 0, agree = 0; // agree: lines that fit, also those of one piece, which prove little
    for (let i = 0; i < n; i++) {
      const R = at(r, i), A = at(a, i), Q = at(q, i);
      const P = pk < 0 ? 1 : (at(pk, i) ?? 0) / 100, D = d < 0 ? 0 : (at(d, i) ?? 0) / 100;
      if (!R || !A || !P || D >= 60) continue;
      parts.push((A * P) / R);
      for (const g of SLABS) {
        if (Q && Math.abs(product(Q, R, P, D, g) - A) <= slack(Q, P)) { hits += 1; exact++; agree++; }
        else {
          // the quantity was not read, or wrongly: a whole number above 1 is good proof too, if it could hardly be chance
          const one = product(100, R, P, D, g);
          const k = A / one, whole = Math.round(k), tol = slack(whole * 100, P) / one;
          if (whole === 1 && Math.abs(k - 1) <= tol && tol < 0.06) { agree++; break; }
          if (whole < 2 || tol > 0.06 || Math.abs(k - whole) > tol) continue;
          hits += (Q ? 0.3 : 0.6) * (1 - tol * 10); agree++; // the looser it has to be, the less it proves
        }
        bySlab.set(g, (bySlab.get(g) ?? 0) + 1);
        break;
      }
    }
    // the same high "quantity" on every line, not seen in a quantity column: a tax column, always the same part of the amount
    const often = parts.length ? median(parts) : 0;
    if (parts.length >= 2 && often >= 15 && exact * 2 < parts.length && parts.filter((k) => Math.abs(k / often - 1) < 0.03).length * 2 > parts.length) hits = 0;
    const [g, same] = [...bySlab].sort((x, y) => y[1] - x[1])[0] ?? [0, 0];
    const broken = q < 0 ? 0 : cols[q]!.cells.filter((c) => c && c.v % 100).length / n; // pieces are whole numbers
    const rates = cols[r]!.cells.filter((c) => c), flat = rates.length >= 4 && rates.filter((c) => c!.v === rates[0]!.v).length > rates.length * 0.7; // every item at the same price?
    // 12 × 65.00 and 65.00 × 12 give the same sum: without headings, the one printed with paise is the rate
    const paise = (c: number) => { const all = cols[c]!.cells.filter((x) => x); return all.filter((x) => x!.point).length / Math.max(1, all.length); };
    const swapped = q >= 0 && !cols[q]!.label && !cols[r]!.label && paise(q) > 0.6 && paise(r) < 0.4 ? 10 : 0;
    const score = hits * 10 - swapped - (flat ? 15 : 0) + same * 2 - broken * 30 - (g && !seen.has(g) ? 8 : 0) + (q < 0 ? -4 : want(q, 'qty')) + want(r, 'rate') + want(a, 'amount') + (a / cols.length) * 14 - (pk >= 0 ? 3 : 0) + (d >= 0 ? want(d, 'disc') / 2 - 2 : 0) + (hits ? expected({ q, r, a, pk, d }) : 0);
    return { q, r, a, pk, d, g, hits, agree, score };
  };
  const all: Model[] = [];
  for (let a = 1; a < cols.length; a++) for (let r = 0; r < a; r++) for (let q = -1; q < a; q++) {
    if (q === r || [q, r, a].some((c) => c >= 0 && cols[c]!.label === 'gst' && cols[c]!.cells.every((x) => !x || SLABS.includes(x.v / 100) || SLABS.includes(x.v / 50)))) continue;
    for (let pk = -1; pk < a; pk++) {
      if (pk >= 0 && (pk === q || pk === r || cols[pk]!.label === 'gst' || cols[pk]!.cells.some((c) => c?.point && c.v % 100))) continue;
      const m = rate(q, r, a, pk, -1);
      if (m.hits > 0) all.push(m);
    }
  }
  all.sort((x, y) => y.score - x.score);
  let best = all[0] ?? null;
  for (const m of all.slice(0, 25)) {
    for (let d = 0; d < m.a; d++) {
      if ([m.q, m.r, m.pk].includes(d) || !cols[d]!.cells.some((c) => c?.v)) continue;
      const x = rate(m.q, m.r, m.a, m.pk, d);
      if (x.score > best!.score) best = x;
    }
  }
  if (!best || best.g) return best;
  // the value before GST fits too, but if the line also has its total with GST, that is the one we want
  const m = best;
  let taxed: Model | null = null;
  for (let a = m.a + 1; a < cols.length; a++) for (let d = -1; d < a; d++) {
    if (d >= 0 && [m.q, m.r, m.pk, m.a].includes(d)) continue;
    const x = rate(m.q, m.r, a, m.pk, d);
    if (x.g && (seen.has(x.g) || x.hits >= 2) && x.hits >= m.hits * 0.5 && x.score > (taxed?.score ?? -Infinity)) taxed = x;
  }
  return taxed ?? m;
}

const LOOKS_LIKE: Record<string, string> = { '0': '86', '1': '74', '2': '7', '3': '85', '4': '19', '5': '638', '6': '580', '7': '12', '8': '36059', '9': '48' };
/** What a number may really have been, with how far-fetched that is. */
function maybe(c: Cell | undefined, kind: 'money' | 'count'): [value: number, cost: number][] {
  if (!c) return [];
  const lost = kind === 'money' && !c.point && c.digits.length >= 3;
  const out: [number, number][] = [[c.v, lost ? 0.4 : 0]];
  if (lost) out.push([Number(c.digits), 0.2]);
  if (kind === 'count' && !c.point && /^\d{1,}00$/.test(c.digits)) out.push([Number(c.digits), 0.3]); // "1200" for 12.00
  const whole = !c.point && !lost;
  const digits = whole ? `${c.digits}00` : c.digits;
  if (digits.length > 3 && digits[0] === '1') out.push([Number(digits.slice(1)), 1]); // a table line read as 1
  for (let i = 0; i < digits.length - (whole ? 2 : 0); i++) {
    for (const alt of LOOKS_LIKE[digits[i]!] ?? '') out.push([Number(digits.slice(0, i) + alt + digits.slice(i + 1)), c.conf < 60 ? 1.5 : 2]);
  }
  return out;
}

interface Given {
  Q?: Cell; R?: Cell; A?: Cell;
  /** The amount worked out from another column. */
  twin: [number, number][];
  pk: number; d: number; g: number; slabs: number[]; read: number | null; seen: Set<number>;
  /** The columns are proved by enough lines to correct single numbers with them. */
  solid: boolean;
}
/** What a doubtful line would be, if the total of the bill agrees. */
export type Offer = Pick<ParsedLine, 'qty' | 'rate' | 'amount' | 'gst' | 'status' | 'mended'>;

/** Finds the reading of a line that needs the least correcting and makes the arithmetic right. */
function settle(line: ParsedLine, s: Given): Offer | null {
  const as = [...maybe(s.A, 'money'), ...s.twin];
  const qs = maybe(s.Q, 'count'), rs = maybe(s.R, 'money');
  let best = { q: 0, r: 0, a: 0, g: 0, cost: Infinity }, next = Infinity; // next: the best one that says something else
  const take = (q: number, r: number, a: number, g: number, cost: number) => {
    const other = q !== best.q || a !== best.a;
    if (cost < best.cost) { if (other) next = best.cost; best = { q, r, a, g, cost }; } else if (other && cost < next) next = cost;
  };
  if (s.pk) {
    for (const g of s.slabs) {
      const gc = g === s.read ? 0 : g === s.g ? 0.1 : s.seen.has(g) ? 1 : 3.1; // a rate that is nowhere on the bill is not proof
      for (const [r, rc] of rs) for (const [a, ac] of as) {
        if (!r || !a) continue;
        const cost = gc + rc + ac;
        if (cost > 4 || cost > best.cost + 1) continue;
        for (const [q, qc] of qs) if (q && Math.abs(product(q, r, s.pk, s.d, g) - a) <= slack(q, s.pk)) take(q, r, a, g, cost + qc + (q % 100 && q !== s.Q?.v ? 2 : 0));
        // without a believable quantity: is it a whole number?
        const one = product(100, r, s.pk, s.d, g), k = a / one, whole = Math.round(k), tol = slack(whole * 100, s.pk) / one;
        if (rc + ac >= 1.5) continue; // one sum can only settle one unknown number
        // a quantity that was read is only overruled when a second column confirms the amount
        const sure = s.twin.some(([t, c]) => c <= 1 && Math.abs(t - a) < 3);
        if (whole >= 1 && whole < 5000 && Math.abs(k - whole) <= Math.min(tol, 0.12) && tol < 0.45) take(whole * 100, r, a, g, cost + (!s.Q ? 0.9 : sure ? 1.8 : 3.1) + Math.min(tol, 0.12) * 4);
      }
    }
  }
  const proved = best.cost <= (s.solid ? 3 : 0.5) && (best.cost < 1 || next - best.cost >= 0.6);
  if (!proved) {
    // not provable, or two corrections are equally likely: leave it as read, but with the decimal point the column has
    if (s.R && !s.R.point && s.R.digits.length >= 3) line.rate = Number(s.R.digits);
    if (s.A && !s.A.point && s.A.digits.length >= 3) line.amount = Number(s.A.digits);
  }
  // only a lost decimal point is not worth mentioning
  const changed = (c: Cell | undefined, v: number) => !c || (c.v !== v && (c.point || Number(c.digits) !== v));
  const mended: LineField[] = [];
  if (changed(s.Q, best.q)) mended.push('qty');
  if (changed(s.R, best.r)) mended.push('rate');
  if (changed(s.A, best.a)) mended.push('amount');
  const offer: Offer = { qty: best.q * 10, rate: best.r, amount: best.a, gst: s.slabs.length > 1 ? best.g : line.gst, status: 'ok', mended };
  if (!proved) return s.solid && best.cost < 4 ? offer : null;
  Object.assign(line, offer);
  return null;
}

type Role = 'q' | 'r' | 'a' | 'pk' | 'd';
/** Where the columns are on a supplier's bill: 0 is where the names start, 1 is the right edge. Cropping does not change it. */
export type Columns = Partial<Record<Role, number>>;

export interface Table {
  /** Null when the columns could not be proved. */
  columns: Columns | null;
  lines: ParsedLine[];
  offers: Map<ParsedLine, Offer>;
  /** "Total from page 01" */
  carried: Paise[] | null;
  /** First row below the items. */
  end: number;
  layout: Layout;
  /** Amounts on the lines have the GST in them. */
  taxInside: boolean;
}

const firstWord = (r: Row) => r.words.map((w) => w.text.replace(/[^\p{L}-]/gu, '')).find((t) => letters(t).length >= 3) ?? '';

/** `known`: where the columns were on this supplier's earlier bills. It only breaks ties: the arithmetic still has to prove each line. */
export function tableOf(page: PageWords, pageNo: number, known: readonly Columns[] = []): Table {
  const layout = layoutOf(page.words, page.w, page.h);
  const { rows, size } = layout;
  const cells = rows.map((r) => cellsOf(r, size));
  const prices = (cs: Cell[]) => cs.filter((c) => c.point && c.v && !c.percent).length;
  const strong = (i: number) => prices(cells[i]!) >= 2 && letters(rows[i]!.text).length >= 3 && !END.test(firstWord(rows[i]!)) && !/from page|brought/i.test(rows[i]!.text);
  let first = rows.findIndex((_, i) => strong(i));
  // the first items may have lost a decimal point: one price is enough just above a sure line
  const weak = (i: number) => prices(cells[i]!) >= 1 && cells[i]!.filter((c) => c.v && !c.percent && (c.point || /^\d{3,5}$/.test(c.digits))).length >= 2 && letters(rows[i]!.text).length >= 3 && !/from page|brought/i.test(rows[i]!.text);
  for (let i = first - 1; i >= 0 && rows[first]!.y - rows[i]!.y < size * 5; i--) if (weak(i)) first = i;
  if (first < 0) return { lines: [], columns: null, offers: new Map(), carried: null, end: 0, layout, taxInside: true };
  let end = rows.findIndex((r, i) => i > first && (END.test(firstWord(r)) || /round(ed)? ?o/i.test(r.text)));
  if (end < 0) end = rows.length;
  const brought = rows.slice(0, end).findIndex((r) => /from page|brought f/i.test(r.text));
  const carried = brought < 0 ? null : cells[brought]!.filter((c) => c.point && c.v).map((c) => c.v);

  // where the names end: at the HSN codes, or at the heading of the quantity
  const last = end;
  const inTable = rows.map((_, i) => i).filter((i) => i >= first && i < end);
  const strongs = inTable.filter(strong);
  const codesOf = (i: number) => rows[i]!.words.filter((w) => /^\W*\d{6}(\d{2})?\W*$/.test(w.text) || /^\W*[\dOlI€:]{8,9}\W*$/.test(w.text));
  const codeLeft = strongs.flatMap((i) => codesOf(i).filter((w) => rows[i]!.words.some((x) => x.fx1 < w.fx0 && letters(x.text).length >= 3)).map((w) => w.fx0));
  const top = rows[first]!.y;
  const heads = rows.filter((r) => r.y < top && r.y > top - size * 12).flatMap((r) => r.words);
  const heading = heads.filter((w) => ['qty', 'hsn', 'mrp', 'rate'].includes(labelOf(w.text)) && w.fx0 > layout.w * 0.25);
  // the last real word, and what stands close behind it: "PARLE G 800G"
  const nameEnd = (i: number) => {
    const ws = rows[i]!.words;
    let k = ws.findLastIndex((w) => letters(w.text).length >= 3 && !isUnit(w.text));
    while (k >= 0 && ws[k + 1] && ws[k + 1]!.fx0 - ws[k]!.fx1 < size * 0.8) k++;
    return ws[k]?.fx1 ?? 0;
  };
  const byCodes = codeLeft.length * 2 >= strongs.length;
  let border = byCodes ? median(codeLeft) - size * 0.5
    : heading.length ? Math.min(...heading.map((w) => w.fx0)) - size * 0.8
      : median(strongs.map(nameEnd)) + size * 0.5;

  // if the heading of the quantity was not read, the border is too far right: numbers that stand apart from the names
  // and above each other are a column
  for (let round = 0; !byCodes && round < 2; round++) {
    const apart = strongs.flatMap((i) => {
      const left = rows[i]!.words.filter((w) => (w.fx0 + w.fx1) / 2 < border);
      const k = left.length - (isUnit(left.at(-1)?.text ?? '') ? 2 : 1), w = left[k], before = left[k - 1];
      return w && before && (parseNum(w.text)?.v ?? 1e9) < 1e7 && w.fx0 - before.fx1 > size * 1.2 ? [w.fx0] : [];
    });
    const x = apart.length ? median(apart) : 0, column = apart.filter((a) => Math.abs(a - x) < size * 3);
    if (column.length * 2 < strongs.length || column.length < 2) break;
    border = Math.min(...column) - size * 0.4;
  }

  const nameWords = (i: number) => rows[i]!.words.filter((w) => (w.fx0 + w.fx1) / 2 < border);
  const named = (i: number) => letters(nameWords(i).map((w) => w.text).join('')).length >= 3 && !JUNK_ROW.test(nameWords(i).map((w) => w.text).join(' '));
  const numbers = (i: number) => cells[i]!.filter((c) => (c.x0 + c.x1) / 2 > border);
  const anchors = inTable.filter((i) => named(i) && (prices(numbers(i)) >= 2 || numbers(i).filter((c) => c.v && !c.percent).length >= 3));
  if (!anchors.length) return { lines: [], columns: null, offers: new Map(), carried, end, layout, taxInside: true };
  end = Math.min(end, anchors.at(-1)! + 1); // the sum of the lines can stand above "Round off"
  // some bills print part of an item on the rows below
  const blocks = anchors.map((i, k) => ({ i, rest: inTable.filter((j) => j > i && j < (anchors[k + 1] ?? last) && rows[j]!.y - rows[i]!.y < size * 4.2) }));

  // columns: numbers that stand above each other
  const cols: Col[] = [];
  blocks.forEach((b, n) => {
    const mine = [...numbers(b.i)];
    for (const j of b.rest) for (const c of numbers(j)) if (c.v && !c.percent && !mine.some((m) => m.x0 < c.x1 && c.x0 < m.x1)) mine.push(c);
    for (const c of mine) {
      let col: Col | undefined, most = 0.4;
      for (const k of cols) {
        const share = (Math.min(k.x1, c.x1) - Math.max(k.x0, c.x0)) / Math.min(k.x1 - k.x0, c.x1 - c.x0);
        if (share > most) { col = k; most = share; }
      }
      if (!col) { col = { x0: c.x0, x1: c.x1, cells: [], label: '' }; cols.push(col); }
      if (!col.cells[n] || col.cells[n]!.conf < c.conf) col.cells[n] = c;
      const all = col.cells.filter((x): x is Cell => !!x);
      col.x0 = median(all.map((x) => x.x0));
      col.x1 = median(all.map((x) => x.x1));
    }
  });
  cols.sort((a, b) => a.x0 - b.x0);
  for (const c of cols) {
    const over = heads.filter((w) => Math.min(w.fx1, c.x1) - Math.max(w.fx0, c.x0) > Math.min(w.fx1 - w.fx0, c.x1 - c.x0) * 0.35);
    c.label = labelOf(over.map((w) => w.text).join(' '));
    const all = c.cells.filter((x): x is Cell => !!x);
    if (all.filter((x) => !x.point && /^\d{6,8}$/.test(x.digits)).length * 2 > all.length) c.label = 'hsn';
    else if (all.filter((x) => x.percent).length * 2 > all.length && c.label !== 'disc') c.label = 'gst';
    else if (!c.label && c.x0 > layout.w * 0.5 && all.length >= 3 && all.filter((x) => x.point && [250, 500, 900, 1800].includes(x.v)).length >= all.length * 0.8) c.label = 'gst'; // without a heading or a % sign
  }
  const usable = cols.filter((c) => c.label !== 'hsn');
  // GST rates printed on the page, whole or as two halves
  const seen = new Set<number>([0]);
  for (const c of [...cells.flat().filter((x) => x.percent), ...usable.filter((x) => x.label === 'gst').flatMap((x) => x.cells)]) {
    if (c) for (const g of [c.v / 100, c.v / 50]) if (SLABS.includes(g)) seen.add(g);
  }
  const nameLeft = median(anchors.map((i) => (nameWords(i).find((w) => letters(w.text).length >= 3) ?? nameWords(i)[0]!).fx0));
  const edge = Math.max(...usable.map((c) => c.x1));
  const placeOf = (c: number) => (c < 0 ? undefined : ((usable[c]!.x0 + usable[c]!.x1) / 2 - nameLeft) / (edge - nameLeft));
  const ROLES = ['q', 'r', 'a', 'pk', 'd'] as const;
  const expected = (m: Pick<Model, Role>) => !known.length ? 0 : Math.max(...known.map((k) => ROLES.reduce((s, role) => {
    const was = k[role], is = placeOf(m[role]);
    if (was === undefined && is === undefined) return s;
    return s + (was === undefined || is === undefined ? -3 : Math.abs(was - is) < 0.03 ? 5 : -5);
  }, 0)));
  const model = findModel(usable, blocks.length, seen, expected) ?? { q: -1, r: -1, a: -1, pk: -1, d: -1, g: 0, hits: 0, agree: 0, score: 0 };
  const solid = model.hits >= Math.max(1, blocks.length * 0.35) || (model.hits >= 1.5 && model.agree >= blocks.length * 0.6);
  const cell = (k: number, n: number) => (k < 0 ? undefined : usable[k]?.cells[n]);
  const discount = (n: number) => (cell(model.d, n)?.v ?? 0) / 100;
  // another column that says the same as the amount, e.g. the value before GST: a second chance for both
  const fromTwin = (t: number, n: number) => t * (1 - discount(n) / 100) * (1 + model.g / 100);
  let twin = -1, twinHits = blocks.length / 3;
  usable.forEach((c, t) => {
    if ([model.q, model.r, model.a, model.pk, model.d].includes(t)) return;
    const hits = blocks.filter((_, n) => {
      const T = valueIn(c, n), A = valueIn(usable[model.a], n);
      return T && A && T > 100 && Math.abs(fromTwin(T, n) - A) < 3;
    }).length;
    if (hits > twinHits) { twin = t; twinHits = hits; }
  });

  const gstCols = usable.filter((c) => c.label === 'gst');
  const gstAt = (n: number): number | null => {
    const v = gstCols.map((c) => c.cells[n]).filter((c): c is Cell => !!c).map((c) => c.v / 100);
    const sum = v.length >= 2 && v.every((x) => x === v[0]) ? v[0]! * 2 : v[0]; // CGST and SGST
    return sum !== undefined && SLABS.includes(sum) ? sum : null;
  };
  const readGst = blocks.map((_, n) => gstAt(n)).filter((g): g is number => g !== null);
  const usual = readGst.length ? median(readGst) : null;
  const taxInside = model.hits === 0 || model.g > 0 || !usual;

  // without a readable heading: the column whose prices are all a bit above what a piece costs
  const mrpLike = (c: Col, k: number) => {
    if (c.label || [model.q, model.r, model.a, model.pk, model.d, twin].includes(k) || k > model.a) return false;
    const r = blocks.map((_, n) => { const q = valueIn(usable[model.q], n), a = valueIn(usable[model.a], n), v = valueIn(c, n); return q && a && v ? v / ((a / q) * 100) : 0; }).filter(Boolean);
    return r.length * 2 > blocks.length && r.filter((x) => x >= 0.97 && x < 2.5).length >= r.length * 0.8;
  };
  const labelled = usable.findIndex((c) => c.label === 'mrp');
  const mrp = labelled >= 0 || !solid ? labelled : usable.findIndex(mrpLike);

  const offers = new Map<ParsedLine, Offer>();
  const lines = blocks.map((b, n): ParsedLine => {
    const Q = cell(model.q, n), R = cell(model.r, n), A = cell(model.a, n), read = gstAt(n);
    const ws = rows[b.i]!.words;
    const line: ParsedLine = {
      text: '', hsn: null, qty: Q ? Q.v * 10 : null, unit: null, mrp: cell(mrp, n)?.v ?? null, rate: R?.v ?? null,
      gst: taxInside ? model.g : read ?? usual, amount: A?.v ?? null, total: null, status: 'check', mended: [], page: pageNo,
      box: boxOf(ws),
    };
    const offer = settle(line, {
      Q, R, A, pk: model.pk < 0 ? 1 : (cell(model.pk, n)?.v ?? 0) / 100, d: discount(n), g: model.g, slabs: taxInside ? SLABS : [0], read, seen, solid,
      twin: maybe(cell(twin, n), 'money').map(([t, c]) => [Math.round(fromTwin(t, n)), c + 1]),
    });
    if (offer) offers.set(line, offer);
    if (line.gst === 0 && usual === null) line.gst = null; // a bill without GST
    line.total = withTax(line, taxInside);
    describe(line, b.i, b.rest);
    return line;
  });

  // "Cs" is a case, but next to lines in pieces it is a badly read "Pcs"
  if (lines.filter((l) => l.unit === 'pcs').length * 2 > lines.length) {
    blocks.forEach((b, n) => { if (lines[n]!.unit === 'case' && !/\b(case|carton|ctn)/i.test(rows[b.i]!.words.filter((w) => w.fx0 > border - size).map((w) => w.text).join(' '))) lines[n]!.unit = 'pcs'; });
  }

  function describe(line: ParsedLine, i: number, rest: number[]) {
    const left = nameLeft - size * 0.6;
    const starts = (j: number) => nameWords(j).some((w) => Math.abs(w.fx0 - nameLeft) < size * 2.2 && w.conf > 40);
    const below = rest.find((j) => rows[j]!.y - rows[i]!.y < size * 2.6 && starts(j) && !JUNK_ROW.test(rows[j]!.text) && prices(numbers(j)) < 2);
    const more = below === undefined ? [] : nameWords(below).filter((w) => w.fx0 > left && !/^\W*\d{6,8}\W*$/.test(w.text));
    line.text = [...nameWords(i).filter((w) => (w.fx0 + w.fx1) / 2 > left), ...more]
      .map((w) => w.text.replace(/^[|_—~"'“”‘’*]+|[|_—~"“”‘’]+$/g, '')).filter(Boolean).join(' ')
      .replace(/^(\d{1,3}[./)]\s*|\W+)(?=[A-Za-z]{2})/, '').trim();
    line.hsn = [i, ...rest].flatMap(codesOf).map((w) => w.text.replace(/\D/g, '')).find((t) => /^(\d{6}|\d{8})$/.test(t)) ?? null;
    const unit = [i, ...rest].flatMap((j) => rows[j]!.words.filter((w) => w.fx0 > border - size)).map((w) => /^[\W\d]*(\p{L}{2,7})\W*$/u.exec(w.text)?.[1])
      .find((u) => u && (isUnit(u) || /^[PO0U][cegu][s$]$|^ONT$/i.test(u)));
    line.unit = !unit ? null : isUnit(unit) ? normalizeUnit(unit) : 'pcs'; // "Pes", "ONT"
    const inName = /(\d{1,4})\s?\/-/.exec(line.text); // "Colgate Paste 100g 73/-"
    if (line.mrp === null && inName) line.mrp = Number(inName[1]) * 100;
  }
  const columns: Columns | null = solid ? {} : null;
  if (columns) for (const role of ROLES) { const x = placeOf(model[role]); if (x !== undefined) columns[role] = Math.round(x * 1000) / 1000; }
  return { lines, columns, offers, carried, end, layout, taxInside };
}

export const withTax = (l: ParsedLine, taxInside: boolean): Paise | null =>
  l.amount === null || taxInside ? l.amount : Math.round(l.amount * (1 + (l.gst ?? 0) / 100));
