import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import type { Customer, KhataEntry, Product } from '../../src/db/types';
import { addDays, istDate, istDayRange } from '../../src/lib/dates';
import { billAt, checkKhata, DEFAULT_KHATA_RULES as R, dueDay, khataState, lastBillDay } from '../../src/lib/khata';
import { insert, tx } from '../../src/db/write';
import { addToCart, cancelBill, checkout } from '../../src/services/billService';
import { createCustomer, customerBalance, recordRepayment, updateCustomer } from '../../src/services/customerService';
import { allKhata, getKhataRules, khataBillText, khataInfo, khataOverrides, markKhataReminded, saveKhataRules } from '../../src/services/khataService';
import { khataSummary } from '../../src/services/memberReportService';
import { cancelMembership, getFeeGst, getRules, memberInfo, recordFee, saveFeeGst, savePlan, setMemberUntil } from '../../src/services/membershipService';
import { createProduct } from '../../src/services/productService';
import { createShop } from '../../src/services/shopService';

type E = Parameters<typeof billAt>[0][number];
const on = (day: string, type: KhataEntry['type'], amount: number, bill_id: string | null = null): E => ({ type, amount, bill_id, created_at: `${day}T06:00:00.000Z`, deleted: false });
const at = (entries: E[], today: string, o: { limit?: number | null; remindedOn?: string } = {}) => khataState(entries, { limit: o.limit ?? null, rules: R, today, remindedOn: o.remindedOn });

describe('bill and pay dates', () => {
  it('month-end bill, paid by the 10th', () => {
    expect(lastBillDay('2026-12-15', R)).toBe('2026-11-30');
    expect(lastBillDay('2026-12-31', R)).toBe('2026-11-30'); // the last day still belongs to this bill
    expect(lastBillDay('2027-01-01', R)).toBe('2026-12-31');
    expect(lastBillDay('2027-03-05', R)).toBe('2027-02-28');
    expect(lastBillDay('2027-01-05', R, 1)).toBe('2026-11-30');
    expect(dueDay('2026-12-31', R)).toBe('2027-01-10');
  });
  it('other dates: bill on the 5th paid by the 20th, bill on the 25th paid by the 5th', () => {
    const a = { ...R, khata_bill_day: 5, khata_due_day: 20 };
    expect([lastBillDay('2026-12-05', a), lastBillDay('2026-12-06', a)]).toEqual(['2026-11-05', '2026-12-05']);
    expect(dueDay('2026-12-05', a)).toBe('2026-12-20');
    expect(dueDay('2026-12-25', { ...R, khata_bill_day: 25, khata_due_day: 5 })).toBe('2027-01-05');
  });
});

describe('khata stops and starts by itself', () => {
  const nov = [on('2026-11-12', 'credit', 50000), on('2026-11-28', 'credit', 30000)];
  it('not late on the pay date, late the day after', () => {
    expect(at(nov, '2026-12-10')).toMatchObject({ overdue: 0, bill: { total: 80000, unpaid: 80000, due: '2026-12-10' } });
    expect(at(nov, '2026-12-11')).toMatchObject({ overdue: 80000, overdueDue: '2026-12-10' });
  });
  it('the full old bill must be paid; newer purchases can wait', () => {
    const later = [...nov, on('2026-12-03', 'credit', 20000)];
    expect(at([...later, on('2026-12-12', 'repayment', 79900)], '2026-12-12').overdue).toBe(100);
    expect(at([...later, on('2026-12-12', 'repayment', 80000)], '2026-12-12')).toMatchObject({ overdue: 0, balance: 20000 });
  });
  it('stays stopped when the next bill is made, and adds that bill after its own pay date', () => {
    const more = [...nov, on('2026-12-03', 'credit', 20000)];
    expect(at(more, '2027-01-04')).toMatchObject({ overdue: 80000, bill: { total: 100000 } });
    expect(at(more, '2027-01-11').overdue).toBe(100000);
  });
  it('a purchase late at night in India belongs to that Indian day', () => {
    const e = { ...on('2026-11-30', 'credit', 5000), created_at: '2026-11-30T19:00:00.000Z' }; // 00:30 on 1 December
    expect(billAt([e], '2026-11-30').total).toBe(0);
  });
  it('cancelling a newer bill does not pay an older one', () => {
    const list = [...nov, on('2026-12-03', 'credit', 20000, 'b'), on('2026-12-04', 'adjustment', -20000, 'b')];
    expect(at(list, '2026-12-11').overdue).toBe(80000);
    expect(at([...nov, on('2026-11-29', 'credit', 20000, 'b'), on('2026-12-04', 'adjustment', -20000, 'b')], '2026-12-11').overdue).toBe(80000);
    expect(at([...nov, on('2026-12-04', 'adjustment', -80000)], '2026-12-11').overdue).toBe(0); // a correction by hand does
  });
  it('reminders: from 2 days before the pay date, and once more when it is over', () => {
    expect(at(nov, '2026-12-07').remind).toBeNull();
    expect(at(nov, '2026-12-08').remind).toBe('soon');
    expect(at(nov, '2026-12-10', { remindedOn: '2026-12-08' }).remind).toBeNull();
    expect(at(nov, '2026-12-11', { remindedOn: '2026-12-08' }).remind).toBe('late');
    expect(at(nov, '2026-12-20', { remindedOn: '2026-12-11' }).remind).toBeNull();
    expect(at([], '2026-12-09').remind).toBeNull();
  });
});

