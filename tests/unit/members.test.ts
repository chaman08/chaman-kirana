import { beforeEach, describe, expect, it } from 'vitest';
import type { CatalogueItem } from '../../src/customer/catalogue';
import { isMember, priceFor as shownPrices, savingsExample } from '../../src/customer/membership';
import { db, useTestDb } from '../../src/db/db';
import type { Customer, MembershipPlan } from '../../src/db/types';
import { translate } from '../../src/i18n/i18n';
import { addDays, istDate } from '../../src/lib/dates';
import { feePeriod, nextMonth, reminderDue } from '../../src/lib/membership';
import { addToCart, checkout } from '../../src/services/billService';
import { createCustomer } from '../../src/services/customerService';
import { cancelMembership, customerByMemberCode, feeHistory, feeReminderText, getFeeGst, getRules, listMembers, listPlans, markReminded, MEMBER_CODE, memberInfo,
  memberSavings, recordFee, saveFeeGst, savePlan, setMemberUntil, voidFee } from '../../src/services/membershipService';
import { createProduct } from '../../src/services/productService';
import { cashFlowFor } from '../../src/services/reportService';
import { createShop, getShop } from '../../src/services/shopService';
import { feeReceiptRows } from '../../src/features/members/FeeReceipt';
import { rowsToText } from '../../src/features/billing/receipt';

const m = (o: Partial<{ start_date: string; paid_until: string; cancelled_at: string | null; cycle_day: number | null; last_reminded_on: string | null }> = {}) =>
  ({ start_date: '2026-11-15', paid_until: '2026-12-15', cancelled_at: null, cycle_day: 15, ...o });

describe('which month a fee pays for', () => {
  it('a month ends on the same date; short months use their last day and then recover', () => {
    expect(nextMonth('2026-12-15', 15)).toBe('2027-01-15');
    expect(nextMonth('2027-01-31', 31)).toBe('2027-02-28');
    expect(nextMonth('2027-02-28', 31)).toBe('2027-03-31');
    expect(nextMonth('2028-01-30', 30)).toBe('2028-02-29');
  });
  it('new, early, late in the grace days, and after it ended', () => {
    expect(feePeriod(null, '2026-12-10', 3)).toEqual({ from: '2026-12-10', to: '2027-01-10', cycleDay: 10 });
    expect(feePeriod(m(), '2026-12-10', 3)).toEqual({ from: '2026-12-15', to: '2027-01-15', cycleDay: 15 }); // early loses nothing
    expect(feePeriod(m(), '2026-12-18', 3)).toMatchObject({ from: '2026-12-15', to: '2027-01-15' });         // grace: from the old due date
    expect(feePeriod(m(), '2026-12-19', 3)).toMatchObject({ from: '2026-12-19', to: '2027-01-19' });         // ended: from today
    expect(feePeriod(m({ cancelled_at: 'x' }), '2026-12-16', 3)).toMatchObject({ from: '2026-12-16' });      // cancelled: no grace days
  });
  it('one reminder from 3 days before, one more from the due date, none after it ended or when cancelled', () => {
    expect(reminderDue(m(), '2026-12-11', 3)).toBe(false);
    expect(reminderDue(m(), '2026-12-12', 3)).toBe(true);
    expect(reminderDue(m({ last_reminded_on: '2026-12-12' }), '2026-12-14', 3)).toBe(false);
    expect(reminderDue(m({ last_reminded_on: '2026-12-12' }), '2026-12-15', 3)).toBe(true);
    expect(reminderDue(m({ last_reminded_on: '2026-12-15' }), '2026-12-17', 3)).toBe(false);
    expect(reminderDue(m(), '2026-12-19', 3)).toBe(false);
    expect(reminderDue(m({ cancelled_at: 'x' }), '2026-12-15', 3)).toBe(false);
  });
});

