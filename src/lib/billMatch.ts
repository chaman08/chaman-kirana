/**
 * Which of the shop's items is this line of a supplier's bill? Plain rules, no AI.
 *
 * Names on bills are short and badly spelled ("GD CASHW MRP 10/-"), so sounds, initials and beginnings count, and rare
 * words count more than common ones. Size and price are not part of the name: they decide. 800 g is never 56 g, and
 * "Vim Bar 5/-" is not "Vim Bar 10/-". Only a clear winner is 'matched'; everything else is offered, not assumed.
 */
import { editDistance, gstinOk } from './billNumbers';
import type { Paise } from './money';
import { billTextKey } from './packs';
import { phoneticKey, skeletonKey, synonymKeys, transliterate } from './search';

export interface Size { of: 'g' | 'ml'; n: number }
export interface NameParts {
  words: string[];
  size: Size | null;
  /** The price printed in the name: "10/-", "Rs 5", "MRP 10", "10.00". */
  price: Paise | null;
}

const NOISE = new Set(['mrp', 'rs', 'inr', 'pkt', 'pkts', 'pk', 'pkof', 'packet', 'pack', 'packs', 'pcs', 'pc', 'pieces', 'extra', 'new', 'of', 'x', 'u', 'n', 'm', 'unit', 'units', 'the', 'and',
  'with', 'ad', 'case', 'ctn', 'pouch', 'loose', 'roll', 'rolls', 'nos', 'mrps']);
/** What kind of thing it is. Often left out on one side ("Vim Bar Soap" is Vim Bar), so it counts little there. */
const KIND = new Set(['soap', 'bar', 'shampoo', 'paste', 'toothpaste', 'biscuit', 'biscuits', 'cookies', 'noodles', 'chocolate', 'coffee', 'oil', 'hair', 'toast', 'flakes', 'sachet', 'jar', 'bottle', 'cream', 'tea', 'powder']
  .map((w) => phoneticKey(w)));
const GRAMS: Record<string, [Size['of'], number]> = {
  kg: ['g', 1000], kgs: ['g', 1000], kilo: ['g', 1000], g: ['g', 1], gm: ['g', 1], gms: ['g', 1], gr: ['g', 1], gram: ['g', 1], grams: ['g', 1],
  l: ['ml', 1000], lt: ['ml', 1000], ltr: ['ml', 1000], litre: ['ml', 1000], liter: ['ml', 1000], ml: ['ml', 1],
};
const SIZE = /(\d+(?:\.\d+)?)\s*(kgs?|kilo|grams?|gms?|gr|g|ml|ltr|litre|liter|lt|l)(?![a-z])/g;

/** Takes a name apart: "PARLE HAPPY HAPPY 60 g + 20 g" → words and 80 g; "Colgate Paste 100g 73/-" → words, 100 g, ₹73. */
export function nameParts(text: string): NameParts {
  let s = transliterate(text).normalize('NFKC').toLowerCase().replace(/[™®©]/g, ' ').replace(/(\d),(?=\d{3})/g, '$1');
  let price: number | null = null;
  const take = (re: RegExp) => { s = s.replace(re, (_, n: string) => { price ??= Math.round(Number(n) * 100); return ' '; }); };
  take(/(\d+(?:\.\d{1,2})?)\s*\/\s*-/);
  take(/mrps?\s*\/\s*-\s*(\d+(?:\.\d{1,2})?)(?![\d.]*\s*(?:kg|g|ml|l)\b)/);
  take(/(?:₹|\b(?:mrps?|rs))\s*\.?\s*(\d+(?:\.\d{1,2})?)\/?(?![\d.]*\s*(?:kg|g|gm|ml|l)\b)/);
  let size: Size | null = null;
  // only what stands in front of a "*" or "x" is the size of one: "(1kg*30)"; "60 g + 20 g" is one pack of 80 g
  s = s.replace(SIZE, (_, n: string, u: string) => {
    const [of, k] = GRAMS[u]!;
    const v = Number(n) * k;
    if (!size) size = { of, n: v };
    else if (size.of === of && /\d\s*[a-z]+\s*\+\s*\d/.test(text.toLowerCase())) size = { of, n: size.n + v };
    return ' ';
  });
  take(/(?<![\d.])(\d{1,4}\.\d{2})(?!\d)/); // "ALU BHUJIA 10.00"
  const words = s.split(/[^\p{L}\p{N}]+/u).map((w) => (/^\d+-?\d*$/.test(w) ? w : w.replace(/^\d+(?=\p{L}{3})|\d+$/gu, '')))
    .filter((w) => w && !NOISE.has(w) && !/^\d*(pcs?|pkts?|pk|u|x\d+[a-z]?|units?)$/.test(w) && !/^x?\d+[a-z]?$/.test(w) && w.length > 1);
  const fifty = /\b50\s*-\s*50\b/.test(text) ? ['fifty', 'fifty'] : /\b20\s*-\s*20\b/.test(text) ? ['twenty', 'twenty'] : []; // names made of numbers
  return { words: [...fifty, ...words], size, price };
}

