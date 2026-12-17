/** On a saved purchase: the pictures of its bill. */
import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/i18n';
import { cloudSyncOn, isDemo } from '../../services/device';
import { billPictures } from '../../sync/billPictures';
import { Card } from '../../ui/kit';
import './strings';

export function SavedPictures({ purchaseId }: { purchaseId: string }) {
  const { t } = useI18n();
  const [pages, setPages] = useState<{ page_no: number; url: string | null }[]>([]);
  useEffect(() => {
    let on = true, urls: string[] = [];
    void billPictures(purchaseId, navigator.onLine && cloudSyncOn() && !isDemo()).then((ps) => {
      if (!on) return;
      const made = ps.map((p) => ({ page_no: p.page_no, url: p.blob && URL.createObjectURL(p.blob) }));
      urls = made.flatMap((p) => p.url ?? []);
      setPages(made);
    }).catch(() => undefined);
    return () => { on = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [purchaseId]);
  if (!pages.length) return null;
  return (
    <Card className="mt-3 flex flex-col gap-2">
      <h2 className="text-lg font-bold">{t('bs.pic.title')}</h2>
      {pages.some((p) => !p.url) && <p className="text-gray-700">{t('bs.pic.away')}</p>}
      {pages.map((p) => p.url && (
        <div key={p.page_no} className="max-h-[70dvh] overflow-auto rounded-xl ring-1 ring-black/10" tabIndex={0} role="group" aria-label={t('bs.pic.page', { n: p.page_no })}>
          <img src={p.url} alt={t('bs.pic.page', { n: p.page_no })} className="w-[200%] max-w-none" />
        </div>
      ))}
    </Card>
  );
}
