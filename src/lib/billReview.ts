/**
 * A supplier's bill while the owner checks it: what was read, what the owner changed, and what still has to be settled
 * before it can become a purchase. Pure rules: no screen, no database.
 *
 * The review is a copy of the reading. It is saved with the unfinished bill, so it survives closing the app, and reading
 * one more page never undoes what the owner has already typed.
 */
import type { Product, SupplierItemAlias } from '../db/types';
import { canRemember, matchLine, type Catalog } from './billMatch';
import type { ParsedBill } from './billParse';
import type { Box, Columns, LineField } from './billTable';
import { addDays } from './dates';
import type { Milli, Paise } from './money';
import { billTextKey, normalizeUnit, toStockQty, unitCost } from './packs';
import { MAX_QTY, unitAllowsDecimals, UNITS, type Unit } from './qty';

/** The owner's answer to "which item is this?". product_id null: "this is a new item". */
export interface Choice { text: string; product_id: string | null }
export type Choices = Record<string, Choice>;

/** The same name on a bill is the same item. A line whose name was not read stands for itself only. */
export const lineKey = (text: string, place: string): string => (canRemember(text) ? billTextKey(text) : `#${place}`);

/** What the owner added to a new item before the bill is saved. */
export interface Setup {
  /** undefined: not touched, so the app's guess still counts. */
  brand?: string;
  category?: string | null;
  barcode: string;
  /** No barcode on the pack: give it our own code and print stickers. */
  own: boolean;
  /** id in product_photos */
  photo: string | null;
  isPublic: boolean;
  /** "Done" was pressed. Otherwise the item is listed under "Needs details" afterwards. */
  done: boolean;
}
export const noSetup: Setup = { barcode: '', own: false, photo: null, isPublic: true, done: false };

export interface ReviewLine {
  id: string;
  /** Page it was read from, and where. null: added by hand. */
  page: string | null;
  box: Box | null;
  text: string;
  hsn: string | null;
  /** Quantity in the unit on the bill. */
  qty: Milli | null;
  unit: string;
  rate: Paise | null;
  /** What the whole line costs, with GST. This is the number that counts. */
  total: Paise | null;
  /** total ÷ (qty × rate), as read: keeps GST and discounts right when the quantity is corrected. */
  ratio: number | null;
  /** GST in percent. */
  gst: number | null;
  mrp: Paise | null;
  /** The sums did not prove this line. Settled by correcting it, or by "It is right". */
  doubt: boolean;
  mended: LineField[];
  /** Stock units in one unit of the bill, if the owner typed it. */
  pack: Milli | null;
  free: boolean;
  skipped: boolean;
  /** This line was added to that one. */
  mergedInto: string | null;
  /** What the line was before others were added to it. */
  before: { qty: Milli | null; total: Paise | null } | null;
  /** For a new item: what the owner typed instead of what was read. */
  name: string | null;
  stockUnit: Unit | null;
  /** New selling price, only if the owner accepted or typed one. */
  sell: Paise | null;
  /** Also take over the MRP on the bill. */
  newMrp: boolean;
  batch: string;
  expiry: string | null;
  /** Only for a new item. Missing: nothing was added yet. */
  setup?: Setup;
  /** The owner changed something here: a new reading leaves it alone. */
  touched: boolean;
}

export type HeadField = 'invoiceNo' | 'date' | 'total';
export interface Review {
  /** Which reading of each page this is made from. */
  read: Record<string, string>;
  supplier: string | null;
  gstin: string | null;
  gstinSeen: string[];
  invoiceNo: string | null;
  date: string | null;
  /** The total printed on the bill. */
  total: Paise | null;
  tax: Paise | null;
  columns: Columns | null;
  warnings: ParsedBill['warnings'];
  /** The rates on this bill are without GST. */
  addsGst: boolean;
  edited: HeadField[];
  lines: ReviewLine[];
  /** The difference the owner has accepted as a discount or charge. Another difference has to be accepted again. */
  gapOk: Paise | null;
  /** "Save anyway" for a bill that looks like this earlier purchase. */
  dupOk: string | null;
  pay: 'full' | 'none' | 'part' | null;
  paid: Paise | null;
  fromCash: boolean;
}

// ---------------------------------------------------------------- from the reading

