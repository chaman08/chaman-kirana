/**
 * Home delivery rules shared by the owner, helper and customer apps. The database decides the real charge and whether a slot
 * still has room (0017_delivery.sql); what is here only shows the same thing before ordering, and checks settings before saving.
 */
import type { Paise } from './money';

/** The name of the delivery charge line on a bill (bill_from_order writes it; it has no product). */
export const DELIVERY_LINE = 'Home delivery';

/** Free for members (grace days included); everyone else pays the shop's charge. */
export function deliveryFee(charge: Paise | undefined, member: boolean): Paise {
  return member ? 0 : Math.max(0, charge ?? 0);
}

/** "08:00" → "10:00" */
export type SlotTime = [string, string];
export type SlotProblem = 'count' | 'time' | 'order' | 'same';

/** Same rules as private.valid_delivery_slots: 1 to 8 slots, each ending after it starts, no two starting together. */
export function slotProblem(slots: readonly SlotTime[]): SlotProblem | null {
  if (slots.length < 1 || slots.length > 8) return 'count';
  const ok = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (slots.some(([a, b]) => !ok.test(a) || !ok.test(b))) return 'time';
  if (slots.some(([a, b]) => a >= b)) return 'order';
  return new Set(slots.map(([a]) => a)).size < slots.length ? 'same' : null;
}
