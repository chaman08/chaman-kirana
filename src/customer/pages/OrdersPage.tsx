/** The customer's orders (kept on the phone; refreshed from the cloud when online). */
import { useEffect } from 'react';
import { Link } from 'wouter';
import { useOnline } from '../../app/useOnline';
import { isDelivery, isFinal } from '../../lib/orders';
import { Icon } from '../../ui/Icon';
import { PageHeader } from '../../ui/kit';
import { hasSession } from '../auth';
import { useT } from '../i18n';
import { GoogleCard } from '../extras';
import { refreshMyOrders, useOrders } from '../orderStore';
import { useShop } from '../store';
import { money, statusLabel } from '../ui';

export default function OrdersPage() {
  const { t, lang } = useT();
  const online = useOnline();
  const { shopId } = useShop();
  const orders = useOrders();
  useEffect(() => {
    if (online && shopId && hasSession()) void refreshMyOrders(shopId).catch(() => {});
  }, [online, shopId]);

  return (
    <div>
      <PageHeader title={t('ord.list')} right={<Link href="/account" className="flex min-h-12 items-center gap-1 rounded-xl px-3 font-semibold text-brand-dark underline"><Icon name="user" size={20} />{t('acct.title')}</Link>} />
      {orders.length === 0 && <p className="p-6 text-center text-lg text-gray-700">{t('ord.none')}</p>}
      <ul className="space-y-2 px-3">
        {orders.map((o) => (
          <li key={o.id}>
            <Link href={`/orders/${o.id}`} className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-black/5">
              <span>
                <span className="block font-bold">{o.order_no}</span>
                <span className="block text-sm text-gray-700">
                  {t('ord.placedAt', { when: new Date(o.created_at).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) })}
                </span>
              </span>
              <span className="text-right">
                <span className={`block rounded-full px-2 py-0.5 text-sm font-bold ${isFinal(o.status) ? 'bg-gray-100 text-gray-800' : 'bg-brand-light text-brand-dark'}`}>{statusLabel(t, o.status, isDelivery(o))}</span>
                <span className="tabular block font-semibold">{money(o.grand_total)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="p-3"><GoogleCard /></div>
      <Link href="/help" className="mx-3 inline-flex min-h-12 items-center font-semibold text-brand-dark underline">{t('help.title')}</Link>
    </div>
  );
}