describe('who may have khata', () => {
  const s = at([on('2026-12-02', 'credit', 150000)], '2026-12-05'); // owes 1,500 of 2,000
  it('active members up to the limit, exactly the limit included', () => {
    expect(checkKhata('active', s, 50000).ok).toBe(true);
    expect(checkKhata('active', s, 50001)).toEqual({ ok: false, reasons: ['limit'], collect: 1, canOverride: true });
  });
  it('never non-members, late-fee or ended members, and that cannot be overridden', () => {
    for (const st of ['none', 'grace', 'expired', 'cancelled'] as const) expect(checkKhata(st, s, 100)).toMatchObject({ ok: false, reasons: [st], canOverride: false });
  });
  it('late and over the limit: collect enough for both', () => {
    const late = at([on('2026-11-02', 'credit', 150000)], '2026-12-15');
    expect(checkKhata('active', late, 10000)).toMatchObject({ reasons: ['overdue'], collect: 150000 });
    expect(checkKhata('active', late, 220000)).toMatchObject({ reasons: ['overdue', 'limit'], collect: 170000 });
  });
  it('using an advance is not credit', () => {
    expect(checkKhata('none', at([on('2026-12-02', 'repayment', 5000)], '2026-12-05'), 5000).ok).toBe(true);
    expect(checkKhata('none', at([on('2026-12-02', 'repayment', 5000)], '2026-12-05'), 5001).ok).toBe(false);
  });
});

