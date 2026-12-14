/**
 * Runs the real migration files on PGlite (Postgres compiled to WebAssembly) with a small Supabase shim,
 * then lets tests run queries exactly as a visitor, a guest customer, the owner, staff or the server would.
 */
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const ROOT = join(import.meta.dirname, '..');

export function migrationFiles(): string[] {
  return readdirSync(join(ROOT, 'migrations'))
    .filter((f) => /^\d{4}_.+\.sql$/.test(f) && !f.endsWith('.down.sql'))
    .sort();
}

/** Who is running a query. `null` = not signed in (the public anon key). */
export type Actor = null | 'service' | { uid: string; anonymous?: boolean; google?: boolean };

export class TestDb {
  constructor(public pg: PGlite) {}

  /** Run `fn` as `actor` inside one transaction (rolled back if it throws). */
  async as<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.pg.transaction(async (tx) => {
      if (actor === 'service') {
        await tx.exec(`set local role service_role; set local request.jwt.claims = '{"role":"service_role"}'`);
      } else if (actor === null) {
        await tx.exec(`set local role anon; set local request.jwt.claims = '{"role":"anon"}'`);
      } else {
        // like Supabase: app_metadata.providers lists how this user can sign in (a linked guest becomes non-anonymous)
        const providers = actor.google ? ['google'] : [actor.anonymous ? 'anonymous' : 'email'];
        const claims = JSON.stringify({ sub: actor.uid, role: 'authenticated', is_anonymous: !!actor.anonymous && !actor.google,
          app_metadata: { providers } });
        await tx.exec(`set local role authenticated`);
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
      }
      return fn(tx);
    });
  }

  /** Call a database function the way supabase-js `rpc()` does. */
  async rpc<T = unknown>(actor: Actor, fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const names = Object.keys(args);
    const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
    return this.as(actor, async (tx) => {
      const res = await tx.query<{ r: T }>(sql, names.map((n) => toParam(args[n])));
      return res.rows[0]!.r;
    });
  }

  async rows<T = Record<string, unknown>>(actor: Actor, sql: string, params: unknown[] = []): Promise<T[]> {
    return this.as(actor, async (tx) => (await tx.query<T>(sql, params)).rows);
  }

  /** Make a sign-in account. Returns the actor to pass to as()/rpc(). */
  async account(opts: { anonymous?: boolean; email?: string } = {}): Promise<{ uid: string; anonymous: boolean }> {
    const uid = randomUUID();
    await this.pg.query('insert into auth.users(id, email, is_anonymous) values ($1, $2, $3)', [uid, opts.email ?? null, !!opts.anonymous]);
    return { uid, anonymous: !!opts.anonymous };
  }
}

function toParam(v: unknown): unknown {
  if (v !== null && typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v);
  return v;
}

/** A database with every migration applied. Built once per test file, then copied for each test. */
let template: Promise<File | Blob> | null = null;

async function buildTemplate(): Promise<File | Blob> {
  const pg = new PGlite();
  await pg.exec(readFileSync(join(ROOT, 'tests', 'supabase-shim.sql'), 'utf8'));
  for (const f of migrationFiles()) {
    try {
      await pg.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
    } catch (e) {
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
    }
  }
  const dump = await pg.dumpDataDir('none');
  await pg.close();
  return dump;
}

export async function freshDb(): Promise<TestDb> {
  template ??= buildTemplate();
  const pg = new PGlite({ loadDataDir: await template });
  await pg.waitReady;
  return new TestDb(pg);
}

// ---------- row builders (same shape the phone sends) ----------

const T0 = '2026-12-01T10:00:00.000Z';
export function base(shopId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: randomUUID(), shop_id: shopId, created_at: T0, updated_at: T0, deleted: false, ...extra };
}

export function shopRow(id = randomUUID()): Record<string, unknown> {
  return {
    ...base(id, { id }), name: 'Chaman Kirana Stores', address: 'Main Road', phone: '9800000000', upi_id: 'chaman@upi',
    upi_payee_name: 'Chaman Kirana', bill_footer: 'Thanks', gst_enabled: false, gstin: '', round_off_enabled: true,
    default_language: 'en', bill_prefix: 'CK',
  };
}

