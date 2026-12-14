/**
 * Online orders as the cloud returns them (private.order_json in 0002_customer.sql), and the small rules
 * both apps share: which step an order is on, what can be done next, pickup slots in Indian time.
 */
import type { Milli, Paise } from './money';
import type { Unit } from './qty';

export type OrderStatus =
  | 'placed' | 'accepted' | 'packing' | 'awaiting_confirmation' | 'ready' | 'collected'
  | 'awaiting_payment' | 'payment_claimed' | 'verified'
  | 'awaiting_prepayment'   // pickup that must be paid online before the shop sees it (missed pickups, 0013)
  | 'rejected' | 'cancelled' | 'expired';

export interface OrderItem {
  id: string;
  product_id: string;
  name_en: string;
  name_hi: string;
  unit: Unit;
  is_loose: boolean;
  unit_price: Paise;
  mrp: Paise;
  requested_qty: Milli;
  final_qty: Milli | null;
  line_total: Paise;
  note: string;
  if_unavailable: 'skip' | 'call';
  substitute_for: string | null;
  sort_order: number;
}

export interface OrderEvent {
  at: string;
  actor: 'customer' | 'owner' | 'staff' | 'system';
  kind: 'status' | 'edit' | 'payment_claim' | 'reprice' | 'note';
  from: OrderStatus | null;
  to: OrderStatus | null;
  message: string;
  detail: Record<string, unknown> | null;
}

export interface Order {
  id: string;
  shop_id: string;
  order_no: string;
  kind: 'pickup' | 'self_checkout';
  status: OrderStatus;
  resume_status: OrderStatus | null;
  contact_name: string;
  contact_phone: string;
  slot_start: string | null;
  slot_end: string | null;
  payment_choice: 'at_shop' | 'upi_now';
  pickup_code: string | null;
  exit_code: string | null;
  note: string;
  has_loose: boolean;
  subtotal: Paise;
  round_off: Paise;
  grand_total: Paise;
  placed_total: Paise;
  confirmed_total: Paise;
  upi_ref: string | null;
  paid_claimed_at: string | null;
  expires_at: string;
  bill_id: string | null;
  bill_no: string | null;
  reject_reason: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  collected_at: string | null;
  items: OrderItem[];
  events: OrderEvent[];
  /** Phase 8: set when the payment gateway confirmed the money (never by the customer's phone). */
  paid_online_at?: string | null;
  online_payment?: OnlinePayment | null;
  /** Owner only: facts customers never see. */
  checks?: { token_kind: string | null; distance_m: number | null; flagged: boolean; flag_note: string } | null;
  /** Owner only (0013): pickups this customer let lapse after they were ready, lately. */
  no_shows?: number;
}

export interface OnlinePayment {
  id: string; gateway: 'razorpay' | 'cashfree'; amount: Paise; status: 'paid' | 'failed' | 'refund_needed' | 'refunded';
  paid_at: string | null; payment_ref: string | null; method: string;
  /** owner only */
  problem?: string; note?: string; gateway_order_id?: string | null;
}

export const PICKUP_STEPS = ['placed', 'accepted', 'packing', 'ready', 'collected'] as const;

/** Which of the five pickup steps the order is on (-1 when it ended without being collected). */
export function stepIndex(o: Pick<Order, 'status' | 'resume_status'>): number {
  const s = o.status === 'awaiting_confirmation' ? o.resume_status ?? 'packing' : o.status;
  return (PICKUP_STEPS as readonly string[]).indexOf(s);
}

export function isFinal(s: OrderStatus): boolean {
  return s === 'collected' || s === 'verified' || s === 'rejected' || s === 'cancelled' || s === 'expired';
}

/** Same rule as cancel_my_order: only before packing starts. */
export function customerCanCancel(s: OrderStatus): boolean {
  return s === 'awaiting_prepayment' || s === 'placed' || s === 'accepted' || s === 'awaiting_confirmation' || s === 'awaiting_payment';
}

export function effectiveQty(i: Pick<OrderItem, 'final_qty' | 'requested_qty'>): Milli {
  return i.final_qty ?? i.requested_qty;
}

export type OwnerAction = 'accept' | 'pack' | 'ready' | 'reject' | 'edit' | 'collect';

/** What the owner can do next (same rules as owner_set_status / owner_edit_order / owner_collect_order). */
export function ownerActions(o: Pick<Order, 'kind' | 'status'>): OwnerAction[] {
  if (o.kind !== 'pickup') return [];
  switch (o.status) {
    case 'placed': return ['accept', 'reject', 'edit'];
    case 'accepted': return ['pack', 'edit', 'collect', 'reject'];
    case 'packing': return ['ready', 'edit', 'collect', 'reject'];
    case 'awaiting_confirmation': return ['edit', 'reject'];
    case 'ready': return ['collect', 'reject'];
    default: return [];
  }
}

/** True when the new total is more than 10% above what the customer last agreed to (they must confirm). */
export function needsConfirmation(newTotal: Paise, confirmedTotal: Paise): boolean {
  return newTotal * 10 > confirmedTotal * 11;
}

// ---------- pickup slots (always shown in Indian time, whatever the phone's clock zone is)

export interface Slot { start: string; end: string; remaining: number }

const IST = 'Asia/Kolkata';
const dayKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' });

/** "2026-12-13" in Indian time. */
export function istDayKey(d: Date | string): string {
  return dayKeyFmt.format(typeof d === 'string' ? new Date(d) : d);
}

/** Slots grouped by Indian day, in order. Full slots are kept (shown greyed) so the customer sees why. */
export function groupSlots(slots: readonly Slot[]): { day: string; slots: Slot[] }[] {
  const out: { day: string; slots: Slot[] }[] = [];
  for (const s of [...slots].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const day = istDayKey(s.start);
    const last = out[out.length - 1];
    if (last && last.day === day) last.slots.push(s);
    else out.push({ day, slots: [s] });
  }
  return out;
}

/** 0 = today, 1 = tomorrow, … (Indian time). */
export function daysFromToday(dayKey: string, now: Date = new Date()): number {
  return Math.round((Date.parse(dayKey) - Date.parse(istDayKey(now))) / 86_400_000);
}

/** "5:30 pm" in Indian time. */
export function istTime(iso: string, locale = 'en-IN'): string {
  return new Date(iso).toLocaleTimeString(locale, { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true });
}

/** The QR on the customer's order page holds "CKP:<order id>:<pickup code>". Anything else is not a pickup QR. */
export function parsePickupQr(text: string): { orderId: string; code: string } | null {
  const m = /^CKP:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([0-9]{4})$/i.exec(text.trim());
  return m ? { orderId: m[1]!.toLowerCase(), code: m[2]! } : null;
}
