/**
 * Phone ↔ cloud sync, end to end: the real sync engine on a phone database (fake IndexedDB)
 * against the real migrations on Postgres (PGlite). No mocks of the rules on either side.
 */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import { addToCart, cancelBill, checkout } from '../../src/services/billService';
import { createProduct, updateProduct } from '../../src/services/productService';
import { createCustomer } from '../../src/services/customerService';
import { getRules, memberInfo, saveRules, setMemberUntil } from '../../src/services/membershipService';
import { addDays, istDate } from '../../src/lib/dates';
import { createShop } from '../../src/services/shopService';
import { exportBackup, parseBackup, restoreBackup } from '../../src/services/backupService';
import { CloudLinkError, K, MAX_AUTO_ATTEMPTS, linkCloud, normalizeRow, pull, push, restoreFromCloud, syncNow, syncStatus, type CloudApi } from '../../src/sync/engine';
import { getSetting } from '../../src/db/write';
import { ALL_DAY, customer, firstSlot, freshDb, type Actor, type OrderJson, type TestDb } from '../../supabase/tests/harness';

let n = 0;
let cloud: TestDb;
let owner: { uid: string; anonymous: boolean };
let api: CloudApi;

function cloudAs(actor: Actor): CloudApi {
  return { rpc: <T,>(fn: string, args: Record<string, unknown> = {}) => cloud.rpc<T>(actor, fn, args) };
}
const cloudRows = <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => cloud.rows<T>('service', sql, p);

beforeEach(async () => {
  await useTestDb(`test-sync-${n++}`);
  await createShop({ name: 'Chaman Kirana Stores', phone: '9876543210', upi_id: 'chaman@upi' });
  cloud = await freshDb();
  owner = await cloud.account({ email: 'owner@example.com' });
  api = cloudAs(owner);
});

async function soldShop() {
  const salt = await createProduct({ name_en: 'Tata Salt', unit: 'pcs', selling_price: 2700, purchase_price: 2200, opening_stock: 20_000 });
  const rice = await createProduct({ name_en: 'Rice', unit: 'kg', is_loose: true, selling_price: 6000, opening_stock: 50_000 });
  const bill = await checkout({ lines: addToCart(addToCart([], salt, 'en', 2000), rice, 'en', 1500), payments: [{ method: 'cash', amount: 14400 }] });
  return { salt, rice, bill };
}

describe('turning on cloud backup', () => {
  it('uploads the whole shop the first time, with the same stock and bills as the phone', async () => {
    const { salt, rice, bill } = await soldShop();
    await db().sync_queue.clear(); // even if the queue had been lost, linking re-queues everything
    await linkCloud(api);
    const res = await push(api);
    expect(res.failed).toBe(0);
    expect(res.remaining).toBe(0);

    const stock = await cloudRows<{ id: string; stock_qty: string }>('select id, stock_qty from products');
    expect(Number(stock.find((p) => p.id === salt.id)!.stock_qty)).toBe(18_000);
    expect(Number(stock.find((p) => p.id === rice.id)!.stock_qty)).toBe(48_500);
    const [b] = await cloudRows<{ bill_no: string; grand_total: string }>('select * from bills');
    expect(b!.bill_no).toBe(bill.bill.bill_no);
    expect(Number(b!.grand_total)).toBe(14400);
    for (const t of ['bill_items', 'payments', 'stock_movements', 'users', 'shops', 'audit_log']) {
      const local = await db().table(t).count();
      expect((await cloudRows(`select id from ${t}`)).length, t).toBe(local);
    }
    expect((await syncStatus()).link?.shop_id).toBe((await db().shops.toArray())[0]!.id);
  });

  it('refuses an account that belongs to another shop, and a cloud already used by someone else', async () => {
    await linkCloud(api);
    // a second phone with a different shop, signing in with the same owner account
    await useTestDb(`test-sync-${n++}`);
    await createShop({ name: 'Other', phone: '9000000000' });
    await expect(linkCloud(api)).rejects.toThrow(CloudLinkError);
    await expect(linkCloud(api)).rejects.toThrow(/different shop/);
    // …or with a different account
    const other = await cloud.account({ email: 'x@example.com' });
    await expect(linkCloud(cloudAs(other))).rejects.toThrow(/already used/);
  });
});

