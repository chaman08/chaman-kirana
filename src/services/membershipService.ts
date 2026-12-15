/** Pricing rules and who is a member. Works offline: everything is read from this phone. */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Customer, Membership, MembershipPayment, MembershipPlan, ShopRules } from '../db/types';
import { audit, getSetting, insert, nextCounter, softDelete, tx, update } from '../db/write';
import { istDate, nowIso, parseDate } from '../lib/dates';
import { publicCode } from '../lib/ids';
import { feePeriod, membershipStatus, reminderDue, type MemberStatus } from '../lib/membership';
import type { Paise } from '../lib/money';
import { billSavings, DEFAULT_RULES, type PricingRules } from '../lib/pricing';

export async function rulesRow(): Promise<ShopRules | undefined> {
  const id = await getSetting<string | null>('shop_id', null);
  return id ? db().shop_rules.get(id) : undefined;
}

export async function getRules(): Promise<PricingRules> {
  const r = await rulesRow();
  return r ? { perishable_margin_bp: r.perishable_margin_bp, member_round_to: r.member_round_to, grace_days: r.grace_days } : DEFAULT_RULES;
}

export function useRules(): PricingRules {
  return useLiveQuery(getRules, []) ?? DEFAULT_RULES;
}

export async function saveRules(rules: PricingRules): Promise<void> {
  const whole = (n: number, min: number, max: number) => Number.isSafeInteger(n) && n >= min && n <= max;
  if (!whole(rules.perishable_margin_bp, 0, 10000)) throw new Error('Margin must be 0 to 100%');
  if (rules.member_round_to !== 50 && rules.member_round_to !== 100) throw new Error('Rounding must be ₹0.50 or ₹1');
  if (!whole(rules.grace_days, 0, 31)) throw new Error('Grace days must be 0 to 31');
  await tx(['shop_rules', 'settings'], async () => {
    const shopId = await getSetting<string | null>('shop_id', null);
    if (!shopId) throw new Error('Shop is not set up yet');
    const before = await getRules();
    const row = await rulesRow();
    if (row) await update<ShopRules>('shop_rules', row, rules);
    else await insert<ShopRules>('shop_rules', { id: shopId, ...rules });
    await audit('shop_rules', shopId, 'pricing_rules_changed', before, rules);
  });
}

// ---------------------------------------------------------------- memberships

export interface MemberInfo { customerId: string; membership: Membership | null; status: MemberStatus }

/** If two phones each made one, the one paid for longest counts. */
function best(rows: Membership[]): Membership | null {
  return rows.filter((m) => !m.deleted).sort((a, b) => (a.paid_until < b.paid_until ? 1 : a.paid_until > b.paid_until ? -1 : a.id < b.id ? -1 : 1))[0] ?? null;
}

export async function memberInfo(customerId: string, today = istDate()): Promise<MemberInfo> {
  const membership = best(await db().memberships.where('customer_id').equals(customerId).toArray());
  return { customerId, membership, status: membershipStatus(membership, today, (await getRules()).grace_days) };
}

/** Status of every customer who is or was a member (for lists). */
export async function allMemberStatuses(today = istDate()): Promise<Map<string, { status: MemberStatus; cancelled: boolean }>> {
  const grace = (await getRules()).grace_days;
  const by = new Map<string, Membership[]>();
  for (const m of await db().memberships.toArray()) by.set(m.customer_id, [...(by.get(m.customer_id) ?? []), m]);
  const out = new Map<string, { status: MemberStatus; cancelled: boolean }>();
  for (const [id, rows] of by) { const m = best(rows); out.set(id, { status: membershipStatus(m, today, grace), cancelled: !!m?.cancelled_at }); }
  return out;
}

/** Set the paid-until date by hand, without a fee (corrections, or members from before the app). */
export async function setMemberUntil(customerId: string, paidUntil: string): Promise<Membership> {
  if (!parseDate(paidUntil)) throw new Error('Date is invalid');
  return tx(['memberships', 'customers', 'shop_rules', 'settings'], async () => {
    if (!(await db().customers.get(customerId))) throw new Error('Customer not found');
    const { membership: m } = await memberInfo(customerId);
    const saved = m
      ? await update<Membership>('memberships', m, { paid_until: paidUntil, cancelled_at: null, cycle_day: Number(paidUntil.slice(8)) })
      : await insert<Membership>('memberships', { customer_id: customerId, plan_id: null, start_date: istDate(), paid_until: paidUntil, cancelled_at: null, cycle_day: Number(paidUntil.slice(8)) });
    await ensureMemberCode(customerId);
    await audit('membership', saved.id, m ? 'member_until_changed' : 'member_added', m ? { paid_until: m.paid_until } : null, { paid_until: paidUntil });
    return saved;
  });
}