/** Not always near 1: some suppliers print the rate per case and the quantity in pieces. */
const ratioOf = (qty: Milli | null, rate: Paise | null, total: Paise | null): number | null => (qty && rate && total ? (total * 1000) / (qty * rate) : null);

export const emptyLine = (id: string): ReviewLine => ({
  id, page: null, box: null, text: '', hsn: null, qty: null, unit: '', rate: null, total: null, ratio: null, gst: null, mrp: null,
  doubt: false, mended: [], pack: null, free: false, skipped: false, mergedInto: null, before: null, name: null, stockUnit: null,
  sell: null, newMrp: false, batch: '', expiry: null, touched: false,
});

/** `pages`: the id of each page that was read, and a mark that changes when the page is read again. */
export function makeReview(bill: ParsedBill, pages: { id: string; mark: string }[], old: Review | null): Review {
  const fresh = bill.lines.map((l): ReviewLine => ({
    ...emptyLine(`${pages[l.page]!.id}:${Math.round(l.box.y0)}`), page: pages[l.page]!.id, box: l.box,
    text: l.text, hsn: l.hsn, qty: l.qty, unit: l.unit ?? '', rate: l.rate, total: l.total, gst: l.gst, mrp: l.mrp,
    ratio: l.status === 'ok' ? ratioOf(l.qty, l.rate, l.total) : null, doubt: l.status === 'check', mended: l.mended, free: l.total === 0,
  }));
  // how most lines of this bill go from rate to total: with GST added, or already inside
  const telling = fresh.filter((l) => l.gst && l.ratio && l.ratio > 0.8 && l.ratio < 1.5);
  const addsGst = telling.filter((l) => Math.abs(l.ratio! - 1) > Math.abs(l.ratio! - 1 - l.gst! / 100)).length * 2 > telling.length;

  const read = Object.fromEntries(pages.map((p) => [p.id, p.mark]));
  const kept = new Map((old?.lines ?? []).filter((l) => l.touched && (l.page === null || read[l.page] === old!.read[l.page])).map((l) => [l.id, l]));
  const lines = fresh.map((l) => { const k = kept.get(l.id); kept.delete(l.id); return k ?? l; });
  // lines that were added up stay so only if all of them are still here
  let all = [...lines, ...kept.values()];
  const now = new Map(all.map((l) => [l.id, l]));
  for (const l of old?.lines ?? []) {
    if (l.before && old!.lines.some((x) => x.mergedInto === l.id && now.get(x.id)?.mergedInto !== l.id)) all = unmerge(all, l.id);
  }
  all = all.map((l) => (l.mergedInto && !all.find((x) => x.id === l.mergedInto)?.before ? { ...l, mergedInto: null } : l));
  const edited = old?.edited ?? [];
  const head = <K extends HeadField>(k: K, v: Review[K]): Review[K] => (edited.includes(k) ? old![k] : v);
  return {
    read, supplier: bill.supplier, gstin: bill.gstin, gstinSeen: bill.gstinSeen, tax: bill.tax, columns: bill.columns, warnings: bill.warnings, addsGst,
    invoiceNo: head('invoiceNo', bill.invoiceNo), date: head('date', bill.date), total: head('total', bill.total), edited,
    lines: all,
    gapOk: old?.gapOk ?? null, dupOk: old?.dupOk ?? null, pay: old?.pay ?? null, paid: old?.paid ?? null, fromCash: old?.fromCash ?? true,
  };
}

/** True if the pages now are not the ones the review was made from. */
export const isOutdated = (r: Review | null, pages: { id: string; mark: string }[]): boolean =>
  !r || pages.length !== Object.keys(r.read).length || pages.some((p) => r.read[p.id] !== p.mark);

// ---------------------------------------------------------------- the owner's changes

export type LineEdit = Partial<Pick<ReviewLine, 'qty' | 'unit' | 'rate' | 'total' | 'gst' | 'mrp' | 'pack' | 'free' | 'skipped' | 'name' | 'stockUnit' | 'sell' | 'newMrp' | 'batch' | 'expiry' | 'doubt' | 'setup'>>;

const factor = (l: ReviewLine, addsGst: boolean) => l.ratio ?? (addsGst ? 1 + (l.gst ?? 0) / 100 : 1);