describe('member prices', () => {
  it('rules, members and item prices reach the cloud and come back on a new phone', async () => {
    const milk = await createProduct({ name_en: 'Milk', unit: 'packet', selling_price: 3000, purchase_price: 2800, member_price: 2900, is_perishable: true, perishable_margin_bp: 700 });
    const asha = await createCustomer({ name: 'Asha' });
    const until = addDays(istDate(), 30);
    await setMemberUntil(asha.id, until);
    await saveRules({ perishable_margin_bp: 800, member_round_to: 100, grace_days: 5 });
    await linkCloud(api);
    expect((await push(api)).failed).toBe(0);
    await useTestDb(`test-sync-${n++}`);
    await restoreFromCloud(api);
    expect(await db().products.get(milk.id)).toMatchObject({ member_price: 2900, is_perishable: true, perishable_margin_bp: 700 });
    expect(await memberInfo(asha.id)).toMatchObject({ status: 'active', membership: { paid_until: until } });
    expect(await getRules()).toEqual({ perishable_margin_bp: 800, member_round_to: 100, grace_days: 5 });
  });

  it('waits, and loses nothing, when the cloud does not have update 0020 yet', async () => {
    await linkCloud(api);
    await push(api);
    await soldShop();
    const waiting = await db().sync_queue.count();
    expect(waiting).toBeGreaterThan(0);
    const old: CloudApi = { rpc: (fn, args) => fn === 'cloud_schema'
      ? Promise.reject(new Error('Could not find the function public.cloud_schema without parameters in the schema cache')) : api.rpc(fn, args) };
    await expect(push(old)).rejects.toThrow(/0020/);
    await expect(pull(old)).rejects.toThrow(/0020/);
    await expect(restoreFromCloud(old)).rejects.toThrow(/0020/);
    expect(await db().sync_queue.count()).toBe(waiting);
    expect(await db().bills.count()).toBe(1);
    expect((await push(api)).failed).toBe(0);
    expect(await db().sync_queue.count()).toBe(0);
  });
});

describe('owner sign-in on a new phone', () => {
  it('anyone can ask which shop owns the cloud: none at first, then the owner shop', async () => {
    expect(await cloud.rpc(null, 'cloud_shop', {})).toBeNull();
    await linkCloud(api);
    expect(await cloud.rpc(null, 'cloud_shop', {})).toBe((await db().shops.toArray())[0]!.id);
  });

  it('the owner gets the whole shop from the cloud; the phone is linked and has the same stock and bills', async () => {
    const { salt, bill } = await soldShop();
    const shopId = (await db().shops.toArray())[0]!.id;
    await linkCloud(api);
    await push(api);

    // a new phone that someone had filled with a test shop of their own
    await useTestDb(`test-sync-${n++}`);
    await createShop({ name: 'Somebody else', phone: '9000000000' });
    const link = await restoreFromCloud(api);

    expect(link.shop_id).toBe(shopId);
    expect((await db().shops.toArray()).map((s) => s.id)).toEqual([shopId]);
    expect(await getSetting('shop_id', null)).toBe(shopId);
    expect((await db().products.get(salt.id))!.stock_qty).toBe(18_000);
    expect((await db().bills.toArray()).map((b) => b.bill_no)).toEqual([bill.bill.bill_no]);
    expect((await syncStatus()).link?.shop_id).toBe(shopId);
  });

  it('refuses anyone but the owner, and leaves the phone as it was', async () => {
    await linkCloud(api);
    await useTestDb(`test-sync-${n++}`);
    await createShop({ name: 'Customer phone', phone: '9000000000' });
    const stranger = await cloud.account({ email: 'stranger@example.com' });
    await expect(restoreFromCloud(cloudAs(stranger))).rejects.toThrow(/not the owner/);
    const guest = await cloud.account({ anonymous: true });
    await expect(restoreFromCloud(cloudAs(guest))).rejects.toThrow(/not the owner/);
    expect((await db().shops.toArray()).map((s) => s.name)).toEqual(['Customer phone']);
  });
});

