import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import type { Bill, Product } from '../../src/db/types';
import { createShop, updateShop, getShop } from '../../src/services/shopService';
import { createCategory, createProduct } from '../../src/services/productService';
import { createCustomer, recordRepayment } from '../../src/services/customerService';
import { addToCart, cancelBill, checkout } from '../../src/services/billService';
import { createPurchase, paySupplier } from '../../src/services/purchaseService';
import { createSupplier } from '../../src/services/supplierService';
import {
  addExpense, addMonths, billsCsvRows, cashFlowFor, deadStock, deleteExpense, expectedCash, itemSales, monthProfit, monthRange,
  periodRange, saveClosing, salesByCategory, salesSummary, slowSellers, suggestedOpening, dailySales,
} from '../../src/services/reportService';
import { addDays, istDate } from '../../src/lib/dates';

let n = 0;
let sugar: Product;
let soap: Product;
let tea: Product;
const today = istDate();

beforeEach(async () => {
  await useTestDb(`test-reports-${n++}`);
  await createShop({ name: 'T', phone: '9876543210' });
  const grocery = await createCategory('Grocery', 'किराना');
  sugar = await createProduct({ name_en: 'Sugar', unit: 'kg', is_loose: true, selling_price: 4600, purchase_price: 4100, opening_stock: 10000, category_id: grocery.id });
  soap = await createProduct({ name_en: 'Soap', unit: 'pcs', selling_price: 3800, purchase_price: 3300, opening_stock: 20000 });
  tea = await createProduct({ name_en: 'Tea', unit: 'packet', selling_price: 14500, purchase_price: 12200, opening_stock: 5000, category_id: grocery.id });
});

describe('date helpers', () => {
  it('month ranges and periods', () => {
    expect(monthRange('2026-02')).toEqual(['2026-02-01', '2026-02-28']);
    expect(monthRange('2028-02')).toEqual(['2028-02-01', '2028-02-29']);
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(periodRange('week', '2026-12-10')).toEqual(['2026-12-04', '2026-12-10']);
    expect(periodRange('month', '2026-12-10')).toEqual(['2026-12-01', '2026-12-10']);
    expect(periodRange('yesterday', '2027-01-01')).toEqual(['2026-12-31', '2026-12-31']);
  });
});

describe('sales and profit', () => {
  it('adds up sales, cost, profit and the payment split; cancelled bills do not count', async () => {
    // Bill 1: 2 soap (₹76) cash. Cost 66 → profit 10
    await checkout({ lines: addToCart(addToCart([], soap), soap), payments: [{ method: 'cash', amount: 7600 }] });
    // Bill 2: 1 kg sugar ₹46 + tea ₹145 = ₹191, UPI 100 + cash 91. Cost 41 + 122 = 163 → profit 28
    await checkout({ lines: addToCart(addToCart([], sugar, 'en', 1000), tea), payments: [{ method: 'upi', amount: 10000, confirmed: false }, { method: 'cash', amount: 9100 }] });
    // Bill 3 (cancelled): must not count
    const c = await checkout({ lines: addToCart([], tea), payments: [{ method: 'cash', amount: 14500 }] });
    await cancelBill(c.bill.id, 'Wrong item');

    const s = await salesSummary(today, today);
    expect(s.bills).toBe(2);
    expect(s.sales).toBe(26700);
    expect(s.cost).toBe(6600 + 4100 + 12200);
    expect(s.profit).toBe(26700 - 22900);
    expect(s.byMethod).toEqual({ cash: 16700, upi: 10000, khata: 0 });
    expect(s.unconfirmedUpi).toBe(10000);
    expect(s.cancelled).toBe(1);
    // an online pickup bill pulled from the cloud counts too, split by where it came from
    expect(s.bySource).toEqual({ counter: { sales: 26700, bills: 2 }, online_pickup: { sales: 0, bills: 0 }, online_delivery: { sales: 0, bills: 0 }, self_checkout: { sales: 0, bills: 0 } });
    const first = (await db().bills.toArray()).find((b) => b.status !== 'cancelled')!;
    await db().bills.update(first.id, { source: 'online_pickup' });
    const s2 = await salesSummary(today, today);
    expect(s2.bySource.online_pickup).toEqual({ sales: first.grand_total, bills: 1 });
    expect(s2.bySource.counter.bills).toBe(1);
    expect(s2.sales).toBe(26700);

    const items = await itemSales(today, today);
    expect(items.map((i) => i.name)).toEqual(['Tea', 'Soap', 'Sugar']);
    expect(items.find((i) => i.name === 'Soap')).toMatchObject({ qty: 2000, amount: 7600, profit: 1000 });

    const cats = await salesByCategory(today, today);
    expect(cats.map((c) => [c.name_en, c.amount])).toEqual([['Grocery', 19100], ['Other', 7600]]);

    const days = await dailySales(addDays(today, -2), today);
    expect(days.map((d) => d.sales)).toEqual([0, 0, 26700]);
  });

  it('profit leaves out GST collected', async () => {
    await updateShop({ gst_enabled: true, round_off_enabled: false });
    expect((await getShop()).gst_enabled).toBe(true);
    const gstSoap = await createProduct({ name_en: 'GST Soap', unit: 'pcs', selling_price: 11800, purchase_price: 9000, gst_rate: 1800, opening_stock: 5000 });
    await checkout({ lines: addToCart([], gstSoap), payments: [{ method: 'cash', amount: 11800 }] });
    const s = await salesSummary(today, today);
    expect(s.gst).toBe(1800); // ₹118 incl. 18% → ₹18 GST
    expect(s.profit).toBe(11800 - 1800 - 9000);
    const [row] = await itemSales(today, today);
    expect(row!.profit).toBe(1000);
  });
});

