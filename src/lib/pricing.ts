/**
 * Two prices per item: regular (everyone) and member. Whole paise, no floating point.
 * The cloud has the same rules in supabase/migrations/0014_membership_pricing.sql; a test checks that they agree.
 */
import { assertInt, priceTimesQty, roundToRupee, type Milli, type Paise } from './money';
import type { Unit } from './qty';

export type PriceTier = 'regular' | 'member';

export interface PricingRules {
  /** Margin on perishables for members, in basis points (5% = 500). An item can have its own. */
  perishable_margin_bp: number;
  /** Automatic member prices are rounded UP to this many paise (50 or 100). */
  member_round_to: number;
  /** Days after the paid-until date that a member still gets member prices. */
  grace_days: number;
}
export const DEFAULT_RULES: PricingRules = { perishable_margin_bp: 500, member_round_to: 50, grace_days: 3 };

export interface PricedItem {
  purchase_price: Paise; // cost
  selling_price: Paise;  // regular price
  unit: Unit;
  /** null/undefined = automatic. */
  member_price?: Paise | null;
  is_perishable?: boolean;
  /** null/undefined = the shop's default margin. */
  perishable_margin_bp?: number | null;
}

function ceilDiv(n: number, d: number): number {
  assertInt(n, 'amount');
  const r = n % d;
  return (n - r) / d + (r > 0 ? 1 : 0);
}

/** Cost (perishable: cost + margin) rounded up. null when the cost is not known. */
export function autoMemberPrice(p: PricedItem, rules: PricingRules): Paise | null {
  if (p.purchase_price <= 0) return null;
  const base = p.is_perishable
    ? ceilDiv(p.purchase_price * (10000 + (p.perishable_margin_bp ?? rules.perishable_margin_bp)), 10000)
    : p.purchase_price;
  // Items priced per gram or ml: 50 paise would be many times the price, so only whole paise there.
  const step = p.unit === 'g' || p.unit === 'ml' ? 1 : rules.member_round_to;
  return ceilDiv(base, step) * step;
}

/** What a member pays. Never more than the regular price; the regular price when the cost is not known. */
export function memberPriceOf(p: PricedItem, rules: PricingRules): Paise {
  return Math.min(p.selling_price, p.member_price ?? autoMemberPrice(p, rules) ?? p.selling_price);
}

export function priceFor(p: PricedItem, rules: PricingRules, tier: PriceTier): Paise {
  return tier === 'member' ? memberPriceOf(p, rules) : p.selling_price;
}

export type PriceWarning = 'memberAboveRegular' | 'regularBelowCost' | 'memberBelowCost';

export function priceWarnings(p: PricedItem, rules: PricingRules): PriceWarning[] {
  const out: PriceWarning[] = [];
  const member = p.member_price ?? autoMemberPrice(p, rules);
  if (member !== null && member > p.selling_price) out.push('memberAboveRegular');
  if (p.purchase_price > 0 && p.selling_price < p.purchase_price) out.push('regularBelowCost');
  if (p.purchase_price > 0 && p.member_price != null && p.member_price < p.purchase_price) out.push('memberBelowCost');
  return out;
}

// ---------------------------------------------------------------- lines on an open bill

export interface TierLine {
  unit_price: Paise;
  /** Both prices when the item was added. Missing on bills put on hold before member prices existed. */
  regular_price?: Paise;
  member_price?: Paise;
  /** The owner typed a price for this line: keep it whoever the customer is. */
  price_edited?: boolean;
}

/** Give every line the price for this tier. Returns the same array when nothing changes. */
export function repriceLines<T extends TierLine>(lines: T[], tier: PriceTier): T[] {
  let changed = false;
  const next = lines.map((l) => {
    const want = tierPrice(l, tier);
    if (want === null || want === l.unit_price) return l;
    changed = true;
    return { ...l, unit_price: want };
  });
  return changed ? next : lines;
}

/** The price this line should have, or null if it has its own (typed by hand, or from before member prices). */
export function tierPrice(l: TierLine, tier: PriceTier): Paise | null {
  if (l.price_edited || l.regular_price === undefined || l.member_price === undefined) return null;
  return tier === 'member' ? l.member_price : l.regular_price;
}

// ---------------------------------------------------------------- "You saved"

export interface SavingsLine {
  unit_price: Paise;
  qty: Milli;
  discount: Paise;
  regular_price?: Paise | null;
  member_price?: Paise | null;
  price_edited?: boolean;
}
export interface BillSavings {
  /** Member bill: what it would cost at regular prices. saved = regularTotal − what they pay. */
  regularTotal: Paise;
  saved: Paise;
  /** Regular bill: how much less a member would have paid. */
  memberWouldSave: Paise;
}

const lineTotal = (l: SavingsLine): Paise => Math.max(0, priceTimesQty(l.unit_price, l.qty) - Math.max(0, l.discount));

/** How much one line of a member's bill is below the regular price. */
export function lineSaved(l: SavingsLine): Paise {
  return l.regular_price == null ? 0 : Math.max(0, priceTimesQty(l.regular_price, l.qty) - lineTotal(l));
}

/** Both totals are rounded like the bill itself, so regular − saved is exactly what the customer pays. */
export function billSavings(lines: readonly SavingsLine[], tier: PriceTier, grandTotal: Paise, roundOff: boolean): BillSavings {
  const round = (n: Paise) => (roundOff ? roundToRupee(n).total : n);
  if (tier === 'member') {
    const regularTotal = Math.max(grandTotal, round(lines.reduce((s, l) => s + lineTotal(l) + lineSaved(l), 0)));
    return { regularTotal, saved: regularTotal - grandTotal, memberWouldSave: 0 };
  }
  const asMember = lines.reduce((s, l) => {
    const now = lineTotal(l);
    return s + (l.price_edited || l.member_price == null ? now : Math.min(now, priceTimesQty(l.member_price, l.qty)));
  }, 0);
  return { regularTotal: grandTotal, saved: 0, memberWouldSave: Math.max(0, grandTotal - round(asMember)) };
}
