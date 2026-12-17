/**
 * The owner's answers to "which item is this?" while a bill is being reviewed. An answer is kept with the unfinished
 * bill, and the supplier's name for the item is remembered for the next bill. The app's own guesses are not remembered.
 */
import { db } from '../db/db';
import type { DraftPurchaseScan } from '../db/types';
import { tx } from '../db/write';
import { canRemember } from '../lib/billMatch';
import { billTextKey } from '../lib/packs';
import { findAlias, forgetAlias, rememberAlias } from './billMemoryService';
import { getDraft, saveDraft } from './draftService';

/** product_id null: "this is a new item". */
export interface Choice { text: string; product_id: string | null }
export type Choices = Record<string, Choice>;

/** The same name on a bill is the same item. A line whose name was not read stands for itself only. */
export const lineKey = (text: string, place: string): string => (canRemember(text) ? billTextKey(text) : `#${place}`);

export const choicesOf = (d: DraftPurchaseScan | null | undefined): Choices => (d?.state.choices as Choices | undefined) ?? {};

async function learn(supplierId: string | null, c: Choice): Promise<void> {
  if (!supplierId || !canRemember(c.text)) return;
  const old = await findAlias(supplierId, c.text);
  if (c.product_id === null) { if (old) await forgetAlias(old.id); } else if (old?.product_id !== c.product_id) await rememberAlias({ supplier_id: supplierId, bill_text: c.text, product_id: c.product_id });
}

/** Saves one answer. False if the bill was finished or thrown away meanwhile. */
export async function choose(draftId: string, key: string, choice: Choice): Promise<boolean> {
  return tx(['draft_purchase_scans', 'supplier_item_aliases', 'products'], async () => {
    const d = await getDraft(draftId);
    if (!d) return false;
    await saveDraft(draftId, { state: { ...d.state, choices: { ...choicesOf(d), [key]: choice } } });
    await learn(d.supplier_id, choice);
    return true;
  });
}

/** The supplier was chosen after some answers were given: now those names can be remembered too. */
export async function chooseSupplierOf(draftId: string, supplierId: string | null): Promise<void> {
  await tx(['draft_purchase_scans', 'supplier_item_aliases', 'products'], async () => {
    if (!(await saveDraft(draftId, { supplier_id: supplierId }))) return;
    for (const c of Object.values(choicesOf(await db().draft_purchase_scans.get(draftId)))) await learn(supplierId, c);
  });
}
