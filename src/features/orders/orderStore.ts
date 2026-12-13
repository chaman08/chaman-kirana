/**
 * The owner's live list of open online orders. Tiny and dependency-free (it is in the first download for the
 * tab badge); the cloud polling lives in src/sync/orderWatch.ts and is loaded only when cloud backup is on.
 */
import { useSyncExternalStore } from 'react';
import type { Order } from '../../lib/orders';

export interface OwnerOrdersState { orders: Order[] | null; at: number | null; error: string }

let state: OwnerOrdersState = { orders: null, at: null, error: '' };
const listeners = new Set<() => void>();

export function setOwnerOrders(patch: Partial<OwnerOrdersState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function ownerOrdersState(): OwnerOrdersState { return state; }

export function useOwnerOrders(): OwnerOrdersState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}

/** Orders waiting for the owner to do something first: new ones, and payments customers say they made. */
export function needsAttention(orders: readonly Order[] | null): number {
  return (orders ?? []).filter((o) => o.status === 'placed' || (o.status === 'ready' && o.paid_claimed_at && !o.bill_id)).length;
}

/** Replace one order in the list after an action (or drop it when it is finished). */
export function upsertOwnerOrder(o: Order) {
  const open = ['placed', 'accepted', 'packing', 'awaiting_confirmation', 'ready'].includes(o.status);
  const rest = (state.orders ?? []).filter((x) => x.id !== o.id);
  setOwnerOrders({ orders: open ? [o, ...rest] : rest });
}
