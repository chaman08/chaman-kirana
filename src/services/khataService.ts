/** Khata rules of this shop, and where each customer stands. The rules themselves are in lib/khata.ts. */
import { db } from '../db/db';
import type { AuditEntry, Customer, KhataEntry, ShopRules } from '../db/types';
import { audit, tx, update } from '../db/write';
import { istDate } from '../lib/dates';
import { checkKhata, DEFAULT_KHATA_RULES, khataState, khataStatus, type KhataCheck, type KhataRules, type KhataState, type KhataStatus } from '../lib/khata';
import type { Paise } from '../lib/money';
import { khataEntries } from './customerService';
import { allMemberStatuses, getRules, memberInfo, rulesRow, saveRules } from './membershipService';

export async function getKhataRules(): Promise<KhataRules> {
  const r = await rulesRow();
  const d = DEFAULT_KHATA_RULES;
  return {
    credit_limit_default: r?.credit_limit_default ?? d.credit_limit_default,
    khata_bill_day: r?.khata_bill_day ?? d.khata_bill_day,
    khata_due_day: r?.khata_due_day ?? d.khata_due_day,
  };
}

export async function saveKhataRules(rules: KhataRules): Promise<void> {
  if (!Number.isSafeInteger(rules.credit_limit_default) || rules.credit_limit_default < 0) throw new Error('Credit limit is invalid');
  const day = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= 28;
  if (!day(rules.khata_bill_day) && rules.khata_bill_day !== 31) throw new Error('Bill day must be 1 to 28, or the end of the month');
  if (!day(rules.khata_due_day)) throw new Error('Pay day must be 1 to 28');
  if (!(await rulesRow())) await saveRules(await getRules());
  await tx(['shop_rules', 'settings'], async () => {
    const row = await rulesRow();
    if (!row) throw new Error('Shop is not set up yet');
    const before = await getKhataRules();
    await update<ShopRules>('shop_rules', row, rules);
    await audit('shop_rules', row.id, 'khata_rules_changed', before, rules);
  });
}

export interface KhataInfo { customer: Customer; status: KhataStatus; state: KhataState }

export async function khataInfo(customerId: string, today = istDate()): Promise<KhataInfo | null> {
  const customer = await db().customers.get(customerId);
  if (!customer) return null;
  const { status, membership } = await memberInfo(customerId, today);
  const state = khataState(await khataEntries(customerId), { limit: customer.credit_limit, rules: await getKhataRules(), today, remindedOn: customer.khata_reminded_on });
  return { customer, status: khataStatus(status, !!membership?.cancelled_at), state };
}

/** Everyone who has a khata, has or had a membership (for lists). */
export async function allKhata(today = istDate()): Promise<Map<string, KhataInfo>> {
  const rules = await getKhataRules();
  const statuses = await allMemberStatuses(today);
  const by = new Map<string, KhataEntry[]>();
  for (const e of await db().khata_entries.toArray()) by.set(e.customer_id, [...(by.get(e.customer_id) ?? []), e]);
  const out = new Map<string, KhataInfo>();
  for (const customer of await db().customers.toArray()) {
    if (customer.deleted) continue;
    const m = statuses.get(customer.id);
    const status = m ? khataStatus(m.status, m.cancelled) : 'none';
    out.set(customer.id, { customer, status, state: khataState(by.get(customer.id) ?? [], { limit: customer.credit_limit, rules, today, remindedOn: customer.khata_reminded_on }) });
  }
  return out;
}

/** Thrown by checkout. `check.canOverride`: the owner may allow it after confirming. */
export class KhataBlockedError extends Error {
  constructor(public customer: Customer, public check: KhataCheck, public state: KhataState) {
    super(`Khata is not allowed for ${customer.name}: ${check.reasons.join(', ')}`);
  }
}

/**
 * Called by checkout, inside its transaction. Returns what to log when the owner allowed it anyway, or null when
 * nothing was in the way.
 */
export async function guardKhata(customerId: string, amount: Paise, override: boolean): Promise<{ check: KhataCheck; state: KhataState } | null> {
  const info = await khataInfo(customerId);
  if (!info) throw new Error('Customer not found');
  const check = checkKhata(info.status, info.state, amount);
  if (check.ok) return null;
  if (!override || !check.canOverride) throw new KhataBlockedError(info.customer, check, info.state);
  return { check, state: info.state };
}

export interface KhataOverride { bill_no: string; bill_id: string; amount: Paise; balance_after: Paise; limit: Paise; overdue: Paise; reasons: string[] }

/** Bills the owner allowed although khata was blocked, newest first. */
export async function khataOverrides(customerId: string): Promise<(AuditEntry & { after: KhataOverride })[]> {
  const rows = await db().audit_log.where('entity_id').equals(customerId).toArray();
  return rows.filter((r): r is AuditEntry & { after: KhataOverride } => r.action === 'khata_override').sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export async function markKhataReminded(customerId: string, today = istDate()): Promise<void> {
  await tx(['customers'], async () => {
    const c = await db().customers.get(customerId);
    if (c) await update<Customer>('customers', c, { khata_reminded_on: today });
  });
}

/** Pre-filled WhatsApp message about a khata bill. The owner reads it and presses send. */
export function khataBillText(lang: 'en' | 'hi', v: { shop: string; name: string; amount: string; due: string; late: boolean; upiId?: string }): string {
  const upi = v.upiId ? `\nUPI: ${v.upiId}` : '';
  if (lang === 'hi') {
    return v.late
      ? `नमस्ते ${v.name} जी,\n${v.shop} के खाते का बिल ${v.amount} ${v.due} तक देना था। भुगतान होते ही खाता फिर से चालू हो जाएगा।${upi}\nधन्यवाद 🙏`
      : `नमस्ते ${v.name} जी,\n${v.shop} के खाते का आपका बिल ${v.amount} है। कृपया ${v.due} तक भुगतान कर दें।${upi}\nधन्यवाद 🙏`;
  }
  return v.late
    ? `Namaste ${v.name} ji,\nYour khata bill of ${v.amount} at ${v.shop} was due on ${v.due}. Khata starts again as soon as it is paid.${upi}\nThank you 🙏`
    : `Namaste ${v.name} ji,\nYour khata bill at ${v.shop} is ${v.amount}. Please pay by ${v.due}.${upi}\nThank you 🙏`;
}
