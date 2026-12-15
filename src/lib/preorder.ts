/**
 * Pre-orders: perishables bought only when someone orders them. The database decides (0018_preorders.sql); this works out the
 * same day on the phone, to tell the customer before they reach the checkout.
 */
import { addDays, istDate } from './dates';
import type { Hours } from './hours';

/** Orders for this day close at this moment: the cutoff time of the day before, India time. */
export function preorderCutoff(day: string, cutoff: string): Date {
  return new Date(`${addDays(day, -1)}T${cutoff}:00+05:30`);
}

/** The first open day a pre-order placed now can come on. Null when the shop has no open day. */
export function preorderDay(cutoff: string, hours: Hours, now = new Date()): string | null {
  const today = istDate(now);
  for (let n = 1; n <= 14; n++) {
    const day = addDays(today, n);
    const open = (hours[String(new Date(`${day}T00:00:00Z`).getUTCDay())] ?? []).length > 0;
    if (open && now < preorderCutoff(day, cutoff)) return day;
  }
  return null;
}
