/**
 * /admin/helper: the only screen a family member who delivers can open. Their own login; the deliveries assigned to them,
 * with address, phone and items; taking one out, delivering it with cash or UPI, or saying why it could not be delivered.
 * It calls only the helper_* database functions, which give nothing about costs, reports or khata (0017_delivery.sql).
 */
import { useCallback, useEffect, useState } from 'react';
import { LanguageSwitch } from '../../app/LanguageSwitch';
import { useOnline } from '../../app/useOnline';
import { registerStrings, useI18n } from '../../i18n/i18n';
import type { Milli, Paise } from '../../lib/money';
import { istTime, type OrderStatus } from '../../lib/orders';
import { formatQty, type Unit } from '../../lib/qty';
import { friendlyError, helperCloud, helperSupabase, sendPasswordReset, setNewPassword, signIn, signOut } from '../../sync/supabaseCloud';
import { Icon } from '../../ui/Icon';
import { Button, Card, Field, SectionTitle } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { DeliverSheet, FailedSheet, rupees, slotLabel } from '../orders/DeliveryParts';

registerStrings({
  'hp.title': 'Deliveries',
  'hp.signIn': 'Delivery helper sign-in',
  'hp.intro': 'For family members who deliver orders. The shop owner gives you this login.',
  'hp.email': 'Email',
  'hp.password': 'Password',
  'hp.go': 'Sign in',
  'hp.forgot': 'Forgot password?',
  'hp.needEmail': 'Type your email above first.',
  'hp.sent': 'If this email has a login, a link to choose a new password has been sent. Open it on this phone.',
  'hp.newPass': 'New password (at least 8 characters)',
  'hp.savePass': 'Save new password',
  'hp.not': 'This login cannot do deliveries any more. Please ask the shop owner.',
  'hp.hello': 'Hello {name}',
  'hp.out': 'Sign out',
  'hp.offline': 'No internet. The list may be old, and buttons work again when the internet is back.',
  'hp.none': 'No deliveries for you right now.',
  'hp.packing': 'The shop is still packing this',
  'hp.st.ready': 'Packed, ready to take',
  'hp.st.out': 'You have it: on the way',
  'hp.take': 'I am taking this now',
  'hp.call': 'Call {name}',
  'hp.items': '{n} items',
  'hp.note': 'Customer note: {note}',
  'hp.collect': 'Take {amount}',
  'hp.fee': 'Includes delivery charge {amount}',
  'hp.today': 'Done today',
  'hp.cash': 'Cash to give the shop',
  'hp.upi': 'Paid by UPI',
  'hp.refresh': 'Refresh',
  'hp.shop': 'Call the shop',
  'hp.saved': 'Saved',
}, {
  'hp.title': 'डिलीवरी',
  'hp.signIn': 'डिलीवरी सहायक साइन इन',
  'hp.intro': 'परिवार के उन लोगों के लिए जो ऑर्डर पहुँचाते हैं। यह लॉगिन दुकान के मालिक देते हैं।',
  'hp.email': 'ईमेल',
  'hp.password': 'पासवर्ड',
  'hp.go': 'साइन इन करें',
  'hp.forgot': 'पासवर्ड भूल गए?',
  'hp.needEmail': 'पहले ऊपर अपना ईमेल लिखें।',
  'hp.sent': 'अगर इस ईमेल का लॉगिन है, तो नया पासवर्ड चुनने का लिंक भेज दिया गया है। उसे इसी फ़ोन पर खोलें।',
  'hp.newPass': 'नया पासवर्ड (कम से कम 8 अक्षर)',
  'hp.savePass': 'नया पासवर्ड सेव करें',
  'hp.not': 'यह लॉगिन अब डिलीवरी नहीं कर सकता। दुकान के मालिक से पूछें।',
  'hp.hello': 'नमस्ते {name}',
  'hp.out': 'साइन आउट',
  'hp.offline': 'इंटरनेट नहीं है। सूची पुरानी हो सकती है; इंटरनेट आने पर बटन फिर चलेंगे।',
  'hp.none': 'अभी आपके लिए कोई डिलीवरी नहीं।',
  'hp.packing': 'दुकान में अभी पैक हो रहा है',
  'hp.st.ready': 'पैक है, ले जा सकते हैं',
  'hp.st.out': 'आपके पास है: रास्ते में',
  'hp.take': 'मैं इसे अभी ले जा रहा/रही हूँ',
  'hp.call': '{name} को कॉल करें',
  'hp.items': '{n} सामान',
  'hp.note': 'ग्राहक का नोट: {note}',
  'hp.collect': '{amount} लेने हैं',
  'hp.fee': 'इसमें डिलीवरी के {amount} शामिल हैं',
  'hp.today': 'आज पूरे हुए',
  'hp.cash': 'दुकान को देने वाला नकद',
  'hp.upi': 'UPI से मिले',
  'hp.refresh': 'ताज़ा करें',
  'hp.shop': 'दुकान को कॉल करें',
  'hp.saved': 'सेव हो गया',
});

