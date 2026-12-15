/** Pieces about membership shared by Home, My account and the Membership page. */
import { Link } from 'wouter';
import { daysUntil, istDate } from '../lib/dates';
import { Icon } from '../ui/Icon';
import { itemName } from './catalogue';
import { useT, type CT } from './i18n';
import { isMember, savingsExample, type Membership } from './membership';
import { useShop } from './store';
import type { CKey } from './strings';
import { money } from './ui';

export function dayText(lang: 'en' | 'hi', date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** One sentence about where the membership stands. */
export function memberLine(t: CT, lang: 'en' | 'hi', m: Membership): string {
  const date = dayText(lang, m.paid_until ?? '');
  if (!isMember(m)) return t('mem.ended', { date });
  if (m.cancelled) return t('mem.cancelledLine', { date });
  return m.paid_until! < istDate() ? t('mem.late', { date, last: dayText(lang, m.member_until!) }) : t('mem.until', { date });
}

export function Saved({ m }: { m: Membership }) {
  const { t } = useT();
  return (
    <dl className="grid grid-cols-2 gap-2 text-center">
      <div className="rounded-xl bg-green-50 p-2"><dt className="text-sm text-gray-700">{t('mem.savedMonth')}</dt><dd className="tabular text-xl font-bold text-green-800">{money(m.saved_month ?? 0)}</dd></div>
      <div className="rounded-xl bg-green-50 p-2"><dt className="text-sm text-gray-700">{t('mem.savedTotal')}</dt><dd className="tabular text-xl font-bold text-green-800">{money(m.saved_total ?? 0)}</dd></div>
    </dl>
  );
}

export function Benefits() {
  const { t } = useT();
  const { info } = useShop();
  const list: CKey[] = ['mem.b.prices', ...(info?.settings.delivery_enabled ? ['mem.b.delivery' as CKey] : []), 'mem.b.khata'];
  return (
    <ul className="space-y-1">
      {list.map((k) => <li key={k} className="flex gap-2"><Icon name="check" className="shrink-0 text-green-800" />{t(k)}</li>)}
    </ul>
  );
}

export function ExampleLine() {
  const { t, lang } = useT();
  const { items } = useShop();
  const ex = savingsExample(items);
  if (!ex) return null;
  return (
    <p className="rounded-xl bg-green-50 p-3 text-green-950" data-testid="member-example">
      {t('mem.example', { items: ex.items.map((i) => itemName(i, lang)).join(', '), regular: money(ex.regular), member: money(ex.member) })}{' '}
      <b>{t('mem.exampleSave', { amount: money(ex.regular - ex.member) })}</b>
    </p>
  );
}

/** Home: what membership gives and costs; the state of a request; or, for members, until when and how much was saved. */
export function MemberHomeCard() {
  const { t, lang } = useT();
  const { info, member: m } = useShop();
  const plans = info?.plans ?? [];
  const box = 'block space-y-2 rounded-2xl border-2 border-green-800 bg-white p-4 shadow-sm active:bg-green-50';
  const more = (label: CKey) => <span className="flex min-h-11 items-center justify-center rounded-xl bg-green-800 px-4 text-lg font-bold text-white">{t(label)}</span>;
  if (m && m.status !== 'none' && (isMember(m) || m.linked)) {
    const on = isMember(m);
    const left = daysUntil(m.paid_until!, istDate());
    return (
      <Link href="/member" className={box} data-testid="member-card">
        <span className="flex items-center gap-2 text-xl font-bold text-green-900"><Icon name="check" />{t(on ? 'mem.youAre' : 'mem.title')}</span>
        <span className="block">{memberLine(t, lang, m)}</span>
        {on && <span className="block font-semibold text-green-800">{t('mem.savedLine', { amount: money(m.saved_month ?? 0) })}</span>}
        {on && !m.cancelled && left >= 0 && left <= 3 && <span className="block rounded-xl bg-amber-100 p-2 font-semibold text-amber-950">{t('mem.payAtShop')}</span>}
      </Link>
    );
  }
  if (m?.request?.status === 'pending') {
    return (
      <Link href="/member" className={box} data-testid="member-card">
        <span className="block text-xl font-bold text-green-900">{t('mem.sentTitle')}</span>
        <span className="block">{t(m.request.kind === 'join' ? 'mem.sentJoin' : 'mem.sentLink', { amount: money(m.request.fee ?? 0) })}</span>
      </Link>
    );
  }
  if (!plans.length) return null;
  return (
    <section className="space-y-2 rounded-2xl border-2 border-green-800 bg-white p-4 shadow-sm" data-testid="member-card">
      <h2 className="text-xl font-bold text-green-900">{t('mem.become')}</h2>
      <p className="text-lg font-bold">{t(plans.length > 1 ? 'mem.feeFrom' : 'mem.fee', { amount: money(Math.min(...plans.map((p) => p.monthly_fee))) })}</p>
      <Benefits />
      <ExampleLine />
      <Link href="/member" className="block">{more('mem.how')}</Link>
    </section>
  );
}

/** My account: status, paid until, savings. */
export function MemberAccountCard() {
  const { t, lang } = useT();
  const { info, member: m } = useShop();
  const known = !!m && m.status !== 'none';
  if (!known && !info?.plans?.length && !m?.request) return null;
  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/5" data-testid="member-account">
      <h2 className="text-lg font-bold">{t('mem.title')}</h2>
      {known ? (
        <>
          <p>{memberLine(t, lang, m)}</p>
          <Saved m={m} />
        </>
      ) : <p className="text-gray-700">{t(m?.request?.status === 'pending' ? 'mem.sentTitle' : 'mem.notYet')}</p>}
      <Link href="/member" className="inline-flex min-h-12 items-center rounded-xl border-2 border-gray-300 px-4 font-semibold">{t(known ? 'mem.open' : 'mem.how')}</Link>
    </section>
  );
}
