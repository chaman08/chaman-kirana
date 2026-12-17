/** A supplier's bill, page by page: camera, crop, uploads and PDFs. Everything is saved as an unfinished bill as you go. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import type { BillPage } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import type { Quad } from '../../lib/billImage';
import { addPage, MAX_PAGES, pagesOf, removePage, replacePage, type NewPage } from '../../services/billPageService';
import { getDraft, saveDraft } from '../../services/draftService';
import { createSupplier, listSuppliers } from '../../services/supplierService';
import { Select } from '../../ui/inputs';
import { Button, Card, Field, IconButton, PageHeader, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { BillCamera } from './BillCamera';
import { CropPage } from './CropPage';
import { PdfError, readPdf } from './pdfBill';
import { PictureError } from './picture';
import { BILL_FILES, takeBillStart } from './start';
import './strings';

function errorKey(e: unknown): string {
  if (e instanceof PictureError || e instanceof PdfError) return `bs.err.${e.code}`;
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
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<BillPage | null>(null);
  const queue = useRef<File[]>([]);
  const stop = useRef<AbortController | null>(null);
  const draftRef = useRef(draftId);
  const supplierRef = useRef('');
  const input = useRef<HTMLInputElement>(null);

  const suppliers = useLiveQuery(listSuppliers, []);
  const data = useLiveQuery(
    async () => (draftId ? { draft: await getDraft(draftId), pages: await pagesOf(draftId) } : { draft: null, pages: [] as BillPage[] }), [draftId]);
  const pages = data?.pages ?? [];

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
      setBusy(t('bs.pdfStart'));
      try {
        const room = MAX_PAGES - (draftRef.current ? (await pagesOf(draftRef.current)).length : 0);
        const r = await readPdf(f, {
          maxPages: room, signal: ctrl.signal, onPage: add,
          onProgress: (p) => setBusy(t('bs.pdfBusy', { n: p.page, m: p.pages })),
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
    if (draftRef.current) await saveDraft(draftRef.current, { supplier_id: v || null });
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

  const missing = !!data?.draft && !pages.length && Number(data.draft.state.pages) > 0;
  const full = pages.length >= MAX_PAGES;
  return (
    <>
      <PageHeader title={t('bs.title')} onBack={() => navigate('/purchase/new')} />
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
          {data && !pages.length && !missing && !busy && <p className="px-1 text-lg">{t('bs.empty')}</p>}
          {pages.length > 0 && (
            <ul className="grid grid-cols-2 gap-3" data-testid="bill-pages">
              {pages.map((p, i) => (
                <li key={p.id}>
                  <button type="button" onClick={() => setOpen(p)} aria-label={t('bs.openPage', { n: i + 1 })}
                    className="block w-full overflow-hidden rounded-xl bg-white text-left ring-1 ring-black/10">
                    <Picture blob={p.clean} alt="" className="block h-48 w-full object-contain" />
                    <span className="block p-2 font-semibold">
                      {t('bs.page', { n: i + 1 })}
                      {p.kind === 'pdf_text' && <span className="block text-sm font-normal text-gray-700">{t('bs.pdfText')}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {busy ? (
            <Card className="flex items-center justify-between gap-2">
              <p role="status" className="font-semibold">{busy}</p>
              <Button variant="secondary" onClick={() => { queue.current = []; stop.current?.abort(); }}>{t('bs.stop')}</Button>
            </Card>
          ) : (
            <>
              <p className="px-1 text-sm text-gray-700">{t('bs.tip')}</p>
              <Button big={!pages.length} icon="scan" variant={pages.length ? 'secondary' : 'primary'} disabled={full}
                onClick={() => setCamera(true)}>{t(pages.length ? 'bs.nextPage' : 'bs.takePhoto')}</Button>
              <Button variant="secondary" icon="upload" disabled={full} onClick={() => input.current?.click()}>{t('bs.uploadMore')}</Button>
              <input ref={input} type="file" multiple accept={BILL_FILES} className="hidden" data-testid="bill-upload-more"
                onChange={(e) => { queue.current = [...(e.target.files ?? [])]; e.target.value = ''; void next(); }} />
              {pages.length > 0 && (
                <Button big icon="check" onClick={() => { toast(t('bs.savedDraft')); navigate('/purchases'); }}>{t('bs.later')}</Button>
              )}
            </>
          )}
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
