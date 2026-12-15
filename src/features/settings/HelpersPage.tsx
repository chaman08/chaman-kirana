/** More → Delivery helpers: logins for family members who deliver, what they collected today, and stopping their access. */
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { registerStrings, useI18n } from '../../i18n/i18n';
import type { Paise } from '../../lib/money';
import { getLink } from '../../sync/engine';
import { createHelperLogin, currentSession, friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Button, Card, Field, PageHeader, SectionTitle } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { whatsappLink } from '../billing/receipt';
import { rupees } from '../orders/DeliveryParts';

registerStrings({
  'hl.title': 'Delivery helpers',
  'hl.needCloud': 'Helpers work through your cloud. Switch on cloud backup first.',
  'hl.intro': 'Family members who deliver. Each one gets their own login and sees only the deliveries you give them: no reports, costs or khata.',
  'hl.none': 'No helpers yet.',
  'hl.open': '{n} to deliver',
  'hl.done': '{n} delivered today',
  'hl.money': 'Today: {cash} cash to take from them, {upi} by UPI',
  'hl.stop': 'Stop access',
  'hl.stopAsk': 'Stop {name}? They can no longer open deliveries, and their open ones go back to you.',
  'hl.stopped': 'Stopped',
  'hl.allow': 'Allow again',
  'hl.share': 'Send the link on WhatsApp',
  'hl.shareText': 'Namaste {name}. To see your deliveries open {url} and sign in with {email}. I will tell you the password.',
  'hl.add': 'Add a helper',
  'hl.name': 'Their name',
  'hl.phone': 'Their mobile number (optional)',
  'hl.email': 'Their email',
  'hl.password': 'Password for them (at least 8 characters)',
  'hl.passHint': 'Tell it to them yourself. They can change it with "Forgot password?".',
  'hl.go': 'Create login',
  'hl.added': '{name} can sign in now.',
  'hl.confirm': '{name} must first open the confirmation email sent to {email}. Then they can sign in.',
  'hl.where': 'They sign in here: {url}',
}, {
  'hl.title': 'डिलीवरी सहायक',
  'hl.needCloud': 'सहायक आपके क्लाउड से काम करते हैं। पहले क्लाउड बैकअप चालू करें।',
  'hl.intro': 'परिवार के लोग जो सामान पहुँचाते हैं। हर एक का अपना लॉगिन होता है और उन्हें सिर्फ़ वही डिलीवरी दिखती है जो आप दें: रिपोर्ट, लागत या खाता नहीं।',
  'hl.none': 'अभी कोई सहायक नहीं।',
  'hl.open': '{n} पहुँचाने हैं',
  'hl.done': 'आज {n} पहुँचाए',
  'hl.money': 'आज: {cash} नकद उनसे लेना है, {upi} UPI से',
  'hl.stop': 'बंद करें',
  'hl.stopAsk': '{name} को बंद करें? वे डिलीवरी नहीं खोल पाएँगे और उनके बाक़ी ऑर्डर आपके पास आ जाएँगे।',
  'hl.stopped': 'बंद है',
  'hl.allow': 'फिर से चालू करें',
  'hl.share': 'WhatsApp पर लिंक भेजें',
  'hl.shareText': 'नमस्ते {name}। अपनी डिलीवरी देखने के लिए {url} खोलें और {email} से साइन इन करें। पासवर्ड मैं बता दूँगा।',
  'hl.add': 'सहायक जोड़ें',
  'hl.name': 'उनका नाम',
  'hl.phone': 'उनका मोबाइल नंबर (ज़रूरी नहीं)',
  'hl.email': 'उनका ईमेल',
  'hl.password': 'उनके लिए पासवर्ड (कम से कम 8 अक्षर)',
  'hl.passHint': 'यह उन्हें ख़ुद बताएँ। वे "पासवर्ड भूल गए?" से बदल सकते हैं।',
  'hl.go': 'लॉगिन बनाएँ',
  'hl.added': '{name} अब साइन इन कर सकते हैं।',
  'hl.confirm': '{name} पहले {email} पर आया पुष्टि वाला ईमेल खोलें। फिर साइन इन कर सकेंगे।',
  'hl.where': 'वे यहाँ साइन इन करें: {url}',
});

export interface HelperRow { id: string; name: string; phone: string; email: string; active: boolean; open: number; delivered_today: number; cash_today: Paise; upi_today: Paise }