describe('on a bill', () => {
  let n = 0;
  let soap: Product;
  let asha: Customer;
  const today = istDate();
  beforeEach(async () => {
    await useTestDb(`test-khata-rules-${n++}`);
    await createShop({ name: 'Chaman', phone: '9876543210' });
    soap = await createProduct({ name_en: 'Soap', unit: 'pcs', selling_price: 10000, opening_stock: 500_000 });
    asha = await createCustomer({ name: 'Asha', phone: '9812345678' });
  });
  const buy = (rupees: number, o: { khataOverride?: boolean; cash?: number } = {}) => {
    const cash = (o.cash ?? 0) * 100;
    return checkout({ lines: addToCart([], soap, 'en', rupees * 10), customer_id: asha.id, khataOverride: o.khataOverride,
      payments: [{ method: 'cash', amount: cash }, { method: 'khata', amount: rupees * 100 - cash }] });
  };

  it('blocked for non-members, after the fee is late, and after it ended; nothing is saved', async () => {
    await expect(buy(100, { khataOverride: true })).rejects.toMatchObject({ check: { reasons: ['none'] } });
    await setMemberUntil(asha.id, addDays(today, -1));
    await expect(buy(100, { khataOverride: true })).rejects.toMatchObject({ check: { reasons: ['grace'] } });
    await setMemberUntil(asha.id, addDays(today, -10));
    await expect(buy(100, { khataOverride: true })).rejects.toMatchObject({ check: { reasons: ['expired'] } });
    expect(await db().bills.count()).toBe(0);
    expect((await db().products.get(soap.id))!.stock_qty).toBe(500_000);
    await recordRepayment(asha.id, 100, 'cash'); // payments are always taken
  });

  it('the shop limit counts when the customer has none; their own limit wins; part cash fits', async () => {
    await setMemberUntil(asha.id, addDays(today, 10));
    await buy(1500);
    await expect(buy(600)).rejects.toMatchObject({ check: { collect: 10000 } });
    await buy(600, { cash: 100 });
    expect(await customerBalance(asha.id)).toBe(200000);
    await updateCustomer(asha.id, { credit_limit: 300000 });
    await buy(1000);
    await updateCustomer(asha.id, { credit_limit: 0 });
    await expect(buy(100)).rejects.toThrow();
  });

  it('the owner\'s override works for the limit and is logged with the bill', async () => {
    await setMemberUntil(asha.id, addDays(today, 10));
    const { bill } = await buy(2500, { khataOverride: true });
    expect(await khataOverrides(asha.id)).toMatchObject([{ after: { bill_no: bill.bill_no, amount: 250000, balance_after: 250000, limit: 200000, reasons: ['limit'] } }]);
    await cancelBill(bill.id, 'wrong');
    await buy(100, { khataOverride: true }); // nothing in the way: not an override
    expect(await khataOverrides(asha.id)).toHaveLength(1);
  });

  it('late: stopped, override possible, starts again when the old bill is paid', async () => {
    await setMemberUntil(asha.id, addDays(today, 10));
    await tx(['khata_entries'], () => insert<KhataEntry>('khata_entries', { created_at: istDayRange(addDays(today, -45))[0], customer_id: asha.id, type: 'adjustment', amount: 85000, bill_id: null, method: null, note: 'old' }));
    await expect(buy(100)).rejects.toMatchObject({ check: { reasons: ['overdue'], collect: 85000 } });
    expect((await allKhata()).get(asha.id)!.state.remind).toBe('late');
    await markKhataReminded(asha.id);
    expect((await khataInfo(asha.id))!.state.remind).toBeNull();
    await buy(100, { khataOverride: true });
    await recordRepayment(asha.id, 85000, 'upi');
    await buy(100);
    expect(await customerBalance(asha.id)).toBe(20000);
  });

  it('a member who cancels gets no new khata at once, can still pay, and gets khata back with a new fee', async () => {
    await setMemberUntil(asha.id, addDays(today, 10));
    await buy(100);
    await cancelMembership(asha.id);
    expect((await memberInfo(asha.id)).status).toBe('active'); // member prices go on
    await expect(buy(100, { khataOverride: true })).rejects.toMatchObject({ check: { reasons: ['cancelled'], collect: 0, canOverride: false } });
    expect((await allKhata()).get(asha.id)!.status).toBe('cancelled');
    expect(await khataSummary()).toMatchObject({ members: 0, limits: 0, owed: 10000, owedByOthers: 10000 });
    await recordRepayment(asha.id, 10000, 'cash');
    const plan = await savePlan({ name: 'Monthly', monthly_fee: 29900, active: true });
    await recordFee({ customerId: asha.id, planId: plan.id, method: 'cash' });
    await buy(100);
  });

  it('settings are saved apart from the price rules, and checked', async () => {
    expect(await getKhataRules()).toEqual(R);
    await saveFeeGst(1800);
    const rules = await getRules();
    await saveKhataRules({ credit_limit_default: 50000, khata_bill_day: 25, khata_due_day: 5 });
    expect(await getKhataRules()).toEqual({ credit_limit_default: 50000, khata_bill_day: 25, khata_due_day: 5 });
    expect([await getRules(), await getFeeGst()]).toEqual([rules, 1800]);
    for (const bad of [{ credit_limit_default: -1 }, { khata_bill_day: 30 }, { khata_due_day: 0 }]) await expect(saveKhataRules({ ...R, ...bad })).rejects.toThrow();
  });

  it('reminder text has the bill and the date', () => {
    const v = { shop: 'Chaman', name: 'Asha', amount: '₹850.00', due: '10/12/2026', late: false };
    expect(khataBillText('en', v)).toContain('is ₹850.00. Please pay by 10/12/2026');
    expect(khataBillText('hi', { ...v, late: true })).toContain('10/12/2026');
  });
});