export function productRow(shopId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return base(shopId, {
    name_en: 'Tata Salt 1kg', name_hi: 'टाटा नमक', search_keys: ['p:tata', 'p:salt'], category_id: null, unit: 'pcs', is_loose: false,
    mrp: 2800, purchase_price: 2200, selling_price: 2700, gst_rate: 0, stock_qty: 0, low_stock_level: 2000, expiry_date: null,
    internal_code: null, default_supplier_id: null, parent_product_id: null, parent_conversion_qty: null, is_public: true, ...extra,
  });
}

export function movementRow(shopId: string, productId: string, qty: number, reason = 'purchase'): Record<string, unknown> {
  return base(shopId, { product_id: productId, qty_change: qty, reason, ref_type: null, ref_id: null, note: '', created_by: null });
}

/** A claimed shop with a signed-in owner. */
export async function ownedShop(db: TestDb) {
  const owner = await db.account({ email: 'owner@example.com' });
  const shop = shopRow();
  const ownerUser = base(shop.id as string, { name: 'Chaman', phone: '9800000000', role: 'owner', active: true, auth_user_id: null });
  await db.rpc(owner, 'claim_shop', { p_shop: shop, p_owner: ownerUser });
  return { owner, shopId: shop.id as string, shop, ownerUser };
}

export async function push(db: TestDb, actor: Actor, rows: [string, Record<string, unknown>][]) {
  return db.rpc<{ id: string; ok: boolean; error?: string }[]>(actor, 'sync_push', { p_rows: rows.map(([t, r]) => ({ t, r })) });
}

// ---------- customer side ----------

export const ALL_DAY = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), [['00:00', '24:00']]]));

/** A shop open all day, taking orders, with products pushed from the "phone". */
export async function customerShop(db: TestDb, settings: Record<string, unknown> = {}) {
  const s = await ownedShop(db);
  await db.rpc(s.owner, 'owner_save_settings', {
    p: { accepting_orders: true, opening_hours: ALL_DAY, prep_minutes: 0, slot_minutes: 30, max_orders_per_slot: 5,
      self_checkout_enabled: true, default_hold_back_packed: 1000, default_hold_back_loose: 500, ...settings },
  });
  const salt = productRow(s.shopId, { name_en: 'Tata Salt 1kg', selling_price: 2700, mrp: 2800, purchase_price: 2200, low_stock_level: 0 });
  const rice = productRow(s.shopId, { name_en: 'Rice (loose)', unit: 'kg', is_loose: true, selling_price: 6000, mrp: 6000, purchase_price: 5000, low_stock_level: 0 });
  const hidden = productRow(s.shopId, { name_en: 'Owner only', is_public: false });
  await push(db, s.owner, [
    ['products', salt], ['products', rice], ['products', hidden],
    ['stock_movements', movementRow(s.shopId, salt.id as string, 10_000)],
    ['stock_movements', movementRow(s.shopId, rice.id as string, 20_000)],
    ['stock_movements', movementRow(s.shopId, hidden.id as string, 5_000)],
  ]);
  return { ...s, salt: salt.id as string, rice: rice.id as string, hidden: hidden.id as string };
}

/** A guest customer who has given consent, name and phone. */
export async function customer(db: TestDb, shopId: string, phone = '9876543210', name = 'Ramesh') {
  const c = await db.account({ anonymous: true });
  await db.rpc(c, 'save_profile', { p_shop: shopId, p_name: name, p_phone: phone, p_lang: 'en', p_consent: { version: 'v1', lang: 'en', text_hash: 'abc' } });
  return c;
}

export interface OrderJson {
  id: string; status: string; order_no: string; pickup_code: string | null; exit_code: string | null;
  subtotal: number; round_off: number; grand_total: number; confirmed_total: number; bill_id: string | null; bill_no: string | null;
  items: { id: string; product_id: string; requested_qty: number; final_qty: number | null; line_total: number; unit_price: number }[];
  events: { to: string; kind: string; actor: string }[];
}
export interface PlaceResult { result: 'ok' | 'changed'; repeat?: boolean; order?: OrderJson; changes?: { product_id: string; change: string }[]; far_away?: boolean }

export async function firstSlot(db: TestDb, shopId: string): Promise<string> {
  const slots = await db.rpc<{ start: string; remaining: number }[]>(null, 'get_slots', { p_shop: shopId });
  return slots[0]!.start;
}
