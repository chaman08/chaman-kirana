/**
 * The ONLY way services write synced rows. Every write:
 *  - stamps id / shop_id / created_at / updated_at / deleted
 *  - adds the row to the sync queue (uploaded to Supabase later)
 * Call these inside `tx(...)` so the row and its queue entry are saved together, or not at all.
 */
import type { Table } from 'dexie';
import { db } from './db';
import type { BaseRow, SyncedTable } from './types';
import { uuid } from '../lib/ids';
import { nowIso } from '../lib/dates';

let shopId = '';
export function setShopId(id: string): void { shopId = id; }
export function getShopId(): string {
  if (!shopId) throw new Error('Shop is not set up yet');
  return shopId;
}

let lastStamp = '';
/** Strictly increasing timestamps, so last-write-wins never ties on this device. */
export function stamp(): string {
  let t = nowIso();
  if (t <= lastStamp) t = new Date(new Date(lastStamp).getTime() + 1).toISOString();
  lastStamp = t;
  return t;
}

export type NewRow<T extends BaseRow> = Omit<T, keyof BaseRow> & Partial<BaseRow>;

/** Build a full row from its own fields. */
export function makeRow<T extends BaseRow>(fields: NewRow<T>): T {
  const t = stamp();
  return {
    id: uuid(),
    shop_id: shopId,
    created_at: t,
    updated_at: t,
    deleted: false,
    ...fields,
  } as T;
}

function table<T extends BaseRow>(name: SyncedTable): Table<T, string> {
  return db().table(name) as Table<T, string>;
}

/** Insert a new row. */
export async function insert<T extends BaseRow>(name: SyncedTable, fields: NewRow<T>): Promise<T> {
  const row = makeRow<T>(fields);
  await table<T>(name).add(row);
  await enqueue(name, row.id);
  return row;
}

/** Save a changed row (bumps updated_at). */
export async function update<T extends BaseRow>(name: SyncedTable, row: T, changes: Partial<T>): Promise<T> {
  const next = { ...row, ...changes, updated_at: stamp() } as T;
  await table<T>(name).put(next);
  await enqueue(name, next.id);
  return next;
}

/** Soft delete: hide the row, keep it forever. */
export async function softDelete<T extends BaseRow>(name: SyncedTable, row: T): Promise<T> {
  return update(name, row, { deleted: true } as Partial<T>);
}

export async function enqueue(name: SyncedTable, rowId: string): Promise<void> {
  await db().sync_queue.add({ table_name: name, row_id: rowId, attempts: 0, last_error: null, queued_at: nowIso() });
  queuedListener?.();
}

/**
 * For autosave: queue the row without starting an upload. It goes out with the next regular sync (within a minute).
 * Older entries of the row are replaced, so typing for an hour offline still leaves one entry.
 */
export async function enqueueQuietly(name: SyncedTable, rowId: string): Promise<void> {
  await db().sync_queue.where('row_id').equals(rowId).filter((q) => q.table_name === name).delete();
  await db().sync_queue.add({ table_name: name, row_id: rowId, attempts: 0, last_error: null, queued_at: nowIso() });
}

/** Cloud sync (when switched on) listens here to upload soon after a change. It debounces, so calling often is fine. */
let queuedListener: (() => void) | null = null;
export function onQueued(fn: (() => void) | null): void { queuedListener = fn; }

/** Run `fn` in one database transaction covering the given tables plus the sync queue and audit log. */
export function tx<R>(tables: (SyncedTable | 'settings' | 'held_carts' | 'bill_pages' | 'purchase_images' | 'product_photos')[], fn: () => Promise<R>): Promise<R> {
  const d = db();
  const all = [...new Set([...tables, 'sync_queue', 'audit_log'])].map((n) => d.table(n));
  // Dexie keeps the transaction alive across awaits only for 'async' callbacks, so always wrap.
  return d.transaction('rw', all, async () => await fn());
}

/** Phone-only key/value settings (inside the current database). */
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db().settings.get(key);
  return row ? (row.value as T) : fallback;
}
export async function setSetting(key: string, value: unknown): Promise<void> {
  await db().settings.put({ key, value });
}

/** Atomically increment a named counter and return the new value. Must run inside a transaction that includes 'settings'. */
export async function nextCounter(key: string): Promise<number> {
  const cur = await getSetting<number>(key, 0);
  const n = cur + 1;
  await setSetting(key, n);
  return n;
}

let userId: string | null = null;
export function setCurrentUserId(id: string | null): void { userId = id; }
export function currentUserId(): string | null { return userId; }

/** Write an audit trail entry. Call inside tx(). */
export async function audit(entity: string, entityId: string, action: string, before: unknown = null, after: unknown = null): Promise<void> {
  await insert<import('./types').AuditEntry>('audit_log', { entity, entity_id: entityId, action, before, after, user_id: userId });
}
