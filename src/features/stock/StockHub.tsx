import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { formatINR } from '../../lib/money';
import { allSupplierDues, expiringSoon, lowStock } from '../../services/purchaseService';
import { listNeedsDetails } from '../../services/productService';
import { Icon, type IconName } from '../../ui/Icon';
import { Button, PageHeader } from '../../ui/kit';
import { useLocation } from 'wouter';
import '../products/setupStrings';

function Tile({ href, icon, label, badge, tone }: { href: string; icon: IconName; label: string; badge?: string; tone?: 'red' | 'amber' }) {
  return (
    <Link href={href} className="flex min-h-24 flex-col justify-between rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5 active:bg-gray-100">
      <span className="flex items-center justify-between">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-light text-brand"><Icon name={icon} /></span>
        {badge && <span className={`rounded-full px-2 py-0.5 text-sm font-bold ${tone === 'red' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900'}`}>{badge}</span>}
      </span>
      <span className="text-lg font-semibold">{label}</span>
    </Link>
  );
}

export function StockHub() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const data = useLiveQuery(async () => {
    const dues = await allSupplierDues();
    return { needs: (await listNeedsDetails()).length, low: (await lowStock()).length, exp: (await expiringSoon(30)).length, owe: [...dues.values()].reduce((s, v) => s + Math.max(0, v), 0) };
  }, []);
  return (
    <div className="px-3">
      <PageHeader title={t('stock.title')} />
      <Button big icon="truck" className="mb-3 w-full" onClick={() => navigate('/purchase/new')}>{t('stock.newPurchase')}</Button>
      <div className="grid grid-cols-2 gap-3">
        <Tile href="/low" icon="alert" label={`${t('stock.low')} / ${t('stock.reorder')}`} badge={data?.low ? String(data.low) : undefined} tone="red" />
        <Tile href="/expiry" icon="alert" label={t('stock.expiry')} badge={data?.exp ? String(data.exp) : undefined} tone="amber" />
        <Tile href="/purchases" icon="bill" label={t('stock.purchases')} />
        {!!data?.needs && <Tile href="/needs" icon="tag" label={t('su.needs')} badge={String(data.needs)} tone="amber" />}
        <Tile href="/suppliers" icon="truck" label={t('stock.suppliers')} badge={data?.owe ? formatINR(data.owe, { hideZeroPaise: true }) : undefined} tone="amber" />
      </div>
    </div>
  );
}
