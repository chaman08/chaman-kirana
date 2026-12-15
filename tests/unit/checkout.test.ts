import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, istDate } from '../../src/lib/dates';
import { setMemberUntil } from '../../src/services/membershipService';
import { db, useTestDb } from '../../src/db/db';
import type { Product } from '../../src/db/types';
import { createShop, updateShop } from '../../src/services/shopService';
import { createProduct } from '../../src/services/productService';
import { createCustomer, customerBalance } from '../../src/services/customerService';
import { addToCart, cancelBill, checkout, holdCart, listHeld, resumeHeld } from '../../src/services/billService';
import { recomputeStock } from '../../src/services/stockService';

let n = 0;
let sugar: Product;
let soap: Product;
beforeEach(async () => {
  await useTestDb(`test-checkout-${n++}`);
  await createShop({ name: 'T', phone: '9876543210' });
  sugar = await createProduct({ name_en: 'Sugar', unit: 'kg', is_loose: true, selling_price: 4600, purchase_price: 4100, member_price: 4600, opening_stock: 10000 });
  soap = await createProduct({ name_en: 'Soap', unit: 'pcs', selling_price: 3800, purchase_price: 3300, member_price: 3800, opening_stock: 20000, barcodes: ['8901234567894'] });
});

describe('checkout', () => {
  it('cash bill: totals, stock down, bill number, payment', async () => {
    let cart = addToCart([], soap);
    cart = addToCart(cart, soap); // stacks: 2 pcs
    cart = addToCart(cart, sugar, 'en', 1250); // 1.25 kg = ₹57.50
    expect(cart).toHaveLength(2);
    const { bill, items, payments } = await checkout({ lines: cart, payments: [{ method: 'cash', amount: 13400 }] });
    // 2 × 38 + 57.50 = 133.50 → rounded 134
    expect(bill.grand_total).toBe(13400);
    expect(bill.round_off).toBe(50);
    expect(bill.status).toBe('paid');
    expect(bill.bill_no).toMatch(/^CK-\d{6}-0001$/);
    expect(bill.public_code).toMatch(/^[A-Z2-9]{6}$/);
    expect(items.map((i) => i.cost_price_snapshot).sort()).toEqual([3300, 4100]);
    expect(payments).toHaveLength(1);
    expect((await db().products.get(soap.id))!.stock_qty).toBe(18000);
    expect((await db().products.get(sugar.id))!.stock_qty).toBe(8750);
    expect(await recomputeStock(sugar.id)).toBe(8750);

    const second = await checkout({ lines: addToCart([], soap), payments: [{ method: 'upi', amount: 3800, confirmed: true }] });
    expect(second.bill.bill_no).toMatch(/-0002$/);
    expect(second.payments[0]!.confirmed_by_owner).toBe(true);
  });

  it('refuses payments that do not match the total', async () => {
    await expect(checkout({ lines: addToCart([], soap), payments: [{ method: 'cash', amount: 3000 }] })).rejects.toThrow(/add up/);
    expect(await db().bills.count()).toBe(0);
    expect((await db().products.get(soap.id))!.stock_qty).toBe(20000); // nothing half-saved
  });

  it('split payment with khata adds credit to the customer', async () => {
    const c = await createCustomer({ name: 'Ramesh', phone: '+91 98220 00001' });
    await setMemberUntil(c.id, addDays(istDate(), 10));
    expect(c.phone).toBe('9822000001');
    const cart = addToCart(addToCart([], soap), sugar, 'en', 2000); // 38 + 92 = 130
    await expect(checkout({ lines: cart, payments: [{ method: 'cash', amount: 5000 }, { method: 'khata', amount: 8000 }] }))
      .rejects.toThrow(/customer/);
    const { bill } = await checkout({
      lines: cart, customer_id: c.id,
      payments: [{ method: 'cash', amount: 5000 }, { method: 'khata', amount: 8000 }],
    });
    expect(await customerBalance(c.id)).toBe(8000);
    expect(bill.customer_id).toBe(c.id);
  });

  it('enforces the credit limit unless the owner allows it', async () => {
    const c = await createCustomer({ name: 'Sunita', credit_limit: 5000 });
    await setMemberUntil(c.id, addDays(istDate(), 10));
    const cart = addToCart([], soap, 'en', 2000); // ₹76
    await expect(checkout({ lines: cart, customer_id: c.id, payments: [{ method: 'khata', amount: 7600 }] }))
      .rejects.toMatchObject({ check: { reasons: ['limit'], collect: 2600, canOverride: true } });
    await checkout({ lines: cart, customer_id: c.id, payments: [{ method: 'khata', amount: 7600 }], khataOverride: true });
    expect(await customerBalance(c.id)).toBe(7600);
  });

  it('cancel puts stock back, reverses khata, keeps the bill with a reason', async () => {
    const c = await createCustomer({ name: 'Salim' });
    await setMemberUntil(c.id, addDays(istDate(), 10));
    const { bill } = await checkout({ lines: addToCart([], soap, 'en', 3000), customer_id: c.id, payments: [{ method: 'khata', amount: 11400 }] });
    expect(await customerBalance(c.id)).toBe(11400);
    await expect(cancelBill(bill.id, ' ')).rejects.toThrow(/reason/);
    const cancelled = await cancelBill(bill.id, 'Customer returned');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancel_reason).toBe('Customer returned');
    expect((await db().products.get(soap.id))!.stock_qty).toBe(20000);
    expect(await customerBalance(c.id)).toBe(0);
    expect(await db().bills.count()).toBe(1); // never deleted
    const reasons = (await db().stock_movements.where('product_id').equals(soap.id).toArray()).map((m) => m.reason).sort();
    expect(reasons).toEqual(['opening', 'sale', 'sale_cancel']);
    await expect(cancelBill(bill.id, 'again')).rejects.toThrow(/already/);
    expect((await db().audit_log.where('entity_id').equals(bill.id).toArray())[0]!.action).toBe('bill_cancelled');
  });

  it('GST bill stores tax, non-GST does not', async () => {
    const tea = await createProduct({ name_en: 'Tea', unit: 'packet', selling_price: 10500, gst_rate: 500, opening_stock: 5000 });
    const a = await checkout({ lines: addToCart([], tea), payments: [{ method: 'cash', amount: 10500 }] });
    expect(a.bill.tax_total).toBe(0);
    await updateShop({ gst_enabled: true });
    const b = await checkout({ lines: addToCart([], tea), payments: [{ method: 'cash', amount: 10500 }] });
    expect(b.bill.tax_total).toBe(500);
    expect(b.items[0]!.gst_rate).toBe(500);
  });

  it('hold and resume a bill', async () => {
    const cart = addToCart([], soap);
    await holdCart(cart, null, 'Sharma ji');
    const held = await listHeld();
    expect(held.map((h) => h.label)).toEqual(['Sharma ji']);
    const back = await resumeHeld(held[0]!.id);
    expect(back!.lines[0]!.product_id).toBe(soap.id);
    expect(await listHeld()).toEqual([]);
  });
});
