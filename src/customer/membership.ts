/**
 * This customer's membership, as the shop's cloud sees it. Kept on the phone so member prices show at once and offline.
 * It only decides what is shown: check_cart and place_order work out the real price from the dates in the database.
 */
import { istDate } from '../lib/dates';
import type { Paise } from '../lib/money';
import { hasSession, rpcAuth } from './auth';
import type { CatalogueItem } from './catalogue';

export interface JoinStatus { kind: 'join' | 'link'; status: 'pending' | 'rejected'; reason: string; created_at: string; fee: Paise | null }
export interface Membership {
  status: 'none' | 'active' | 'grace' | 'expired';
  linked: boolean;
  start_date?: string; paid_until?: string;
  member_until?: string; // last day with member prices (paid until + grace days)
  cancelled?: boolean; plan_name?: string | null; monthly_fee?: Paise | null; member_code?: string | null;
  saved_month?: Paise; saved_total?: Paise;
  request: JoinStatus | null;
}
export interface Plan { id: string; name: string; monthly_fee: Paise }

const KEY = 'ckc.member.v1';

export function cachedMembership(): Membership | null {
  if (!hasSession()) return null;
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Membership | null; } catch { return null; }
}
export function cacheMembership(m: Membership | null) {
  try { if (m) localStorage.setItem(KEY, JSON.stringify(m)); else localStorage.removeItem(KEY); } catch { /* private mode */ }
}
/** Null for someone who has no account yet. Never creates an account just to look. */
export async function fetchMembership(shopId: string): Promise<Membership | null> {
  return hasSession() ? rpcAuth<Membership | null>('my_membership', { p_shop: shopId }) : null;
}

export function isMember(m: Membership | null, today = istDate()): boolean {
  return !!m?.member_until && m.status !== 'none' && today <= m.member_until;
}

/** For a member, the member price becomes the price everywhere (lists, product, cart, scan); the regular one is kept to strike through. */
export function priceFor(items: readonly CatalogueItem[], member: boolean): CatalogueItem[] {
  if (!member) return [...items];
  return items.map((i) => (i.member_price !== undefined && i.member_price < i.selling_price ? { ...i, selling_price: i.member_price, regular_price: i.selling_price } : i));
}

export interface Example { items: CatalogueItem[]; regular: Paise; member: Paise }

/** A true example from today's shelf: the three items in stock on which a member saves most. Null when there is nothing to show. */
export function savingsExample(items: readonly CatalogueItem[]): Example | null {
  const regularOf = (i: CatalogueItem) => i.regular_price ?? i.selling_price;
  const saves = (i: CatalogueItem) => regularOf(i) - (i.member_price ?? regularOf(i));
  const best = items.filter((i) => i.availability !== 'out' && saves(i) > 0).sort((a, b) => saves(b) - saves(a) || a.name_en.localeCompare(b.name_en)).slice(0, 3);
  if (!best.length) return null;
  return { items: best, regular: best.reduce((s, i) => s + regularOf(i), 0), member: best.reduce((s, i) => s + i.member_price!, 0) };
}