describe('slow and dead stock', () => {
  it('slowest first; dead stock = no sale for N days and older than N days', async () => {
    await checkout({ lines: addToCart(addToCart([], soap), soap), payments: [{ method: 'cash', amount: 7600 }] });
    const slow = await slowSellers(30);
    expect(slow.map((x) => x.product.name_en)).toEqual(['Tea', 'Sugar', 'Soap']); // unsold, highest stock value first
    expect(slow[2]!.soldQty).toBe(2000);

    expect((await deadStock(30)).items).toHaveLength(0); // everything is new
    // Pretend the shop has had these items for 2 months
    const old = new Date(Date.now() - 60 * 86400000).toISOString();
    await db().products.toCollection().modify({ created_at: old });
    const dead = await deadStock(30);
    expect(dead.items.map((x) => x.product.name_en)).toEqual(['Tea', 'Sugar']); // soap sold today
    expect(dead.value).toBe(12200 * 5 + 4100 * 10);
  });
});

describe('expenses and monthly profit', () => {
  it('records, hides and totals expenses', async () => {
    await checkout({ lines: addToCart([], tea), payments: [{ method: 'cash', amount: 14500 }] });
    await addExpense({ category: 'electricity', amount: 120000, expense_date: today, paid_from_cash: false, note: 'Bill' });
    const e = await addExpense({ category: 'other', amount: 5000, expense_date: today, paid_from_cash: true });
    await expect(addExpense({ category: 'rent', amount: 0, expense_date: today, paid_from_cash: true })).rejects.toThrow();

    let m = await monthProfit(today.slice(0, 7));
    expect(m.grossProfit).toBe(2300);
    expect(m.expenses).toBe(125000);
    expect(m.expensesBy.electricity).toBe(120000);
    expect(m.netProfit).toBe(2300 - 125000);

    await deleteExpense(e.id);
    m = await monthProfit(today.slice(0, 7));
    expect(m.expenses).toBe(120000);
    expect(await db().audit_log.filter((a) => a.action === 'expense_deleted').count()).toBe(1);
  });
});