/** No refund: benefits last until the paid-until date, then stop without grace days. */
export async function cancelMembership(customerId: string): Promise<void> {
  await tx(['memberships', 'shop_rules', 'settings'], async () => {
    const { membership: m } = await memberInfo(customerId);
    if (!m || m.cancelled_at) return;
    await update<Membership>('memberships', m, { cancelled_at: nowIso() });
    await audit('membership', m.id, 'member_cancelled', null, { paid_until: m.paid_until });
  });
}

/** Every member gets a code, shown as a QR in their app. Call inside tx() with 'customers'. */
async function ensureMemberCode(customerId: string): Promise<void> {
  const c = await db().customers.get(customerId);
  if (c && !c.member_code) await update<Customer>('customers', c, { member_code: `CKM${publicCode(8)}` });
}

export const MEMBER_CODE = /^CKM[A-Z2-9]{8}$/;
export async function customerByMemberCode(code: string): Promise<Customer | undefined> {
  const c = await db().customers.where('member_code').equals(code.trim().toUpperCase()).first();
  return c && !c.deleted ? c : undefined;
}

// ---------------------------------------------------------------- plans

export async function listPlans(): Promise<MembershipPlan[]> {
  return (await db().membership_plans.toArray()).filter((p) => !p.deleted)
    .sort((a, b) => Number(b.active) - Number(a.active) || a.monthly_fee - b.monthly_fee || a.name.localeCompare(b.name));
}

/** Changing a fee only affects later payments: each payment keeps its own amount. */
export async function savePlan(input: { id?: string; name: string; monthly_fee: Paise; active: boolean }): Promise<MembershipPlan> {
  const name = input.name.trim().slice(0, 40);
  if (!name) throw new Error('Plan name is required');
  if (!Number.isSafeInteger(input.monthly_fee) || input.monthly_fee <= 0) throw new Error('Fee must be more than zero');
  return tx(['membership_plans'], async () => {
    const fields = { name, monthly_fee: input.monthly_fee, active: input.active };
    const old = input.id ? await db().membership_plans.get(input.id) : undefined;
    if (input.id && !old) throw new Error('Plan not found');
    const saved = old ? await update<MembershipPlan>('membership_plans', old, fields) : await insert<MembershipPlan>('membership_plans', fields);
    await audit('membership_plan', saved.id, old ? 'plan_changed' : 'plan_added', old ? { name: old.name, monthly_fee: old.monthly_fee, active: old.active } : null, fields);
    return saved;
  });
}

/** GST contained in the fee (0 = none). Kept apart from saveRules so one screen can't undo the other. */
export async function saveFeeGst(bp: number): Promise<void> {
  if (!Number.isSafeInteger(bp) || bp < 0 || bp > 10000) throw new Error('GST must be 0 to 100%');
  if (!(await rulesRow())) await saveRules(await getRules());
  await tx(['shop_rules', 'settings'], async () => {
    const row = await rulesRow();
    if (!row) throw new Error('Shop is not set up yet');
    await update<ShopRules>('shop_rules', row, { fee_gst_bp: bp });
    await audit('shop_rules', row.id, 'fee_gst_changed', { fee_gst_bp: row.fee_gst_bp ?? 0 }, { fee_gst_bp: bp });
  });
}
export async function getFeeGst(): Promise<number> {
  return (await rulesRow())?.fee_gst_bp ?? 0;
}

// ---------------------------------------------------------------- fee payments

const FEE_TABLES = ['memberships', 'membership_payments', 'membership_plans', 'customers', 'shops', 'shop_rules', 'settings'] as const;

