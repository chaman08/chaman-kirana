import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, Route, Switch, useLocation } from 'wouter';
import { useApp } from '../../app/AppContext';
import { useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { allBalances, createCustomer, listCustomers, totalOutstanding } from '../../services/customerService';
import { allKhata, khataBillText, markKhataReminded, type KhataInfo } from '../../services/khataService';
import { Icon } from '../../ui/Icon';
import { Button, Card, Field, PageHeader, SectionTitle, Sheet } from '../../ui/kit';
import { whatsappLink } from '../billing/receipt';
import { CustomerPage } from './CustomerPage';

function KhataList() {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const [, navigate] = useLocation();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const data = useLiveQuery(async () => ({ list: await listCustomers(), bal: await allBalances(), sum: await totalOutstanding(), khata: await allKhata() }), []);
  const remind = [...(data?.khata.values() ?? [])].filter((k) => k.state.remind).sort((a, b) => b.state.overdue - a.state.overdue || b.state.bill.unpaid - a.state.bill.unpaid);
  const bill = ({ state: s }: KhataInfo) => (s.remind === 'late' ? { amount: formatINR(s.overdue), due: formatDate(s.overdueDue!) } : { amount: formatINR(s.bill.unpaid), due: formatDate(s.bill.due) });
  const ql = q.trim().toLowerCase();
  const list = (data?.list ?? [])
    .filter((c) => !ql || c.name.toLowerCase().includes(ql) || c.phone.includes(ql))
    .sort((a, b) => (data!.bal.get(b.id) ?? 0) - (data!.bal.get(a.id) ?? 0) || a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader title={t('khata.title')} right={<Button icon="plus" onClick={() => setAdding(true)}>{t('common.add')}</Button>} />
      <div className="px-3">
        {data && (
          <Card className="mb-2 bg-red-50">
            <p className="text-lg font-bold text-red-800" data-testid="khata-outstanding">
              {t('khata.outstanding', { amt: formatINR(data.sum.total), n: data.sum.customers })}
            </p>
          </Card>
        )}
        {remind.length > 0 && (
          <>
            <SectionTitle>{t('khata.remindTitle', { n: remind.length })}</SectionTitle>
            <Card className="mb-3 divide-y divide-gray-100 py-1">
              {remind.map((k) => (
                <div key={k.customer.id} className="flex items-center justify-between gap-2 py-2" data-testid="khata-reminder">
                  <span>
                    <span className="block text-lg font-semibold">{k.customer.name}</span>
                    <span className={`block text-sm ${k.state.remind === 'late' ? 'font-semibold text-red-800' : 'text-gray-700'}`}>{t(`khata.remind.${k.state.remind}`, bill(k))}</span>
                  </span>
                  {k.customer.phone ? (
                    <a href={whatsappLink(khataBillText(lang, { shop: shop.name, name: k.customer.name, ...bill(k), late: k.state.remind === 'late', upiId: shop.upi_id || undefined }), k.customer.phone)}
                      target="_blank" rel="noreferrer" onClick={() => void markKhataReminded(k.customer.id)} aria-label={`${t('khata.remindSend')}: ${k.customer.name}`}
                      className="flex min-h-12 items-center rounded-xl bg-[#25D366] px-4 font-bold text-black">{t('khata.remindSend')}</a>
                  ) : <span className="text-sm text-gray-700">{t('khata.noPhone')}</span>}
                </div>
              ))}
            </Card>
          </>
        )}
        <label className="mb-2 flex h-14 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3 focus-within:border-brand">
          <Icon name="search" className="text-gray-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('khata.searchHint')} type="search"
            aria-label={t('khata.searchHint')} className="h-full flex-1 bg-transparent text-lg outline-none" />
        </label>
      </div>
      <ul className="divide-y divide-gray-200 bg-white">
        {list.map((c) => {
          const bal = data!.bal.get(c.id) ?? 0;
          const state = data!.khata.get(c.id)?.state;
          const flag = state && state.overdue > 0 ? t('khata.stopped') : state && bal > state.limit ? t('khata.overLimit') : '';
          return (
            <li key={c.id}>
              <Link href={`/${c.id}`} className="flex items-center justify-between px-4 py-3 active:bg-gray-100">
                <span>
                  <span className="block text-lg font-semibold">{c.name}</span>
                  <span className="block text-sm text-gray-600">{c.phone}{flag && <b className="text-red-800"> · {flag}</b>}</span>
                </span>
                <span className={`tabular text-xl font-bold ${bal > 0 ? 'text-red-700' : bal < 0 ? 'text-green-800' : 'text-gray-600'}`}>
                  {bal === 0 ? t('khata.settled') : formatINR(Math.abs(bal))}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {data?.list.length === 0 && <p className="p-6 text-center text-gray-600">{t('khata.none')}</p>}
      <Sheet open={adding} onClose={() => setAdding(false)} title={t('khata.add')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          const c = await createCustomer({ name, phone });
          setName(''); setPhone(''); setAdding(false);
          navigate(`/${c.id}`);
        }}>
          <Field label={t('khata.name')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <Field label={t('khata.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
          <Button big type="submit" disabled={!name.trim()}>{t('common.save')}</Button>
        </form>
      </Sheet>
    </>
  );
}

export default function KhataPage() {
  return (
    <Switch>
      <Route path="/" component={KhataList} />
      <Route path="/:id" component={CustomerPage} />
    </Switch>
  );
}
