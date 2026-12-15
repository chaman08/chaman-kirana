/** Shop front: name, open/closed, announcements, and the two big buttons. */
import { Link } from 'wouter';
import { DAYS, formatTime, istClock, openState, type Hours } from '../../lib/hours';
import { Icon } from '../../ui/Icon';
import { LangButton } from '../App';
import { useT, type CT } from '../i18n';
import { dismissAlerts, useAlerts } from '../alertStore';
import { InstallNudge } from '../extras';
import { MemberHomeCard } from '../MemberParts';
import { itemName } from '../catalogue';
import { activeOrders, useOrders } from '../orderStore';
import { backInStock } from '../reorder';
import { useShop } from '../store';
import type { CKey } from '../strings';
import { statusLabel } from '../ui';
import { isDelivery } from '../../lib/orders';

function inStore(): boolean {
  try { return sessionStorage.getItem('ckc.inStore') === '1'; } catch { return false; }
}

function deletedNow(): boolean {
  return new URLSearchParams(location.search).get('deleted') === '1';
}

function openText(t: CT, h: Hours): { open: boolean; text: string } {
  const s = openState(h);
  if (s.open) return { open: true, text: t('home.closesAt', { time: formatTime(s.closesAt) }) };
  if (s.opensAt === null) return { open: false, text: '' };
  const time = formatTime(s.opensAt);
  if (s.inDays === 0) return { open: false, text: t('home.opensToday', { time }) };
  if (s.inDays === 1) return { open: false, text: t('home.opensTomorrow', { time }) };
  const day = t(`day.${(Number(istClock(new Date()).day) + s.inDays) % 7}` as CKey);
  return { open: false, text: t('home.opensLater', { day, time }) };
}

