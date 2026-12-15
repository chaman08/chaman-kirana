import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import { createShop } from '../../src/services/shopService';
import { createProduct } from '../../src/services/productService';
import { exportItemRows, previewImport, runImport, runUpdates, TEMPLATE_HEADER, TEMPLATE_ROWS } from '../../src/services/importService';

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
    expect(pv.updates.map((u) => [u.row, u.product.name_en, u.changes])).toEqual([[6, 'Existing', { selling_price: 2800 }]]);
  });

  it('updates the prices of items the shop has, by barcode or exact name, and nothing else', async () => {
    const milk = await createProduct({ name_en: 'Milk', unit: 'packet', selling_price: 3000, purchase_price: 2800, opening_stock: 5000, barcodes: ['8901234567890'] });
    const egg = await createProduct({ name_en: 'Egg', unit: 'pcs', selling_price: 700, purchase_price: 600, member_price: 650 });
    for (const unit of ['pcs', 'kg'] as const) await createProduct({ name_en: 'Twin', unit, selling_price: 100 });
    const pv = await previewImport([
      ['name_en', 'barcode', 'cost_price', 'regular_price', 'member_price', 'perishable', 'perishable_margin', 'stock'],
      ['Milk renamed', '8901234567890', '29', '32', '', 'yes', '7.5', '99'],
      [' egg ', '8.90123E+12', '', '', 'auto', '', '', ''],
      ['EGG', '', '1', '1', '', '', '', ''],
      ['Twin', '', '1', '1', '', '', '', ''],
      ['Bread', '', 'x', '40', 'y', 'maybe', '200', ''],
    ]);
    expect(pv.ok).toEqual([]);
    expect(pv.errors).toEqual([
      { row: 4, problems: ['import.errDup'] },
      { row: 5, problems: ['import.errSameName'] },
      { row: 6, problems: ['import.errCost', 'import.errMember', 'import.errMargin', 'import.errYesNo'] },
    ]);
    expect(await runUpdates(pv.updates)).toBe(2);
    expect(await db().products.get(milk.id)).toMatchObject({
      name_en: 'Milk', purchase_price: 2900, selling_price: 3200, is_perishable: true, perishable_margin_bp: 750, stock_qty: 5000, unit: 'packet',
    });
    expect((await db().products.get(egg.id))).toMatchObject({ member_price: null, selling_price: 700, purchase_price: 600 });
  });

  it('downloading the items and importing them again changes nothing', async () => {
    await createProduct({ name_en: 'Milk', unit: 'packet', selling_price: 3050, purchase_price: 2800, is_perishable: true, perishable_margin_bp: 750, barcodes: ['8901234567890'] });
    await createProduct({ name_en: 'Egg', unit: 'pcs', selling_price: 700, member_price: 650 });
    const pv = await previewImport(await exportItemRows());
    expect(pv).toEqual({ ok: [], errors: [], updates: [], unchanged: 2 });
  });
});