interface Delivery {
  id: string; order_no: string; status: OrderStatus; name: string; phone: string; address: string; note: string;
  slot_start: string | null; slot_end: string | null; delivery_fee: Paise; total: Paise; paid_online: boolean;
  delivered_at: string | null; method: 'cash' | 'upi' | null;
  items: { name_en: string; name_hi: string; unit: Unit; is_loose: boolean; qty: Milli; line_total: Paise }[];
}
interface View {
  name: string; shop: { name: string; phone: string; upi_id: string; upi_name: string };
  open: Delivery[]; done: Delivery[]; cash_today: Paise; upi_today: Paise;
}

/** Remembers that this phone is a helper's, so the installed app opens here (see AdminGate). */
const FLAG = 'ck.helper';
function remember(on: boolean) { try { if (on) localStorage.setItem(FLAG, '1'); else localStorage.removeItem(FLAG); } catch { /* private mode */ } }

export default function HelperApp() {
  const { t } = useI18n();
  const [view, setView] = useState<View | null>(null);
  const [state, setState] = useState<'loading' | 'signin' | 'newpass' | 'ready'>(() => (location.hash.includes('type=recovery') ? 'newpass' : 'loading'));
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const { data } = await helperSupabase().auth.getSession();
    if (!data.session) { setState('signin'); return; }
    const v = await helperCloud.rpc<View | null>('helper_deliveries');
    if (!v) { remember(false); await signOut(helperSupabase()); setView(null); setErr(t('hp.not')); setState('signin'); return; }
    remember(true); setView(v); setErr(''); setState('ready');
  }, [t]);

  useEffect(() => {
    if (state === 'newpass' || state === 'signin') return;
    const tick = () => { if (document.visibilityState === 'visible') void load().catch((e) => { setErr(friendlyError(e)); setState('ready'); }); };
    if (state === 'loading') tick();
    const timer = setInterval(tick, 20_000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); window.removeEventListener('online', tick); };
  }, [state, load]);

  if (state === 'loading') return <div className="flex min-h-dvh items-center justify-center text-lg">{t('common.loading')}</div>;
  if (state === 'signin' || state === 'newpass') return <SignIn recovery={state === 'newpass'} first={err} onIn={load} />;
  return <List view={view} err={err} onView={setView} onReload={() => void load().catch((e) => setErr(friendlyError(e)))}
    onOut={() => { remember(false); void signOut(helperSupabase()).finally(() => { setView(null); setErr(''); setState('signin'); }); }} />;
}

