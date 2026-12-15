import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import type { Customer, Product } from '../../src/db/types';
import { addDays, istDate } from '../../src/lib/dates';
import { membershipStatus, tierOf } from '../../src/lib/membership';
import { autoMemberPrice, billSavings, DEFAULT_RULES, memberPriceOf, priceFor, priceWarnings, repriceLines, type PricedItem } from '../../src/lib/pricing';
import { addToCart, checkout, getBillFull, PriceTierError, savingsOf } from '../../src/services/billService';
import { createCustomer } from '../../src/services/customerService';
import { allMemberStatuses, cancelMembership, getRules, memberInfo, saveRules, setMemberUntil } from '../../src/services/membershipService';
import { createProduct } from '../../src/services/productService';
import { createShop } from '../../src/services/shopService';

const item = (o: Partial<PricedItem> = {}): PricedItem => ({ purchase_price: 800, selling_price: 1000, unit: 'pcs', ...o });
const R = DEFAULT_RULES; // 5% on perishables, round up to 50 paise

describe('member price', () => {
  it('is the cost price, rounded up and never below cost', () => {
    expect(autoMemberPrice(item(), R)).toBe(800);
    expect(autoMemberPrice(item({ purchase_price: 801 }), R)).toBe(850);
    expect(autoMemberPrice(item({ purchase_price: 801 }), { ...R, member_round_to: 100 })).toBe(900);
    for (let cost = 1; cost < 3000; cost += 7) {
      const m = autoMemberPrice(item({ purchase_price: cost, is_perishable: cost % 2 === 0 }), R)!;
      expect(m).toBeGreaterThanOrEqual(cost);
      expect(m % 50).toBe(0);
    }
  });

  it('perishable: cost plus the shop margin, or the margin of the item', () => {
    expect(autoMemberPrice(item({ purchase_price: 2000, is_perishable: true }), R)).toBe(2100);
    expect(autoMemberPrice(item({ purchase_price: 2720, is_perishable: true }), R)).toBe(2900); // 28.56 → 29.00
    expect(autoMemberPrice(item({ purchase_price: 2000, is_perishable: true, perishable_margin_bp: 1000 }), R)).toBe(2200);
    expect(autoMemberPrice(item({ purchase_price: 2000, is_perishable: true, perishable_margin_bp: 0 }), R)).toBe(2000);
    expect(autoMemberPrice(item({ purchase_price: 2000, perishable_margin_bp: 1000 }), R)).toBe(2000); // not perishable: no margin
  });

  it('priced per gram: only rounded to the paisa', () => {
    expect(autoMemberPrice(item({ unit: 'g', purchase_price: 6, selling_price: 8 }), R)).toBe(6);
  });

  it('a typed price wins; never more than regular; regular when the cost is not known', () => {
    expect(memberPriceOf(item({ member_price: 925 }), R)).toBe(925);
    expect(memberPriceOf(item({ member_price: 1200 }), R)).toBe(1000);
    expect(memberPriceOf(item({ purchase_price: 0 }), R)).toBe(1000);
  });

  it('warns the owner', () => {
    expect(priceWarnings(item(), R)).toEqual([]);
    expect(priceWarnings(item({ member_price: 1200 }), R)).toEqual(['memberAboveRegular']);
    expect(priceWarnings(item({ selling_price: 700 }), R)).toEqual(['memberAboveRegular', 'regularBelowCost']);
    expect(priceWarnings(item({ member_price: 700 }), R)).toEqual(['memberBelowCost']);
  });
});

describe('who gets which price', () => {
  const m = { start_date: '2026-11-15', paid_until: '2026-12-15', cancelled_at: null };
  const price = (x: Parameters<typeof membershipStatus>[0], day: string) => priceFor(item(), R, tierOf(membershipStatus(x, day, 3)));

  it('member, non-member, grace, expired', () => {
    expect(price(null, '2026-12-15')).toBe(1000);
    expect(price(m, '2026-11-14')).toBe(1000); // not started
    expect(price(m, '2026-12-15')).toBe(800);  // the last paid day counts
    expect(membershipStatus(m, '2026-12-16', 3)).toBe('grace');
    expect(price(m, '2026-12-18')).toBe(800);  // last grace day
    expect(membershipStatus(m, '2026-12-19', 3)).toBe('expired');
    expect(price(m, '2026-12-19')).toBe(1000);
  });

  it('cancelled: benefits until the paid date, no grace days', () => {
    const c = { ...m, cancelled_at: '2026-12-01T00:00:00Z' };
    expect(price(c, '2026-12-15')).toBe(800);
    expect(membershipStatus(c, '2026-12-16', 3)).toBe('expired');
  });
});

