/** On the purchase screens: start from a bill, and go on with unfinished ones. Small, because it loads with those screens. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'wouter';
import { db } from '../../db/db';
import { useI18n } from '../../i18n/i18n';
import { formatDateTime } from '../../lib/dates';
import { cleanUpPages } from '../../services/billPageService';
import { discardDraft, listDrafts } from '../../services/draftService';
import { typedOf } from '../../services/manualPurchaseService';
import { Button, IconButton } from '../../ui/kit';
import { BILL_FILES, startBill } from './start';
import './strings';

export function BillStart() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="grid gap-2">
      <Button big icon="scan" onClick={() => { startBill({ camera: true }); navigate('/purchase/scan'); }}>{t('bs.photo')}</Button>
      <Button variant="secondary" icon="upload" onClick={() => input.current?.click()}>{t('bs.upload')}</Button>
      <input ref={input} type="file" multiple accept={BILL_FILES} className="hidden" data-testid="bill-upload"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) { startBill({ files }); navigate('/purchase/scan'); }
        }} />
    </div>
  );
}

export function DraftList() {
  const { t } = useI18n();
  useEffect(() => { void cleanUpPages().catch(() => undefined); }, []);
  const rows = useLiveQuery(async () => {
    const names = new Map((await db().suppliers.toArray()).map((s) => [s.id, s.name]));
    return (await listDrafts()).map((d) => ({
      id: d.id, at: d.updated_at, name: (d.supplier_id && names.get(d.supplier_id)) || '', pages: Number(d.state.pages) || 0, typed: typedOf(d)?.lines.length ?? null,
    }));
  }, []);
  if (!rows?.length) return null;
  return (
    <section aria-label={t('bs.drafts')} className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
      <h2 className="mb-1 text-lg font-bold">{t('bs.drafts')}</h2>
      <ul className="divide-y divide-amber-200">
        {rows.map((d) => (
          <li key={d.id} className="flex items-center gap-2">
            <Link href={d.typed === null ? `/purchase/scan/${d.id}` : `/purchase/draft/${d.id}`} className="flex min-h-14 flex-1 flex-col justify-center py-2">
              <span className="text-lg font-semibold">{d.name || t('bs.noSupplier')}</span>
              <span className="text-sm text-gray-700">{[formatDateTime(d.at), d.pages === 1 ? t('bs.page1') : d.pages || !d.typed ? t('bs.pages', { n: d.pages }) : '', d.typed ? t('bs.typed', { n: d.typed }) : ''].filter(Boolean).join(' · ')}</span>
            </Link>
            <IconButton icon="trash" label={t('bs.discard')}
              onClick={() => { if (confirm(t('bs.discardConfirm'))) void discardDraft(d.id).then(cleanUpPages).catch(() => undefined); }} />
          </li>
        ))}
      </ul>
    </section>
  );
}
