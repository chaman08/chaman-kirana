/**
 * More → Backup & cloud.
 *  - Backup file: download everything as one file; restore it on any phone.
 *  - Cloud backup: sign in, then (after a fresh backup file) upload the shop and keep it in sync.
 * Loaded only when opened, so the Supabase library is never in the first download.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { downloadBackup, parseBackup, restoreBackup, type BackupFile } from '../../services/backupService';
import { db } from '../../db/db';
import { isDemo, setCloudSyncOn } from '../../services/device';
import { syncNow, syncStatus, unlink, CloudLinkError, linkCloud } from '../../sync/engine';
import { startAutoSync } from '../../sync/auto';
import {
  cloudConfigured, currentSession, friendlyError, signIn, signOut, signUp, supabase, supabaseCloud,
} from '../../sync/supabaseCloud';
import { Button, Card, Field, PageHeader, SectionTitle, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';

registerStrings({
  'cloud.title': 'Backup & cloud',
  'cloud.fileTitle': 'Backup file',
  'cloud.fileHint': 'One file with everything in your shop: items, bills, khata, stock. Keep it somewhere safe (send it to yourself on WhatsApp, or save it to Google Drive).',
  'cloud.download': 'Download backup file',
  'cloud.downloaded': 'Backup file saved',
  'cloud.restore': 'Restore from a backup file',
  'cloud.restoreTitle': 'Replace everything on this phone?',
  'cloud.restoreWarn': 'Everything on this phone will be replaced by the backup below. Anything newer on this phone will be lost. Cloud backup will be switched off; sign in again afterwards.',
  'cloud.restoreWhat': '{shop}, saved on {date}: {items} items, {bills} bills',
  'cloud.restoreGo': 'Yes, replace everything',
  'cloud.cloudTitle': 'Cloud backup',
  'cloud.cloudHint': 'Keeps a copy of your shop in your own Supabase cloud, and is needed for the customer app. Your billing keeps working without internet; changes go up when the internet is back.',
  'cloud.notConfigured': 'Cloud is not set up for this app yet. See the README, "Setting environment variables".',
  'cloud.demo': 'Cloud backup is not used in demo mode.',
  'cloud.email': 'Email',
  'cloud.password': 'Password (at least 8 characters)',
  'cloud.signIn': 'Sign in',
  'cloud.signUp': 'Create owner account',
  'cloud.haveAccount': 'I already have an account',
  'cloud.newAccount': 'New here? Create an account',
  'cloud.checkEmail': 'We sent you an email. Open the link in it on this phone, then come back here.',
  'cloud.signedInAs': 'Signed in as {email}',
  'cloud.step1': 'Step 1: download a backup file first',
  'cloud.step2': 'Step 2: upload this shop to the cloud',
  'cloud.start': 'Start cloud backup',
  'cloud.starting': 'Uploading…',
  'cloud.started': 'Cloud backup is on',
  'cloud.on': 'Cloud backup is on',
  'cloud.lastSync': 'Last sync: {when}',
  'cloud.never': 'not yet',
  'cloud.waiting': 'Waiting to upload: {n}',
  'cloud.allUp': 'Everything is uploaded',
  'cloud.failing': '{n} could not be uploaded',
  'cloud.lastError': 'Last problem: {msg}',
  'cloud.syncNow': 'Sync now',
  'cloud.synced': 'Synced: {up} sent, {down} received',
  'cloud.signOut': 'Sign out and stop cloud backup',
  'cloud.signedOut': 'Cloud backup stopped. Your data on this phone is untouched.',
  'cloud.offline': 'No internet. Try again when you are online.',
}, {
  'cloud.title': 'बैकअप और क्लाउड',
  'cloud.fileTitle': 'बैकअप फ़ाइल',
  'cloud.fileHint': 'एक फ़ाइल में आपकी दुकान का सब कुछ: सामान, बिल, खाता, स्टॉक। इसे सुरक्षित जगह रखें (अपने आप को WhatsApp पर भेजें, या Google Drive में रखें)।',
  'cloud.download': 'बैकअप फ़ाइल डाउनलोड करें',
  'cloud.downloaded': 'बैकअप फ़ाइल सेव हो गई',
  'cloud.restore': 'बैकअप फ़ाइल से वापस लाएँ',
  'cloud.restoreTitle': 'इस फ़ोन का सब कुछ बदल दें?',
  'cloud.restoreWarn': 'इस फ़ोन का सारा डेटा नीचे वाले बैकअप से बदल जाएगा। इस फ़ोन पर जो नया है वह मिट जाएगा। क्लाउड बैकअप बंद हो जाएगा; बाद में फिर से साइन इन करें।',
  'cloud.restoreWhat': '{shop}, {date} को सेव किया: {items} सामान, {bills} बिल',
  'cloud.restoreGo': 'हाँ, सब कुछ बदल दें',
  'cloud.cloudTitle': 'क्लाउड बैकअप',
  'cloud.cloudHint': 'आपकी दुकान की एक कॉपी आपके अपने Supabase क्लाउड में रखता है, और ग्राहक ऐप के लिए ज़रूरी है। बिना इंटरनेट के भी बिलिंग चलती रहेगी; इंटरनेट आने पर बदलाव ऊपर चले जाएँगे।',
  'cloud.notConfigured': 'इस ऐप के लिए क्लाउड अभी सेट नहीं है। README में "Setting environment variables" देखें।',
  'cloud.demo': 'डेमो मोड में क्लाउड बैकअप नहीं चलता।',
  'cloud.email': 'ईमेल',
  'cloud.password': 'पासवर्ड (कम से कम 8 अक्षर)',
  'cloud.signIn': 'साइन इन',
  'cloud.signUp': 'मालिक का खाता बनाएँ',
  'cloud.haveAccount': 'मेरा खाता पहले से है',
  'cloud.newAccount': 'नए हैं? खाता बनाएँ',
  'cloud.checkEmail': 'हमने आपको ईमेल भेजा है। उसका लिंक इसी फ़ोन पर खोलें, फिर यहाँ वापस आएँ।',
  'cloud.signedInAs': '{email} से साइन इन',
  'cloud.step1': 'पहला कदम: पहले बैकअप फ़ाइल डाउनलोड करें',
  'cloud.step2': 'दूसरा कदम: इस दुकान को क्लाउड पर भेजें',
  'cloud.start': 'क्लाउड बैकअप शुरू करें',
  'cloud.starting': 'भेजा जा रहा है…',
  'cloud.started': 'क्लाउड बैकअप चालू है',
  'cloud.on': 'क्लाउड बैकअप चालू है',
  'cloud.lastSync': 'आख़िरी सिंक: {when}',
  'cloud.never': 'अभी नहीं',
  'cloud.waiting': 'भेजना बाकी: {n}',
  'cloud.allUp': 'सब कुछ भेज दिया गया है',
  'cloud.failing': '{n} नहीं भेजे जा सके',
  'cloud.lastError': 'आख़िरी दिक्कत: {msg}',
  'cloud.syncNow': 'अभी सिंक करें',
  'cloud.synced': 'सिंक हुआ: {up} भेजे, {down} आए',
  'cloud.signOut': 'साइन आउट करें और क्लाउड बैकअप रोकें',
  'cloud.signedOut': 'क्लाउड बैकअप रुक गया। इस फ़ोन का डेटा वैसा ही है।',
  'cloud.offline': 'इंटरनेट नहीं है। ऑनलाइन होने पर फिर कोशिश करें।',
});

function when(iso: string | null, never: string): string {
  if (!iso) return never;
  const time = new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  return `${formatDate(iso)} ${time}`;
}

function BackupFileCard() {
  const { t } = useI18n();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [err, setErr] = useState('');

  const pick = async (f: File | undefined) => {
    setErr('');
    if (!f) return;
    try { setPending(parseBackup(await f.text())); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    if (fileRef.current) fileRef.current.value = '';
  };
  const restore = async () => {
    if (!pending) return;
    await restoreBackup(pending);
    db().close();
    window.location.assign('/admin/bill');
  };

  return (
    <Card className="flex flex-col gap-3">
      <p className="text-gray-700">{t('cloud.fileHint')}</p>
      <Button icon="download" onClick={() => void downloadBackup().then(() => toast(t('cloud.downloaded')))}>{t('cloud.download')}</Button>
      <Button variant="secondary" icon="upload" onClick={() => fileRef.current?.click()}>{t('cloud.restore')}</Button>
      <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label={t('cloud.restore')}
        onChange={(e) => void pick(e.target.files?.[0])} />
      {err && <p className="font-semibold text-red-700" role="alert">{err}</p>}
      <Sheet open={!!pending} onClose={() => setPending(null)} title={t('cloud.restoreTitle')}>
        {pending && (
          <div className="flex flex-col gap-4">
            <p className="rounded-xl bg-red-50 p-3 font-semibold text-red-800" role="alert">{t('cloud.restoreWarn')}</p>
            <p className="text-lg">{t('cloud.restoreWhat', {
              shop: pending.shop_name, date: when(pending.exported_at, ''), items: pending.counts.products ?? 0, bills: pending.counts.bills ?? 0,
            })}</p>
            <Button variant="danger" big onClick={() => void restore()}>{t('cloud.restoreGo')}</Button>
            <Button variant="secondary" onClick={() => setPending(null)}>{t('common.cancel')}</Button>
          </div>
        )}
      </Sheet>
    </Card>
  );
}

type Session = Awaited<ReturnType<typeof currentSession>>;

function CloudCard() {
  const { t } = useI18n();
  const toast = useToast();
  const [session, setSession] = useState<Session | undefined>(undefined);
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [backedUp, setBackedUp] = useState(false);
  const status = useLiveQuery(() => syncStatus(), []);

  useEffect(() => {
    void currentSession().then(setSession);
    const { data } = supabase().auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setErr(''); setInfo('');
    if (!navigator.onLine) { setErr(t('cloud.offline')); return; }
    setBusy(true);
    try { await fn(); } catch (e) {
      setErr(e instanceof CloudLinkError ? e.message : friendlyError(e));
    } finally { setBusy(false); }
  };

  if (session === undefined) return <Card><p>{t('common.loading')}</p></Card>;

  if (!session) {
    const ok = /\S+@\S+\.\S+/.test(email) && password.length >= 8;
    return (
      <Card>
        <form className="flex flex-col gap-3" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (mode === 'in') await signIn(email, password);
            else if ((await signUp(email, password)).needsConfirm) setInfo(t('cloud.checkEmail'));
          });
        }}>
          <Field label={t('cloud.email')} type="email" autoComplete="email" inputMode="email" autoCapitalize="none"
            value={email} onChange={(e) => setEmail(e.target.value)} />
          <Field label={t('cloud.password')} type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            value={password} onChange={(e) => setPassword(e.target.value)} />
          {err && <p className="font-semibold text-red-700" role="alert">{err}</p>}
          {info && <p className="rounded-xl bg-brand-light p-3 font-semibold" role="status">{info}</p>}
          <Button type="submit" big disabled={!ok || busy}>{mode === 'in' ? t('cloud.signIn') : t('cloud.signUp')}</Button>
          <Button variant="ghost" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setErr(''); setInfo(''); }}>
            {mode === 'in' ? t('cloud.newAccount') : t('cloud.haveAccount')}
          </Button>
        </form>
      </Card>
    );
  }

  const stop = () => run(async () => {
    await unlink();
    setCloudSyncOn(false);
    await signOut();
    toast(t('cloud.signedOut'));
  });

  if (!status?.link) {
    return (
      <Card className="flex flex-col gap-3">
        <p className="text-gray-700">{t('cloud.signedInAs', { email: session.user.email ?? '' })}</p>
        <p className="font-semibold">{t('cloud.step1')}</p>
        <Button icon="download" variant={backedUp ? 'secondary' : 'primary'}
          onClick={() => void downloadBackup().then(() => { setBackedUp(true); toast(t('cloud.downloaded')); })}>
          {t('cloud.download')}
        </Button>
        <p className="font-semibold">{t('cloud.step2')}</p>
        <Button big icon="cloud" disabled={!backedUp || busy} onClick={() => void run(async () => {
          await linkCloud(supabaseCloud);
          setCloudSyncOn(true);
          await syncNow(supabaseCloud);
          startAutoSync();
          toast(t('cloud.started'));
        })}>{busy ? t('cloud.starting') : t('cloud.start')}</Button>
        {err && <p className="font-semibold text-red-700" role="alert">{err}</p>}
        <Button variant="ghost" onClick={() => void stop()}>{t('cloud.signOut')}</Button>
      </Card>
    );
  }

  const last = [status.lastPull, status.lastPush].filter(Boolean).sort().at(-1) ?? null;
  return (
    <Card className="flex flex-col gap-3">
      <p className="text-lg font-bold text-brand">✓ {t('cloud.on')}</p>
      <p className="text-gray-700">{t('cloud.signedInAs', { email: session.user.email ?? '' })}</p>
      <p>{t('cloud.lastSync', { when: when(last, t('cloud.never')) })}</p>
      <p className="font-semibold" role="status">{status.waiting ? t('cloud.waiting', { n: status.waiting }) : t('cloud.allUp')}</p>
      {status.failing.length > 0 && (
        <details className="rounded-xl bg-red-50 p-3 text-red-800">
          <summary className="font-semibold">{t('cloud.failing', { n: status.failing.length })}</summary>
          <ul className="mt-2 text-sm">
            {status.failing.slice(0, 20).map((f) => <li key={f.row_id}>{f.table}: {f.error}</li>)}
          </ul>
        </details>
      )}
      {status.lastError && <p className="text-red-700" role="alert">{t('cloud.lastError', { msg: friendlyError(status.lastError) })}</p>}
      {err && <p className="font-semibold text-red-700" role="alert">{err}</p>}
      <Button icon="cloud" disabled={busy} onClick={() => void run(async () => {
        const r = await syncNow(supabaseCloud, { retryFailed: true });
        toast(t('cloud.synced', { up: r.push.ok, down: r.pull.applied }));
      })}>{t('cloud.syncNow')}</Button>
      <Button variant="ghost" className="text-red-700" onClick={() => void stop()}>{t('cloud.signOut')}</Button>
    </Card>
  );
}

export function CloudPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  return (
    <div className="px-3">
      <PageHeader title={t('cloud.title')} onBack={() => navigate('/')} />
      <SectionTitle>{t('cloud.fileTitle')}</SectionTitle>
      <BackupFileCard />
      <SectionTitle>{t('cloud.cloudTitle')}</SectionTitle>
      <p className="mb-2 px-1 text-gray-700">{t('cloud.cloudHint')}</p>
      {isDemo() ? <Card><p>{t('cloud.demo')}</p></Card>
        : !cloudConfigured() ? <Card><p>{t('cloud.notConfigured')}</p></Card>
        : <CloudCard />}
    </div>
  );
}

export default CloudPage;
