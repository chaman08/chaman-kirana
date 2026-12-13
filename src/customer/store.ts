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

export interface Announcement { id: string; title_en: string; title_hi: string; body_en: string; body_hi: string; kind: string }

export interface ShopPublic {
  shop: { id: string; name: string; address: string; phone: string; gst_enabled: boolean; round_off_enabled: boolean };
  settings: {
    accepting_orders: boolean; opening_hours: Hours; min_order: Paise; pay_now_enabled: boolean;
    self_checkout_enabled: boolean; location_check_enabled: boolean; self_checkout_cart_minutes: number;
    upi_id: string; upi_name: string; legal_name: string; email: string; grievance_name: string; grievance_contact: string;
    refund_policy_en: string; refund_policy_hi: string; landmark: string; is_demo: boolean; payment_gateway: string;
  };
  open_now: boolean;
  announcements: Announcement[];
  categories: Category[];
  server_time: string;
}

export type Status = 'loading' | 'ready' | 'unconfigured' | 'noshop' | 'error';

export interface ShopState {
  status: Status;
  shopId: string | null;
  info: ShopPublic | null;
  items: CatalogueItem[];
  savedAt: number | null; // when the data on screen came from the cloud (ms)
  stale: boolean;         // the last refresh failed, so the data may be old
  refreshing: boolean;
}

const CACHE = 'ckc.data.v1';
const SHOP_ID = 'ckc.shop';
const REFRESH_EVERY_MS = 5 * 60_000;

function readCache(): Pick<ShopState, 'shopId' | 'info' | 'items' | 'savedAt'> | null {
  try {
    const raw = localStorage.getItem(CACHE);
    if (!raw) return null;
    const c = JSON.parse(raw) as Pick<ShopState, 'shopId' | 'info' | 'items' | 'savedAt'>;
    return c.shopId && c.info && Array.isArray(c.items) ? c : null;
  } catch { return null; }
}

function initial(): ShopState {
  if (!apiConfigured()) return { status: 'unconfigured', shopId: null, info: null, items: [], savedAt: null, stale: false, refreshing: false };
  const c = readCache();
  return c ? { status: 'ready', ...c, stale: false, refreshing: false }
    : { status: 'loading', shopId: null, info: null, items: [], savedAt: null, stale: false, refreshing: false };
}

let state: ShopState = initial();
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
      const [info, items] = await Promise.all([
        rpc<ShopPublic | null>('get_shop_public', { p_shop: shopId }),
        rpc<CatalogueItem[]>('get_catalogue', { p_shop: shopId }),
      ]);
      if (!info) { set({ status: 'noshop', stale: false }); return; }
      const savedAt = Date.now();
      set({ status: 'ready', shopId, info, items, savedAt, stale: false });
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
