/** Items that came in with a bill and are not finished: one by one, or all of them in a row. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatINR } from '../../lib/money';
import { formatQty } from '../../lib/qty';
import { photoOf, savePhoto } from '../../services/photoService';
import { displayName, getProduct, listNeedsDetails, makersBarcode, saveDetails } from '../../services/productService';
import { photoUrl, removePhoto } from '../../sync/productPhotos';
import { Icon } from '../../ui/Icon';
import { Button, PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { SetupSheet } from './SetupSheet';

export default function NeedsDetailsPage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const rows = useLiveQuery(listNeedsDetails, []);
  const wanted = new URLSearchParams(useSearch()).get('item');
  /** The list as it was at the start: finishing one must not move the others. */
  const [run, setRun] = useState<{ ids: string[]; at: number } | null>(wanted ? { ids: [wanted], at: 0 } : null);
  const next = () => setRun((r) => (r && r.at + 1 < r.ids.length ? { ...r, at: r.at + 1 } : null));
  if (!rows) return null;
  return (
    <>
      <PageHeader title={t('su.needs')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        <p>{t(rows.length ? 'su.needsHint' : 'su.needsNone')}</p>
        {rows.length > 0 && <Button big icon="check" onClick={() => setRun({ ids: rows.map((p) => p.id), at: 0 })}>{t('su.needsStart', { n: rows.length })}</Button>}
        <ul className="flex flex-col gap-2">
          {rows.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setRun({ ids: [p.id], at: 0 })}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-white p-3 text-left shadow-sm ring-1 ring-black/5 active:bg-gray-100">
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-semibold break-words">{displayName(p, lang)}</span>
                  <span className="block text-sm text-gray-700">{formatINR(p.selling_price, { hideZeroPaise: true })} · {t('su.stock', { n: formatQty(p.stock_qty, p.unit) })}</span>
                </span>
                <Icon name="chevron" className="text-gray-600" />
              </button>
            </li>
          ))}
        </ul>
      </div>
      {run && (
        <OneItem key={run.ids[run.at]} id={run.ids[run.at]!} last={run.at + 1 === run.ids.length}
          title={run.ids.length > 1 ? t('su.title', { n: run.at + 1, total: run.ids.length }) : t('su.one')} onNext={next} onClose={() => setRun(null)} />
      )}
    </>
  );
}

function OneItem({ id, title, last, onNext, onClose }: { id: string; title: string; last: boolean; onNext: () => void; onClose: () => void }) {
  const { lang } = useI18n();
  const toast = useToast();
  const [start, setStart] = useState<{ p: Product; barcode: string } | null>(null);
  const now = useLiveQuery(async () => ({ item: await getProduct(id), photo: await photoOf(id) }), [id]);
  useEffect(() => {
    void (async () => {
      const p = await getProduct(id);
      if (p && !p.deleted) setStart({ p, barcode: (await makersBarcode(id))?.barcode ?? '' }); else onNext();
    })();
  }, [id]);
  if (!start || !now) return null;
  const { p } = start, path = now.item?.image_path, shownName = displayName(p, lang);
  return (
    <SetupSheet title={title} last={last} productId={id} ownCode={p.internal_code} cost={p.purchase_price || null} onClose={onClose}
      initial={{
        name: shownName, brand: p.brand || undefined, category: p.category_id ?? undefined, mrp: p.mrp || null, sell: p.selling_price || null,
        barcode: start.barcode, own: false, isPublic: p.needs_details ? true : p.is_public,
      }}
      photo={now.photo ?? null} photoSrc={path ? photoUrl(path) : null}
      onPhoto={async (blob, off) => { try { await (blob ? savePhoto(id, blob, off) : removePhoto(id)); } catch (e) { toast((e as Error).message, 'error'); } }}
      onSave={async (v, done) => {
        // "Finish later" with half a price typed: the price stays as it was
        const good = !!v.sell && !(v.mrp && v.sell > v.mrp);
        await saveDetails(id, {
          name: v.name === shownName ? '' : v.name, brand: v.brand, category_id: v.category, barcode: v.barcode, own_code: v.own, is_public: v.isPublic,
          mrp: good ? v.mrp ?? v.sell! : p.mrp, selling_price: good ? v.sell! : p.selling_price,
        }, done);
        onNext();
      }} />
  );
}