/** A corrected quantity or rate changes the total of the line. A typed total is taken as it is. */
export function editLine(l: ReviewLine, e: LineEdit, addsGst: boolean): ReviewLine {
  const n: ReviewLine = { ...l, ...e, touched: true };
  if ('total' in e) n.ratio = null;
  else if (('qty' in e || 'rate' in e || ('gst' in e && l.ratio === null)) && n.qty !== null && n.rate !== null) {
    n.total = Math.round((n.qty * n.rate * factor(n, addsGst)) / 1000);
  }
  if ('qty' in e || 'rate' in e || 'total' in e) { n.doubt = false; n.mended = []; }
  return n;
}

/** Two lines of the same item become one. The second stays in the list, so it can be taken apart again. */
export function mergeLines(lines: ReviewLine[], intoId: string, fromId: string): ReviewLine[] {
  const into = lines.find((l) => l.id === intoId), from = lines.find((l) => l.id === fromId);
  if (!into || !from || into === from || !canMerge(into, from)) return lines;
  const qty = into.qty! + from.qty!, total = into.total! + from.total!;
  return lines.map((l) => (l === into ? { ...l, qty, total, ratio: ratioOf(qty, l.rate, total), before: l.before ?? { qty: l.qty, total: l.total }, touched: true }
    : l === from ? { ...l, mergedInto: intoId, touched: true } : l));
}
export const canMerge = (a: ReviewLine, b: ReviewLine): boolean =>
  a.unit === b.unit && a.pack === b.pack && a.free === b.free && a.qty !== null && b.qty !== null && a.total !== null && b.total !== null && !a.doubt && !b.doubt;

export function unmerge(lines: ReviewLine[], id: string): ReviewLine[] {
  return lines.map((l) => (l.id === id && l.before ? { ...l, ...l.before, ratio: ratioOf(l.before.qty, l.rate, l.before.total), before: null }
    : l.mergedInto === id ? { ...l, mergedInto: null } : l));
}

// ---------------------------------------------------------------- what each line means for the shop

/** Stock units in one unit of the bill, where that needs no asking. null: only the owner knows (a case, a box, a bag). */
export function knownPack(billUnit: string, stock: Unit): Milli | null {
  const u = normalizeUnit(billUnit);
  const counted = stock === 'pcs' || stock === 'packet';
  if (u === stock) return 1000;
  if (counted && (u === '' || u === 'pcs' || u === 'packet')) return 1000;
  if (counted && u === 'dozen') return 12_000;
  if ((u === 'kg' && stock === 'g') || (u === 'litre' && stock === 'ml')) return 1_000_000;
  if ((u === 'g' && stock === 'kg') || (u === 'ml' && stock === 'litre')) return 1;
  return null;
}

/** Cost + 10%, rounded up to a rupee, but never above the MRP. */
export const costPlus = (cost: Paise, mrp: Paise | null): Paise => {
  const p = Math.ceil((cost * 11) / 1000) * 100;
  return mrp ? Math.min(p, mrp) : p;
};

/** "PARLE G BISCUIT 800G" → "Parle G Biscuit 800G" */
export const tidyName = (text: string): string => text.trim().split(/\s+/)
  .map((w) => (/\d/.test(w) || w.length < 3 ? w : w[0]!.toUpperCase() + w.slice(1).toLowerCase())).join(' ');

export type Todo = 'item' | 'name' | 'qty' | 'total' | 'pack' | 'whole' | 'doubt' | 'sell' | 'sellAboveMrp';
export type Warn = { k: 'dearer' | 'cheaper'; n: number } | { k: 'aboveMrp' | 'aboveSell' | 'muchQty' | 'twice' | 'expired' | 'expirySoon' | 'sum' };

export interface Context {
  products: ReadonlyMap<string, Product>;
  catalog: Catalog;
  aliases: readonly SupplierItemAlias[];
  /** `${product id} ${unit}` → stock units in it */
  packs: ReadonlyMap<string, Milli>;
  /** The most that was bought at once, for items bought at least twice before. */
  usual: ReadonlyMap<string, Milli>;
  choices: Choices;
  today: string;
}