export interface MatchProduct {
  id: string;
  name_en: string;
  name_hi: string;
  mrp: Paise;
  is_loose: boolean;
  brand?: string;
  hsn?: string;
}
interface Word { key: string; skeleton: string; same: string[]; weight: number; kind: boolean }
/** Words of a name, and what they look like written together ("goodday") or as initials ("gd"). */
interface Name { words: Word[]; pairs: string[]; initials: string[] }
interface Entry { p: MatchProduct; parts: NameParts; name: Name }
type Scored = { c: Candidate; sure: boolean };
export interface Catalog { entries: Entry[]; weight: (key: string) => number; done: Map<string, Scored[]> }

const keyOf = (w: string) => phoneticKey(w);

export function buildCatalog(products: readonly MatchProduct[]): Catalog {
  const raw = products.map((p) => {
    const en = nameParts(`${p.name_en || p.name_hi} ${p.brand ?? ''}`);
    return { p, parts: en, keys: [...new Set(en.words.map(keyOf).filter(Boolean))] };
  });
  const df = new Map<string, number>();
  for (const r of raw) for (const k of r.keys) df.set(k, (df.get(k) ?? 0) + 1);
  const weight = (k: string) => 1 + Math.log((raw.length + 1) / ((df.get(k) ?? 0) + 1)) / Math.log(raw.length + 2) * 1.5;
  return { weight, done: new Map(), entries: raw.map((r) => ({ p: r.p, parts: r.parts, name: nameOf(toWords(r.parts.words, weight)) })) };
}
const toWords = (ws: string[], weight: (k: string) => number): Word[] =>
  [...new Map(ws.map((w) => [keyOf(w), w] as const).filter(([k]) => k)).entries()]
    .map(([key, w]) => ({ key, skeleton: skeletonKey(w), same: synonymKeys(key), weight: weight(key) * (KIND.has(key) ? 0.35 : 1), kind: KIND.has(key) }));

const nameOf = (words: Word[]): Name => ({
  words,
  pairs: words.slice(1).map((w, i) => words[i]!.key + w.key),
  initials: words.map((_, i) => words.slice(i, i + 3).map((w) => w.key[0]).join('')),
});
const oneOff = (a: string, b: string) => a === b || (Math.abs(a.length - b.length) <= 1 && editDistance(a, b, 1) <= 1);

/** 0–1: how surely two words are the same one. */
function wordLike(a: Word, b: Word): number {
  if (a.key === b.key) return 1;
  const [s, l] = a.key.length < b.key.length ? [a.key, b.key] : [b.key, a.key];
  if (a.same.includes(b.key)) return 0.9;
  if (s.length >= 3 && l.startsWith(s)) return 0.88; // "CHOCO" for chocolate
  if (a.skeleton.length >= 3 && a.skeleton === b.skeleton) return 0.88; // "CASHW"
  if (s.length >= 4 && l.endsWith(s) && l.length - s.length <= 2) return 0.85; // the first letters were not read
  if (s.length < 4) return 0;
  const d = editDistance(a.key, b.key, 2);
  return d === 1 ? 0.85 : d === 2 && s.length >= 7 ? 0.75 : 0;
}

/** How much of the words of one side is found on the other. Words written together and initials count too. */
function covered(from: Name, to: Name, like: (a: Word, b: Word) => number): number[] {
  const best = from.words.map((f) => { let m = 0; for (const t of to.words) m = Math.max(m, like(f, t)); return m; });
  const raise = (i: number, v: number) => { if (best[i]! < v) best[i] = v; };
  from.words.forEach((f, i) => {
    if (f.key.length >= 5 && best[i]! < 0.95 && to.pairs.some((p) => oneOff(f.key, p))) raise(i, 0.95); // "GOODDAY"
    const n = f.key.length;
    if ((n === 2 || n === 3) && to.initials.some((x) => x.length >= n && x.startsWith(f.key))) raise(i, 0.8); // "GD" for Good Day, "CDM" for Cadbury Dairy Milk
  });
  // the other way round: this word is half of one long word, or one of the initials
  for (const t of to.words) {
    const n = t.key.length;
    if (n >= 5) from.pairs.forEach((p, i) => { if (oneOff(t.key, p)) { raise(i, 0.95); raise(i + 1, 0.95); } });
    if (n === 2 || n === 3) from.initials.forEach((x, i) => { if (x.length >= n && x.startsWith(t.key)) for (let j = 0; j < n; j++) raise(i + j, 0.8); });
  }
  return best;
}
const share = (ws: Word[], cov: number[]) => {
  const all = ws.reduce((s, w) => s + w.weight, 0);
  return all ? ws.reduce((s, w, i) => s + w.weight * cov[i]!, 0) / all : 0;
};

