/**
 * The shop's public data on this phone: shop info, settings, announcements, categories and the catalogue.
 * Saved to localStorage after every successful refresh, so the app opens instantly and still works offline
 * ("you are offline, showing the last saved prices"). The cloud stays the authority: prices and stock are
 * re-checked when the cart opens and again when the order is placed.
 */
import { useSyncExternalStore } from 'react';
import type { Hours } from '../lib/hours';
import type { Paise } from '../lib/money';
import { ApiError, apiConfigured, rpc } from './api';
import type { CatalogueItem, Category } from './catalogue';
import { cachedMembership, cacheMembership, fetchMembership, isMember, priceFor, type Membership, type Plan } from './membership';

export interface Announcement { id: string; title_en: string; title_hi: string; body_en: string; body_hi: string; kind: string }

export interface ShopPublic {
  shop: { id: string; name: string; address: string; phone: string; gst_enabled: boolean; round_off_enabled: boolean };
  settings: {
    accepting_orders: boolean; opening_hours: Hours; min_order: Paise; pay_now_enabled: boolean;
    self_checkout_enabled: boolean; location_check_enabled: boolean; self_checkout_cart_minutes: number;
    upi_id: string; upi_name: string; legal_name: string; email: string; grievance_name: string; grievance_contact: string;
    refund_policy_en: string; refund_policy_hi: string; landmark: string; is_demo: boolean; payment_gateway: string;
    delivery_enabled?: boolean; delivery_members_only?: boolean; delivery_fee?: Paise; // missing before home delivery existed
    preorder_cutoff?: string; // "20:00"; missing before pre-orders existed
  };
  open_now: boolean;
  announcements: Announcement[];
  /** Membership plans on offer. Missing in data saved on the phone before memberships existed. */
  plans?: Plan[];
  categories: Category[];
  server_time: string;
}

export type Status = 'loading' | 'ready' | 'unconfigured' | 'noshop' | 'error';

export interface ShopState {
  status: Status;
  shopId: string | null;
  info: ShopPublic | null;
  items: CatalogueItem[]; // a member sees member prices here (see priceFor)
  member: Membership | null;
  savedAt: number | null; // when the data on screen came from the cloud (ms)
  stale: boolean;         // the last refresh failed, so the data may be old
  refreshing: boolean;
}

const CACHE = 'ckc.data.v1';
const SHOP_ID = 'ckc.shop';
const REFRESH_EVERY_MS = 5 * 60_000;

function readCache(): Pick<ShopState, 'shopId' | 'info' | 'items' | 'savedAt'> | null { // items with regular prices
  try {
    const raw = localStorage.getItem(CACHE);
    if (!raw) return null;
    const c = JSON.parse(raw) as Pick<ShopState, 'shopId' | 'info' | 'items' | 'savedAt'>;
    return c.shopId && c.info && Array.isArray(c.items) ? c : null;
  } catch { return null; }
}

function initial(): ShopState {
  if (!apiConfigured()) return { status: 'unconfigured', shopId: null, info: null, items: [], member: null, savedAt: null, stale: false, refreshing: false };
  const c = readCache();
  return c ? { status: 'ready', ...c, member: null, stale: false, refreshing: false }
    : { status: 'loading', shopId: null, info: null, items: [], member: null, savedAt: null, stale: false, refreshing: false };
}

let raw: CatalogueItem[] = []; // as the cloud sent them, with regular prices
let state: ShopState = withMember(initial(), cachedMembership());

function withMember(s: ShopState, member: Membership | null): ShopState {
  raw = s.items;
  return { ...s, member, items: priceFor(raw, isMember(member)) };
}
/** The membership changed (joined, cancelled, paid): every price on screen follows. */
export function setMember(member: Membership | null) {
  cacheMembership(member);
  set({ member, items: priceFor(raw, isMember(member)) });
}
export async function refreshMember(): Promise<void> {
  if (!state.shopId) return;
  try { setMember(await fetchMembership(state.shopId)); } catch { /* keep what we knew */ }
}
const listeners = new Set<() => void>();
function set(patch: Partial<ShopState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useShop(): ShopState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}
export function shopState(): ShopState { return state; }

/** Which shop this app belongs to: fixed at build time (VITE_SHOP_ID) or the one the owner linked to the cloud. */
async function resolveShopId(): Promise<string | null> {
  const fixed = import.meta.env.VITE_SHOP_ID;
  if (fixed) return fixed;
  const id = await rpc<string | null>('get_default_shop');
  try { if (id) localStorage.setItem(SHOP_ID, id); } catch { /* ignore */ }
  return id;
}

let inFlight: Promise<void> | null = null;

/** Fetch fresh data from the cloud. Safe to call often; only one runs at a time. */
export function refresh(): Promise<void> {
  if (state.status === 'unconfigured') return Promise.resolve();
  inFlight ??= (async () => {
    set({ refreshing: true });
    try {
      const shopId = await resolveShopId();
      if (!shopId) { set({ status: state.info ? 'ready' : 'noshop', stale: !!state.info }); return; }
      const [info, items, member] = await Promise.all([
        rpc<ShopPublic | null>('get_shop_public', { p_shop: shopId }),
        rpc<CatalogueItem[]>('get_catalogue', { p_shop: shopId }),
        fetchMembership(shopId).catch(() => state.member),
      ]);
      if (!info) { set({ status: 'noshop', stale: false }); return; }
      const savedAt = Date.now();
      raw = items;
      cacheMembership(member);
      set({ status: 'ready', shopId, info, items: priceFor(items, isMember(member)), member, savedAt, stale: false });
      try { localStorage.setItem(CACHE, JSON.stringify({ shopId, info, items, savedAt })); } catch { /* storage full: still works this session */ }
    } catch (e) {
      // Keep showing what we have; just mark it as possibly old.
      set(state.info ? { stale: true } : { status: e instanceof ApiError && e.code === 'unconfigured' ? 'unconfigured' : 'error', stale: true });
    } finally {
      set({ refreshing: false });
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Refresh now, when the phone comes back online, when the app comes back to the front, and every 5 minutes while open. */
export function startRefreshing(): () => void {
  void refresh();
  const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - (state.savedAt ?? 0) > 60_000) void refresh(); };
  const onOnline = () => void refresh();
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, REFRESH_EVERY_MS);
  return () => {
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
    clearInterval(timer);
  };
}