function SignIn({ recovery, first, onIn }: { recovery: boolean; first: string; onIn: () => Promise<void> }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(first);
  const [info, setInfo] = useState('');
  const mailOk = /\S+@\S+\.\S+/.test(email);
  const run = async (fn: () => Promise<void>) => {
    setErr(''); setInfo(''); setBusy(true);
    try { await fn(); } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); }
  };
  useEffect(() => { helperSupabase(); }, []); // picks up the password-reset link
  useEffect(() => { if (first) setErr(first); }, [first]);
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-5 p-5">
      <div className="flex justify-end"><LanguageSwitch /></div>
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand text-white"><Icon name="truck" size={32} /></div>
        <h1 className="text-2xl font-bold">{t('hp.signIn')}</h1>
        <p className="text-lg text-gray-700">{t('hp.intro')}</p>
      </div>
      <Card>
        <form className="flex flex-col gap-3" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (recovery) { await setNewPassword(password, helperSupabase()); history.replaceState(null, '', '/admin/helper'); } else await signIn(email, password, helperSupabase());
            await onIn();
          });
        }}>
          {!recovery && <Field label={t('hp.email')} type="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} />}
          <Field label={t(recovery ? 'hp.newPass' : 'hp.password')} type="password" autoComplete={recovery ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          {err && <p className="font-semibold text-red-700" role="alert">{err}</p>}
          {info && <p className="rounded-xl bg-brand-light p-3 font-semibold" role="status">{info}</p>}
          <Button type="submit" big disabled={busy || (recovery ? password.length < 8 : !mailOk || !password)}>{busy ? t('common.loading') : t(recovery ? 'hp.savePass' : 'hp.go')}</Button>
          {!recovery && <Button variant="ghost" disabled={busy} onClick={() => {
            if (!mailOk) { setErr(t('hp.needEmail')); return; }
            void run(async () => { await sendPasswordReset(email, helperSupabase(), '/admin/helper'); setInfo(t('hp.sent')); });
          }}>{t('hp.forgot')}</Button>}
        </form>
      </Card>
    </main>
  );
}