export interface Item {
  line: ReviewLine;
  key: string;
  product: Product | null;
  isNew: boolean;
  /** How the item was found; 'ask': there are suggestions; 'none': nothing like it in the list; 'new': the owner said so. */
  state: 'mine' | 'memory' | 'name' | 'ask' | 'none' | 'new';
  options: Product[];
  stockUnit: Unit;
  pack: Milli | null;
  /** What goes into stock. */
  pieces: Milli | null;
  total: Paise | null;
  /** What one stock unit costs, with GST. */
  cost: Paise | null;
  /** For a new item: its name, MRP and selling price. For others: sell and mrp only if they change. */
  name: string;
  sell: Paise | null;
  mrp: Paise | null;
  suggest: { sell: Paise; newMrp: boolean } | null;
  todo: Todo[];
  warn: Warn[];
  /** Another line of the same item that can be added to this one. */
  twin: string | null;
}

const stockUnitFor = (billUnit: string): Unit => { const u = normalizeUnit(billUnit); return UNITS.find((x) => x === u) ?? 'pcs'; };

function resolveLine(line: ReviewLine, ctx: Context): Item {
  const key = lineKey(line.text, line.id);
  const m = matchLine(line, ctx.catalog, ctx.aliases);
  const mine = ctx.choices[key];
  const chosen = mine?.product_id ? ctx.products.get(mine.product_id) : undefined; // an item deleted since does not count
  const isNew = mine?.product_id === null;
  const product = chosen ?? (isNew ? null : ctx.products.get(m.productId ?? '') ?? null);
  const options = m.options.map((o) => ctx.products.get(o.id)).filter((p): p is Product => !!p);
  const state = product ? (chosen ? 'mine' : m.by === 'memory' ? 'memory' : 'name') : isNew ? 'new' : options.length ? 'ask' : 'none';

  const stockUnit = product?.unit ?? line.stockUnit ?? stockUnitFor(line.unit);
  const unit = normalizeUnit(line.unit);
  const alias = product && canRemember(line.text) ? ctx.aliases.find((a) => a.bill_key === key && a.product_id === product.id && a.purchase_unit === unit) : undefined;
  const pack = line.pack ?? alias?.pieces_per_unit ?? (product && ctx.packs.get(`${product.id} ${unit}`)) ?? knownPack(unit, stockUnit);
  let pieces: Milli | null = null;
  try { if (line.qty && pack) pieces = toStockQty(line.qty, pack); } catch { /* far too much: asked again below */ }
  const total = line.free ? 0 : line.total;
  const cost = pieces && total !== null ? unitCost(total, pieces) : null;

  const name = (line.name ?? tidyName(line.text)).trim();
  // the MRP the item will have afterwards
  const mrp = isNew ? line.mrp : line.newMrp && line.mrp ? line.mrp : product?.mrp || null;
  const paid = !line.free && cost ? cost : null;
  const sell = line.sell ?? (isNew ? line.mrp ?? (paid ? costPlus(paid, null) : null) : null);

  let suggest: Item['suggest'] = null;
  if (product && line.sell === null && !product.is_loose) {
    const on = line.mrp, now = product.selling_price;
    if (on && product.mrp && on !== product.mrp && now === product.mrp) suggest = { sell: on, newMrp: true };
    else if (on && now > on) suggest = { sell: on, newMrp: true };
    else if (paid && paid > now && (!on || paid < on)) {
      const p = costPlus(paid, on ?? product.mrp ?? null);
      if (p > now) suggest = { sell: p, newMrp: !!on && on !== product.mrp };
    }
  }

  const todo: Todo[] = [];
  if (!product && !isNew) todo.push('item');
  if (isNew && !name) todo.push('name');
  if (!line.qty || (pack && pieces === null) || (pieces ?? 0) > MAX_QTY) todo.push('qty');
  if (total === null) todo.push('total');
  if ((product || isNew) && !pack) todo.push('pack');
  if (pieces && pieces % 1000 && !unitAllowsDecimals(stockUnit)) todo.push('whole');
  if (line.doubt) todo.push('doubt');
  if (isNew && !sell) todo.push('sell');
  if (sell && mrp && sell > mrp) todo.push('sellAboveMrp');

  const warn: Warn[] = [];
  if (paid && product?.purchase_price) {
    const pct = Math.round((paid / product.purchase_price - 1) * 100);
    if (Math.abs(pct) >= 15) warn.push({ k: pct > 0 ? 'dearer' : 'cheaper', n: Math.abs(pct) });
  }
  const limit = product?.is_loose ? null : line.mrp ?? product?.mrp;
  if (paid && limit && paid > limit) warn.push({ k: 'aboveMrp' });
  else if (paid && paid > (sell ?? product?.selling_price ?? Infinity)) warn.push({ k: 'aboveSell' });
  const usual = product && ctx.usual.get(product.id);
  if (usual && pieces && pieces > usual * 4) warn.push({ k: 'muchQty' });
  if (line.expiry) {
    if (line.expiry < ctx.today) warn.push({ k: 'expired' }); else if (line.expiry <= addDays(ctx.today, 30)) warn.push({ k: 'expirySoon' });
  }
  if (!line.free && line.qty && line.rate && line.total !== null && line.ratio === null) {
    const plain = (line.qty * line.rate) / 1000;
    const near = (want: number) => Math.abs(want - line.total!) <= Math.max(100, want * 0.02);
    if (!near(plain) && !near(plain * (1 + (line.gst ?? 0) / 100))) warn.push({ k: 'sum' });
  }
  return { line, key, product, isNew, state, options, stockUnit, pack, pieces, total, cost, name, sell, mrp, suggest, todo, warn, twin: null };
}

