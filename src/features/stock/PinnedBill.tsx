/** The photo of the bill, at the top of the screen while the purchase is typed. */
import { useState } from 'react';
import type { BillPage } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { Button } from '../../ui/kit';
import { usePageUrls } from '../billscan/RowPicture';
import '../billscan/strings';
import './purchaseStrings';

export function PinnedBill({ pages }: { pages: BillPage[] }) {
  const { t } = useI18n();
  const urls = usePageUrls(pages);
  const [at, setAt] = useState(0);
  const [hidden, setHidden] = useState(false);
  const page = pages[Math.min(at, pages.length - 1)]!, url = urls.get(page.id);
  return (
    <section aria-label={t('pn.pinned')} data-testid="pinned-bill" className="sticky top-12 z-20 border-b border-black/10 bg-surface px-3 py-2 shadow">
      {!hidden && (
        // twice the width of the screen and scrolls, so small print can be read
        <div className="h-[32dvh] overflow-auto rounded-xl bg-white ring-1 ring-black/15" tabIndex={0} role="group" aria-label={t('bs.page', { n: pages.indexOf(page) + 1 })}>
          {url && <img key={page.id} src={url} alt={t('bs.pic.page', { n: pages.indexOf(page) + 1 })} className="w-[200%] max-w-none" />}
        </div>
      )}
      <div className="mt-1 flex gap-2 overflow-x-auto">
        {!hidden && pages.length > 1 && pages.map((p, i) => (
          <button key={p.id} type="button" aria-pressed={p === page} onClick={() => setAt(i)}
            className={`h-11 shrink-0 rounded-xl px-3 font-semibold ring-1 ${p === page ? 'bg-brand text-white ring-brand' : 'bg-white ring-gray-300'}`}>{t('bs.page', { n: i + 1 })}</button>
        ))}
        <Button variant="ghost" className="ml-auto shrink-0" onClick={() => setHidden((h) => !h)}>{t(hidden ? 'pn.show' : 'pn.hide')}</Button>
      </div>
    </section>
  );
}
