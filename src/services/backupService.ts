/**
 * Backup file: everything in this phone's shop database as one JSON file you can keep anywhere
 * (WhatsApp it to yourself, Google Drive, a pen drive). Restore puts it all back exactly.
 */
import { db } from '../db/db';
import { istDate } from '../lib/dates';
import { downloadBlob } from '../lib/csv';
import { setCloudSyncOn } from './device';

export const BACKUP_FORMAT = 'chaman-kirana-backup';
/** 2 = with memberships and pricing rules, 3 = with bill scanning. Older files can still be restored. */
export const BACKUP_VERSION = 3;

/** Tables in a backup. The upload queue is left out: a restored phone starts with nothing waiting. */
const BACKUP_TABLES = [
  'shops', 'users', 'categories', 'products', 'product_barcodes', 'customers', 'khata_entries', 'suppliers', 'purchases',
  'purchase_items', 'supplier_payments', 'bills', 'bill_items', 'payments', 'stock_movements', 'expenses', 'cash_closings',
  'audit_log', 'shop_rules', 'membership_plans', 'memberships', 'membership_payments',
  'purchase_documents', 'purchase_voids', 'supplier_item_aliases', 'supplier_layout_profiles', 'product_pack_conversions',
  'draft_purchase_scans', 'product_barcode_cache', 'settings', 'held_carts',
] as const;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exported_at: string;
  shop_id: string | null;
  shop_name: string;
  counts: Record<string, number>;
  tables: Record<string, unknown[]>;
}

export async function exportBackup(): Promise<BackupFile> {
  const d = db();
  const tables: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  await d.transaction('r', BACKUP_TABLES.map((t) => d.table(t)), async () => {
    for (const t of BACKUP_TABLES) {
      tables[t] = await d.table(t).toArray();
      counts[t] = tables[t]!.length;
    }
  });
  const shopId = ((tables.settings as { key: string; value: unknown }[]).find((s) => s.key === 'shop_id')?.value as string | undefined) ?? null;
  const shop = (tables.shops as { id: string; name: string }[]).find((s) => s.id === shopId);
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exported_at: new Date().toISOString(), shop_id: shopId, shop_name: shop?.name ?? '', counts, tables };
}

export function backupFileName(day = istDate()): string {
  return `chaman-kirana-backup-${day}.json`;
}

export async function downloadBackup(): Promise<BackupFile> {
  const b = await exportBackup();
  downloadBlob(backupFileName(), new Blob([JSON.stringify(b)], { type: 'application/json' }));
  return b;
}

/** Check a file really is one of our backups before touching anything. */
export function parseBackup(text: string): BackupFile {
  let b: BackupFile;
  try { b = JSON.parse(text) as BackupFile; } catch { throw new Error('This is not a backup file'); }
  if (!b || b.format !== BACKUP_FORMAT || typeof b.tables !== 'object') throw new Error('This is not a backup file');
  if (b.version > BACKUP_VERSION) throw new Error('This backup was made by a newer version of the app. Update the app first.');
  for (const t of BACKUP_TABLES) if (!Array.isArray(b.tables[t] ?? [])) throw new Error(`Backup is damaged (${t})`);
  if (!(b.tables.shops ?? []).length) throw new Error('Backup has no shop in it');
  return b;
}

/**
 * Replace EVERYTHING on this phone with the backup. Cloud backup is switched off afterwards
 * (sign in again to switch it on; the cloud keeps whichever copy of each row is newer).
 */
export async function restoreBackup(b: BackupFile): Promise<void> {
  const d = db();
  const all = [...BACKUP_TABLES, 'sync_queue'].map((t) => d.table(t));
  await d.transaction('rw', all, async () => {
    for (const t of all) await t.clear();
    for (const name of BACKUP_TABLES) {
      let rows = b.tables[name] ?? [];
      if (name === 'settings') rows = (rows as { key: string }[]).filter((s) => !s.key.startsWith('cloud_'));
      if (rows.length) await d.table(name).bulkAdd(rows);
    }
  });
  setCloudSyncOn(false);
}