/** Every line that counts, with what is still open. Skipped lines and lines added to another are left out. */
export function resolve(r: Review, ctx: Context): Item[] {
  const items = r.lines.filter((l) => !l.skipped && !l.mergedInto).map((l) => resolveLine(l, ctx));
  const first = new Map<string, Item[]>();
  for (const i of items) {
    const id = i.product?.id ?? (i.isNew ? i.key : null);
    if (!id) continue;
    const before = first.get(id) ?? [];
    if (before.length) {
      i.warn.push({ k: 'twice' });
      i.twin = before.find((b) => canMerge(b.line, i.line) && b.pack === i.pack)?.line.id ?? null;
    }
    first.set(id, [...before, i]);
  }
  return items;
}

/** The new items of a bill, each once, as they will be made: the same new name on two lines is one item. */
export function newItems(items: readonly Item[]): Item[] {
  const seen = new Set<string>();
  return items.filter((i) => i.isNew && !seen.has(i.key) && seen.add(i.key));
}

// ---------------------------------------------------------------- the whole bill

export type BillTodo = 'lines' | 'none' | 'gap' | 'duplicate' | 'pay' | 'part' | 'supplier';
export interface Summary {
  /** The lines added up. */
  mine: Paise;
  printed: Paise | null;
  /** printed − mine. Less than ₹1 is rounding. */
  gap: Paise | null;
  /** What the supplier gets: the printed total if there is one. */
  payable: Paise;
  paid: Paise;
  due: Paise;
  open: number;
  todo: BillTodo[];
}

export function summarize(r: Review, items: readonly Item[], supplierId: string | null, duplicateId: string | null): Summary {
  const mine = items.reduce((s, i) => s + (i.total ?? 0), 0);
  const gap = r.total === null ? null : r.total - mine;
  const payable = r.total ?? mine;
  const paid = r.pay === 'full' ? payable : r.pay === 'part' ? r.paid ?? 0 : 0;
  const open = items.filter((i) => i.todo.length).length;
  const todo: BillTodo[] = [];
  if (!items.length) todo.push('none');
  if (open) todo.push('lines');
  if (gap !== null && Math.abs(gap) >= 100 && r.gapOk !== gap) todo.push('gap');
  if (duplicateId && r.dupOk !== duplicateId) todo.push('duplicate');
  if (!r.pay) todo.push('pay');
  if (r.pay === 'part' && (!r.paid || r.paid >= payable)) todo.push('part');
  if (r.pay && paid < payable && !supplierId) todo.push('supplier');
  return { mine, printed: r.total, gap, payable, paid, due: payable - paid, open, todo };
}

/** What will be saved, in short. Confirm compares it with what was on the screen. */
export const fingerprint = (items: readonly Item[], s: Summary): string => JSON.stringify([s.payable, s.paid,
  items.map((i) => [i.line.id, i.product?.id ?? i.name, i.pieces, i.total, i.sell, i.line.newMrp && i.line.mrp])]);
