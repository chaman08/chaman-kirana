/**
 * Reports → Membership: who is a member, fees, the target income, member and non-member sales, perishables, khata and savings.
 * Members and khata are as they stand today; fees, sales and savings are for one month.
 */
import { db } from '../db/db';
import type { ShopRules } from '../db/types';
import { audit, tx, update } from '../db/write';
import { istDate } from '../lib/dates';
import { DELIVERY_LINE } from '../lib/delivery';
import { inclusiveTax, type Paise } from '../lib/money';
import { DEFAULT_TARGET_INCOME, membersNeeded, type TargetResult } from '../lib/target';
import { allKhata, type KhataInfo } from './khataService';
import { feesBetween, getFeeGst, getRules, listMembers, listPlans, memberSavings, rulesRow, saveRules } from './membershipService';
import { billsBetween, itemCost, monthRange } from './reportService';

// ---------------------------------------------------------------- target income

export async function getTargetIncome(): Promise<Paise> {
  return (await rulesRow())?.target_income ?? DEFAULT_TARGET_INCOME;
}

export async function saveTargetIncome(target: Paise): Promise<void> {
  if (!Number.isSafeInteger(target) || target < 100 || target > 1_000_000_000) throw new Error('Target must be ₹1 to ₹1 crore');
  if (!(await rulesRow())) await saveRules(await getRules());
  await tx(['shop_rules', 'settings'], async () => {
    const row = await rulesRow();
    if (!row) throw new Error('Shop is not set up yet');
    await update<ShopRules>('shop_rules', row, { target_income: target });
    await audit('shop_rules', row.id, 'target_income_changed', { target_income: row.target_income ?? DEFAULT_TARGET_INCOME }, { target_income: target });
  });
}

// ---------------------------------------------------------------- sales

export interface SalesPart { bills: number; sales: Paise; margin: Paise }
export interface SalesSplit {
  /** Bills at member prices (active members and members in their grace days). */
  member: SalesPart;
  /** Every other bill. */
  regular: SalesPart;
  /** Delivery charges. They are already inside the sales and margins above. */
  delivery: Paise;
  /** Milk, vegetables and so on, sold to anyone. Already inside the numbers above. */
  perishables: { sales: Paise; margin: Paise };
  /** Lines sold without a known cost price: their whole price counts as margin, so the margin looks too high. */
  noCost: number;
}

/** Margin = what was paid − GST − cost, as everywhere in Reports. member + regular = all sales. */
export async function salesSplit(from: string, to: string): Promise<SalesSplit> {
  const bills = await billsBetween(from, to);
  const tier = new Map(bills.map((b) => [b.id, b.price_tier === 'member' ? 'member' as const : 'regular' as const]));
  const out: SalesSplit = {
    member: { bills: 0, sales: 0, margin: 0 }, regular: { bills: 0, sales: 0, margin: 0 },
    delivery: 0, perishables: { sales: 0, margin: 0 }, noCost: 0,
  };
  for (const b of bills) {
    const part = out[tier.get(b.id)!];
    part.bills += 1;
    part.sales += b.grand_total;
    part.margin += b.grand_total - b.tax_total;
  }
  const items = bills.length ? await db().bill_items.where('bill_id').anyOf(bills.map((b) => b.id)).toArray() : [];
  for (const it of items) {
    if (it.deleted) continue;
    const cost = itemCost(it);
    out[tier.get(it.bill_id)!].margin -= cost;
    if (!it.product_id && it.name_snapshot === DELIVERY_LINE) { out.delivery += it.line_total; continue; }
    if (it.cost_price_snapshot <= 0) out.noCost += 1;
    if (it.is_perishable) {
      out.perishables.sales += it.line_total;
      out.perishables.margin += it.line_total - inclusiveTax(it.line_total, it.gst_rate) - cost;
    }
  }
  return out;
}

// ---------------------------------------------------------------- khata

export interface KhataSummary {
  /** All money customers owe the shop. */
  owed: Paise;
  /** Money paid in advance, not taken off `owed`. */
  advance: Paise;
  /** Who may use khata now (active members who did not cancel), their limits added up, and how much of that they can still use. */
  members: number;
  limits: Paise;
  left: Paise;
  /** Owed by people who can't take new khata (not a member, fee late, cancelled, or ended). */
  owedByOthers: Paise;
  overLimit: number;
  overdue: { total: Paise; rows: KhataInfo[] };
}

export async function khataSummary(today = istDate()): Promise<KhataSummary> {
  const out: KhataSummary = { owed: 0, advance: 0, members: 0, limits: 0, left: 0, owedByOthers: 0, overLimit: 0, overdue: { total: 0, rows: [] } };
  for (const k of (await allKhata(today)).values()) {
    const { balance, limit, left, overdue } = k.state;
    if (balance > 0) out.owed += balance; else out.advance -= balance;
    if (k.status === 'active') {
      out.members += 1;
      out.limits += limit;
      out.left += Math.min(limit, left); // an advance does not make the limit itself bigger
      if (balance > limit) out.overLimit += 1;
    } else if (balance > 0) out.owedByOthers += balance;
    if (overdue > 0) { out.overdue.total += overdue; out.overdue.rows.push(k); }
  }
  out.overdue.rows.sort((a, b) => b.state.overdue - a.state.overdue || a.customer.name.localeCompare(b.customer.name));
  return out;
}

// ---------------------------------------------------------------- the whole report

export interface MemberReport {
  counts: { active: number; grace: number; expired: number; /** Of the active ones: cancelled, so they will not pay again. */ leaving: number };
  target: TargetResult;
  /** The fee contains GST. */
  gst: boolean;
  fees: { cash: Paise; upi: Paise; total: Paise };
  sales: SalesSplit;
  saved: Paise;
  khata: KhataSummary;
}

export async function memberReport(month = istDate().slice(0, 7), today = istDate()): Promise<MemberReport> {
  const [from, to] = monthRange(month);
  const rows = await listMembers(today);
  const plans = await listPlans();
  const feeOf = new Map(plans.map((p) => [p.id, p.monthly_fee]));
  const running = rows.filter((r) => r.status === 'active' || r.status === 'grace');
  const paying = running.filter((r) => !r.membership.cancelled_at);
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const fees = await feesBetween(from, to);
  let saved = 0;
  for (const v of (await memberSavings(from, undefined, to)).values()) saved += v;
  return {
    counts: { active: count('active'), grace: count('grace'), expired: count('expired'), leaving: running.length - paying.length },
    target: membersNeeded({
      target: await getTargetIncome(), gstBp: await getFeeGst(),
      activeFees: plans.filter((p) => p.active).map((p) => p.monthly_fee),
      memberFees: paying.map((r) => feeOf.get(r.membership.plan_id ?? '') ?? null),
    }),
    gst: (await getFeeGst()) > 0,
    fees: { ...fees, total: fees.cash + fees.upi },
    sales: await salesSplit(from, to),
    saved,
    khata: await khataSummary(today),
  };
}
