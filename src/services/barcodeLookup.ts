/**
 * What Open Food Facts and its sister sites know about a barcode. One barcode at a time, when the owner enters it, and
 * each only once: the answer ("not known" too) is kept and shared with the shop's other phones. Never more than a suggestion.
 */
import { db } from '../db/db';
import type { BarcodeCacheRow } from '../db/types';
import { getShopId, insert, tx } from '../db/write';
import { barcodeVariants, isValidGs1 } from '../lib/barcode';
import { nowIso } from '../lib/dates';
import { idFrom } from '../lib/ids';
import { askSite, OFF_SITES } from '../lib/openFoodFacts';

/** Polite: never faster than this, however quickly the owner scans. */
const GAP_MS = 1000;
let turn: Promise<unknown> = Promise.resolve();
let lastAsked = 0;
const asking = new Map<string, Promise<BarcodeCacheRow | null>>();

function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const next = turn.then(async () => {
    const wait = lastAsked + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAsked = Date.now();
    return fn();
  });
  turn = next.catch(() => undefined);
  return next;
}

/** Codes starting with 2 are made by shops themselves, for weighed goods. Nobody else knows them. */
const worthAsking = (code: string) => isValidGs1(code) && !(code.length === 13 && code.startsWith('2'));

/** What is known already, without asking anybody. */
export async function knownBarcode(code: string): Promise<BarcodeCacheRow | null> {
  return (await db().product_barcode_cache.where('barcode').anyOf(barcodeVariants(code)).toArray()).find((r) => !r.deleted) ?? null;
}

export async function lookupBarcode(raw: string): Promise<BarcodeCacheRow | null> {
  const code = raw.trim();
  if (!worthAsking(code)) return null;
  const known = await knownBarcode(code);
  if (known) return known.found ? known : null;
  if (!navigator.onLine) return null;
  let run = asking.get(code);
  if (!run) {
    run = ask(code).catch(() => null).finally(() => asking.delete(code));
    asking.set(code, run);
  }
  return run;
}

async function ask(code: string): Promise<BarcodeCacheRow | null> {
  for (const { host } of OFF_SITES) {
    const found = await inTurn(() => askSite(host, code)); // no proper answer: throws, nothing is kept, asked again another time
    if (found) return keep(code, { ...found, source: host, found: true });
  }
  await keep(code, { name: '', brand: '', quantity: '', image_url: '', source: '', found: false });
  return null;
}

const keep = (barcode: string, a: Pick<BarcodeCacheRow, 'name' | 'brand' | 'quantity' | 'image_url' | 'source' | 'found'>) =>
  tx(['product_barcode_cache'], async () => {
    const id = idFrom('barcode', getShopId(), barcode);
    return (await db().product_barcode_cache.get(id)) ?? insert<BarcodeCacheRow>('product_barcode_cache', { id, barcode, ...a, fetched_at: nowIso() });
  });