function List({ view, err, onView, onReload, onOut }: { view: View | null; err: string; onView: (v: View) => void; onReload: () => void; onOut: () => void }) {
  const { t, lang } = useI18n();
  const online = useOnline();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<{ kind: 'deliver' | 'failed'; d: Delivery } | null>(null);
  const act = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true);
    try {
      const v = await helperCloud.rpc<View | null>(fn, args);
      setSheet(null);
      if (v) { onView(v); toast(t('hp.saved')); } else onReload();
    } catch (e) { toast(friendlyError(e), 'error'); onReload(); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto min-h-dvh max-w-lg bg-surface pb-10">
      <header className="flex items-center justify-between gap-2 bg-brand px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] text-white">
        <span><h1 className="text-xl font-bold">{t('hp.title')}</h1><span className="block text-sm">{view ? `${t('hp.hello', { name: view.name })} · ${view.shop.name}` : ''}</span></span>
        <button type="button" onClick={onOut} className="min-h-12 rounded-xl px-2 font-semibold underline">{t('hp.out')}</button>
      </header>
      <div className="px-3">
        <div className="my-3 flex items-center justify-between gap-2">
          <LanguageSwitch />
          <Button variant="secondary" icon="repeat" onClick={onReload}>{t('hp.refresh')}</Button>
        </div>
        {!online && <p role="status" className="mb-2 rounded-xl bg-gray-900 p-3 font-semibold text-white">{t('hp.offline')}</p>}
        {err && online && <p role="alert" className="mb-2 rounded-xl bg-red-50 p-3 font-semibold text-red-800">{err}</p>}
        {view && view.open.length === 0 && <p className="p-6 text-center text-lg text-gray-700">{t('hp.none')}</p>}
        <ul className="space-y-3">
          {view?.open.map((d) => {
            const out = d.status === 'out_for_delivery';
            return (
              <li key={d.id} data-testid="delivery" className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ${out ? 'ring-2 ring-brand' : 'ring-black/5'}`}>
                <p className="flex items-center justify-between gap-2 text-sm font-semibold text-gray-700"><span>{slotLabel(t, d.slot_start, d.slot_end)}</span><span>{d.order_no}</span></p>
                <p className="mt-1 text-2xl font-bold">{d.address}</p>
                <p className="text-lg">{d.name}</p>
                <a href={`tel:${d.phone}`} className="inline-flex min-h-12 items-center gap-2 font-semibold text-brand underline"><Icon name="phone" />{t('hp.call', { name: d.phone })}</a>
                {d.note && <p className="rounded-lg bg-amber-50 p-2">{t('hp.note', { note: d.note })}</p>}
                <details className="my-1">
                  <summary className="flex min-h-12 cursor-pointer items-center font-semibold">▸ {t('hp.items', { n: d.items.length })}</summary>
                  <ul className="divide-y divide-gray-100">
                    {d.items.map((i, n) => (
                      <li key={n} className="flex justify-between gap-2 py-1"><span>{(lang === 'hi' && i.name_hi) || i.name_en || i.name_hi} · {formatQty(i.qty, i.unit)}</span><span className="tabular">{rupees(i.line_total)}</span></li>
                    ))}
                  </ul>
                </details>
                {d.paid_online ? <p className="rounded-xl bg-green-50 p-2 font-bold text-green-900">{t('dl.paidOnline')}</p> : (
                  <p><span className="tabular text-2xl font-bold">{t('hp.collect', { amount: rupees(d.total) })}</span>
                    {d.delivery_fee > 0 && <span className="block text-sm text-gray-700">{t('hp.fee', { amount: rupees(d.delivery_fee) })}</span>}</p>
                )}
                <p className={`my-2 font-bold ${out ? 'text-brand' : 'text-gray-700'}`}>{t(out ? 'hp.st.out' : d.status === 'ready' ? 'hp.st.ready' : 'hp.packing')}</p>
                {d.status === 'ready' && <Button big className="w-full" disabled={busy || !online} onClick={() => void act('helper_set_status', { p_order: d.id, p_to: 'out_for_delivery' })}>{t('hp.take')}</Button>}
                {out && (
                  <div className="grid gap-2">
                    <Button big disabled={busy || !online} onClick={() => setSheet({ kind: 'deliver', d })}>{d.paid_online ? t('dl.deliverPaid') : t('dl.deliver', { amount: rupees(d.total) })}</Button>
                    <Button variant="secondary" disabled={busy || !online} onClick={() => setSheet({ kind: 'failed', d })}>{t('dl.failed')}</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {view && (
          <>
            <SectionTitle>{t('hp.today')}</SectionTitle>
            <Card>
              <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-lg" data-testid="helper-money">
                <dt>{t('hp.cash')}</dt><dd className="tabular text-right font-bold">{rupees(view.cash_today)}</dd>
                <dt>{t('hp.upi')}</dt><dd className="tabular text-right font-semibold">{rupees(view.upi_today)}</dd>
              </dl>
              {view.done.length > 0 && (
                <ul className="mt-2 divide-y divide-gray-100 border-t border-gray-200">
                  {view.done.map((d) => (
                    <li key={d.id} className="flex justify-between gap-2 py-2"><span>{d.delivered_at ? istTime(d.delivered_at) : ''} · {d.order_no} · {d.name}</span>
                      <span className="tabular shrink-0 font-semibold">{rupees(d.total)} {d.method === 'cash' ? t('dl.cash') : t('dl.upi')}</span></li>
                  ))}
                </ul>
              )}
            </Card>
            {view.shop.phone && <a href={`tel:${view.shop.phone}`} className="mt-3 inline-flex min-h-12 items-center gap-2 font-semibold text-brand underline"><Icon name="phone" />{t('hp.shop')}</a>}
          </>
        )}
      </div>
      {sheet?.kind === 'deliver' && view && (
        <DeliverSheet orderNo={sheet.d.order_no} total={sheet.d.total} paidOnline={sheet.d.paid_online} upi={{ id: view.shop.upi_id, name: view.shop.upi_name || view.shop.name }}
          busy={busy} onClose={() => setSheet(null)} onDone={(m) => void act('helper_deliver', { p_order: sheet.d.id, p_method: m })} />
      )}
      {sheet?.kind === 'failed' && <FailedSheet busy={busy} onClose={() => setSheet(null)} onDone={(r) => void act('helper_set_status', { p_order: sheet.d.id, p_to: 'ready', p_note: r })} />}
    </div>
  );
}