/** Take one month's fee: extends the membership, gives a receipt number. All or nothing. */
export async function recordFee(input: { customerId: string; planId: string; method: 'cash' | 'upi' }): Promise<MembershipPayment> {
  return tx([...FEE_TABLES], async () => {
    const c = await db().customers.get(input.customerId);
    if (!c || c.deleted) throw new Error('Customer not found');
    const plan = await db().membership_plans.get(input.planId);
    if (!plan || plan.deleted) throw new Error('Plan not found');
    const rules = await rulesRow();
    const today = istDate();
    const { membership: m } = await memberInfo(c.id, today);
    const period = feePeriod(m, today, (await getRules()).grace_days);
    const fields = { plan_id: plan.id, paid_until: period.to, cancelled_at: null, cycle_day: period.cycleDay };
    const saved = m ? await update<Membership>('memberships', m, fields)
      : await insert<Membership>('memberships', { customer_id: c.id, start_date: today, ...fields });
    const payment = await insert<MembershipPayment>('membership_payments', {
      membership_id: saved.id, customer_id: c.id, plan_id: plan.id, receipt_no: await nextReceiptNo(today), amount: plan.monthly_fee,
      method: input.method, paid_on: today, period_from: period.from, period_to: period.to, note: plan.name,
      kind: 'fee', voids_id: null, prev_paid_until: m?.paid_until ?? null, prev_cancelled_at: m?.cancelled_at ?? null, gst_bp: rules?.fee_gst_bp ?? 0,
    });
    await ensureMemberCode(c.id);
    await audit('membership', saved.id, 'fee_paid', m ? { paid_until: m.paid_until } : null, { receipt_no: payment.receipt_no, amount: payment.amount, paid_until: period.to });
    return payment;
  });
}

async function nextReceiptNo(day: string): Promise<string> {
  const shopId = await getSetting<string | null>('shop_id', null);
  const prefix = (shopId ? (await db().shops.get(shopId))?.bill_prefix : '') || 'CK';
  const code = day.slice(2).replace(/-/g, '');
  const used = new Set((await db().membership_payments.where('paid_on').equals(day).toArray()).map((p) => p.receipt_no));
  for (;;) {
    const no = `${prefix}-M${code}-${String(await nextCounter(`fee_seq_${day}`)).padStart(2, '0')}`;
    if (!used.has(no)) return no;
  }
}

/**
 * Can this payment be undone? Only today's, and only the newest one of that member. After today the day's cash has been
 * counted with it. (Members who cancel get no refund: that is not this.)
 */
export function canVoid(p: MembershipPayment, all: readonly MembershipPayment[], today = istDate()): boolean {
  const open = all.filter((x) => x.customer_id === p.customer_id && x.kind !== 'void' && !all.some((v) => v.voids_id === x.id));
  const newest = open.reduce<MembershipPayment | null>((a, b) => (!a || b.created_at > a.created_at ? b : a), null);
  return p.kind !== 'void' && p.paid_on === today && newest?.id === p.id;
}

/** "I entered this by mistake": a second row cancels the first, and the membership goes back to what it was. */
export async function voidFee(paymentId: string): Promise<void> {
  await tx([...FEE_TABLES], async () => {
    const p = await db().membership_payments.get(paymentId);
    if (!p) throw new Error('Payment not found');
    if (!canVoid(p, await db().membership_payments.where('customer_id').equals(p.customer_id).toArray())) throw new Error('Only today\'s last payment can be undone');
    await insert<MembershipPayment>('membership_payments', {
      membership_id: p.membership_id, customer_id: p.customer_id, plan_id: p.plan_id, receipt_no: `${p.receipt_no}-X`, amount: p.amount, method: p.method,
      paid_on: p.paid_on, period_from: p.period_from, period_to: p.period_to, note: p.note, kind: 'void', voids_id: p.id,
      prev_paid_until: null, prev_cancelled_at: null, gst_bp: p.gst_bp ?? 0,
    });
    const m = await db().memberships.get(p.membership_id);
    if (m && p.prev_paid_until) {
      await update<Membership>('memberships', m, { paid_until: p.prev_paid_until, cancelled_at: p.prev_cancelled_at ?? null, 
        cycle_day: p.period_from === p.prev_paid_until ? m.cycle_day : Number(p.prev_paid_until.slice(8)) });
    } else if (m) await softDelete<Membership>('memberships', m);
    await audit('membership', p.membership_id, 'fee_undone', { receipt_no: p.receipt_no, amount: p.amount }, { paid_until: p.prev_paid_until ?? null });
  });
}

