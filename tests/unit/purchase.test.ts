import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import { createShop } from '../../src/services/shopService';
import { createProduct } from '../../src/services/productService';
import { createSupplier } from '../../src/services/supplierService';
import {
  allSupplierDues, costHistory, createPurchase, expiringSoon, lowStock, paySupplier, reorderList, reorderQty, reorderText, supplierLedger,
} from '../../src/services/purchaseService';
import { addDays, istDate } from '../../src/lib/dates';

let n = 0;
beforeEach(async () => { await useTestDb(`test-purchase-${n++}`); await createShop({ name: 'Chaman', phone: '9876543210' }); });

describe('purchases', () => {
  it('raises stock, tracks cost per purchase, updates current cost, records what is owed', async () => {
    const sup = await createSupplier({ name: 'Sharma Traders' });
    const dal = await createProduct({ name_en: 'Toor Dal', unit: 'kg', is_loose: true, selling_price: 16000, purchase_price: 13800, opening_stock: 2000 });
    await createPurchase({ supplier_id: sup.id, invoice_no: 'A-1', lines: [{ product_id: dal.id, qty: 25000, cost_price: 14000 }], paid_amount: 200000 });
    let p = (await db().products.get(dal.id))!;
    expect(p.stock_qty).toBe(27000);
    expect(p.purchase_price).toBe(14000);
    // total 25 × 140 = 3500; paid 2000 → owe 1500
    expect((await supplierLedger(sup.id)).owed).toBe(150000);

    await createPurchase({ supplier_id: sup.id, lines: [{ product_id: dal.id, qty: 10000, cost_price: 14200, new_selling_price: 16500 }], paid_amount: 142000 });
    p = (await db().products.get(dal.id))!;
    expect(p.purchase_price).toBe(14200);
    expect(p.selling_price).toBe(16500);
    expect((await costHistory(dal.id)).map((h) => h.cost).sort()).toEqual([14000, 14200]);
    const log = (await db().audit_log.where('entity_id').equals(dal.id).toArray()).filter((a) => a.action === 'price_changed');
    expect(log).toHaveLength(2);

    await paySupplier(sup.id, 50000, 'upi', 'Part payment');
    const led = await supplierLedger(sup.id);
    expect(led.owed).toBe(100000);
    expect(led.rows.map((r) => r.balance)).toEqual([150000, 150000, 100000]);
    expect((await allSupplierDues()).get(sup.id)).toBe(100000);
  });

  it('validates amounts', async () => {
    const p = await createProduct({ name_en: 'Salt', unit: 'packet', selling_price: 2800 });
    await expect(createPurchase({ supplier_id: null, lines: [{ product_id: p.id, qty: 1000, cost_price: 2200 }], paid_amount: 1000 }))
      .rejects.toThrow(/supplier/);
    await expect(createPurchase({ supplier_id: null, lines: [{ product_id: p.id, qty: 1000, cost_price: 2200 }], paid_amount: 9999 }))
      .rejects.toThrow(/between/);
    await expect(createPurchase({ supplier_id: null, lines: [], paid_amount: 0 })).rejects.toThrow(/at least one/);
    await expect(paySupplier('nope', 100)).rejects.toThrow();
  });
});

describe('stock lists', () => {
  it('low stock, reorder by supplier, expiry', async () => {
    const a = await createSupplier({ name: 'Gupta' });
    const jeera = await createProduct({ name_en: 'Jeera 100 g', unit: 'packet', selling_price: 6600, opening_stock: 2000, low_stock_level: 4000, default_supplier_id: a.id });
    await createProduct({ name_en: 'Sugar', unit: 'kg', is_loose: true, selling_price: 4600, opening_stock: 30000, low_stock_level: 10000 });
    const agar = await createProduct({ name_en: 'Agarbatti', unit: 'packet', selling_price: 2800, opening_stock: 0, low_stock_level: 4000 });
    expect((await lowStock()).map((p) => p.name_en)).toEqual(['Agarbatti', 'Jeera 100 g']);
    expect(reorderQty({ stock_qty: 2000, low_stock_level: 4000, is_loose: false })).toBe(6000);
    expect(reorderQty({ stock_qty: 1500, low_stock_level: 0, is_loose: true })).toBe(0);
    const groups = await reorderList();
    expect(groups.map((g) => g.supplier?.name ?? null)).toEqual(['Gupta', null]);
    expect(groups[0]!.items[0]!.product.id).toBe(jeera.id);
    expect(reorderText('Chaman', groups[0]!)).toContain('1. Jeera 100 g — 6 packet');
    expect(groups[1]!.items[0]!.product.id).toBe(agar.id);

    await createProduct({ name_en: 'Milk', unit: 'packet', selling_price: 2900, opening_stock: 5000, expiry_date: addDays(istDate(), 1) });
    await createProduct({ name_en: 'Bread', unit: 'packet', selling_price: 4500, opening_stock: 2000, expiry_date: addDays(istDate(), -2) });
    await createProduct({ name_en: 'Ghee', unit: 'pcs', selling_price: 32000, opening_stock: 2000, expiry_date: addDays(istDate(), 200) });
    await createProduct({ name_en: 'Old curd sold out', unit: 'pcs', selling_price: 4000, opening_stock: 0, expiry_date: addDays(istDate(), -1) });
    expect((await expiringSoon(30)).map((p) => [p.name_en, p.days])).toEqual([['Bread', -2], ['Milk', 1]]);
  });
});
