import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import type { Customer, KhataEntry, MembershipPlan, Product } from '../../src/db/types';
import { insert, tx } from '../../src/db/write';
import { addDays, istDate, istDayRange } from '../../src/lib/dates';
import { membersNeeded } from '../../src/lib/target';
import { addToCart, cancelBill, checkout } from '../../src/services/billService';
import { createCustomer, updateCustomer } from '../../src/services/customerService';
import { getTargetIncome, khataSummary, memberReport, salesSplit, saveTargetIncome } from '../../src/services/memberReportService';
import { cancelMembership, getFeeGst, getRules, memberSavings, recordFee, saveFeeGst, savePlan, setMemberUntil, voidFee } from '../../src/services/membershipService';
import { createProduct } from '../../src/services/productService';
import { addMonths, salesSummary } from '../../src/services/reportService';
import { createShop } from '../../src/services/shopService';

describe('members needed for the target income', () => {
  const t = (o: Partial<Parameters<typeof membersNeeded>[0]>) => membersNeeded({ target: 5_000_000, activeFees: [29900], memberFees: [], gstBp: 0, ...o });
  it('₹50,000 at ₹299 is 168 members, rounded up', () => {
    expect(t({})).toMatchObject({ more: 168, income: 0, members: 0, fee: 29900 });
    expect(t({ target: 29900 }).more).toBe(1);
    expect(t({ target: 29901 }).more).toBe(2);
  });
  it('members count at their own plan, new ones at the cheapest active plan', () => {
    expect(t({ target: 200_000, activeFees: [49900, 29900], memberFees: [49900, 49900] })).toMatchObject({ income: 99800, more: 4, fee: 29900 });
    expect(t({ memberFees: [null] }).income).toBe(29900); // made a member by hand, no plan
  });
  it('reached, and no plan', () => {
    expect(t({ target: 29900, memberFees: [29900] }).more).toBe(0);
    expect(t({ activeFees: [] })).toMatchObject({ more: null, fee: null });
    expect(t({ target: 10000, activeFees: [], memberFees: [29900] }).more).toBe(0);
  });
  it('GST inside the fee is not income', () => {
    expect(t({ gstBp: 1800, memberFees: [29900] }).income).toBe(25339);
    expect(t({ gstBp: 1800 }).more).toBe(198); // 50,000 ÷ 253.39
  });
});

