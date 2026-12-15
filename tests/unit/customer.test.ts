import { describe, expect, it } from 'vitest';
import { buildSearchKeys } from '../../src/lib/search';
import { applyFilters, findByCode, formatAmount, itemName, looseChoices, otherName, searchCatalogue, type CatalogueItem } from '../../src/customer/catalogue';
import { addItem, applyCheck, cartTotals, setQty, updateLine, validQty } from '../../src/customer/cart';

let n = 0;
function item(name_en: string, name_hi = '', extra: Partial<CatalogueItem> = {}): CatalogueItem {
  return {
    id: `p${n++}`, name_en, name_hi, search_keys: buildSearchKeys(name_en, name_hi), barcodes: [], category_id: null, unit: 'pcs',
    is_loose: false, selling_price: 1000, mrp: 1000, availability: 'in', image_path: null, offer_label: '', has_offer: false, shelf_no: null, ...extra,
  };
}

const rice = item('Loose Rice (Sona Masoori)', 'चावल', { unit: 'kg', is_loose: true, selling_price: 6000, mrp: 6000, category_id: 'grains' });
const atta = item('Wheat Atta 5 kg', 'आटा', { selling_price: 24500, mrp: 26000, has_offer: true, category_id: 'grains' });
const sugar = item('Sugar', 'चीनी', { unit: 'kg', is_loose: true, selling_price: 4600, availability: 'out' });
const salt = item('Tata Salt 1kg', '', { barcodes: ['8904043901015'], availability: 'few', selling_price: 2800, mrp: 2800 });
const maggi = item('Maggi Noodles', 'मैगी', { barcodes: ['0012345678905'] });
const all = [rice, atta, sugar, salt, maggi];

describe('customer catalogue search', () => {
  it('finds items in English, Hindi and Hinglish', () => {
    expect(searchCatalogue(all, 'chawal')).toEqual([rice]);
    expect(searchCatalogue(all, 'rice')).toEqual([rice]);
    expect(searchCatalogue(all, 'aata')).toEqual([atta]);
    expect(searchCatalogue(all, 'atta')).toEqual([atta]);
    expect(searchCatalogue(all, 'आटा')).toEqual([atta]);
    expect(searchCatalogue(all, 'cheeni')).toEqual([sugar]);
    expect(searchCatalogue(all, 'tata sa')).toEqual([salt]);
    expect(searchCatalogue(all, 'xyzzy')).toEqual([]);
    expect(searchCatalogue(all, '  ')).toHaveLength(5);
  });

  it('puts in-stock items before out-of-stock ones', () => {
    const sugar2 = item('Sugar Cubes', '', { availability: 'in' });
    expect(searchCatalogue([sugar, sugar2], 'sugar').map((i) => i.name_en)).toEqual(['Sugar Cubes', 'Sugar']);
  });

  it('finds by barcode, including the UPC-A / EAN-13 spelling', () => {
    expect(searchCatalogue(all, '8904043901015')).toEqual([salt]);
    expect(findByCode(all, '012345678905')).toBe(maggi);
    expect(findByCode(all, '999')).toBeNull();
  });

  it('filters by category, in stock and offers', () => {
    expect(applyFilters(all, { category: 'grains', inStockOnly: false, offersOnly: false })).toEqual([rice, atta]);
    expect(applyFilters(all, { category: null, inStockOnly: true, offersOnly: false })).not.toContain(sugar);
    expect(applyFilters(all, { category: null, inStockOnly: false, offersOnly: true })).toEqual([atta]);
  });

  it('shows names in the chosen language, falling back to the other', () => {
    expect(itemName(rice, 'hi')).toBe('चावल');
    expect(itemName(salt, 'hi')).toBe('Tata Salt 1kg');
    expect(otherName(rice, 'hi')).toBe('Loose Rice (Sona Masoori)');
    expect(otherName(salt, 'hi')).toBe('');
  });

  it('offers 250 g / 500 g / 1 kg / 2 kg for loose items and formats amounts', () => {
    expect(looseChoices('kg')).toEqual([250, 500, 1000, 2000]);
    expect(looseChoices('pcs')).toEqual([]);
    expect(formatAmount(250, 'kg', true)).toBe('250 g');
    expect(formatAmount(1500, 'kg', true)).toBe('1.5 kg');
    expect(formatAmount(500, 'litre', true)).toBe('500 ml');
    expect(formatAmount(3000, 'pcs', false)).toBe('3');
  });
});

describe('customer cart', () => {
  it('adds, stacks the same product, changes and removes', () => {
    let c = addItem([], salt);
    c = addItem(c, salt);
    c = addItem(c, rice, 500);
    c = addItem(c, rice, 250);
    expect(c.map((l) => l.qty)).toEqual([2000, 750]);
    c = setQty(c, salt.id, 1000);
    c = setQty(c, rice.id, 0);
    expect(c).toHaveLength(1);
    c = updateLine(c, salt.id, { note: 'x'.repeat(500), if_unavailable: 'call' });
    expect(c[0]!.note).toHaveLength(140);
    expect(c[0]!.if_unavailable).toBe('call');
  });

  it('never goes past the most the shop accepts in one line', () => {
    let c = addItem([], salt, 49_000);
    c = addItem(c, salt, 5_000);
    expect(c[0]!.qty).toBe(50_000);
    expect(validQty(50_000, false)).toBe(true);
    expect(validQty(1_500, false)).toBe(false);
    expect(validQty(40, true)).toBe(false);
    expect(validQty(333, true)).toBe(true);
  });

  it('totals like a bill: paise per line, rounded to the rupee, MRP savings shown', () => {
    // 0.333 kg rice at ₹60 = ₹19.98; 1 atta ₹245 (MRP ₹260)
    const c = addItem(addItem([], rice, 333), atta);
    expect(cartTotals(c, true)).toEqual({ subtotal: 26498, roundOff: 2, total: 26500, items: 2, hasLoose: true, savings: 1500 });
    expect(cartTotals(c, false).total).toBe(26498);
    expect(cartTotals(c, true, 2000)).toMatchObject({ subtotal: 26498, roundOff: 2, total: 28500 }); // delivery charge added before rounding
  });

  it('applies a fresh price/stock check and says what changed', () => {
    const c = addItem(addItem(addItem([], salt), atta), maggi);
    const { lines, changes } = applyCheck(c, [
      { product_id: salt.id, state: 'ok', price: 3000, mrp: 3000 },
      { product_id: atta.id, state: 'out', price: 24500 },
      { product_id: maggi.id, state: 'hidden' },
    ]);
    expect(changes.map((x) => x.kind)).toEqual(['price_up', 'out', 'gone']);
    expect(lines.map((l) => [l.product_id, l.price, l.issue])).toEqual([[salt.id, 3000, null], [atta.id, 24500, 'out']]);
    // an out-of-stock line doesn't count in the total
    expect(cartTotals(lines, false).total).toBe(3000);
    // back in stock next time
    const again = applyCheck(lines, [{ product_id: atta.id, state: 'ok', price: 24500 }]);
    expect(again.changes.map((x) => x.kind)).toEqual(['back']);
  });
});
