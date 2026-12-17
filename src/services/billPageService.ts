/** Pictures of the bill being reviewed. They stay on this phone until the purchase is saved. */
import { db } from '../db/db';
import type { BillPage } from '../db/types';
import { tx } from '../db/write';
import { uuid } from '../lib/ids';
import { nowIso } from '../lib/dates';
import { cleanUpPhotos } from './photoService';
import { createDraft, getDraft, saveDraft } from './draftService';

/** A bill longer than this is almost certainly several bills in one file. */
export const MAX_PAGES = 20;

export type NewPage = Pick<BillPage, 'kind' | 'original' | 'clean' | 'w' | 'h' | 'quad' | 'turn' | 'words'>;

export async function pagesOf(draftId: string): Promise<BillPage[]> {
  return (await db().bill_pages.where('draft_id').equals(draftId).toArray()).sort((a, b) => a.page_no - b.page_no);
}

/** The draft remembers how many pages there were, so another phone can say that the pictures are not here. */
async function countPages(draftId: string): Promise<void> {
  const pages = await db().bill_pages.where('draft_id').equals(draftId).count();
  // read and write together, so an answer given at the same moment is not lost
  await tx(['draft_purchase_scans'], async () => {
    const d = await getDraft(draftId);
    if (d) await saveDraft(draftId, { state: { ...d.state, pages } });
  });
}

/** Adds a page at the end. With no draft yet it starts one, so backing out early leaves nothing behind. */
export async function addPage(draftId: string | null, page: NewPage, supplierId: string | null = null): Promise<BillPage> {
  const before = draftId ? await pagesOf(draftId) : [];
  if (before.length >= MAX_PAGES) throw new Error('too-many-pages');
  const id = draftId ?? (await createDraft({ pages: 0 }, supplierId)).id;
  const row: BillPage = { ...page, id: uuid(), draft_id: id, page_no: (before.at(-1)?.page_no ?? 0) + 1, created_at: nowIso() };
  await db().bill_pages.add(row);
  await countPages(id);
  return row;
}

export async function replacePage(id: string, page: NewPage): Promise<void> {
  await db().bill_pages.update(id, page);
}

/** The words read from a page (and the page the right way up, if it was upside down). Nothing if the page is gone. */
export async function saveReading(id: string, r: Pick<BillPage, 'words'> & { upright?: Partial<BillPage> }): Promise<void> {
  await db().bill_pages.update(id, { ...r.upright, words: r.words });
}

export async function removePage(id: string): Promise<void> {
  const p = await db().bill_pages.get(id);
  if (!p) return;
  await db().bill_pages.delete(id);
  await countPages(p.draft_id);
}

/** The text of a bill is not kept for longer than this. It can be read again from the picture. */
const KEEP_TEXT_DAYS = 30;

/** Free the space of pictures whose draft was saved or thrown away (also on another phone) or no longer exists. */
export async function cleanUpPages(): Promise<void> {
  await cleanUpPhotos();
  for (const id of (await db().bill_pages.orderBy('draft_id').uniqueKeys()) as string[]) {
    const d = await db().draft_purchase_scans.get(id);
    if (!d || d.deleted || d.status !== 'draft') await db().bill_pages.where('draft_id').equals(id).delete();
  }
  const old = new Date(Date.now() - KEEP_TEXT_DAYS * 86_400_000).toISOString();
  await db().bill_pages.filter((p) => !!p.words && p.created_at < old)
    .modify((p) => { p.words = null; if (p.kind === 'pdf_text') p.kind = 'pdf_scan'; });
}