/** 'same' within 1%, 'near' within 12% (packs get smaller over the years), otherwise another item. */
export function compareSize(a: Size | null, b: Size | null): 'same' | 'near' | 'other' | 'unknown' {
  if (!a || !b) return 'unknown';
  if (a.of !== b.of) return 'near'; // g and ml are mixed up on bills
  const r = Math.max(a.n, b.n) / Math.min(a.n, b.n);
  return r <= 1.01 ? 'same' : r <= 1.12 ? 'near' : 'other';
}

export interface LineToMatch { text: string; mrp: Paise | null; hsn: string | null }
export interface Candidate { id: string; score: number; price: 'same' | 'other' | 'unknown'; size: 'same' | 'near' | 'unknown' }
export interface MatchResult {
  status: 'matched' | 'suggested' | 'new';
  /** memory: the owner has confirmed this name before. */
  by: 'memory' | 'name' | null;
  productId: string | null;
  /** The best three, best first. */
  options: Candidate[];
}

function candidates(line: LineToMatch, cat: Catalog): Scored[] {
  const parts = nameParts(line.text);
  const mine = toWords(parts.words, cat.weight);
  if (!mine.length) return [];
  const name = nameOf(mine);
  // the same words come back in many items: compare each pair once
  const seen = new Map<string, Map<string, number>>(mine.map((w) => [w.key, new Map()]));
  const like = (a: Word, b: Word) => {
    const m = seen.get(a.key)!;
    let v = m.get(b.key);
    if (v === undefined) m.set(b.key, (v = wordLike(a, b)));
    return v;
  };
  const back = (a: Word, b: Word) => like(b, a);
  const out: Scored[] = [];
  for (const { p, parts: theirs, name: other } of cat.entries) {
    const words = other.words;
    if (!words.length) continue;
    const size = compareSize(parts.size, theirs.size);
    if (size === 'other' && !p.is_loose) continue;
    const covLine = covered(name, other, like);
    if (!covLine.some(Boolean)) continue;
    const covItem = covered(other, name, back);
    const a = share(mine, covLine), b = share(words, covItem);
    if (!a || !b) continue;
    let score = (2 * a * b) / (a + b);
    // the price in the name is for one piece; the MRP column can be for the whole box
    const asked = [parts.price, line.mrp].filter((v): v is number => !!v), has = [p.mrp, theirs.price].filter((v): v is number => !!v);
    const price = !asked.length || !has.length ? 'unknown' : asked.some((v) => has.includes(v)) ? 'same' : 'other';
    if (price === 'same') score += 0.06;
    if (size === 'same') score += 0.06;
    if (price === 'other' && size !== 'same') score -= 0.15;
    if (line.hsn && p.hsn) score += line.hsn.slice(0, 4) === p.hsn.slice(0, 4) ? 0.04 : -0.1;
    const sizeDoubt = size === 'near' || size === 'other' || (size === 'unknown' && !!(parts.size || theirs.size) && price !== 'same');
    const priceDoubt = price === 'other' && size !== 'same';
    // a word on one side that the other side does not have may be the one that matters: "Cashew", "Egg", "Pink"
    const open = [mine.filter((_, i) => covLine[i]! < 0.7), words.filter((_, i) => covItem[i]! < 0.7)];
    // only the kind is missing, and only on one side: "Vim Bar Soap" is Vim Bar, but "Dove Soap" is not Dove Shampoo
    const leftOver = open.some((ws) => ws.some((w) => !w.kind)) || open.every((ws) => ws.length > 0) || !mine.some((w, i) => !w.kind && covLine[i]! >= 0.7);
    out.push({
      c: { id: p.id, score: Math.max(0, Math.min(1, score)), price, size: size === 'other' ? 'near' : size },
      sure: !sizeDoubt && !priceDoubt && !leftOver && !p.is_loose,
    });
  }
  return out.sort((x, y) => y.c.score - x.c.score || x.c.id.localeCompare(y.c.id));
}

export interface Alias { bill_text: string; bill_key: string; product_id: string; times_confirmed: number }