/** Newest first, with undone ones marked. */
export async function feeHistory(customerId: string): Promise<(MembershipPayment & { voided: boolean; canVoid: boolean })[]> {
  const all = (await db().membership_payments.where('customer_id').equals(customerId).toArray()).filter((p) => !p.deleted);
  const voided = new Set(all.map((p) => p.voids_id).filter(Boolean));
  return all.filter((p) => p.kind !== 'void').map((p) => ({ ...p, voided: voided.has(p.id), canVoid: canVoid(p, all) }))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

/** Fees taken in [from, to] (undone ones taken off), by method. */
export async function feesBetween(from: string, to: string): Promise<{ cash: Paise; upi: Paise }> {
  const out = { cash: 0, upi: 0 };
  for (const p of await db().membership_payments.where('paid_on').between(from, to, true, true).toArray()) {
    if (!p.deleted) out[p.method] += p.kind === 'void' ? -p.amount : p.amount;
  }
  return out;
}

// ---------------------------------------------------------------- members screen

/** What each member saved on bills dated `from` to `to` (by customer id). Same numbers as printed on the bills. */
export async function memberSavings(from: string, customerId?: string, to = '9999-12-31'): Promise<Map<string, Paise>> {
  const bills = (await (customerId ? db().bills.where('customer_id').equals(customerId) : db().bills.where('business_date').aboveOrEqual(from)).toArray())
    .filter((b) => b.price_tier === 'member' && b.customer_id && !b.deleted && (b.status === 'paid' || b.status === 'verified') && b.business_date >= from && b.business_date <= to);
  const items = bills.length ? await db().bill_items.where('bill_id').anyOf(bills.map((b) => b.id)).toArray() : [];
  const byBill = new Map<string, typeof items>();
  for (const i of items) if (!i.deleted) byBill.set(i.bill_id, [...(byBill.get(i.bill_id) ?? []), i]);
  const out = new Map<string, Paise>();
  for (const b of bills) {
    const s = billSavings(byBill.get(b.id) ?? [], 'member', b.grand_total, b.round_off !== 0 || b.grand_total % 100 === 0);
    out.set(b.customer_id!, (out.get(b.customer_id!) ?? 0) + s.saved);
  }
  return out;
}

export interface MemberRow { customer: Customer; membership: Membership; status: MemberStatus; savedMonth: Paise; remind: boolean }

/** Everyone who is or was a member: fee due first, then by name. */
export async function listMembers(today = istDate()): Promise<MemberRow[]> {
  const grace = (await getRules()).grace_days;
  const saved = await memberSavings(`${today.slice(0, 7)}-01`);
  const by = new Map<string, Membership[]>();
  for (const m of await db().memberships.toArray()) by.set(m.customer_id, [...(by.get(m.customer_id) ?? []), m]);
  const out: MemberRow[] = [];
  for (const customer of await db().customers.toArray()) {
    const membership = best(by.get(customer.id) ?? []);
    if (customer.deleted || !membership) continue;
    out.push({ customer, membership, status: membershipStatus(membership, today, grace), savedMonth: saved.get(customer.id) ?? 0, remind: reminderDue(membership, today, grace) });
  }
  return out.sort((a, b) => a.customer.name.localeCompare(b.customer.name));
}

export async function markReminded(membershipId: string, today = istDate()): Promise<void> {
  await tx(['memberships'], async () => {
    const m = await db().memberships.get(membershipId);
    if (m) await update<Membership>('memberships', m, { last_reminded_on: today });
  });
}

/** Pre-filled WhatsApp message. The owner reads it and presses send. */
export function feeReminderText(lang: 'en' | 'hi', v: { shop: string; name: string; fee: string; date: string; late: boolean; lastDay: string; upiId?: string }): string {
  const upi = v.upiId ? `\nUPI: ${v.upiId}` : '';
  const fee = v.fee ? ` ${v.fee}` : '';
  if (lang === 'hi') {
    return v.late
      ? `नमस्ते ${v.name} जी,\n${v.shop} की आपकी सदस्यता की फ़ीस${fee} ${v.date} को देनी थी। ${v.lastDay} तक सदस्य दाम मिलते रहेंगे, उसके बाद सामान्य दाम लगेंगे।${upi}\nधन्यवाद 🙏`
      : `नमस्ते ${v.name} जी,\n${v.shop} की आपकी सदस्यता ${v.date} तक है। सदस्य दाम जारी रखने के लिए अगले महीने की फ़ीस${fee} दे दें।${upi}\nधन्यवाद 🙏`;
  }
  return v.late
    ? `Namaste ${v.name} ji,\nYour membership fee${fee} at ${v.shop} was due on ${v.date}. You keep member prices until ${v.lastDay}; after that regular prices apply.${upi}\nThank you 🙏`
    : `Namaste ${v.name} ji,\nYour membership at ${v.shop} is paid until ${v.date}. Please pay next month's fee${fee} to keep your member prices.${upi}\nThank you 🙏`;
}
