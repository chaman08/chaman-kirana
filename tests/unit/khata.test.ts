import { beforeEach, describe, expect, it } from 'vitest';
import { useTestDb } from '../../src/db/db';
import { createShop } from '../../src/services/shopService';
import { createProduct } from '../../src/services/productService';
import { addToCart, cancelBill, checkout } from '../../src/services/billService';
import {
  addAdjustment, allBalances, balanceOf, createCustomer, customerBalance, khataStatement, recordRepayment, reminderText, totalOutstanding,
} from '../../src/services/customerService';
import type { KhataEntry } from '../../src/db/types';
import { addDays, istDate } from '../../src/lib/dates';
import { setMemberUntil } from '../../src/services/membershipService';

let n = 0;
beforeEach(async () => { await useTestDb(`test-khata-${n++}`); await createShop({ name: 'Chaman', phone: '9876543210' }); });

const e = (type: KhataEntry['type'], amount: number, deleted = false) => ({ type, amount, deleted } as KhataEntry);

describe('khata balances', () => {
  it('pure balance math', () => {
    expect(balanceOf([])).toBe(0);
    expect(balanceOf([e('credit', 10000), e('repayment', 4000), e('adjustment', 1500), e('adjustment', -500)])).toBe(7000);
    expect(balanceOf([e('credit', 10000), e('credit', 5000, true)])).toBe(10000); // soft-deleted ignored
    expect(balanceOf([e('repayment', 3000)])).toBe(-3000); // advance paid by customer
  });

  it('credit from bills, repayments, old balance, cancellation; statement running balance', async () => {
    const c = await createCustomer({ name: 'Ramesh', phone: '9822000001', credit_limit: 500000 });
    await setMemberUntil(c.id, addDays(istDate(), 10));
    const soap = await createProduct({ name_en: 'Soap', unit: 'pcs', selling_price: 3800, opening_stock: 50000 });
    await addAdjustment(c.id, 120000, 'Old balance from paper khata');
    await expect(addAdjustment(c.id, 100, ' ')).rejects.toThrow(/note/);
    const b1 = await checkout({ lines: addToCart([], soap, 'en', 5000), customer_id: c.id, payments: [{ method: 'khata', amount: 19000 }] });
    await checkout({ lines: addToCart([], soap, 'en', 2000), customer_id: c.id, payments: [{ method: 'cash', amount: 3600 }, { method: 'khata', amount: 4000 }] });
    await recordRepayment(c.id, 50000, 'upi', 'Paid on GPay');
    await expect(recordRepayment(c.id, 0, 'cash')).rejects.toThrow();
    expect(await customerBalance(c.id)).toBe(120000 + 19000 + 4000 - 50000);

    await cancelBill(b1.bill.id, 'Returned');
    expect(await customerBalance(c.id)).toBe(120000 + 4000 - 50000);

    const st = await khataStatement(c.id);
    expect(st.map((r) => r.change)).toEqual([120000, 19000, 4000, -50000, -19000]);
    expect(st.map((r) => r.balance)).toEqual([120000, 139000, 143000, 93000, 74000]);
    expect(st[1]!.bill_no).toMatch(/^CK-/);
    expect((await allBalances()).get(c.id)).toBe(74000);
    expect(await totalOutstanding()).toEqual({ total: 74000, customers: 1 });
  });

  it('reminder text in both languages', () => {
    expect(reminderText('en', 'Chaman Kirana Stores', 'Ramesh', '₹740.00', 'chaman@ybl')).toContain('Your khata balance at Chaman Kirana Stores is ₹740.00');
    expect(reminderText('hi', 'चमन किराना', 'रमेश', '₹740.00')).toContain('आपका ₹740.00 बाकी है');
  });
});
