/**
 * Phone ↔ cloud sync.
 *
 *  push: send the rows waiting in sync_queue to sync_push(). Each row succeeds or fails on its own.
 *  pull: fetch rows changed in the cloud after our cursor (sync_pull) and save them here WITHOUT queueing them again.
 *        Online bills, their stock movements and payments arrive this way, so reports and stock include them.
 *
 * Same rules as the cloud (supabase/migrations/0001_base.sql):
 *  - master data (products, customers, …): the newer updated_at wins
 *  - append-only data (bills, movements, khata, …): saved once; a bill may later only change status (cancel)
 *  - stock on this phone = sum of the movements it knows about (recomputed after every pull)
 *
 * The engine only needs a CloudApi, so tests run it against a real Postgres (PGlite) with the real migrations.
 */
import type { Table } from 'dexie';
import { db } from '../db/db';
import { APPEND_ONLY, SYNCED_TABLES, type BaseRow, type Bill, type SyncedTable, type SyncQueueItem } from '../db/types';
import { getSetting, setSetting } from '../db/write';
import { recomputeStock } from '../services/stockService';

export interface CloudApi {
  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T>;
}

export interface WhoAmI { user_id: string | null; shop_id: string | null; role: 'owner' | 'staff' | null; claimed?: boolean }
interface PushResult { id: string; ok: boolean; error?: string }
interface PullRow { t: string; s: number; u: string; r: Record<string, unknown> }
interface PullPage { rows: PullRow[]; more: boolean; next: number; last: number }

export const K = {
  cursor: 'cloud_cursor',
  linked: 'cloud_linked', // { shop_id, user_id, at }
  lastPush: 'cloud_last_push',
  lastPull: 'cloud_last_pull',
  lastError: 'cloud_last_error',
  schemaSeen: 'cloud_schema_seen', // the app's NEEDS_SCHEMA at the last pull
} as const;

export interface CloudLink { shop_id: string; user_id: string; at: string }

/** The newest database update (supabase/migrations) this version of the app needs. */
export const NEEDS_SCHEMA = 19;

export class CloudOutdatedError extends Error {
  constructor() {
    super(`The cloud database needs update ${String(NEEDS_SCHEMA).padStart(4, '0')} before this phone can sync (README, "Set up the cloud"). Nothing is lost: your changes stay on this phone until then.`);
  }
}

const upToDate = new WeakSet<CloudApi>();
/**
 * Never send to (or read from) a database that is older than this app: it would silently ignore new columns,
 * and that information would never arrive. Waits in the queue instead.
 */
async function checkSchema(api: CloudApi): Promise<void> {
  if (upToDate.has(api)) return;
  let v = 0;
  try {
    v = Number(await api.rpc<number>('cloud_schema'));
  } catch (e) {
    if (!/cloud_schema/.test(e instanceof Error ? e.message : String(e))) throw e; // no internet etc.
  }
  if (!(v >= NEEDS_SCHEMA)) throw new CloudOutdatedError();
  upToDate.add(api);
}

const PUSH_BATCH = 200;
const PULL_PAGE = 500;
/** After this many failed tries a row is only retried by "Sync now", not by the automatic sync. */
export const MAX_AUTO_ATTEMPTS = 8;

function table(name: SyncedTable): Table<BaseRow, string> {
  return db().table(name) as Table<BaseRow, string>;
}

/** Only one push or pull at a time, even if a timer and a button fire together. */
let running: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = running.then(fn, fn);
  running = next.catch(() => undefined);
  return next;
}

// ---------------------------------------------------------------- linking (first-time setup)

export class CloudLinkError extends Error {
  constructor(public code: 'other_shop' | 'not_owner' | 'claimed', message: string) { super(message); }
}

/**
 * Connect this phone's shop to the signed-in cloud account.
 * First time ever: uploads the shop and owner (claim_shop). After that: checks the account belongs to this shop.
 * Then puts EVERY row in the queue once, so the first upload is complete even for rows written before sync existed.
 */