/** A name that was not read ("5.00") must not be learned: every other unread name would become that item. */
export const canRemember = (text: string): boolean => billTextKey(text).replace(/[^\p{L}]/gu, '').length >= 3;

const digitsOf = (key: string) => (key.match(/\d+(\.\d+)?/g) ?? []).join(' ');
/** The same printed name with a letter or two read differently. All numbers must be the same: they tell sizes apart. */
function remembered(text: string, aliases: readonly Alias[]): { alias: Alias; exact: boolean } | null {
  const key = billTextKey(text);
  if (!canRemember(text)) return null;
  const exact = aliases.find((a) => a.bill_key === key);
  if (exact) return { alias: exact, exact: true };
  const letters = key.replace(/[^\p{L}]/gu, '');
  if (letters.length < 6) return null;
  const max = letters.length >= 12 ? 2 : 1;
  const close = aliases.filter((a) => digitsOf(a.bill_key) === digitsOf(key))
    .map((alias) => ({ alias, d: editDistance(letters, alias.bill_key.replace(/[^\p{L}]/gu, ''), max) })).filter((x) => x.d <= max).sort((x, y) => x.d - y.d);
  // two different items with nearly this name: not sure which
  const rival = close.find((x) => x.alias.product_id !== close[0]!.alias.product_id);
  return close[0] && !rival ? { alias: close[0].alias, exact: false } : null;
}

const SURE = 0.82, AHEAD = 0.08, WORTH_SHOWING = 0.45;

export function matchLine(line: LineToMatch, cat: Catalog, aliases: readonly Alias[] = []): MatchResult {
  const key = `${line.text}|${line.mrp}|${line.hsn}`;
  const all = cat.done.get(key) ?? candidates(line, cat);
  cat.done.set(key, all); // what was learned can change while the bill is open; the names do not
  const top = all.filter((x) => x.c.score >= WORTH_SHOWING).map((x) => x.c);
  const known = remembered(line.text, aliases.filter((a) => cat.entries.some((e) => e.p.id === a.product_id)));
  if (known) {
    const id = known.alias.product_id;
    const own = all.find((x) => x.c.id === id)?.c ?? { id, score: 1, price: 'unknown' as const, size: 'unknown' as const };
    return { status: 'matched', by: 'memory', productId: id, options: [{ ...own, score: 1 }, ...top.filter((c) => c.id !== id)].slice(0, 3) };
  }
  const [first, second] = all;
  if (first?.sure && first.c.score >= SURE && (!second || first.c.score - second.c.score >= AHEAD)) {
    return { status: 'matched', by: 'name', productId: first.c.id, options: top.slice(0, 3) };
  }
  return { status: top.length ? 'suggested' : 'new', by: null, productId: null, options: top.slice(0, 3) };
}

// ---------- supplier ----------

export interface SupplierLike { id: string; name: string; gstin?: string }
const LEGAL = new Set(['pvt', 'ltd', 'limited', 'private', 'co', 'company', 'and', 'the', 'estimate', 'memo', 'india', 'shri', 'shree', 'sri']);
const nameKeys = (name: string) => transliterate(name).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !LEGAL.has(w));

/** The supplier of a bill: by GST number (also if it was read with a mistake or two), otherwise by name. */
export function matchSupplier<T extends SupplierLike>(bill: { supplier: string | null; gstin: string | null; gstinSeen: string[] }, suppliers: readonly T[]): T | null {
  const withGst = suppliers.filter((s) => s.gstin);
  if (bill.gstin) {
    const same = withGst.find((s) => s.gstin === bill.gstin);
    if (same) return same;
  }
  const close = withGst.filter((s) => gstinOk(s.gstin!) && bill.gstinSeen.some((g) => editDistance(g, s.gstin!, 3) <= 3));
  if (close.length === 1) return close[0]!;
  const mine = nameKeys(bill.supplier ?? '');
  if (!mine.length) return null;
  const alike = suppliers.filter((s) => {
    if (bill.gstin && s.gstin && gstinOk(s.gstin)) return false; // another GST number: another business, even with the same name
    const theirs = nameKeys(s.name);
    if (!theirs.length) return false;
    const a = mine.join(''), b = theirs.join('');
    if (editDistance(a, b, 2) <= (Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0)) return true;
    const hit = (x: string[], y: string[]) => x.filter((w) => y.some((v) => v === w || (w.length >= 5 && editDistance(v, w, 1) <= 1))).length;
    // the owner often types a short name: "Vikash" for Vikash Provision and Agencies
    return hit(theirs, mine) === theirs.length && b.length >= 5;
  });
  return alike.length === 1 ? alike[0]! : null;
}