describe('every day: push', () => {
  it('a cancelled bill reaches the cloud as cancelled, with stock put back', async () => {
    const { salt, bill } = await soldShop();
    await linkCloud(api);
    await push(api);
    await cancelBill(bill.bill.id, 'Customer returned');
    await push(api);
    const [b] = await cloudRows<{ status: string }>('select status from bills');
    expect(b!.status).toBe('cancelled');
    const [p] = await cloudRows<{ stock_qty: string }>('select stock_qty from products where id = $1', [salt.id]);
    expect(Number(p!.stock_qty)).toBe(20_000);
  });

  it('a change made while uploading stays queued for the next upload', async () => {
    const { salt } = await soldShop();
    await linkCloud(api);
    let edited = false;
    const slowApi: CloudApi = {
      async rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
        const out = await api.rpc<T>(fn, args);
        if (fn === 'sync_push' && !edited) { edited = true; await updateProduct(salt.id, { selling_price: 2800 }); }
        return out;
      },
    };
    await push(slowApi);
    // the push loop picks the new edit up straight away; nothing is lost either way
    const [p] = await cloudRows<{ selling_price: string }>('select selling_price from products where id = $1', [salt.id]);
    expect(Number(p!.selling_price)).toBe(2800);
    expect(await db().sync_queue.count()).toBe(0);
  });

  it('a row the cloud refuses is kept with its error, and stops auto-retrying after a few tries', async () => {
    await soldShop();
    await linkCloud(api);
    const target = (await db().products.toArray())[0]!;
    const picky: CloudApi = {
      async rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
        const out = await api.rpc<T>(fn, args);
        if (fn === 'sync_push') return (out as { id: string; ok: boolean }[]).map((r) => r.id === target.id ? { ...r, ok: false, error: 'test refusal' } : r) as T;
        return out;
      },
    };
    const first = await push(picky);
    expect(first.failed).toBe(1);
    const st = await syncStatus();
    expect(st.failing).toEqual([expect.objectContaining({ row_id: target.id, error: 'test refusal', attempts: 1 })]);
    for (let i = 1; i < MAX_AUTO_ATTEMPTS; i++) await push(picky);
    expect((await push(picky)).sent).toBe(0); // given up automatically…
    expect((await push(api, { retryFailed: true })).ok).toBe(1); // …until "Sync now"
    expect(await db().sync_queue.count()).toBe(0);
  });
});