export async function linkCloud(api: CloudApi): Promise<CloudLink> {
  const shopId = await getSetting<string | null>('shop_id', null);
  const userId = await getSetting<string | null>('user_id', null);
  if (!shopId || !userId) throw new Error('Shop is not set up yet');
  await checkSchema(api);
  let me = await api.rpc<WhoAmI>('whoami');
  if (!me.shop_id) {
    if (me.claimed) throw new CloudLinkError('claimed', 'This cloud is already used by another shop or account.');
    const shop = await db().shops.get(shopId);
    const owner = await db().users.get(userId);
    if (!shop || !owner) throw new Error('Shop is not set up yet');
    await api.rpc('claim_shop', { p_shop: shop, p_owner: owner });
    me = await api.rpc<WhoAmI>('whoami');
  }
  if (me.shop_id !== shopId) throw new CloudLinkError('other_shop', 'This account belongs to a different shop.');
  if (me.role !== 'owner') throw new CloudLinkError('not_owner', 'Only the owner account can turn on cloud backup.');

  await rebuildQueue();
  const link: CloudLink = { shop_id: shopId, user_id: me.user_id!, at: new Date().toISOString() };
  await setSetting(K.linked, link);
  return link;
}

/**
 * Owner sign-in on a new phone (or one holding some other shop): replace EVERYTHING here with the
 * signed-in owner's shop from the cloud, and keep this phone linked. Only the owner account may do this.
 * The caller saves a backup file of anything real on the phone first.
 */
export async function restoreFromCloud(api: CloudApi): Promise<CloudLink> {
  const me = await api.rpc<WhoAmI>('whoami');
  if (!me.shop_id || !me.user_id || me.role !== 'owner') {
    throw new CloudLinkError('not_owner', 'This account is not the owner of this shop.');
  }
  await checkSchema(api); // before anything on this phone is cleared
  const d = db();
  await d.transaction('rw', d.tables, async () => {
    for (const t of d.tables) await t.clear();
  });
  await setSetting('shop_id', me.shop_id);
  await setSetting('user_id', me.user_id);
  const link: CloudLink = { shop_id: me.shop_id, user_id: me.user_id, at: new Date().toISOString() };
  await setSetting(K.linked, link);
  // one pull fetches up to 50 pages; a very big shop needs a few
  for (let i = 0; i < 20; i++) {
    const r = await pull(api);
    if (r.received < 50 * PULL_PAGE) break;
  }
  if (!(await d.shops.get(me.shop_id)) || !(await d.users.get(me.user_id))) {
    throw new Error('The shop could not be downloaded. Check the internet and try again.');
  }
  return link;
}

export async function getLink(): Promise<CloudLink | null> {
  return getSetting<CloudLink | null>(K.linked, null);
}

export async function unlink(): Promise<void> {
  await setSetting(K.linked, null);
}

/** Queue every row once (shops and products first, so the cloud gets them in a sensible order). */
export async function rebuildQueue(): Promise<number> {
  const d = db();
  let n = 0;
  await d.transaction('rw', [d.sync_queue, ...SYNCED_TABLES.map((t) => d.table(t))], async () => {
    await d.sync_queue.clear();
    const now = new Date().toISOString();
    for (const t of SYNCED_TABLES) {
      const ids = (await d.table(t).toCollection().primaryKeys()) as string[];
      await d.sync_queue.bulkAdd(ids.map((row_id) => ({ table_name: t, row_id, attempts: 0, last_error: null, queued_at: now })));
      n += ids.length;
    }
  });
  return n;
}

// ---------------------------------------------------------------- push

export interface PushSummary { sent: number; ok: number; failed: number; remaining: number }

export function push(api: CloudApi, opts: { retryFailed?: boolean } = {}): Promise<PushSummary> {
  return exclusive(() => pushNow(api, opts));
}

