/** Units and packs on suppliers' bills: "2 cases of 24" → 48 pieces, and one spelling for every way a unit is printed. */
import { assertInt, divRound, type Milli, type Paise } from './money';
import { MAX_QTY, qtyToInput } from './qty';

const UNIT_WORDS: Record<string, readonly string[]> = {
  pcs: ['pcs', 'pc', 'pce', 'piece', 'pieces', 'nos', 'no', 'unt', 'unit', 'units', 'ea', 'each'],
  kg: ['kg', 'kgs', 'kilo', 'kilogram'],
  g: ['g', 'gm', 'gms', 'gr', 'gram', 'grams'],
  litre: ['l', 'lt', 'ltr', 'ltrs', 'litre', 'litres', 'liter'],
  ml: ['ml', 'mls'],
  box: ['box', 'boxes', 'bx'],
  case: ['case', 'cases', 'cs', 'ctn', 'ctns', 'carton', 'cartons', 'ct'],
  dozen: ['dz', 'doz', 'dozen'],
  packet: ['pkt', 'pkts', 'packet', 'packets', 'pk', 'pack', 'packs'],
  jar: ['jar', 'jars'],
  bag: ['bag', 'bags', 'sack', 'bori'],
  patta: ['patta', 'patti', 'strip', 'strips', 'ladi'],
};
const UNIT_OF = new Map(Object.entries(UNIT_WORDS).flatMap(([u, words]) => words.map((w) => [w, u] as const)));

/** "PKTS" → "packet", "Ctn." → "case". A word we don't know is kept, in small letters, so it can still be remembered. */
export function normalizeUnit(text: string): string {
  const w = text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  return UNIT_OF.get(w) ?? w;
}

/** Is this word one of the units we know? */
export const isUnit = (text: string): boolean => /\p{L}/u.test(text) && UNIT_OF.has(text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''));

/** The printed item name without case, punctuation and spacing, so the same line is recognised next time. Decimals stay. */
export function billTextKey(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}.]+/gu, ' ')
    .replace(/(\d)\.(?=\d)/g, '$1\u0001').replace(/\./g, ' ').replace(/\u0001/g, '.')
    .replace(/\s+/g, ' ').trim();
}

export function assertPack(piecesPerUnit: Milli): void {
  if (!Number.isSafeInteger(piecesPerUnit) || piecesPerUnit <= 0 || piecesPerUnit > MAX_QTY) {
    throw new Error('Pieces in a pack must be more than zero');
  }
}

/** 2 cases × 24 → 48 pieces. All in thousandths: (2000, 24000) → 48000. */
export function toStockQty(billQty: Milli, piecesPerUnit: Milli): Milli {
  assertInt(billQty, 'quantity');
  assertPack(piecesPerUnit);
  const exact = billQty * piecesPerUnit;
  if (!Number.isSafeInteger(exact) || Math.abs(exact) > MAX_QTY * 1000) throw new Error('Quantity is too large');
  return divRound(exact, 1000);
}

/** What one piece cost, from the money for the whole line. Rounded to a paisa: the line total itself is saved as printed. */
export function unitCost(lineTotal: Paise, stockQty: Milli): Paise {
  if (stockQty <= 0) throw new Error('Quantity must be more than zero');
  return divRound(lineTotal * 1000, stockQty);
}

/** "2 case = 48 pcs" */
export function packLabel(billQty: Milli, billUnit: string, piecesPerUnit: Milli, stockUnit: string): string {
  return `${qtyToInput(billQty)} ${billUnit} = ${qtyToInput(toStockQty(billQty, piecesPerUnit))} ${stockUnit}`;
}
