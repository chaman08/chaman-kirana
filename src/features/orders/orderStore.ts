/**
 * The owner's live list of open online orders. Tiny and dependency-free (it is in the first download for the
 * tab badge); the cloud polling lives in src/sync/orderWatch.ts and is loaded only when cloud backup is on.
 */
import { useSyncExternalStore } from 'react';
import type { Order } from '../../lib/orders';

/** A customer asked in the app to become a member ('join') or to connect a membership they have ('link'). */
export interface JoinRequest { id: string; kind: 'join' | 'link'; plan_id: string | null; name: string; phone: string; created_at: string; google: boolean }

export interface OwnerOrdersState {
  joins: JoinRequest[] | null;
  orders: Order[] | null;   // open pickup orders
  scan: Order[] | null;     // open scan & pay bills (waiting for payment, or customer says paid)
  at: number | null;
  error: string;
}

let state: OwnerOrdersState = { joins: null, orders: null, scan: null, at: null, error: '' };
const listeners = new Set<() => void>();

export function setOwnerOrders(patch: Partial<OwnerOrdersState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function ownerOrdersState(): OwnerOrdersState { return state; }

export function useOwnerOrders(): OwnerOrdersState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}

/** Waiting for the owner first: new pickup orders, pickup payments customers say they made, scan & pay bills to check. */
export function needsAttention(orders: readonly Order[] | null, scan: readonly Order[] | null = null): number {
  return (orders ?? []).filter((o) => o.status === 'placed' || (o.status === 'ready' && o.paid_claimed_at && !o.bill_id)).length
    + (scan ?? []).filter((o) => o.status === 'payment_claimed').length;
}

/** Replace one order in the list after an action (or drop it when it is finished). */
export function upsertOwnerOrder(o: Order) {
  if (o.kind === 'self_checkout') {
    const open = o.status === 'awaiting_payment' || o.status === 'payment_claimed';
    const rest = (state.scan ?? []).filter((x) => x.id !== o.id);
    setOwnerOrders({ scan: open ? [o, ...rest] : rest });
    return;
  }
  const open = ['placed', 'accepted', 'packing', 'awaiting_confirmation', 'ready', 'out_for_delivery'].includes(o.status);
  const rest = (state.orders ?? []).filter((x) => x.id !== o.id);
  setOwnerOrders({ orders: open ? [o, ...rest] : rest });
}