async function pushNow(api: CloudApi, opts: { retryFailed?: boolean }): Promise<PushSummary> {
  await checkSchema(api);
  const sum: PushSummary = { sent: 0, ok: 0, failed: 0, remaining: 0 };
  const skip = new Set<string>(); // rows that failed in this run: don't resend them in the same run
  for (;;) {
    const entries = await db().sync_queue.orderBy('seq').toArray();
    // one entry per row: the newest queue entry stands for all older ones
    const latest = new Map<string, SyncQueueItem>();
    for (const e of entries) {
      const key = `${e.table_name}:${e.row_id}`;
      if (skip.has(key)) continue;
      if (!opts.retryFailed && e.attempts >= MAX_AUTO_ATTEMPTS) continue;
      latest.set(key, e);
    }
    const batch = [...latest.values()].slice(0, PUSH_BATCH);
    if (!batch.length) break;

    const rows: { t: SyncedTable; r: BaseRow }[] = [];
    const gone: SyncQueueItem[] = [];
    for (const e of batch) {
      const r = await table(e.table_name).get(e.row_id);
      if (r) rows.push({ t: e.table_name, r }); else gone.push(e);
    }
    const results = rows.length ? await api.rpc<PushResult[]>('sync_push', { p_rows: rows }) : [];
    const byId = new Map(results.map((x) => [x.id, x]));

    await db().transaction('rw', db().sync_queue, async () => {
      for (const e of batch) {
        const res = byId.get(e.row_id);
        const key = `${e.table_name}:${e.row_id}`;
        // Only entries up to the one we sent are done: an edit made while we were uploading stays queued.
        const sameRow = db().sync_queue.where('row_id').equals(e.row_id)
          .filter((q) => q.table_name === e.table_name && (q.seq ?? 0) <= (e.seq ?? 0));
        if (!res && gone.includes(e)) { await sameRow.delete(); continue; }
        if (res?.ok) { await sameRow.delete(); sum.ok++; continue; }
        sum.failed++;
        skip.add(key);
        await sameRow.modify((q) => { q.attempts += 1; q.last_error = res?.error ?? 'No answer from the cloud'; });
      }
    });
    sum.sent += rows.length;
  }
  sum.remaining = await db().sync_queue.count();
  await setSetting(K.lastPush, new Date().toISOString());
  return sum;
}

// ---------------------------------------------------------------- pull

export interface PullSummary { received: number; applied: number }

export function pull(api: CloudApi): Promise<PullSummary> {
  return exclusive(() => pullNow(api));
}

async function pullNow(api: CloudApi): Promise<PullSummary> {
  await checkSchema(api);
  // The previous version of the app skipped tables it did not know: after an app update, read everything once more.
  const start = (await getSetting<number>(K.schemaSeen, 0)) < NEEDS_SCHEMA ? 0 : await getSetting<number>(K.cursor, 0);
  let since = start;
  let safe = start;
  let stillSafe = true;
  const sum: PullSummary = { received: 0, applied: 0 };
  for (let page = 0; page < 50; page++) {
    const res = await api.rpc<PullPage>('sync_pull', { p_since: since, p_limit: PULL_PAGE });
    sum.received += res.rows.length;
    sum.applied += await applyRows(res.rows);
    // The saved cursor only moves past rows that are certainly final (see sync_pull). Within this run we page on.
    if (stillSafe) {
      safe = Math.max(safe, res.next);
      if (res.next < res.last) stillSafe = false;
    }
    since = Math.max(since, res.last);
    if (!res.more) break;
  }
  await setSetting(K.cursor, safe);
  await setSetting(K.schemaSeen, NEEDS_SCHEMA);
  await setSetting(K.lastPull, new Date().toISOString());
  return sum;
}

