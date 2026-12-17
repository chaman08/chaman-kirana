/** Check the bill, then save it as a purchase. Everything is saved as you go; stock changes only with the last button. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { db } from '../../db/db';
import type { BillPage, DraftPurchaseScan, Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { barcodeVariants } from '../../lib/barcode';
import { buildCatalog, matchSupplier } from '../../lib/billMatch';
import { canMerge, editLine, emptyLine, fingerprint, lineKey, mergeLines, newItems, noSetup, resolve, summarize, unmerge, type HeadField, type Item, type LineEdit, type Review, type Setup } from '../../lib/billReview';
import { formatDate, istDate } from '../../lib/dates';
import { uuid } from '../../lib/ids';
import { shrinkImage } from '../../lib/image';
import { formatINR } from '../../lib/money';
import { aliasesOf } from '../../services/billMemoryService';
import { choicesOf, choose } from '../../services/billMatchService';
import { confirmBill, ConfirmError, editReview, findDuplicate, shopFacts } from '../../services/billReviewService';
import { useRules } from '../../services/membershipService';
import { addDraftPhoto, removeDraftPhoto } from '../../services/photoService';
import { createSupplier, listSuppliers } from '../../services/supplierService';
import { Chips } from '../../ui/inputs';
import { Button, Card, Sheet, Toggle } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { ProductSearch } from '../products/ProductSearch';
import { SetupSheet } from '../products/SetupSheet';
import { DateBox, MoneyBox, TextBox } from './inputs';
import { LineCard, productLabel } from './LineCard';
import { RowPicture, usePageUrls } from './RowPicture';
import './strings';

/** The kept copy of a page: readable, and small enough for years of bills in the free storage. */
const COPY_PX = 1200, COPY_BYTES = 250_000;

interface Props { draft: DraftPurchaseScan; review: Review; pages: BillPage[]; onSupplier: (id: string) => Promise<void> }

