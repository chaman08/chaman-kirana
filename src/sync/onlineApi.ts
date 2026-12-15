/** Owner app → cloud: online shop settings and announcements (supabase/migrations/0002_customer.sql). */
import type { SlotTime } from '../lib/delivery';
import type { Hours } from '../lib/hours';
import type { Milli, Paise } from '../lib/money';
import type { CloudApi } from './engine';

export interface OnlineSettings {
  shop_id: string;
  is_demo: boolean;
  accepting_orders: boolean;
  opening_hours: Hours;
  slot_minutes: number;
  prep_minutes: number;
  max_orders_per_slot: number;
  slot_days_ahead: number;
  pickup_grace_minutes: number;
  min_order: Paise;
  pay_now_enabled: boolean;
  default_hold_back_packed: Milli;
  default_hold_back_loose: Milli;
  online_upi_id: string;
  online_upi_name: string;
  payment_gateway: 'none' | 'razorpay' | 'cashfree';
  self_checkout_enabled: boolean;
  self_checkout_daily_cap: Paise;
  self_checkout_cart_minutes: number;
  location_check_enabled: boolean;
  shop_lat: number | null;
  shop_lng: number | null;
  location_radius_m: number;
  legal_name: string;
  email: string;
  grievance_name: string;
  grievance_contact: string;
  refund_policy_en: string;
  refund_policy_hi: string;
  landmark: string;
  delivery_enabled: boolean;
  delivery_members_only: boolean;
  delivery_fee: Paise;
  delivery_slots: SlotTime[];
  delivery_max_orders: number;
  delivery_cutoff_minutes: number;
  delivery_days_ahead: number;
  preorder_cutoff: string;
  poster_token: string;
  daily_token: string;
}

export type EditableSettings = Omit<OnlineSettings, 'shop_id' | 'is_demo' | 'poster_token' | 'daily_token'>;

export interface Announcement {
  id?: string;
  kind: 'offer' | 'notice';
  title_en: string;
  title_hi: string;
  body_en: string;
  body_hi: string;
  starts_on: string | null;
  ends_on: string | null;
  active: boolean;
  sort_order: number;
}

export function onlineApi(cloud: CloudApi) {
  return {
    getSettings: () => cloud.rpc<OnlineSettings>('owner_get_settings'),
    saveSettings: (p: Partial<EditableSettings>) => cloud.rpc<OnlineSettings>('owner_save_settings', { p }),
    rotateQr: () => cloud.rpc<OnlineSettings>('owner_rotate_qr'),
    listAnnouncements: () => cloud.rpc<Announcement[]>('owner_list_announcements'),
    saveAnnouncement: (p: Announcement) => cloud.rpc<Announcement>('owner_save_announcement', { p }),
    onlinePayments: (days = 30) => cloud.rpc<OnlinePaymentList>('owner_online_payments', { p_days: days }),
    markRefunded: (id: string, note: string) => cloud.rpc<unknown>('owner_mark_refunded', { p_payment: id, p_note: note }),
  };
}

/** One online payment as the owner sees it (0009_payments.sql, owner_online_payments). */
export interface OnlinePaymentRow {
  id: string; order_id: string; order_no: string; kind: 'pickup' | 'self_checkout'; name: string; phone: string;
  gateway: 'razorpay' | 'cashfree'; amount: Paise; status: 'paid' | 'failed' | 'refund_needed' | 'refunded';
  payment_ref: string | null; gateway_order_id: string | null; method: string; problem: string; note: string;
  created_at: string; paid_at: string | null; bill_no: string | null;
}
export interface OnlinePaymentList { needs_refund: number; items: OnlinePaymentRow[] }

export type PaymentsHealth = Record<'razorpay' | 'cashfree', { ready: boolean; test: boolean }>;

/** Which payment companies have their keys set on the server (the payments Edge Function). null = could not ask. */
export async function paymentsHealth(): Promise<PaymentsHealth | null> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url}/functions/v1/payments/health`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) return null;
    const j = (await res.json()) as Partial<PaymentsHealth>;
    return j.razorpay && j.cashfree ? (j as PaymentsHealth) : null;
  } catch { return null; }
}

/** The address customers open. */
export function customerAppUrl(origin = location.origin): string {
  return `${origin}/shop/`;
}

/** What the shop's scan & pay QR opens: the customer app in "in the shop" mode, with the shop token. */
export function scanPayUrl(token: string, origin = location.origin): string {
  return `${origin}/shop/?in_store=1&t=${encodeURIComponent(token)}`;
}
