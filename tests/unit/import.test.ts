import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import { createShop } from '../../src/services/shopService';
import { createProduct } from '../../src/services/productService';
import { previewImport, runImport, TEMPLATE_HEADER, TEMPLATE_ROWS } from '../../src/services/importService';

let n = 0;
beforeEach(async () => { await useTestDb(`test-import-${n++}`); await createShop({ name: 'T', phone: '1' }); });

describe('item import', () => {
  it('imports the template', async () => {
    const pv = await previewImport([TEMPLATE_HEADER, ...TEMPLATE_ROWS]);
    expect(pv.errors).toEqual([]);
    expect(pv.ok).toHaveLength(2);
    expect(await runImport(pv.ok)).toBe(2);
    const dal = (await db().products.toArray()).find((p) => p.name_en === 'Toor Dal')!;
    expect(dal.selling_price).toBe(16000);
    expect(dal.stock_qty).toBe(25000);
    expect(dal.is_loose).toBe(true);
    expect(dal.internal_code).toMatch(/^CK/);
    expect(await db().categories.count()).toBe(2);
    const salt = (await db().products.toArray()).find((p) => p.name_en.startsWith('Iodised'))!;
    expect(salt.expiry_date).toBe('2027-12-31');
  });

  it('accepts loose headers and reports problems per row', async () => {
    await createProduct({ name_en: 'Existing', unit: 'pcs', selling_price: 100, barcodes: ['8901234567890'] });
    const pv = await previewImport([
      ['Item Name', 'Selling Price', 'Qty', 'Unit', 'Barcode', 'Expiry'],
      ['Soap', '38', '10', 'Piece', '', ''],
      ['', '10', '1', 'pcs', '', ''],
      ['Oil', 'abc', '1', 'ltr', '', ''],
      ['Thing', '5', '1', 'box', '', ''],
      ['Salt', '28', '1', 'pkt', '8901234567890', ''],
      ['Tea', '145', '1', 'pkt', '', '2027-31-12'],
    ]);
    expect(pv.ok.map((r) => r.input.name_en)).toEqual(['Soap']);
    expect(pv.ok[0]!.input.unit).toBe('pcs');
    expect(pv.errors).toEqual([
      { row: 3, problems: ['import.errName'] },
      { row: 4, problems: ['import.errPrice'] },
      { row: 5, problems: ['import.errUnit'] },
      { row: 7, problems: ['import.errDate'] },
    ]);
    expect(pv.duplicates).toEqual([{ row: 6, barcode: '8901234567890' }]);
  });
});