describe('daily cash closing', () => {
  it('expected cash = opening + cash sales + cash khata payments − cash expenses − cash to suppliers', async () => {
    const yesterday = addDays(today, -1);
    await saveClosing(yesterday, 200000, { opening: 0 });
    expect(await suggestedOpening(today)).toBe(200000);

    const cust = await createCustomer({ name: 'Ramesh', phone: '9822000001' });
    const sup = await createSupplier({ name: 'Sharma' });
    await checkout({ lines: addToCart([], tea), payments: [{ method: 'cash', amount: 14500 }] });
    await checkout({ lines: addToCart([], soap), payments: [{ method: 'upi', amount: 3800, confirmed: true }] }); // not cash
    await recordRepayment(cust.id, 30000, 'cash');
    await recordRepayment(cust.id, 10000, 'upi'); // not cash
    await addExpense({ category: 'other', amount: 2000, expense_date: today, paid_from_cash: true });
    await addExpense({ category: 'rent', amount: 500000, expense_date: today, paid_from_cash: false }); // not from drawer
    await paySupplier(sup.id, 5000, 'cash');
    await paySupplier(sup.id, 7000, 'bank'); // not cash
    await createPurchase({ supplier_id: sup.id, lines: [{ product_id: soap.id, qty: 10000, cost_price: 3300 }], paid_amount: 10000, paid_from_cash: true });

    const f = await cashFlowFor(today);
    expect(f).toMatchObject({
      opening_cash: 200000, cash_sales: 14500, cash_khata_repayments: 30000, cash_fees: 0, cash_expenses: 2000, cash_supplier_payments: 15000,
    });
    expect(f.expected_cash).toBe(200000 + 14500 + 30000 - 2000 - 15000);
    expect(expectedCash(f)).toBe(f.expected_cash);

    const c = await saveClosing(today, 227000, { note: 'Short by 500' });
    expect(c.difference).toBe(227000 - 227500);
    // Closing again replaces the day (one row per day) and is audited
    const again = await saveClosing(today, 227500);
    expect(again.id).toBe(c.id);
    expect(again.difference).toBe(0);
    expect(await db().cash_closings.count()).toBe(2);
    expect(await db().audit_log.filter((a) => a.action === 'closing_redone').count()).toBe(1);
  });
});

describe('CSV export', () => {
  it('bills sheet has one row per bill with the payment split, cancelled ones marked', async () => {
    await checkout({ lines: addToCart([], soap), payments: [{ method: 'cash', amount: 3800 }] });
    const c = await checkout({ lines: addToCart([], tea), payments: [{ method: 'upi', amount: 14500 }] });
    await cancelBill(c.bill.id, 'Mistake');
    const rows = await billsCsvRows(today, today);
    expect(rows).toHaveLength(3);
    expect(rows[1]![8]).toBe('38.00');
    expect(rows[1]![9]).toBe('38.00');
    expect(rows[2]![12]).toBe('cancelled');
    expect(rows[2]![13]).toBe('Mistake');
    const bill: Bill | undefined = await db().bills.get(c.bill.id);
    expect(bill?.status).toBe('cancelled');
  });
});

describe('demo history', () => {
  it('fills 3 weeks of sales without changing today\'s stock; reports and closings add up', async () => {
    const { seedDemo, DEMO_ITEMS } = await import('../../src/db/seed');
    const { recomputeStock } = await import('../../src/services/stockService');
    await useTestDb(`test-reports-demo-${n++}`);
    await seedDemo();
    const products = await db().products.toArray();
    for (const it of DEMO_ITEMS) {
      const p = products.find((x) => x.name_en === it.en)!;
      expect(p.stock_qty).toBe(it.stock * 1000);
      expect(await recomputeStock(p.id)).toBe(it.stock * 1000);
    }
    const from = addDays(today, -21);
    const s = await salesSummary(from, addDays(today, -1));
    expect(s.bills).toBeGreaterThan(100);
    expect(s.profit).toBeGreaterThan(0);
    expect(s.byMethod.khata).toBe(0); // demo khata balances stay as they are
    expect((await salesSummary(today, today)).bills).toBe(0); // today starts empty
    const dead = await deadStock(30);
    expect(dead.items.map((x) => x.product.name_en)).toEqual(expect.arrayContaining(['Instant Coffee 50 g', 'Rice Sack 25 kg']));
    // every past day is closed, and today's opening comes from yesterday
    const y = await db().cash_closings.where('closing_date').equals(addDays(today, -1)).first();
    expect(y).toBeTruthy();
    expect(await suggestedOpening(today)).toBe(y!.counted_cash);
    for (const c of await db().cash_closings.toArray()) expect(c.expected_cash).toBeGreaterThanOrEqual(0);
  });
});