export function BillReview({ draft, review, pages, onSupplier }: Props) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [, navigate] = useLocation();
  const rules = useRules();
  /** The line whose item is being chosen; add: a line that is not on the list yet. */
  const [asking, setAsking] = useState<{ id: string; add?: boolean } | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Going through the new items: their lines as they were at the start, and which one is on the screen. */
  const [run, setRun] = useState<{ ids: string[]; at: number } | null>(null);
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const urls = usePageUrls(pages);
  const supplierId = draft.supplier_id;

  const facts = useLiveQuery(shopFacts, []);
  const suppliers = useLiveQuery(listSuppliers, []);
  const aliases = useLiveQuery(async () => (supplierId ? aliasesOf(supplierId) : []), [supplierId]);
  const catalog = useMemo(() => buildCatalog(facts?.products ?? []), [facts]);
  const products = useMemo(() => new Map(facts?.products.map((p) => [p.id, p])), [facts]);
  const items = useMemo(() => (facts && aliases
    ? resolve(review, { packs: facts.packs, usual: facts.usual, products, catalog, aliases, choices: choicesOf(draft), today: istDate() }) : null),
  [draft, facts, aliases]);
  const total = review.total ?? items?.reduce((s, i) => s + (i.total ?? 0), 0) ?? 0;
  const duplicate = useLiveQuery(() => findDuplicate(supplierId, review.invoiceNo, review.date, total), [supplierId, review.invoiceNo, review.date, total]) ?? null;
  if (!items) return null;
  const sum = summarize(review, items, supplierId, duplicate?.id ?? null);
  const todo = new Set(sum.todo);

  const save = (change: (r: Review) => Review) => {
    last.current = editReview(draft.id, change).catch((e: Error) => toast(e.message, 'error'));
    return last.current;
  };
  const edit = (id: string, e: LineEdit) => void save((r) => ({ ...r, lines: r.lines.map((l) => (l.id === id ? editLine(l, e, r.addsGst) : l)) }));
  const head = <K extends HeadField>(k: K, v: Review[K]) => void save((r) => ({ ...r, [k]: v, edited: [...new Set([...r.edited, k])] }));
  const decide = async (id: string, product_id: string | null) => {
    const l = review.lines.find((x) => x.id === id);
    if (l) await choose(draft.id, { [lineKey(l.text, l.id)]: { text: l.text, product_id } });
  };

  const open = asking && !asking.add ? items.find((i) => i.line.id === asking.id) : undefined;
  const answer = async (product_id: string | null) => {
    if (!asking) return;
    const { id, add } = asking;
    setAsking(null);
    if (add) {
      setAdded(id);
      await choose(draft.id, { [lineKey('', id)]: { text: '', product_id } });
      await save((r) => ({ ...r, lines: [...r.lines, { ...emptyLine(id), unit: 'pcs', touched: true }] }));
    } else {
      await decide(id, product_id);
      if (supplierId && product_id) toast(t('bs.f.learned'));
    }
  };
  const unknown = items.filter((i) => i.state === 'none');
  const allNew = () => choose(draft.id, Object.fromEntries(unknown.map((i) => [i.key, { text: i.line.text, product_id: null }])));

  const fresh = newItems(items), unfinished = fresh.filter((i) => !i.line.setup?.done);
  const setting = run ? fresh.find((i) => i.line.id === run.ids[run.at]) : undefined;
  const nextItem = () => setRun((r) => (r && r.at + 1 < r.ids.length ? { ...r, at: r.at + 1 } : null));
  const setUp = (id: string, e: LineEdit, s: Partial<Setup> = {}) => save((r) => ({
    ...r, lines: r.lines.map((l) => (l.id === id ? editLine(l, { ...e, setup: { ...(l.setup ?? noSetup), ...s } }, r.addsGst) : l)),
  }));
  const pictureOf = ({ line: l }: Item): ReactNode => {
    const page = pages.find((p) => p.id === l.page), url = page && urls.get(page.id);
    return page && url && l.box ? <RowPicture page={page} url={url} box={l.box} /> : null;
  };

  const known = suppliers ? matchSupplier(review, suppliers) : null;
  const addSupplier = async () => onSupplier((await createSupplier({ name: review.supplier!, gstin: review.gstin ?? '' })).id);
  const skipped = review.lines.filter((l) => l.skipped);

  const showNext = () => {
    const i = items.find((x) => x.todo.length);
    const id = i ? `line-${i.line.id}` : todo.has('gap') ? 'bill-gap' : todo.has('duplicate') || todo.has('supplier') ? 'bill-head' : 'bill-pay';
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  };
  const confirm = async () => {
    setSaving(true);
    try {
      await last.current; // the last thing typed
      const pictures: { page_no: number; blob: Blob }[] = [];
      for (const [n, p] of pages.entries()) {
        try { pictures.push({ page_no: n + 1, blob: await shrinkImage(p.clean, COPY_PX, COPY_BYTES) }); } catch { toast(t('bs.r.noPicture', { n: n + 1 }), 'error'); }
      }
      const p = await confirmBill(draft.id, fingerprint(items, sum), pictures);
      toast(t('bs.r.saved'));
      navigate(`/purchases/${p.id}`, { replace: true });
    } catch (e) {
      toast(e instanceof ConfirmError ? t(`bs.r.err.${e.code}`) : t('bs.r.err.other', { why: (e as Error).message }), 'error');
      setSaving(false);
    }
  };
  const note = (key: string, text: string) => <p key={key} className="rounded-lg bg-amber-50 p-2 text-amber-950">{text}</p>;

  return (
    <section aria-label={t('bs.r.title')} data-testid="bill-review" className="flex flex-col gap-3 pb-44">
      <Card className="flex flex-col gap-3">
        <h2 id="bill-head" className="scroll-mt-16 text-lg font-bold">{t('bs.r.title')}</h2>
        {suppliers && !supplierId && !known && review.supplier && (
          <Button variant="secondary" icon="plus" onClick={() => void addSupplier()}>{t('bs.f.addSupplier', { name: review.supplier })}</Button>
        )}
        {known && supplierId && known.id !== supplierId && note('other', t('bs.f.otherSupplier', { name: known.name }))}
        {todo.has('supplier') && note('supplier', t('bs.r.needSupplier'))}
        <div className="grid grid-cols-2 gap-3">
          <TextBox label={t('bs.f.no')} value={review.invoiceNo ?? ''} onSave={(v) => head('invoiceNo', v || null)} />
          <DateBox label={t('bs.f.date')} value={review.date} max={istDate()} onSave={(v) => head('date', v)} />
        </div>
        <MoneyBox label={t('bs.f.total')} value={review.total} onSave={(v) => head('total', v)} />
        {review.gstin && <p className="text-sm text-gray-700">GSTIN {review.gstin}</p>}
        {review.warnings.map((w) => note(w, t(`bs.f.${w}`)))}
        {duplicate && (
          <div role="alert" className="rounded-lg bg-red-50 p-3 text-red-950 ring-1 ring-red-700/40">
            <p className="font-semibold">{t('bs.r.duplicate')}</p>
            <p className="text-sm">{formatDate(duplicate.purchase_date)} · {duplicate.invoice_no || '—'} · {formatINR(duplicate.total)}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Link href={`/purchases/${duplicate.id}`} className="inline-flex min-h-12 items-center font-semibold underline">{t('bs.r.seeIt')}</Link>
              {todo.has('duplicate')
                ? <Button variant="secondary" onClick={() => void save((r) => ({ ...r, dupOk: duplicate.id }))}>{t('bs.r.notDuplicate')}</Button>
                : <span>{t('bs.r.saveAnyway')}</span>}
            </div>
          </div>
        )}
      </Card>

      <p className="px-1 font-semibold">
        {t('bs.f.count', { n: items.length })}
        {sum.open > 0 ? <span className="text-amber-800"> · {t('bs.f.doubt', { n: sum.open })}</span> : items.length > 0 && <span className="text-green-800"> · {t('bs.r.allDone')}</span>}
      </p>
      {unknown.length > 1 && <Button variant="secondary" icon="plus" onClick={() => void allNew()}>{t('bs.r.allNew', { n: unknown.length })}</Button>}
      {unfinished.length > 0 && (
        <div>
          <Button variant="secondary" icon="tag" className="w-full" onClick={() => setRun({ ids: unfinished.map((i) => i.line.id), at: 0 })}>{t('su.start', { n: unfinished.length })}</Button>
          <p className="mt-1 px-1 text-sm text-gray-700">{t('su.startHint')}</p>
        </div>
      )}
      <ul className="flex flex-col gap-3">
        {items.map((i) => {
          const l = i.line;
          const twin = i.twin ? review.lines.find((x) => x.id === i.twin) : undefined;
          return (
            <LineCard key={l.id} item={i} rules={rules} startOpen={l.id === added}
              picture={pictureOf(i)} onSetup={fresh.includes(i) ? () => setRun({ ids: [l.id], at: 0 }) : null}
              onEdit={(e) => edit(l.id, e)} onChoose={() => setAsking({ id: l.id })} onNew={() => void decide(l.id, null)}
              onMerge={twin && canMerge(twin, l) ? () => void save((r) => ({ ...r, lines: mergeLines(r.lines, twin.id, l.id) })) : null}
              onUnmerge={l.before ? () => void save((r) => ({ ...r, lines: unmerge(r.lines, l.id) })) : null} />
          );
        })}
      </ul>
      <Button variant="secondary" icon="plus" onClick={() => setAsking({ id: uuid(), add: true })}>{t('bs.r.addLine')}</Button>
      {skipped.length > 0 && (
        <details className="rounded-2xl bg-white p-3 ring-1 ring-black/10">
          <summary className="min-h-8 font-semibold">{t('bs.r.skipped', { n: skipped.length })}</summary>
          <ul>
            {skipped.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 py-1">
                <span className="min-w-0 break-words">{l.text || t('bs.f.noName')} · {l.total === null ? '?' : formatINR(l.total)}</span>
                <Button variant="ghost" onClick={() => edit(l.id, { skipped: false })}>{t('bs.r.restore')}</Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {sum.gap !== null && Math.abs(sum.gap) >= 100 && items.length > 0 && (
        <Card className="flex flex-col gap-2">
          <h2 id="bill-gap" className="scroll-mt-16 text-lg font-bold">{t('bs.r.gapTitle', { n: formatINR(Math.abs(sum.gap)) })}</h2>
          <p>{t(sum.gap > 0 ? 'bs.r.gapMore' : 'bs.r.gapLess')}</p>
          {todo.has('gap')
            ? <Button variant="secondary" disabled={sum.open > 0} onClick={() => void save((r) => ({ ...r, gapOk: sum.gap }))}>{t(sum.gap > 0 ? 'bs.r.isCharge' : 'bs.r.isDiscount')}</Button>
            : <p className="font-semibold text-green-800">{t(sum.gap > 0 ? 'bs.r.charge' : 'bs.r.discount', { n: formatINR(Math.abs(sum.gap)) })}</p>}
        </Card>
      )}

      <Card className="flex flex-col gap-3">
        <h2 id="bill-pay" className="scroll-mt-16 text-lg font-bold">{t('bs.r.payTitle', { amt: formatINR(sum.payable) })}</h2>
        <Chips<string> label={t('bs.r.payHow')} value={review.pay ?? ''} onChange={(v) => void save((r) => ({ ...r, pay: v as Review['pay'] }))}
          options={[{ value: 'full', label: t('bs.r.payFull') }, { value: 'none', label: t('bs.r.payNone') }, { value: 'part', label: t('bs.r.payPart') }]} />
        {review.pay === 'part' && <MoneyBox label={t('purchase.paid')} value={review.paid} onSave={(paid) => void save((r) => ({ ...r, paid }))} error={todo.has('part') ? t('bs.r.todo.part') : null} />}
        {sum.due > 0 && review.pay && <p className="text-lg font-bold text-red-700">{t('purchase.due', { amt: formatINR(sum.due) })}</p>}
        {sum.paid > 0 && <Toggle label={t('purchase.fromCash')} checked={review.fromCash} onChange={(fromCash) => void save((r) => ({ ...r, fromCash }))} />}
      </Card>

      <div className="no-print fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-gray-200 bg-white px-3 py-2 shadow-[0_-4px_12px_rgba(0,0,0,0.08)]" data-testid="review-footer">
        <div className="mx-auto flex max-w-3xl flex-col gap-1">
          <dl className="grid grid-cols-3 gap-2 text-center text-sm">
            {([['bs.r.mine', sum.mine], ['bs.r.printed', sum.printed], ['bs.r.diff', sum.gap]] as const).map(([k, v]) => (
              <div key={k}>
                <dt className="text-gray-700">{t(k)}</dt>
                <dd className={`tabular text-base font-bold ${k === 'bs.r.diff' && v !== null ? (todo.has('gap') ? 'text-red-700' : 'text-green-800') : ''}`}>{v === null ? '—' : formatINR(v)}</dd>
              </div>
            ))}
          </dl>
          {sum.todo[0] && <button type="button" onClick={showNext} className="min-h-9 text-sm font-semibold text-amber-900 underline">{t(`bs.r.next.${sum.todo[0]}`, { n: sum.open })}</button>}
          <Button big icon="check" disabled={sum.todo.length > 0 || saving} onClick={() => void confirm()}>{t(saving ? 'bs.r.saving' : 'bs.r.confirm')}</Button>
        </div>
      </div>

      {run && setting && (
        <SetupLine key={setting.line.id} item={setting} last={run.at + 1 === run.ids.length} draftId={draft.id} picture={pictureOf(setting)}
          title={run.ids.length > 1 ? t('su.title', { n: run.at + 1, total: run.ids.length }) : t('su.one')}
          clash={(code) => fresh.find((i) => i.key !== setting.key && i.line.setup?.barcode && barcodeVariants(code).includes(i.line.setup.barcode))?.name ?? null}
          onEdit={(e, s) => setUp(setting.line.id, e, s)} onNext={nextItem} onClose={() => setRun(null)}
          onExisting={(p) => { nextItem(); void decide(setting.line.id, p.id); }} />
      )}
      <Sheet open={!!asking} onClose={() => setAsking(null)} title={t(asking?.add ? 'bs.r.addLine' : 'bs.f.which')}>
        {asking && (
          <div className="flex min-h-[50dvh] flex-col gap-3">
            {open && <p>{t('bs.f.onBill')} <b className="break-words">{open.line.text || t('bs.f.noName')}</b>{open.line.mrp ? ` · MRP ${formatINR(open.line.mrp, { hideZeroPaise: true })}` : ''}</p>}
            {open?.options.map((p) => (
              <Button key={p.id} variant={p.id === open.product?.id ? 'primary' : 'secondary'} className="justify-start text-left" onClick={() => void answer(p.id)}>{productLabel(p, lang)}</Button>
            ))}
            <ProductSearch onPick={(p) => void answer(p.id)} placeholder={t('bs.f.search')} />
            <Button variant="ghost" icon="plus" onClick={() => void answer(null)}>{t('bs.f.newItem')}</Button>
          </div>
        )}
      </Sheet>
    </section>
  );
}

interface SetupLineProps {
  item: Item; title: string; last: boolean; picture: ReactNode; draftId: string;
  clash: (code: string) => string | null;
  onEdit: (e: LineEdit, s?: Partial<Setup>) => Promise<unknown>;
  onExisting: (p: Product) => void; onNext: () => void; onClose: () => void;
}

/** A new item that does not exist yet: everything is kept with its line until the bill is saved. */
function SetupLine({ item: i, draftId, onEdit, onNext, ...rest }: SetupLineProps) {
  const s = i.line.setup ?? noSetup;
  const photo = useLiveQuery(async () => (s.photo ? (await db().product_photos.get(s.photo)) ?? null : null), [s.photo]);
  return (
    <SetupSheet {...rest} cost={i.line.free ? null : i.cost} photo={photo ?? null}
      initial={{ name: i.name, brand: s.brand, category: s.category, mrp: i.mrp, sell: i.sell, barcode: s.barcode, own: s.own, isPublic: s.isPublic }}
      onChange={({ name, mrp, sell, ...more }) => void onEdit({ ...(name !== undefined && { name }), ...(mrp !== undefined && { mrp }), ...(sell !== undefined && { sell }) }, more)}
      onPhoto={async (blob, off) => {
        const old = s.photo;
        await onEdit({}, { photo: blob ? await addDraftPhoto(draftId, blob, off) : null });
        if (old) await removeDraftPhoto(old);
      }}
      onSave={async (v, done) => { await onEdit({}, { done, ...(done && { brand: v.brand, category: v.category }) }); onNext(); }} />
  );
}
