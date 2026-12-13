/** Help & complaints: call or WhatsApp the shop, write a complaint (goes to the grievance officer), see replies. */
import { useEffect, useState } from 'react';
import { useOnline } from '../../app/useOnline';
import { Icon } from '../../ui/Icon';
import { PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { hasSession, rpcAuth } from '../auth';
import { DetailsForm } from '../DetailsForm';
import { errorText } from '../errors';
import { useT } from '../i18n';
import { useOrders } from '../orderStore';
import { cachedProfile, NOTICE_VERSION } from '../profile';
import { useShop } from '../store';
import type { CKey } from '../strings';

const CATS = ['order', 'payment', 'product', 'privacy', 'other'] as const;
type Cat = (typeof CATS)[number];
interface Complaint { id: string; category: Cat; text: string; status: 'open' | 'in_progress' | 'resolved'; reply: string; created_at: string; order_no: string | null }

export default function HelpPage() {
  const { t, lang } = useT();
  const toast = useToast();
  const online = useOnline();
  const { info, shopId } = useShop();
  const orders = useOrders();
  const [list, setList] = useState<Complaint[] | null>(null);
  const [cat, setCat] = useState<Cat | null>(null);
  const [orderId, setOrderId] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(() => cachedProfile()?.consent?.version === NOTICE_VERSION);

  useEffect(() => {
    if (shopId && online && hasSession()) void rpcAuth<Complaint[]>('my_complaints', { p_shop: shopId }).then(setList).catch(() => setList([]));
    else setList([]);
  }, [shopId, online]);
  if (!info || !shopId) return null;

  const phone = info.shop.phone.replace(/\D/g, '').slice(-10);
  const ok = cat !== null && text.trim().length >= 5 && online;
  const send = async () => {
    setBusy(true);
    try {
      const c = await rpcAuth<Complaint>('submit_complaint', { p_shop: shopId, p_category: cat, p_text: text.trim(), p_order: orderId || null });
      setList((l) => [c, ...(l ?? [])]);
      setText(''); setCat(null); setOrderId('');
      toast(t('help.sent'));
    } catch (e) { toast(errorText(t, e), 'error'); } finally { setBusy(false); }
  };
  const chip = (on: boolean) => `min-h-12 rounded-full border-2 px-4 font-semibold ${on ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white'}`;

  return (
    <div>
      <PageHeader title={t('help.title')} onBack={() => history.back()} />
      <div className="space-y-3 px-3 pb-8">
        {phone && (
          <div className="flex flex-wrap gap-2">
            <a href={`tel:${phone}`} className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-4 font-semibold"><Icon name="phone" />{t('help.call')}</a>
            <a href={`https://wa.me/91${phone}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-4 font-semibold"><Icon name="share" />{t('help.whatsapp')}</a>
          </div>
        )}

        {!ready ? (
          <>
            <p className="text-gray-700">{t('help.needDetails')}</p>
            <DetailsForm shopId={shopId} initial={cachedProfile()} onSaved={() => setReady(true)} />
          </>
        ) : (
          <form className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5" onSubmit={(e) => { e.preventDefault(); if (ok) void send(); }}>
            <h2 className="text-lg font-bold">{t('help.new')}</h2>
            <fieldset>
              <legend className="mb-1 font-semibold">{t('help.about')}</legend>
              <div className="flex flex-wrap gap-2" role="radiogroup">
                {CATS.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={cat === c} className={chip(cat === c)} onClick={() => setCat(c)}>{t(`help.cat.${c}` as CKey)}</button>
                ))}
              </div>
            </fieldset>
            {orders.length > 0 && (
              <label className="block">
                <span className="mb-1 block font-semibold">{t('help.whichOrder')}</span>
                <select value={orderId} onChange={(e) => setOrderId(e.target.value)} className="h-14 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg">
                  <option value="">{t('help.noOrder')}</option>
                  {orders.map((o) => <option key={o.id} value={o.id}>{o.order_no}</option>)}
                </select>
              </label>
            )}
            <label className="block">
              <span className="mb-1 block font-semibold">{t('help.text')}</span>
              <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 1000))} rows={4}
                className="w-full rounded-xl border-2 border-gray-300 p-3 text-lg outline-none focus:border-brand" />
              <span className="block text-sm text-gray-600">{t('help.textHint')}</span>
            </label>
            <button type="submit" disabled={!ok || busy} className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:bg-gray-400">{t('help.send')}</button>
          </form>
        )}

        <section>
          <h2 className="px-1 py-2 text-lg font-bold">{t('help.mine')}</h2>
          {list && list.length === 0 && <p className="px-1 text-gray-700">{t('help.none')}</p>}
          <ul className="space-y-2">
            {(list ?? []).map((c) => (
              <li key={c.id} className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
                <p className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-gray-700">
                    {new Date(c.created_at).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}
                    {' · '}{t(`help.cat.${c.category}` as CKey)}{c.order_no ? ` · ${c.order_no}` : ''}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 font-bold ${c.status === 'resolved' ? 'bg-green-100 text-green-900' : 'bg-amber-100 text-amber-950'}`}>{t(`help.st.${c.status}` as CKey)}</span>
                </p>
                <p className="mt-1 whitespace-pre-line">{c.text}</p>
                {c.reply && <p className="mt-2 rounded-xl bg-brand-light p-3 font-semibold text-brand-dark">{t('help.reply', { reply: c.reply })}</p>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