describe('you saved', () => {
  const line = { qty: 2000, discount: 0, regular_price: 1000, member_price: 800 };
  it('regular minus saved is exactly what they pay, with rounding', () => {
    expect(billSavings([{ ...line, unit_price: 800 }], 'member', 1600, true)).toEqual({ regularTotal: 2000, saved: 400, memberWouldSave: 0 });
    const s = billSavings([{ qty: 333, discount: 0, regular_price: 4999, member_price: 4111, unit_price: 4111 }], 'member', 1400, true);
    expect(s.regularTotal - s.saved).toBe(1400);
  });
  it('tells a non-member what they would have saved, but not on a price typed by hand', () => {
    expect(billSavings([{ ...line, unit_price: 1000 }], 'regular', 2000, true).memberWouldSave).toBe(400);
    expect(billSavings([{ ...line, unit_price: 900, price_edited: true }], 'regular', 1800, true).memberWouldSave).toBe(0);
  });
});

describe('billing', () => {
  let n = 0;
  let soap: Product;
  let asha: Customer;
  beforeEach(async () => {
    await useTestDb(`test-pricing-${n++}`);
    await createShop({ name: 'T', phone: '9876543210' });
    soap = await createProduct({ name_en: 'Soap', unit: 'pcs', selling_price: 3800, purchase_price: 3310, opening_stock: 20000 });
    asha = await createCustomer({ name: 'Asha', phone: '9822000001' });
  });
  const member = async () => ({ rules: await getRules(), tier: 'member' as const });

  it('a member bill stores both prices and the saving', async () => {
    await setMemberUntil(asha.id, addDays(istDate(), 30));
    const lines = addToCart(addToCart([], soap, 'en', undefined, await member()), soap, 'en', undefined, await member());
    expect(lines).toHaveLength(1); // still stacks
    const { bill, items } = await checkout({ lines, customer_id: asha.id, payments: [{ method: 'cash', amount: 6700 }] });
    expect(bill).toMatchObject({ price_tier: 'member', grand_total: 6700 }); // 2 × 33.50
    expect(items[0]).toMatchObject({ unit_price: 3350, regular_price: 3800, member_price: 3350, cost_price_snapshot: 3310 });
    expect(savingsOf((await getBillFull(bill.id))!)).toEqual({ regularTotal: 7600, saved: 900, memberWouldSave: 0 });
  });

  it('a walk-in pays the regular price and sees what a member would save', async () => {
    const { bill, items } = await checkout({ lines: addToCart([], soap), payments: [{ method: 'cash', amount: 3800 }] });
    expect(bill.price_tier).toBe('regular');
    expect(savingsOf({ bill, items }).memberWouldSave).toBe(400); // 38 − 33.50 rounded to 34
  });

  it('member prices are refused when the customer is not a member (any more)', async () => {
    const lines = addToCart([], soap, 'en', undefined, await member());
    const pay = { lines, payments: [{ method: 'cash' as const, amount: 3400 }] };
    await expect(checkout(pay)).rejects.toBeInstanceOf(PriceTierError);
    await expect(checkout({ ...pay, customer_id: asha.id })).rejects.toBeInstanceOf(PriceTierError);
    await setMemberUntil(asha.id, addDays(istDate(), -4)); // one day past the 3 grace days
    await expect(checkout({ ...pay, customer_id: asha.id })).rejects.toBeInstanceOf(PriceTierError);
    expect(await db().bills.count()).toBe(0);
    await setMemberUntil(asha.id, addDays(istDate(), -3)); // last grace day
    expect((await checkout({ ...pay, customer_id: asha.id })).bill.price_tier).toBe('member');
  });

  it('changing the customer changes the prices, except one typed by the owner', () => {
    const [a] = addToCart([], soap);
    const typed = { ...a!, key: 'typed', unit_price: 3000, price_edited: true };
    const before = [a!, typed];
    const asMember = repriceLines(before, 'member');
    expect(asMember.map((l) => l.unit_price)).toEqual([3350, 3000]);
    expect(repriceLines(asMember, 'regular').map((l) => l.unit_price)).toEqual([3800, 3000]);
    expect(repriceLines(before, 'regular')).toBe(before); // nothing to do: same list
  });

  it('cancel keeps the member until the paid date; rules are saved and checked', async () => {
    const until = addDays(istDate(), 10);
    await setMemberUntil(asha.id, until);
    await cancelMembership(asha.id);
    expect(await memberInfo(asha.id)).toMatchObject({ status: 'active', membership: { paid_until: until } });
    expect((await memberInfo(asha.id, addDays(until, 1))).status).toBe('expired');
    expect((await allMemberStatuses()).get(asha.id)).toEqual({ status: 'active', cancelled: true });

    await saveRules({ perishable_margin_bp: 800, member_round_to: 100, grace_days: 5 });
    expect(await getRules()).toEqual({ perishable_margin_bp: 800, member_round_to: 100, grace_days: 5 });
    await expect(saveRules({ perishable_margin_bp: 800, member_round_to: 10, grace_days: 5 })).rejects.toThrow(/Rounding/);
  });
});