describe('every day: pull', () => {
  it('an online order collected in the cloud becomes a normal bill on the phone, and stock goes down', async () => {
    const { salt } = await soldShop();
    await linkCloud(api);
    await push(api);
    const shopId = (await db().shops.toArray())[0]!.id;
    await cloud.rpc(owner, 'owner_save_settings', { p: { accepting_orders: true, opening_hours: ALL_DAY, prep_minutes: 0 } });
    const c = await customer(cloud, shopId);
    const placed = await cloud.rpc<{ order: OrderJson }>(c, 'place_order', {
      p_shop: shopId,
      p_request: { client_request_id: randomUUID(), kind: 'pickup', slot_start: await firstSlot(cloud, shopId), lines: [{ product_id: salt.id, qty: 3000 }] },
    });
    await cloud.rpc(owner, 'owner_set_status', { p_order: placed.order.id, p_to: 'accepted' });
    await cloud.rpc(owner, 'owner_collect_order', { p_order: placed.order.id, p_code: placed.order.pickup_code, p_payments: [{ method: 'upi', amount: 8100 }] });

    const res = await pull(api);
    expect(res.applied).toBeGreaterThan(0);
    const online = (await db().bills.toArray()).find((b) => b.source === 'online_pickup')!;
    expect(online.bill_no).toMatch(/-W001$/);
    expect(online.grand_total).toBe(8100);
    expect(online.created_at).toMatch(/Z$/); // stored in the app's own format
    expect(await db().bill_items.where('bill_id').equals(online.id).count()).toBe(1);
    expect((await db().payments.where('bill_id').equals(online.id).first())!.method).toBe('upi');
    expect((await db().products.get(salt.id))!.stock_qty).toBe(15_000);
    expect(await db().sync_queue.count()).toBe(0); // pulled rows are never sent back
  });

  it('newer edits win in both directions; the phone keeps its own stock number', async () => {
    const { salt } = await soldShop();
    await linkCloud(api);
    await push(api);
    // an older cloud edit does not overwrite the phone
    await cloud.pg.query(`update products set name_en = 'Old name', updated_at = '2020-01-01' where id = $1`, [salt.id]);
    await pull(api);
    expect((await db().products.get(salt.id))!.name_en).toBe('Tata Salt');
    // a newer one does
    await cloud.pg.query(`update products set name_en = 'Tata Salt 1kg', updated_at = now() + interval '1 hour', stock_qty = 1 where id = $1`, [salt.id]);
    await pull(api);
    const p = (await db().products.get(salt.id))!;
    expect(p.name_en).toBe('Tata Salt 1kg');
    expect(p.stock_qty).toBe(18_000);
  });

  it('the cursor never skips fresh rows, and pulling twice changes nothing', async () => {
    await soldShop();
    await linkCloud(api);
    await push(api);
    await pull(api);
    expect(await getSetting(K.cursor, -1)).toBe(0); // everything is under a minute old
    const again = await pull(api);
    expect(again.received).toBeGreaterThan(0);
    expect(again.applied).toBe(0);
    await cloud.pg.exec(`set session_replication_role = replica;
      do $$ declare t text; begin for t in select name from private.synced_tables loop
        execute format('update public.%I set server_updated_at = now() - interval ''5 minutes''', t); end loop; end $$;
      set session_replication_role = origin`);
    await pull(api);
    expect(await getSetting<number>(K.cursor, 0)).toBeGreaterThan(0);
    expect((await pull(api)).received).toBe(0);
  });

  it('syncNow records a failure for the status screen, and clears it on success', async () => {
    await linkCloud(api);
    const broken: CloudApi = { rpc: () => Promise.reject(new Error('No internet')) };
    await db().sync_queue.add({ table_name: 'shops', row_id: (await db().shops.toArray())[0]!.id, attempts: 0, last_error: null, queued_at: '' });
    await expect(syncNow(broken)).rejects.toThrow('No internet');
    expect((await syncStatus()).lastError).toBe('No internet');
    await syncNow(api);
    expect((await syncStatus()).lastError).toBeNull();
  });
});

describe('timestamps', () => {
  it('normalizes cloud timestamps to the app format, leaves other fields alone', () => {
    expect(normalizeRow({ created_at: '2026-12-01T10:00:00.123456+00:00', business_date: '2026-12-01', name: '2026-12-01T10:00' }))
      .toEqual({ created_at: '2026-12-01T10:00:00.123Z', business_date: '2026-12-01', name: '2026-12-01T10:00' });
  });
});

describe('backup file', () => {
  it('restores everything exactly, and switches cloud backup off', async () => {
    await soldShop();
    await linkCloud(api);
    const before = await exportBackup();
    expect(before.counts.bills).toBe(1);
    expect(before.shop_name).toBe('Chaman Kirana Stores');
    const text = JSON.stringify(before);

    await useTestDb(`test-sync-${n++}`); // a new, empty phone
    await restoreBackup(parseBackup(text));
    const after = await exportBackup();
    // everything comes back, except this phone's cloud link (cloud backup is switched off after a restore)
    const settingKeys = (f: typeof before) => (f.tables.settings as { key: string }[]).map((x) => x.key).sort();
    expect(settingKeys(after)).toEqual(settingKeys(before).filter((k) => !k.startsWith('cloud_')));
    expect({ ...after.counts, settings: 0 }).toEqual({ ...before.counts, settings: 0 });
    expect(after.tables.products).toEqual(before.tables.products);
    expect(await getSetting('shop_id', null)).toBe(before.shop_id);
    expect(await getSetting(K.linked, null)).toBeNull();
    expect(await db().sync_queue.count()).toBe(0);
  });

  it('refuses files that are not backups', () => {
    expect(() => parseBackup('hello')).toThrow(/not a backup/);
    expect(() => parseBackup('{"format":"x"}')).toThrow(/not a backup/);
    expect(() => parseBackup(JSON.stringify({ format: 'chaman-kirana-backup', version: 99, tables: {} }))).toThrow(/newer version/);
  });
});
