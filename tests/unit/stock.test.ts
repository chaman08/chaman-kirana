import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import { createShop } from '../../src/services/shopService';
import { createProduct, findByBarcode, searchProducts, updateProduct } from '../../src/services/productService';
import { adjustStock, breakPack, recomputeStock, setCountedStock } from '../../src/services/stockService';
import { seedDemo, DEMO_ITEMS } from '../../src/db/seed';

let n = 0;
beforeEach(async () => {
  await useTestDb(`test-stock-${n++}`);
});

describe('stock movements', () => {
  it('opening stock, adjustments and count corrections are all logged', async () => {
    await createShop({ name: 'Test', phone: '1' });
    const p = await createProduct({ name_en: 'Sugar', unit: 'kg', is_loose: true, selling_price: 4600, opening_stock: 10000 });
    expect(p.stock_qty).toBe(10000);

    await adjustStock(p.id, 'damage', -1500, 'bag torn');
    await setCountedStock(p.id, 8000, 'weekly count');

    const fresh = await db().products.get(p.id);
    expect(fresh!.stock_qty).toBe(8000);
    const mvs = await db().stock_movements.where('product_id').equals(p.id).toArray();
    expect(mvs.map((m) => m.reason).sort()).toEqual(['count_correction', 'damage', 'opening']);
    expect(mvs.reduce((s, m) => s + m.qty_change, 0)).toBe(8000);
    // cached stock always equals the sum of movements
    expect(await recomputeStock(p.id)).toBe(8000);
  });

  it('every write is queued for sync', async () => {
    await createShop({ name: 'Test', phone: '1' });
    const before = await db().sync_queue.count();
    await createProduct({ name_en: 'Salt', unit: 'packet', selling_price: 2800, opening_stock: 5000, barcodes: ['8901234567894'] });
    const q = await db().sync_queue.toArray();
    const tables = q.slice(before).map((x) => x.table_name).sort();
    expect(tables).toEqual(['product_barcodes', 'products', 'stock_movements']);
  });

  it('breaks a 25 kg sack into loose rice', async () => {
    await createShop({ name: 'Test', phone: '1' });
    const sack = await createProduct({ name_en: 'Rice Sack 25 kg', unit: 'pcs', selling_price: 150000, opening_stock: 3000 });
    const loose = await createProduct({ name_en: 'Loose Rice', unit: 'kg', is_loose: true, selling_price: 6200, opening_stock: 2000 });
    await updateProduct(loose.id, { parent_product_id: sack.id, parent_conversion_qty: 25000 });
    await breakPack(loose.id, 1000);
    expect((await db().products.get(sack.id))!.stock_qty).toBe(2000);
    expect((await db().products.get(loose.id))!.stock_qty).toBe(27000);
  });

  it('rejects duplicate barcodes and finds UPC/EAN variants', async () => {
    await createShop({ name: 'Test', phone: '1' });
    const p = await createProduct({ name_en: 'Soap', unit: 'pcs', selling_price: 3800, barcodes: ['012345678905'] });
    await expect(createProduct({ name_en: 'Other', unit: 'pcs', selling_price: 100, barcodes: ['012345678905'] })).rejects.toThrow(/already belongs/);
    expect((await findByBarcode('0012345678905'))?.id).toBe(p.id);
  });

  it('logs price changes in the audit trail', async () => {
    await createShop({ name: 'Test', phone: '1' });
    const p = await createProduct({ name_en: 'Tea', unit: 'packet', selling_price: 14500 });
    await updateProduct(p.id, { selling_price: 15000 });
    const log = await db().audit_log.where('entity_id').equals(p.id).toArray();
    expect(log[0]!.action).toBe('price_changed');
    expect(log[0]!.before).toEqual({ selling_price: 14500 });
  });
});

describe('demo data', () => {
  it('loads the catalogue and searches it in 3 languages', async () => {
    await seedDemo();
    expect(await db().products.count()).toBe(DEMO_ITEMS.length);
    expect(DEMO_ITEMS.length).toBeGreaterThanOrEqual(40);
    const names = async (q: string) => (await searchProducts(q)).map((p) => p.name_en);
    expect(await names('chawal')).toContain('Loose Rice (Sona Masoori)');
    expect(await names('चावल')).toContain('Basmati Rice');
    expect(await names('aata')).toEqual(expect.arrayContaining(['Wheat Atta 5 kg', 'Loose Atta']));
    expect(await names('atta')).toEqual(expect.arrayContaining(['Wheat Atta 5 kg', 'Loose Atta']));
    expect(await names('cheeni')).toContain('Sugar');
    expect(await names('haldi')).toContain('Turmeric Powder 100 g');
    expect(await names('tur dal')).toEqual(['Toor Dal']);
    const loose = (await db().products.toArray()).find((p) => p.name_en.startsWith('Loose Rice'))!;
    expect(loose.parent_conversion_qty).toBe(25000);
    expect(loose.internal_code).toMatch(/^CK\d{5}$/);
    expect((await searchProducts(loose.internal_code!))[0]?.id).toBe(loose.id);
  });
});