describe('taking fees', () => {
  const today = istDate();
  let plan: MembershipPlan;
  let asha: Customer;
  let run = 0;
  beforeEach(async () => {
    await useTestDb(`test-members-${run++}`);
    await createShop({ name: 'Chaman Kirana Stores', phone: '9876543210' });
    plan = await savePlan({ name: 'Monthly', monthly_fee: 29900, active: true });
    asha = await createCustomer({ name: 'Asha', phone: '9812345678' });
  });
  const pay = (method: 'cash' | 'upi' = 'cash') => recordFee({ customerId: asha.id, planId: plan.id, method });

  it('the first fee makes a member with a code, a receipt number and one month', async () => {
    const p = await pay();
    expect(p).toMatchObject({ amount: 29900, kind: 'fee', gst_bp: 0, period_from: today, period_to: nextMonth(today, Number(today.slice(8))) });
    expect(p.receipt_no).toBe(`CK-M${today.slice(2).replace(/-/g, '')}-01`);
    expect(await memberInfo(asha.id)).toMatchObject({ status: 'active', membership: { paid_until: p.period_to } });
    const code = (await db().customers.get(asha.id))!.member_code!;
    expect(code).toMatch(MEMBER_CODE);
    expect((await customerByMemberCode(code.toLowerCase()))?.id).toBe(asha.id);
    const second = await pay('upi');
    expect(second.receipt_no).toMatch(/-02$/);
    expect(second.period_from).toBe(p.period_to);
  });

  it('undo: only today\'s newest payment; everything goes back, and both rows stay on record', async () => {
    const a = await pay();
    const b = await pay();
    await expect(voidFee(a.id)).rejects.toThrow(/last payment/);
    await voidFee(b.id);
    expect((await memberInfo(asha.id)).membership!.paid_until).toBe(a.period_to);
    await expect(voidFee(b.id)).rejects.toThrow();
    await voidFee(a.id);
    expect((await memberInfo(asha.id)).status).toBe('none');
    expect((await feeHistory(asha.id)).map((x) => [x.voided, x.canVoid])).toEqual([[true, false], [true, false]]);
    expect(await db().membership_payments.count()).toBe(4);
    expect((await cashFlowFor(today)).cash_fees).toBe(0);
  });

  it('paying again after cancelling makes the membership run on; undoing it brings the cancellation back', async () => {
    await setMemberUntil(asha.id, addDays(today, 5));
    await cancelMembership(asha.id);
    const p = await pay();
    expect(p.period_from).toBe(addDays(today, 5));
    expect((await memberInfo(asha.id)).membership!.cancelled_at).toBeNull();
    await voidFee(p.id);
    expect((await memberInfo(asha.id)).membership).toMatchObject({ paid_until: addDays(today, 5), cancelled_at: expect.any(String) });
  });

  it('cash fees are in the day\'s cash; UPI fees are not', async () => {
    const before = (await cashFlowFor(today)).expected_cash;
    await pay('cash'); await pay('upi');
    const f = await cashFlowFor(today);
    expect(f.cash_fees).toBe(29900);
    expect(f.expected_cash).toBe(before + 29900);
  });

  it('a new fee applies to later payments only; bad plans are refused', async () => {
    const p = await pay();
    await savePlan({ id: plan.id, name: 'Monthly', monthly_fee: 49900, active: false });
    expect((await db().membership_payments.get(p.id))!.amount).toBe(29900);
    expect((await listPlans())[0]).toMatchObject({ monthly_fee: 49900, active: false });
    await expect(savePlan({ name: 'Free', monthly_fee: 0, active: true })).rejects.toThrow(/Fee/);
    await expect(savePlan({ name: ' ', monthly_fee: 100, active: true })).rejects.toThrow(/name/);
  });

  it('receipt: no tax line by default; with GST on, the fee stays the same and the tax inside it is shown', async () => {
    const t = (k: string, v?: Record<string, string | number>) => translate('en', k, v);
    const shop = { ...(await getShop())!, gstin: '27ABCDE1234F1Z5' };
    const plain = rowsToText(feeReceiptRows(t, shop, await pay(), 'Asha'));
    expect(plain).toContain('₹299.00');
    expect(plain).not.toMatch(/GST/);
    const rules = await getRules();
    await saveFeeGst(1800);
    expect(await getFeeGst()).toBe(1800);
    expect(await getRules()).toEqual(rules);
    const taxed = rowsToText(feeReceiptRows(t, shop, await pay(), 'Asha'));
    expect(taxed).toContain('GSTIN: 27ABCDE1234F1Z5');
    expect(taxed).toContain('Fee before GST: ₹253.39');
    expect(taxed).toContain('GST 18%: ₹45.61');
    expect(taxed).toContain('*TOTAL: ₹299.00*');
  });

  it('the members list shows savings from bills, and who needs a reminder', async () => {
    const soap = await createProduct({ name_en: 'Soap', unit: 'pcs', selling_price: 4000, purchase_price: 3000, opening_stock: 10_000 });
    await setMemberUntil(asha.id, addDays(today, 2));
    const pricing = { rules: await getRules(), tier: 'member' as const };
    await checkout({ lines: addToCart([], soap, 'en', undefined, pricing), payments: [{ method: 'cash', amount: 3000 }], customer_id: asha.id });
    expect((await memberSavings(today)).get(asha.id)).toBe(1000);
    const [row] = await listMembers();
    expect(row).toMatchObject({ status: 'active', savedMonth: 1000, remind: true });
    await markReminded(row!.membership.id);
    expect((await listMembers())[0]!.remind).toBe(false);
    const v = { shop: 'Chaman', name: 'Asha', fee: '₹299', date: '17/12/2026', late: false, lastDay: '20/12/2026' };
    expect(feeReminderText('en', v)).toContain('paid until 17/12/2026');
    expect(feeReminderText('hi', { ...v, late: true })).toContain('20/12/2026');
  });
});

describe('what the customer sees', () => {
  const item = (o: Partial<CatalogueItem>): CatalogueItem => ({ id: 'a', name_en: 'A', name_hi: '', search_keys: [], barcodes: [], category_id: null, unit: 'pcs', is_loose: false,
    selling_price: 1000, mrp: 1200, availability: 'in', image_path: null, offer_label: '', has_offer: false, shelf_no: null, member_price: 800, ...o });

  it('members see the member price with the regular one kept; nobody else does', () => {
    expect(shownPrices([item({})], true)[0]).toMatchObject({ selling_price: 800, regular_price: 1000 });
    expect(shownPrices([item({})], false)[0]).toEqual(item({}));
    expect(shownPrices([item({ member_price: 1000 })], true)[0]!.regular_price).toBeUndefined();
    expect(shownPrices([item({ member_price: undefined })], true)[0]!.selling_price).toBe(1000);
  });
  it('a saved membership stops giving member prices after its last day, even offline', () => {
    const me = { status: 'active' as const, linked: true, member_until: '2026-12-18', request: null };
    expect(isMember(me, '2026-12-18')).toBe(true);
    expect(isMember(me, '2026-12-19')).toBe(false);
    expect(isMember(null)).toBe(false);
  });
  it('the savings example uses real items in stock, the biggest savings first', () => {
    const items = [item({ id: '1', member_price: 990 }), item({ id: '2', member_price: 500, availability: 'out' }), item({ id: '3', member_price: 700 })];
    expect(savingsExample(items)).toMatchObject({ regular: 2000, member: 1690, items: [{ id: '3' }, { id: '1' }] });
    expect(savingsExample(shownPrices(items, true))).toMatchObject({ regular: 2000, member: 1690 });
    expect(savingsExample([item({ member_price: 1000 })])).toBeNull();
  });
});
