/** A supplier's bill, page by page: camera, crop, uploads and PDFs. Everything is saved as an unfinished bill as you go. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import type { BillPage } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { useApp } from '../../app/AppContext';
import type { Quad } from '../../lib/billImage';
import { HARD_TO_READ, readShare, textLines } from '../../lib/billWords';
import { addPage, MAX_PAGES, pagesOf, removePage, replacePage, saveReading, type NewPage } from '../../services/billPageService';
import { chooseSupplierOf } from '../../services/billMatchService';
import { refreshReview, reviewOf } from '../../services/billReviewService';
import { isDemo } from '../../services/device';
import { getDraft } from '../../services/draftService';
import { typedOf } from '../../services/manualPurchaseService';
import { createSupplier, listSuppliers } from '../../services/supplierService';
import { Select } from '../../ui/inputs';
import { Button, Card, Field, IconButton, PageHeader, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { BillCamera } from './BillCamera';
import { BillReview } from './BillReview';
import { CropPage } from './CropPage';
import { PdfError, readPdf } from './pdfBill';
import { PictureError } from './picture';
import { Progress } from './Progress';
import { downloadReader, getReaderLang, missingFiles, ReadError, readPages } from './reader';
import { downloadMB } from './readerFiles';
import { BILL_FILES, takeBillStart } from './start';
import './strings';

function errorKey(e: unknown): string {
  if (e instanceof PictureError || e instanceof PdfError || e instanceof ReadError) return `bs.err.${e.code}`;
  const { name, message = '' } = e as Error;
  if (name === 'QuotaExceededError' || /quota/i.test(message)) return 'bs.err.full';
  return message === 'too-many-pages' ? 'bs.tooMany' : 'bs.err.other';
}
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** Shows a saved picture, and frees it again when it leaves the screen. */
function Picture({ blob, alt, className }: { blob: Blob; alt: string; className?: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url ? <img src={url} alt={alt} className={className} /> : <span className={className} />;
}

const NO_PAGES: BillPage[] = [];
interface Crop { photo: Blob; fromCamera: boolean; page?: BillPage }

export default function BillPagesPage({ id }: { id?: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [draftId, setDraftId] = useState<string | null>(() => id ?? new URLSearchParams(window.location.search).get('bill'));
  const [supplierId, setSupplierId] = useState('');
  const [newSup, setNewSup] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [busy, setBusy] = useState<{ text: string; share?: number } | null>(null);
  const [open, setOpen] = useState<BillPage | null>(null);
  /** Reading just went wrong. */
  const [failed, setFailed] = useState(false);
  const justRead = useRef(false);
  const queue = useRef<File[]>([]);
  const stop = useRef<AbortController | null>(null);
  const draftRef = useRef(draftId);
  const supplierRef = useRef('');
  const input = useRef<HTMLInputElement>(null);

  const suppliers = useLiveQuery(listSuppliers, []);
  // asked separately, so that typing in the review does not load the pictures again
  const data = useLiveQuery(async () => ({ draft: draftId ? await getDraft(draftId) : null }), [draftId]);
  const loaded = useLiveQuery(async () => (draftId ? pagesOf(draftId) : []), [draftId]);
  const pages = loaded ?? NO_PAGES;

  const fail = (e: unknown) => toast(t(errorKey(e), { n: MAX_PAGES }), 'error');
  const add = async (p: NewPage) => {
    const first = !draftRef.current;
    const row = await addPage(draftRef.current, p, supplierRef.current || null);
    draftRef.current = row.draft_id;
    setDraftId(row.draft_id);
    // the address now names this bill, so a phone that reloads the app comes back to it instead of starting another
    // (after a "?", because a new path would restart the screen and drop the files still waiting)
    if (first) navigate(`/purchase/scan?bill=${row.draft_id}`, { replace: true });
  };

  /** Uploaded files one after the other: PDFs are opened straight away, pictures go through the crop screen. */
  const next = async (): Promise<void> => {
    for (;;) {
      const f = queue.current.shift();
      if (!f) return;
      if (!isPdf(f)) { setCrop({ photo: f, fromCamera: false }); return; }
      const ctrl = new AbortController();
      stop.current = ctrl;
      setBusy({ text: t('bs.pdfStart') });
      try {
        const room = MAX_PAGES - (draftRef.current ? (await pagesOf(draftRef.current)).length : 0);
        const r = await readPdf(f, {
          maxPages: room, signal: ctrl.signal, onPage: add,
          onProgress: (p) => setBusy({ text: t('bs.pdfBusy', { n: p.page, m: p.pages }) }),
        });
        if (!ctrl.signal.aborted && r.pages > r.read) toast(t('bs.tooMany', { n: MAX_PAGES }), 'error');
      } catch (e) {
        fail(e);
      } finally {
        setBusy(null);
        stop.current = null;
      }
    }
  };

  const unread = pages.filter((p) => !p.words);
  const { shop } = useApp();
  const draft = data?.draft, review = reviewOf(draft);
  // typing has started: the photos are then only there to look at
  const typed = (typedOf(draft)?.lines.length ?? 0) > 0;
  const typeIt = (hard = false) => navigate(`/purchase/draft/${draftId}${hard ? '?hard=1' : ''}`);
  // the items are sorted out once every page has been read, and again after a page was added or changed
  const allRead = pages.length > 0 && !unread.length;
  const [sorted, setSorted] = useState<BillPage[] | null>(null);
  useEffect(() => {
    if (!draftId || !allRead || typed) return;
    let on = true;
    refreshReview(draftId, shop.name)
      .then(async ({ recognised }) => {
        if (recognised) toast(t('bs.f.known', { name: recognised }));
        const asked = justRead.current;
        justRead.current = false;
        // nothing usable was found: straight to typing, with the photo at the top
        if (on && asked && !reviewOf(await getDraft(draftId))?.lines.length) { typeIt(true); return; }
        if (on) setSorted(pages);
      })
      .catch((e) => { if (on) fail(e); });
    return () => { on = false; };
  }, [draftId, loaded, typed]);
  // on another phone the pictures are missing, but the review is there and can be finished
  const show = draft && review && !typed && loaded && (pages.length ? allRead && sorted === pages : true);
  const toDownload = useLiveQuery(() => missingFiles(getReaderLang()), [busy === null]) ?? [];
  const read = async () => {
    const ctrl = new AbortController();
    stop.current = ctrl;
    const lang = getReaderLang();
    setFailed(false);
    justRead.current = true;
    try {
      if ((await missingFiles(lang)).length) {
        setBusy({ text: t('bs.downloading'), share: 0 });
        await downloadReader(lang, ctrl.signal, (share) => setBusy({ text: t('bs.downloading'), share }));
      }
      const pageNo = (p: BillPage) => pages.findIndex((x) => x.id === p.id) + 1;
      const show = (i: number, share: number) => setBusy({ text: t('bs.reading', { n: i + 1, m: unread.length }), share: (i + share) / unread.length });
      show(0, 0);
      await readPages(unread, lang, ctrl.signal, show, async (p, r) => {
        await saveReading(p.id, r);
        if (r.upright) toast(t('bs.turnedRound', { n: pageNo(p) }));
      });
    } catch (e) {
      justRead.current = false;
      if (!ctrl.signal.aborted) { fail(e); setFailed(true); }
    } finally {
      stop.current = null;
      setBusy(null);
    }
  };

  // once, when the screen opens
  useEffect(() => {
    const w = takeBillStart();
    if (w && 'camera' in w) setCamera(true);
    else if (w) { queue.current = w.files; void next(); }
    return () => { queue.current = []; stop.current?.abort(); };
  }, []);
  // the supplier saved with the draft
  const saved = data?.draft?.supplier_id;
  useEffect(() => { if (saved) { setSupplierId(saved); supplierRef.current = saved; } }, [saved]);

  const chooseSupplier = async (v: string) => {
    setSupplierId(v);
    supplierRef.current = v;
    if (draftRef.current) await chooseSupplierOf(draftRef.current, v || null);
  };
  const saveNewSupplier = async () => {
    if (!newSup?.trim()) return;
    const s = await createSupplier({ name: newSup });
    await chooseSupplier(s.id);
    setNewSup(null);
  };

  if (crop) {
    const close = () => { setCrop(null); void next(); };
    return (
      <>
        <PageHeader title={t('bs.crop')} onBack={close} />
        <CropPage photo={crop.photo} quad={crop.page?.quad as Quad | undefined} turn={crop.page?.turn}
          onRetake={crop.fromCamera ? () => { setCrop(null); setCamera(true); } : undefined}
          onError={(e) => { fail(e); if (e instanceof PictureError && e.code === 'unreadable') close(); }}
          onDone={async (p) => {
            if (crop.page) await replacePage(crop.page.id, { ...p, kind: crop.page.kind });
            else await add(p);
            close();
          }} />
      </>
    );
  }

  const missing = !!data?.draft && !!loaded && !pages.length && Number(data.draft.state.pages) > 0;
  const full = pages.length >= MAX_PAGES;
  const couldnt = !typed && pages.length > 0 && (failed || (allRead && ((!!review && !review.lines.length)
    || pages.every((p) => p.kind !== 'pdf_text' && readShare(p.words!) < HARD_TO_READ))));
  return (
    <>
      <PageHeader title={t('bs.title')} onBack={() => (typed ? typeIt() : navigate('/purchase/new'))} />
      {draftId && data && !data.draft ? <p role="alert" className="p-6 text-center text-lg">{t('bs.gone')}</p> : (
        <div className="flex flex-col gap-3 px-3 pb-6">
          <Card>
            {newSup === null ? (
              <Select label={t('bs.supplier')} value={supplierId} onChange={(e) => (e.target.value === '__new' ? setNewSup('') : void chooseSupplier(e.target.value))}>
                <option value="">{t('bs.supplierAuto')}</option>
                {suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                <option value="__new">{t('bs.supplierNew')}</option>
              </Select>
            ) : (
              <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void saveNewSupplier(); }}>
                <Field className="flex-1" label={t('bs.supplierName')} value={newSup} onChange={(e) => setNewSup(e.target.value)} autoFocus />
                <Button type="submit" className="h-14" disabled={!newSup.trim()}>{t('common.save')}</Button>
                <IconButton icon="x" label={t('common.cancel')} onClick={() => setNewSup(null)} />
              </form>
            )}
          </Card>

          {missing && !busy && <p className="rounded-xl bg-amber-50 p-3 text-amber-950">{t('bs.notHere')}</p>}
          {data && loaded && !pages.length && !missing && !busy && <p className="px-1 text-lg">{t('bs.empty')}</p>}
          {pages.length > 0 && (
            <ul className="grid grid-cols-2 gap-3" data-testid="bill-pages">
              {pages.map((p, i) => (
                <li key={p.id} className="overflow-hidden rounded-xl bg-white ring-1 ring-black/10">
                  <button type="button" disabled={!!busy} onClick={() => setOpen(p)} aria-label={t('bs.openPage', { n: i + 1 })} className="block w-full text-left">
                    <Picture blob={p.clean} alt="" className="block h-48 w-full object-contain" />
                  </button>
                  <div className="p-2">
                    <p className="font-semibold">{t('bs.page', { n: i + 1 })}</p>
                    {p.words && <p className="text-sm text-gray-700">{p.kind === 'pdf_text' ? t('bs.pdfText') : t('bs.wordsFound', { n: p.words.length })}</p>}
                    {p.words && p.kind !== 'pdf_text' && readShare(p.words) < HARD_TO_READ && <p className="text-sm font-semibold text-amber-800">{t('bs.hard')}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {busy ? (
            <Progress label={busy.text} share={busy.share} onStop={() => { queue.current = []; stop.current?.abort(); }} />
          ) : (
            <>
              {typed && <Button big icon="check" onClick={() => typeIt()}>{t('bs.typeOn')}</Button>}
              {couldnt && (
                <div role="alert" className="flex flex-col gap-2 rounded-2xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-700/40">
                  <p className="text-lg font-bold">{t('bs.couldnt')}</p>
                  <p>{t('bs.couldntHint')}</p>
                  <Button big onClick={() => typeIt(true)}>{t('bs.typeIt')}</Button>
                </div>
              )}
              {unread.length > 0 && !typed && (
                <div>
                  <Button big icon="search" className="w-full" onClick={() => void read()}>{t('bs.read')}</Button>
                  {toDownload.length > 0 && <p className="mt-1 px-1 text-sm text-gray-700">{t('bs.readFirst', { n: downloadMB(toDownload) })}</p>}
                </div>
              )}
              <p className="px-1 text-sm text-gray-700">{t('bs.tip')}</p>
              <Button big={!pages.length} icon="scan" variant={pages.length ? 'secondary' : 'primary'} disabled={full}
                onClick={() => setCamera(true)}>{t(pages.length ? 'bs.nextPage' : 'bs.takePhoto')}</Button>
              <Button variant="secondary" icon="upload" disabled={full} onClick={() => input.current?.click()}>{t('bs.uploadMore')}</Button>
              <input ref={input} type="file" multiple accept={BILL_FILES} className="hidden" data-testid="bill-upload-more"
                onChange={(e) => { queue.current = [...(e.target.files ?? [])]; e.target.value = ''; void next(); }} />
              {pages.length > 0 && !typed && !couldnt && <Button variant="secondary" onClick={() => typeIt()}>{t('bs.typeIt')}</Button>}
              {pages.length > 0 && (
                <Button icon="check" variant="secondary" onClick={() => { toast(t('bs.savedDraft')); navigate('/purchases'); }}>{t('bs.later')}</Button>
              )}
            </>
          )}

          {show && !busy && <BillReview pages={pages} draft={draft} review={review} onSupplier={chooseSupplier} />}
        </div>
      )}

      {camera && <BillCamera onClose={() => setCamera(false)} onPhoto={(b) => { setCamera(false); setCrop({ photo: b, fromCamera: true }); }} />}
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? t('bs.page', { n: pages.findIndex((p) => p.id === open.id) + 1 }) : ''}>
        {open && (
          <div className="flex flex-col gap-3">
            {/* twice the width of the screen and scrolls, so small print can be read */}
            <div className="max-h-[60dvh] overflow-auto rounded-xl ring-1 ring-black/10" tabIndex={0} role="group" aria-label={t('bs.title')}>
              <Picture blob={open.clean} alt={t('bs.title')} className="w-[200%] max-w-none" />
            </div>
            {open.words && isDemo() && (
              <details className="rounded-xl bg-white p-3 ring-1 ring-black/10">
                <summary className="min-h-8 font-semibold">{t('bs.textFound')}</summary>
                {open.words.length ? <p className="mt-2 text-sm whitespace-pre-line" data-testid="page-text">{textLines(open.words).map((l) => l.map((w) => w.text).join(' ')).join('\n')}</p>
                  : <p className="mt-2">{t('bs.nothingFound')}</p>}
              </details>
            )}
            {open.kind !== 'pdf_text' && (
              <Button variant="secondary" onClick={() => { setCrop({ photo: open.original, fromCamera: false, page: open }); setOpen(null); }}>{t('bs.adjust')}</Button>
            )}
            <Button variant="ghost" className="text-red-700" icon="trash"
              onClick={() => { if (confirm(t('bs.deletePageConfirm'))) { void removePage(open.id); setOpen(null); } }}>{t('bs.deletePage')}</Button>
          </div>
        )}
      </Sheet>
    </>
  );
}
