/**
 * What the app remembers from bills: which product a supplier's printed name means, how many pieces are in a case,
 * and where the columns are on each supplier's bill. Saved when the owner confirms, never from a guess.
 *
 * Ids are made from what the row is about (idFrom), so two phones learning the same thing offline share one row.
 * Each function opens its own tx(); called inside a bigger one that covers the same tables, it becomes part of it.
 */
import { db } from '../db/db';
import type { BaseRow, PackConversion, SupplierItemAlias, SupplierLayoutProfile, SyncedTable } from '../db/types';
import { getShopId, insert, softDelete, tx, update, type NewRow } from '../db/write';
import { idFrom } from '../lib/ids';
import type { Milli } from '../lib/money';
import { assertPack, billTextKey, normalizeUnit } from '../lib/packs';

/** Insert the row, or change it if it is already there (also one that was deleted before). */
async function remember<T extends BaseRow>(name: SyncedTable, id: string, build: (old: T | null) => NewRow<T>): Promise<T> {
  const old = (await db().table(name).get(id)) as T | undefined;
  const fields = build(old && !old.deleted ? old : null);
  return old ? update<T>(name, old, { ...fields, deleted: false } as unknown as Partial<T>) : insert<T>(name, { ...fields, id });
}

// ---------- supplier's item names ----------

const aliasId = (supplierId: string, key: string) => idFrom('alias', getShopId(), supplierId, key);

export interface AliasInput {
  supplier_id: string;
  bill_text: string;
  product_id: string;
  purchase_unit?: string;
  pieces_per_unit?: Milli | null;
}

/** The owner confirmed (or corrected) this line. Confirming the same product again makes it surer; another product starts over. */
export async function rememberAlias(input: AliasInput): Promise<SupplierItemAlias> {
  const bill_text = input.bill_text.trim();
  const bill_key = billTextKey(bill_text);
  if (!bill_key) throw new Error('The item name on the bill is empty');
  if (input.pieces_per_unit) assertPack(input.pieces_per_unit);
  return tx(['supplier_item_aliases'], () =>
    remember<SupplierItemAlias>('supplier_item_aliases', aliasId(input.supplier_id, bill_key), (old) => {
      const same = old?.product_id === input.product_id ? old : null;
      return {
        supplier_id: input.supplier_id, bill_text, bill_key, product_id: input.product_id,
        // not given: what was learned for this item before stays
        purchase_unit: input.purchase_unit === undefined ? same?.purchase_unit ?? '' : normalizeUnit(input.purchase_unit),
        pieces_per_unit: input.pieces_per_unit === undefined ? same?.pieces_per_unit ?? null : input.pieces_per_unit,
        times_confirmed: (same?.times_confirmed ?? 0) + 1,
      };
    }));
}

/** The remembered meaning of a printed name, unless that product has been deleted since. */
export async function findAlias(supplierId: string, billText: string): Promise<SupplierItemAlias | null> {
  const key = billTextKey(billText);
  if (!key) return null;
  const a = await db().supplier_item_aliases.get(aliasId(supplierId, key));
  if (!a || a.deleted) return null;
  const p = await db().products.get(a.product_id);
  return p && !p.deleted ? a : null;
}

export async function aliasesOf(supplierId: string): Promise<SupplierItemAlias[]> {
  return (await db().supplier_item_aliases.where('supplier_id').equals(supplierId).toArray())
    .filter((a) => !a.deleted)
    .sort((a, b) => b.times_confirmed - a.times_confirmed || a.bill_text.localeCompare(b.bill_text));
}

export async function forgetAlias(id: string): Promise<void> {
  await tx(['supplier_item_aliases'], async () => {
    const a = await db().supplier_item_aliases.get(id);
    if (a && !a.deleted) await softDelete('supplier_item_aliases', a);
  });
}

// ---------- pieces in a case ----------

const packId = (productId: string, unit: string) => idFrom('pack', getShopId(), productId, unit);

export async function rememberPack(productId: string, purchaseUnit: string, piecesPerUnit: Milli): Promise<PackConversion> {
  const unit = normalizeUnit(purchaseUnit);
  if (!unit) throw new Error('Choose the unit on the bill');
  assertPack(piecesPerUnit);
  return tx(['product_pack_conversions'], () =>
    remember<PackConversion>('product_pack_conversions', packId(productId, unit),
      () => ({ product_id: productId, purchase_unit: unit, pieces_per_unit: piecesPerUnit })));
}

export async function findPack(productId: string, purchaseUnit: string): Promise<Milli | null> {
  const unit = normalizeUnit(purchaseUnit);
  if (!unit) return null;
  const row = await db().product_pack_conversions.get(packId(productId, unit));
  return row && !row.deleted ? row.pieces_per_unit : null;
}

// ---------- where the columns are ----------

export async function rememberLayout(supplierId: string, layoutKey: string, hints: Record<string, unknown>): Promise<SupplierLayoutProfile> {
  return tx(['supplier_layout_profiles'], () =>
    remember<SupplierLayoutProfile>('supplier_layout_profiles', idFrom('layout', getShopId(), supplierId, layoutKey),
      (old) => ({ supplier_id: supplierId, layout_key: layoutKey, hints, times_used: (old?.times_used ?? 0) + 1 })));
}

/** A supplier can have several bill designs; the one used most comes first. */
export async function layoutsOf(supplierId: string): Promise<SupplierLayoutProfile[]> {
  return (await db().supplier_layout_profiles.where('supplier_id').equals(supplierId).toArray())
    .filter((l) => !l.deleted)
    .sort((a, b) => b.times_used - a.times_used);
}
