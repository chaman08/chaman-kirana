/**
 * Khata like a credit card bill: everything bought up to the bill day is one bill, paid by one fixed day.
 * Nothing here is stored. It is worked out from the entries and the dates, so khata stops and starts again by itself,
 * also when the phone is offline.
 */
import type { KhataEntry } from '../db/types';
import { addDays, istDate } from './dates';
import type { MemberStatus } from './membership';
import type { Paise } from './money';

export interface KhataRules {
  /** For customers without a limit of their own. */
  credit_limit_default: Paise;
  /** The last day of each bill: 1 to 28, or 31 = the last day of the month. */
  khata_bill_day: number;
  /** The day a bill must be paid by (1 to 28): the first one after the bill day. */
  khata_due_day: number;
}
export const DEFAULT_KHATA_RULES: KhataRules = { credit_limit_default: 200000, khata_bill_day: 31, khata_due_day: 10 };

/** Reminders start this many days before the pay date. */
export const KHATA_REMIND_DAYS = 2;

/** The given day of a month; `month` may run past 0–11. Day 31 = the last day of that month. */
function dayOf(year: number, month: number, day: number): string {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, last))).toISOString().slice(0, 10);
}

/** The newest bill day that is over (before today), or `back` bills earlier. */
export function lastBillDay(today: string, r: KhataRules, back = 0): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const offset = dayOf(y, m - 1, r.khata_bill_day) < today ? 0 : 1;
  return dayOf(y, m - 1 - offset - back, r.khata_bill_day);
}

/** The day a bill must be paid by. That whole day still counts. */
export function dueDay(billDay: string, r: KhataRules): string {
  const [y, m] = billDay.split('-').map(Number) as [number, number];
  const same = dayOf(y, m - 1, r.khata_due_day);
  return same > billDay ? same : dayOf(y, m, r.khata_due_day);
}

type Entry = Pick<KhataEntry, 'type' | 'amount' | 'bill_id' | 'created_at' | 'deleted'>;

/** What was owed at the end of `billDay`, and how much of that is still unpaid. Payments always settle the oldest money first. */
export function billAt(entries: readonly Entry[], billDay: string): { total: Paise; unpaid: Paise } {
  // A cancelled shop bill takes away its own credit, not older debt: count the cancellation on the day of that credit.
  const creditDay = new Map<string, string>();
  for (const e of entries) if (!e.deleted && e.type === 'credit' && e.bill_id) creditDay.set(e.bill_id, istDate(e.created_at));
  let total = 0;
  let paid = 0;
  for (const e of entries) {
    if (e.deleted) continue;
    const change = e.type === 'repayment' ? -e.amount : e.amount;
    const own = e.type === 'adjustment' && e.bill_id ? creditDay.get(e.bill_id) : undefined;
    if ((own ?? istDate(e.created_at)) <= billDay) total += change;
    else if (change < 0 && own === undefined) paid -= change;
  }
  return { total: Math.max(0, total), unpaid: Math.max(0, total - paid) };
}

export interface KhataBill { billDay: string; due: string; total: Paise; unpaid: Paise }

export interface KhataState {
  balance: Paise;
  limit: Paise;
  /** How much more khata the limit allows (0 when at or over it). */
  left: Paise;
  /** The newest closed bill. */
  bill: KhataBill;
  /** Unpaid part of a bill whose pay date is over. Khata stays stopped until it is 0. */
  overdue: Paise;
  overdueDue: string | null;
  /** A WhatsApp reminder is waiting to be sent: the pay date is near, or it is over. */
  remind: 'soon' | 'late' | null;
}

export function khataState(entries: readonly Entry[], o: { limit: Paise | null; rules: KhataRules; today: string; remindedOn?: string | null }): KhataState {
  const { rules: r, today } = o;
  const balance = entries.reduce((s, e) => (e.deleted ? s : s + (e.type === 'repayment' ? -e.amount : e.amount)), 0);
  const limit = o.limit ?? r.credit_limit_default;
  const billDay = lastBillDay(today, r);
  const bill = { billDay, due: dueDay(billDay, r), ...billAt(entries, billDay) };
  // Just after a new bill is made, the one before it may still be unpaid and late.
  const late = bill.due < today ? bill : (() => { const d = lastBillDay(today, r, 1); return { billDay: d, due: dueDay(d, r), ...billAt(entries, d) }; })();
  const overdue = late.due < today ? late.unpaid : 0;

  const since = overdue > 0 ? addDays(late.due, 1) : addDays(bill.due, -KHATA_REMIND_DAYS);
  const stage = overdue > 0 ? 'late' as const : bill.unpaid > 0 && today >= since && today <= bill.due ? 'soon' as const : null;
  const remind = stage && (!o.remindedOn || o.remindedOn < since) ? stage : null;
  return { balance, limit, left: Math.max(0, limit - balance), bill, overdue, overdueDue: overdue > 0 ? late.due : null, remind };
}

/** Like the membership status, but a cancelled membership that still runs is 'cancelled': member prices stay, new khata stops at once. */
export type KhataStatus = MemberStatus | 'cancelled';
export function khataStatus(status: MemberStatus, cancelled: boolean): KhataStatus {
  return status === 'active' && cancelled ? 'cancelled' : status;
}

export type KhataBlock = 'none' | 'grace' | 'expired' | 'cancelled' | 'overdue' | 'limit';

export interface KhataCheck {
  ok: boolean;
  /** Why not, most important first. */
  reasons: KhataBlock[];
  /** Take at least this much first (cash or UPI), then khata is allowed. 0 for people who can't have khata. */
  collect: Paise;
  /** The owner may allow this one bill. Never for people without a running membership. */
  canOverride: boolean;
}

/** May this much go on khata now? Exactly at the limit is fine. Using up money paid in advance is not credit: anyone may. */
export function checkKhata(status: KhataStatus, s: KhataState, amount: Paise): KhataCheck {
  if (s.balance + amount <= 0) return { ok: true, reasons: [], collect: 0, canOverride: false };
  if (status !== 'active') return { ok: false, reasons: [status], collect: 0, canOverride: false };
  const over = Math.max(0, s.balance + amount - s.limit);
  const reasons: KhataBlock[] = [...(s.overdue > 0 ? ['overdue' as const] : []), ...(over > 0 ? ['limit' as const] : [])];
  return { ok: !reasons.length, reasons, collect: Math.max(s.overdue, over), canOverride: reasons.length > 0 };
}
