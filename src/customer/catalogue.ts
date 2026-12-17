/** What customers can see about products (exactly the public_catalogue view), and searching it on the phone. */
import { barcodeVariants } from '../lib/barcode';
import type { Milli, Paise } from '../lib/money';
import type { Unit } from '../lib/qty';
import { queryKeys } from '../lib/search';

export type Availability = 'in' | 'few' | 'out';

export interface CatalogueItem {
  id: string;
  name_en: string;
  name_hi: string;
  search_keys: string[];
  barcodes: string[];
  category_id: string | null;
  unit: Unit;
  is_loose: boolean;
  selling_price: Paise;
  mrp: Paise;
  availability: Availability;
  image_path: string | null;
  offer_label: string;
  has_offer: boolean;
  shelf_no: number | null;
  /** Bought only when ordered: comes the next day, not limited by stock. Missing in lists saved before pre-orders existed. */
  pre_order?: boolean;
  /** What members pay. Missing in a list saved on the phone before member prices existed. */
  member_price?: Paise;
  /** Set only for a member looking at member prices: selling_price is then the member price and this is the regular one. */
  regular_price?: Paise;
}

/** The member price when it is lower than the regular price, otherwise null (nothing extra to show). */
export function memberPrice(i: Pick<CatalogueItem, 'selling_price' | 'member_price'>): Paise | null {
  return i.member_price !== undefined && i.member_price < i.selling_price ? i.member_price : null;
}

export interface Category { id: string; name_en: string; name_hi: string; sort_order: number }

export function itemName(i: Pick<CatalogueItem, 'name_en' | 'name_hi'>, lang: 'en' | 'hi'): string {
  return lang === 'hi' ? i.name_hi || i.name_en : i.name_en || i.name_hi;
}
/** The name in the other language, if different (shown smaller under the main name). */
export function otherName(i: Pick<CatalogueItem, 'name_en' | 'name_hi'>, lang: 'en' | 'hi'): string {
  const main = itemName(i, lang);
  const other = lang === 'hi' ? i.name_en : i.name_hi;
  return other && other !== main ? other : '';
}

/** Find an item by a scanned or typed barcode (UPC-A and EAN-13 spellings both work). */
export function findByCode(items: readonly CatalogueItem[], code: string): CatalogueItem | null {
  const v = barcodeVariants(code.trim().toUpperCase().startsWith('CK') ? code.trim().toUpperCase() : code);
  return items.find((i) => i.barcodes.some((b) => v.includes(b))) ?? null;
}

const rankAvail: Record<Availability, number> = { in: 0, few: 0, out: 1 };

/**
 * Search by English, Hindi or Hinglish name ("chawal", "aata", "चीनी"), or by barcode.
 * Every word typed must match the start of a word in the name (same rules as the owner app).
 */
export function searchCatalogue(items: readonly CatalogueItem[], query: string): CatalogueItem[] {
  const q = query.trim();
  if (!q) return [...items];
  if (/^(\d{6,14}|CK\d{5,})$/i.test(q)) {
    const hit = findByCode(items, q);
    if (hit) return [hit];
  }
  const words = queryKeys(q);
  if (!words.length) return [];
  const hits = items.filter((i) => words.every((w) => i.search_keys.some((k) =>
    k.startsWith('p:' + w.phonetic) || (w.skeleton.length >= 3 && k.startsWith('s:' + w.skeleton)))));
  const first = 'p:' + words[0]!.phonetic;
  const exact = (i: CatalogueItem) => (i.search_keys.includes(first) ? 0 : 1);
  return hits.sort((a, b) => rankAvail[a.availability] - rankAvail[b.availability] || exact(a) - exact(b) || a.name_en.localeCompare(b.name_en));
}

export interface Filters { category: string | null; inStockOnly: boolean; offersOnly: boolean }

export function applyFilters(items: readonly CatalogueItem[], f: Filters): CatalogueItem[] {
  return items.filter((i) =>
    (!f.category || i.category_id === f.category) && (!f.inStockOnly || i.availability !== 'out') && (!f.offersOnly || i.has_offer));
}

/** Weight/volume choices for loose items, in thousandths of the unit. */
export function looseChoices(unit: Unit): Milli[] {
  return unit === 'kg' || unit === 'litre' ? [250, 500, 1000, 2000] : [];
}

/** 250 kg-milli → "250 g", 1500 → "1.5 kg"; litre → "500 ml" / "1 L"; packed → "3". */
export function formatAmount(qty: Milli, unit: Unit, isLoose: boolean): string {
  if (!isLoose) return String(qty / 1000);
  if (unit === 'kg') return qty < 1000 ? `${qty} g` : `${trim(qty / 1000)} kg`;
  if (unit === 'litre') return qty < 1000 ? `${qty} ml` : `${trim(qty / 1000)} L`;
  return `${trim(qty / 1000)} ${unit}`;
}
function trim(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/** "per kg", "per pcs"… for the price label. */
export function perUnit(unit: Unit): string {
  return unit === 'litre' ? 'L' : unit;
}

/** From Open Food Facts (the owner app puts "-off-" in the file name). Its licence asks to say so where the photo is shown. */
export const isOffPhoto = (path: string | null): boolean => !!path && path.includes('-off-');

/** Product photo URL (Supabase Storage, public bucket). */
export function imageUrl(base: string | undefined, path: string | null): string | null {
  if (!base || !path) return null;
  return `${base}/storage/v1/object/public/product-images/${encodeURI(path)}`;
}
