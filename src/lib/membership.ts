/** Is this customer a member today? Worked out from the dates, so it is right even when the phone is offline. */
import { addDays, daysUntil } from './dates';
import type { PriceTier } from './pricing';

export type MemberStatus = 'none' | 'active' | 'grace' | 'expired';
export interface MembershipDates { start_date: string; paid_until: string; cancelled_at: string | null }

/** The paid-until day itself still counts. Cancelled: benefits until paid-until, then no grace days. */
export function membershipStatus(m: MembershipDates | null | undefined, today: string, graceDays: number): MemberStatus {
  if (!m || m.start_date > today) return 'none';
  if (today <= m.paid_until) return 'active';
  if (!m.cancelled_at && today <= addDays(m.paid_until, graceDays)) return 'grace';
  return 'expired';
}

/** Member prices while active and in the grace days; everyone else pays the regular price. */
export function tierOf(status: MemberStatus): PriceTier {
  return status === 'active' || status === 'grace' ? 'member' : 'regular';
}

/** Same day next month. A short month uses its last day, and the month after goes back to the real day (31 Jan → 28 Feb → 31 Mar). */
export function nextMonth(day: string, cycleDay: number): string {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(cycleDay, last))).toISOString().slice(0, 10);
}

/**
 * What one month's fee buys. While the membership is running (grace days included) the month starts from the old due
 * date, so paying early or a little late never moves it. New, or ended: the month starts today.
 */
export function feePeriod(m: (MembershipDates & { cycle_day?: number | null }) | null | undefined, today: string, graceDays: number): { from: string; to: string; cycleDay: number } {
  const st = membershipStatus(m, today, graceDays);
  const running = m && (st === 'active' || st === 'grace');
  const from = running ? m.paid_until : today;
  const cycleDay = (running && m.cycle_day) || Number(from.slice(8));
  return { from, to: nextMonth(from, cycleDay), cycleDay };
}

/** Fee reminders start this many days before the due date. */
export const REMIND_BEFORE_DAYS = 3;

/**
 * Is a reminder waiting to be sent? One from 3 days before the due date, and one more from the due date on
 * (until the grace days are over). Cancelled members are left alone.
 */
export function reminderDue(m: MembershipDates & { last_reminded_on?: string | null }, today: string, graceDays: number): boolean {
  const st = membershipStatus(m, today, graceDays);
  if (m.cancelled_at || (st !== 'active' && st !== 'grace')) return false;
  const days = daysUntil(m.paid_until, today);
  if (days > REMIND_BEFORE_DAYS) return false;
  const since = days <= 0 ? m.paid_until : addDays(m.paid_until, -REMIND_BEFORE_DAYS);
  return !m.last_reminded_on || m.last_reminded_on < since;
}