export default function HomePage() {
  const { t, lang } = useT();
  const { info, items } = useShop();
  const orders = useOrders();
  const alerts = useAlerts();
  if (!info) return null;
  const { shop, settings } = info;
  const hours = openText(t, settings.opening_hours);
  const here = inStore();
  const active = activeOrders(orders);
  const back = backInStock(alerts, items);

  const orderBtn = (
    <Link href="/catalogue" className="flex min-h-24 items-center gap-4 rounded-2xl bg-brand p-4 text-white shadow active:bg-brand-dark">
      <Icon name="cart" size={36} />
      <span><span className="block text-xl font-bold">{t(settings.delivery_enabled ? 'home.orderBoth' : 'home.order')}</span><span className="block text-sm opacity-90">{t(settings.delivery_enabled ? 'home.orderBothHint' : 'home.orderHint')}</span></span>
    </Link>
  );
  const scanBtn = settings.self_checkout_enabled && (
    <Link href="/scan" className="flex min-h-24 items-center gap-4 rounded-2xl border-2 border-brand bg-white p-4 text-brand-dark shadow-sm active:bg-brand-light">
      <Icon name="scan" size={36} />
      <span><span className="block text-xl font-bold">{t('home.scan')}</span><span className="block text-sm text-gray-700">{t('home.scanHint')}</span></span>
    </Link>
  );

  return (
    <div>
      <header className="bg-brand px-4 pb-5 pt-[calc(0.75rem+env(safe-area-inset-top))] text-white">
        <div className="flex items-start justify-between gap-3">
          <h1 className="pt-1 text-2xl font-bold leading-tight">{shop.name || t('app.name')}</h1>
          <span className="flex gap-2">
            <Link href="/account" aria-label={t('acct.title')} className="flex min-h-12 min-w-12 items-center justify-center rounded-xl border-2 border-white/60"><Icon name="user" /></Link>
            <LangButton />
          </span>
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-3 py-1 text-sm font-bold ${hours.open ? 'bg-green-100 text-green-900' : 'bg-gray-100 text-gray-900'}`}>
            {hours.open ? t('home.open') : t('home.closed')}
          </span>
          {hours.text && <span className="text-sm font-semibold">{hours.text}</span>}
        </p>
      </header>

      <div className="space-y-3 p-3">
        {deletedNow() && <p role="status" className="rounded-xl bg-green-50 p-3 font-semibold text-green-900 ring-1 ring-green-700">{t('acct.deleted')}</p>}
        {settings.is_demo && <p className="rounded-xl bg-amber-100 p-3 font-semibold text-amber-950">{t('home.demo')}</p>}
        {!settings.accepting_orders && (
          <p role="status" className="rounded-xl border-2 border-red-700 bg-red-50 p-3 font-semibold text-red-900">{t(settings.delivery_enabled ? 'home.notAcceptingAny' : 'home.notAccepting')}</p>
        )}
        {active.map((o) => (
          <Link key={o.id} href={`/orders/${o.id}`} className={`flex min-h-16 items-center gap-3 rounded-2xl p-4 font-semibold ring-2 ${o.status === (isDelivery(o) ? 'out_for_delivery' : 'ready') ? 'bg-green-50 ring-green-700' : 'bg-white ring-brand'}`}>
            <Icon name="bill" />
            <span className="flex-1">{t('ord.activeCard', { no: o.order_no, status: statusLabel(t, o.status, isDelivery(o)) })}</span>
            {o.status === 'ready' && o.pickup_code && <span className="tabular text-2xl font-bold tracking-widest">{o.pickup_code}</span>}
          </Link>
        ))}
        {back.length > 0 && (
          <section role="status" className="space-y-2 rounded-2xl bg-green-50 p-4 ring-2 ring-green-700" data-testid="alert.back">
            <h2 className="flex items-center gap-2 text-lg font-bold"><Icon name="bell" />{t('alert.backTitle')}</h2>
            <ul className="space-y-1">
              {back.map((i) => <li key={i.id}><Link href={`/p/${i.id}`} className="inline-flex min-h-12 items-center font-semibold underline">{itemName(i, lang)}</Link></li>)}
            </ul>
            <button type="button" onClick={() => dismissAlerts(back.map((i) => i.id))} className="min-h-12 rounded-xl border-2 border-green-700 bg-white px-4 font-semibold">{t('alert.ok')}</button>
          </section>
        )}
        <MemberHomeCard />
        {here && <p className="text-lg font-bold">{t('home.inStoreTitle')}</p>}
        {here ? <>{scanBtn}{orderBtn}</> : <>{orderBtn}{scanBtn}</>}

        {!here && <InstallNudge hasOrdered={orders.length > 0} />}

        {info.announcements.map((a) => {
          const title = (lang === 'hi' && a.title_hi) || a.title_en || a.title_hi;
          const body = (lang === 'hi' && a.body_hi) || a.body_en || a.body_hi;
          return (
            <section key={a.id} className={`rounded-2xl p-4 ${a.kind === 'offer' ? 'bg-amber-50 ring-2 ring-amber-300' : 'bg-white ring-1 ring-black/5'}`}>
              {title && <h2 className="text-lg font-bold">{title}</h2>}
              {body && <p className="mt-1 whitespace-pre-line text-gray-800">{body}</p>}
            </section>
          );
        })}

        <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5">
          {shop.address && (
            <p className="flex gap-2"><Icon name="pin" className="shrink-0 text-brand" />
              <span>{shop.address}{settings.landmark ? ` (${settings.landmark})` : ''}</span></p>
          )}
          <div className="flex flex-wrap gap-2">
            {shop.phone && (
              <a href={`tel:${shop.phone}`} className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-gray-300 px-4 font-semibold">
                <Icon name="phone" />{t('home.call')}
              </a>
            )}
            {shop.address && (
              <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${shop.name}, ${shop.address}`)}`} target="_blank" rel="noreferrer"
                className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-gray-300 px-4 font-semibold">
                <Icon name="pin" />{t('home.directions')}
              </a>
            )}
          </div>
          <details>
            <summary className="flex min-h-12 cursor-pointer items-center gap-2 font-semibold"><Icon name="clock" />{t('home.hours')}</summary>
            <table className="mt-1 w-full text-base">
              <tbody>
                {[...DAYS.slice(1), DAYS[0]].map((d) => {
                  const iv = settings.opening_hours[d] ?? [];
                  return (
                    <tr key={d} className="border-t border-gray-100">
                      <th scope="row" className="py-2 text-left font-semibold">{t(`day.${d}` as CKey)}</th>
                      <td className="py-2 text-right">{iv.length ? iv.map(([o, c]) => `${formatTime(o)} – ${formatTime(c)}`).join(', ') : t('hours.closed')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </details>
        </section>
        <p className="px-1 text-sm text-gray-700">{t('home.priceNote')}</p>
        <nav aria-label={t('acct.links')} className="flex flex-wrap gap-x-4 px-1">
          <Link href="/legal" className="inline-flex min-h-12 items-center font-semibold text-brand-dark underline">{t('home.links')}</Link>
          <Link href="/help" className="inline-flex min-h-12 items-center font-semibold text-brand-dark underline">{t('help.title')}</Link>
          <Link href="/account" className="inline-flex min-h-12 items-center font-semibold text-brand-dark underline">{t('acct.title')}</Link>
        </nav>
      </div>
    </div>
  );
}