export default function HelpersPage() {
  const { t } = useI18n();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [state, setState] = useState<'loading' | 'needCloud' | 'ready'>('loading');
  const [list, setList] = useState<HelperRow[]>([]);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ name: '', phone: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const url = `${location.origin}/admin/helper`;

  useEffect(() => {
    void (async () => {
      if (!(await getLink()) || !(await currentSession())) { setState('needCloud'); return; }
      try { setList(await supabaseCloud.rpc<HelperRow[]>('owner_helpers')); } catch (e) { setErr(friendlyError(e)); }
      setState('ready');
    })();
  }, []);

  const header = <PageHeader title={t('hl.title')} onBack={() => navigate('/')} />;
  if (state === 'loading') return <div className="p-6 text-center">{t('common.loading')}</div>;
  if (state === 'needCloud') return <div className="px-3">{header}<Card><p>{t('hl.needCloud')}</p></Card></div>;

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const ok = f.name.trim() && /\S+@\S+\.\S+/.test(f.email) && f.password.length >= 8 && (!f.phone || /^[6-9]\d{9}$/.test(f.phone));
  const add = async () => {
    setBusy(true); setErr(''); setInfo('');
    try {
      const made = await createHelperLogin(f.email, f.password);
      setList(await supabaseCloud.rpc<HelperRow[]>('owner_add_helper', { p_user: made.userId, p_email: f.email.trim(), p_name: f.name.trim(), p_phone: f.phone }));
      setInfo(t(made.needsConfirm ? 'hl.confirm' : 'hl.added', { name: f.name.trim(), email: f.email.trim() }));
      setF({ name: '', phone: '', email: '', password: '' });
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); }
  };
  const setActive = async (h: HelperRow, on: boolean) => {
    if (!on && !window.confirm(t('hl.stopAsk', { name: h.name }))) return;
    try { setList(await supabaseCloud.rpc<HelperRow[]>('owner_set_helper', { p_helper: h.id, p_active: on })); } catch (e) { toast(friendlyError(e), 'error'); }
  };

  return (
    <div className="px-3 pb-6">
      {header}
      <p className="mb-3 text-gray-700">{t('hl.intro')}</p>
      {list.length === 0 && <p className="p-3 text-center text-gray-700">{t('hl.none')}</p>}
      <ul className="space-y-2">
        {list.map((h) => (
          <li key={h.id}>
            <Card className="space-y-1">
              <p className="flex justify-between gap-2 text-lg font-bold"><span>{h.name}</span>{!h.active && <span className="text-sm text-red-800">{t('hl.stopped')}</span>}</p>
              <p className="break-all text-sm text-gray-700">{h.email}{h.phone ? ` · ${h.phone}` : ''}</p>
              <p>{t('hl.open', { n: h.open })} · {t('hl.done', { n: h.delivered_today })}</p>
              {(h.cash_today > 0 || h.upi_today > 0) && <p className="rounded-lg bg-brand-light p-2 font-semibold">{t('hl.money', { cash: rupees(h.cash_today), upi: rupees(h.upi_today) })}</p>}
              <div className="flex flex-wrap gap-2">
                {h.active && <a href={whatsappLink(t('hl.shareText', { name: h.name, url, email: h.email }), h.phone)} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center px-1 font-semibold text-brand underline">{t('hl.share')}</a>}
                <button type="button" onClick={() => void setActive(h, !h.active)} className={`min-h-12 px-1 font-semibold underline ${h.active ? 'text-red-800' : 'text-brand'}`}>{t(h.active ? 'hl.stop' : 'hl.allow')}</button>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      <SectionTitle>{t('hl.add')}</SectionTitle>
      <Card>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) void add(); }}>
          <Field label={t('hl.name')} value={f.name} maxLength={60} autoComplete="off" onChange={set('name')} />
          <Field label={t('hl.phone')} value={f.phone} inputMode="numeric" autoComplete="off" onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(-10) })} />
          <Field label={t('hl.email')} type="email" inputMode="email" autoCapitalize="none" autoComplete="off" value={f.email} onChange={set('email')} />
          <Field label={t('hl.password')} hint={t('hl.passHint')} autoComplete="off" autoCapitalize="none" value={f.password} onChange={set('password')} />
          {err && <p role="alert" className="font-semibold text-red-700">{err}</p>}
          {info && <p role="status" className="rounded-xl bg-brand-light p-3 font-semibold">{info}</p>}
          <Button type="submit" big disabled={!ok || busy}>{busy ? t('common.loading') : t('hl.go')}</Button>
          <p className="break-all text-sm text-gray-700">{t('hl.where', { url })}</p>
        </form>
      </Card>
    </div>
  );
}