/** Cloud timestamps look like "2026-12-01T10:00:00.123456+00:00"; the app stores and compares "2026-12-01T10:00:00.123Z". */
export function normalizeRow(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (typeof v === 'string' && k.endsWith('_at') && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
      const ms = Date.parse(v);
      out[k] = Number.isNaN(ms) ? v : new Date(ms).toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

const KNOWN = new Set<string>(SYNCED_TABLES);
const BILL_STATUS_FIELDS = ['status', 'cancel_reason', 'cancelled_at', 'cancelled_by', 'updated_at'] as const;

/** Save pulled rows locally. Never adds them to the sync queue. Returns how many rows changed. */
export async function applyRows(rows: PullRow[]): Promise<number> {
  if (!rows.length) return 0;
  const d = db();
  const touchedProducts = new Set<string>();
  let applied = 0;
  await d.transaction('rw', SYNCED_TABLES.map((t) => d.table(t)), async () => {
    for (const { t, r: raw } of rows) {
      if (!KNOWN.has(t)) continue;
      const name = t as SyncedTable;
      const r = normalizeRow(raw) as unknown as BaseRow;
      const tbl = table(name);
      const local = await tbl.get(r.id);

      if (!local) {
        await tbl.add(name === 'products' ? ({ ...r, stock_qty: 0 } as BaseRow) : r);
        applied++;
      } else if (name === 'bills') {
        const lb = local as Bill;
        const rb = r as Bill;
        if (rb.updated_at > lb.updated_at && lb.status !== 'cancelled') {
          const changes: Partial<Bill> = {};
          for (const f of BILL_STATUS_FIELDS) (changes as Record<string, unknown>)[f] = rb[f];
          await tbl.update(r.id, changes);
          applied++;
        }
      } else if (!APPEND_ONLY.includes(name) && r.updated_at > local.updated_at) {
        // products: keep this phone's stock number; it's recomputed from movements below
        await tbl.put(name === 'products' ? ({ ...r, stock_qty: (local as unknown as { stock_qty: number }).stock_qty } as BaseRow) : r);
        applied++;
      }

      if (name === 'products') touchedProducts.add(r.id);
      if (name === 'stock_movements') touchedProducts.add((r as unknown as { product_id: string }).product_id);
    }
  });
  if (touchedProducts.size) {
    await d.transaction('rw', [d.products, d.stock_movements], async () => {
      for (const id of touchedProducts) if (await d.products.get(id)) await recomputeStock(id);
    });
  }
  return applied;
}

// ---------------------------------------------------------------- both

export interface SyncSummary { push: PushSummary; pull: PullSummary }

/** Push first (so our changes win ties fairly), then pull. Records the last error for the status screen. */
export async function syncNow(api: CloudApi, opts: { retryFailed?: boolean } = {}): Promise<SyncSummary> {
  try {
    const p = await push(api, opts);
    const q = await pull(api);
    await setSetting(K.lastError, null);
    return { push: p, pull: q };
  } catch (e) {
    await setSetting(K.lastError, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

export interface SyncStatus {
  link: CloudLink | null;
  waiting: number;
  failing: { table: string; row_id: string; error: string | null; attempts: number }[];
  lastPush: string | null;
  lastPull: string | null;
  lastError: string | null;
}

export async function syncStatus(): Promise<SyncStatus> {
  const q = await db().sync_queue.toArray();
  const rows = new Set(q.map((e) => `${e.table_name}:${e.row_id}`));
  const failing = new Map<string, SyncStatus['failing'][number]>();
  for (const e of q) if (e.attempts > 0) failing.set(`${e.table_name}:${e.row_id}`, { table: e.table_name, row_id: e.row_id, error: e.last_error, attempts: e.attempts });
  return {
    link: await getLink(),
    waiting: rows.size,
    failing: [...failing.values()],
    lastPush: await getSetting<string | null>(K.lastPush, null),
    lastPull: await getSetting<string | null>(K.lastPull, null),
    lastError: await getSetting<string | null>(K.lastError, null),
  };
}
