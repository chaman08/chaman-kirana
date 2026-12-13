/** Owner app → cloud: online shop settings and announcements (supabase/migrations/0002_customer.sql). */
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
  };
}

/** The address customers open. */
export function customerAppUrl(origin = location.origin): string {
  return `${origin}/shop/`;
}

/** What the shop's scan & pay QR opens: the customer app in "in the shop" mode, with the shop token. */
export function scanPayUrl(token: string, origin = location.origin): string {
  return `${origin}/shop/?in_store=1&t=${encodeURIComponent(token)}`;
}