describe('membership report', () => {
  const today = istDate();
  const month = today.slice(0, 7);
  let plan: MembershipPlan;
  let asha: Customer;
  let soap: Product;
  let milk: Product;
  let run = 0;
  beforeEach(async () => {
    await useTestDb(`test-mreport-${run++}`);
    await createShop({ name: 'Chaman Kirana Stores', phone: '9876543210' });
    plan = await savePlan({ name: 'Monthly', monthly_fee: 29900, active: true });
    asha = await createCustomer({ name: 'Asha', phone: '9812345678' });
    soap = await createProduct({ name_en: 'Soap', unit: 'pcs', selling_price: 4000, purchase_price: 3000, opening_stock: 50_000 });
    milk = await createProduct({ name_en: 'Milk', unit: 'pcs', selling_price: 3000, purchase_price: 2000, opening_stock: 50_000, is_perishable: true });
  });
  const sell = async (items: Product[], customer?: Customer) => {
    const pricing = { rules: await getRules(), tier: customer ? 'member' as const : 'regular' as const };
    const lines = items.reduce((c, p) => addToCart(c, p, 'en', undefined, pricing), [] as ReturnType<typeof addToCart>);
    return checkout({ lines, payments: [{ method: 'cash', amount: lines.reduce((s, l) => s + l.unit_price, 0) }], customer_id: customer?.id ?? null });
  };
  const person = (name: string, n: number) => createCustomer({ name, phone: `98000000${String(n).padStart(2, '0')}` });

  it('counts active, late and ended members; a cancelled member does not count towards the target', async () => {
    await recordFee({ customerId: asha.id, planId: plan.id, method: 'cash' });
    await setMemberUntil((await person('Late', 1)).id, addDays(today, -1));
    await setMemberUntil((await person('Ended', 2)).id, addDays(today, -20));
    const gone = await person('Leaving', 3);
    await setMemberUntil(gone.id, addDays(today, 9));
    await cancelMembership(gone.id);
    const r = await memberReport();
    expect(r.counts).toEqual({ active: 2, grace: 1, expired: 1, leaving: 1 });
    expect(r.target).toMatchObject({ target: 5_000_000, members: 2, income: 59800, more: 166 });
  });

  it('fees of the month: undone ones are taken off; another month is empty', async () => {
    await recordFee({ customerId: asha.id, planId: plan.id, method: 'cash' });
    await recordFee({ customerId: asha.id, planId: plan.id, method: 'upi' });
    const wrong = await recordFee({ customerId: asha.id, planId: plan.id, method: 'cash' });
    await voidFee(wrong.id);
    expect((await memberReport()).fees).toEqual({ cash: 29900, upi: 29900, total: 59800 });
    expect((await memberReport(addMonths(month, -1))).fees.total).toBe(0);
  });

  it('member and other sales add up to all sales; perishables are counted from both', async () => {
    await setMemberUntil(asha.id, addDays(today, 9));
    await sell([soap, milk]);                    // 70.00, cost 50.00
    const memberBill = await sell([soap, milk], asha); // 30.00 + 21.00, cost 50.00
    const s = await salesSplit(today, today);
    expect(s.regular).toEqual({ bills: 1, sales: 7000, margin: 2000 });
    expect(s.member).toEqual({ bills: 1, sales: 5100, margin: 100 });
    expect(s.perishables).toEqual({ sales: 5100, margin: 1100 });
    expect([s.delivery, s.noCost]).toEqual([0, 0]);
    const all = await salesSummary(today, today);
    expect([s.member.sales + s.regular.sales, s.member.margin + s.regular.margin]).toEqual([all.sales, all.profit]);
    const r = await memberReport();
    expect(r.saved).toBe(1900);
    expect((await memberReport(addMonths(month, -1))).saved).toBe(0);
    expect((await memberSavings(today, asha.id, addDays(today, -1))).size).toBe(0);

    await cancelBill(memberBill.bill.id, 'wrong');
    expect((await salesSplit(today, today)).member).toEqual({ bills: 0, sales: 0, margin: 0 });
    expect((await memberReport()).saved).toBe(0);
  });

  it('says how many items were sold without a cost price', async () => {
    await sell([await createProduct({ name_en: 'Pen', unit: 'pcs', selling_price: 1000, purchase_price: 0, opening_stock: 5000 })]);
    expect(await salesSplit(today, today)).toMatchObject({ noCost: 1, regular: { margin: 1000 } });
  });

  it('khata: what is owed against the limits, and who is overdue', async () => {
    const entry = (customer_id: string, amount: number, day: string) => tx(['khata_entries'], async () => insert<KhataEntry>('khata_entries',
      { created_at: istDayRange(day)[0], customer_id, type: 'adjustment', amount, bill_id: null, method: null, note: '' }));
    await setMemberUntil(asha.id, addDays(today, 9));          // default limit ₹2,000
    await updateCustomer(asha.id, { ...asha, credit_limit: 100_000 });
    const over = await person('Over', 1); await setMemberUntil(over.id, addDays(today, 9));
    const other = await person('Other', 2);
    const ahead = await person('Ahead', 3); await setMemberUntil(ahead.id, addDays(today, 9));
    await entry(asha.id, 30_000, addDays(today, -75));
    await entry(over.id, 250_000, today);
    await entry(other.id, 5_000, addDays(today, -75));
    await entry(ahead.id, -1_000, today);
    const k = await khataSummary(today);
    expect(k).toMatchObject({ owed: 285_000, advance: 1_000, members: 3, limits: 500_000, left: 270_000, owedByOthers: 5_000, overLimit: 1 });
    expect(k.overdue.total).toBe(35_000);
    expect(k.overdue.rows.map((r) => r.customer.name)).toEqual(['Asha', 'Other']);
  });

  it('the target is saved without changing other rules, and bad amounts are refused', async () => {
    await saveFeeGst(1800);
    const rules = await getRules();
    expect(await getTargetIncome()).toBe(5_000_000);
    await saveTargetIncome(3_000_000);
    expect(await getTargetIncome()).toBe(3_000_000);
    expect([await getRules(), await getFeeGst()]).toEqual([rules, 1800]);
    expect((await db().audit_log.toArray()).some((a) => a.action === 'target_income_changed')).toBe(true);
    for (const bad of [0, 99, 1.5, 1_000_000_001, NaN]) await expect(saveTargetIncome(bad)).rejects.toThrow(/Target/);
  });
});
