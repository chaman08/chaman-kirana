/**
 * The owner app's front door on a phone that does not hold the real shop (a new phone, a customer's
 * phone, a phone with a test or demo shop). Only the owner account gets in; the shop then comes down
 * from the cloud and a new PIN is chosen. Loaded only when needed (it brings the Supabase library).
 */
import { useEffect, useState } from 'react';
import { registerStrings, useI18n } from '../i18n/i18n';
import { downloadBackup } from '../services/backupService';
import { isDemo, setCloudSyncOn, setDemo, setPinFails, setPinRecord } from '../services/device';
import { restoreFromCloud, type WhoAmI } from '../sync/engine';
import {
  friendlyError, sendPasswordReset, setNewPassword, signIn, signOut, supabase, supabaseCloud,
} from '../sync/supabaseCloud';
import { Icon } from '../ui/Icon';
import { Button, Card, Field } from '../ui/kit';
import { LanguageSwitch } from './LanguageSwitch';
import { PinSetup } from './PinSetup';

registerStrings({
  'owner.title': 'Owner sign-in',
  'owner.intro': 'This part of the app is only for the shop owner. Sign in with the owner account to open the shop on this phone.',
  'owner.customer': 'Want to order from the shop? Go to the shop',
  'owner.helper': 'You deliver for the shop? Helper sign-in',
  'owner.email': 'Owner email',
  'owner.password': 'Password',
  'owner.signIn': 'Sign in',
  'owner.working': 'Getting your shop from the cloud…',
  'owner.notOwner': 'This account is not the owner of this shop.',
  'owner.replaceNote': 'This phone has data from another shop. It will be saved as a backup file first, then replaced by your shop.',
  'owner.offline': 'Cannot reach the cloud. Connect to the internet and try again.',
  'owner.retry': 'Try again',
  'owner.forgot': 'Forgot password?',
  'owner.forgotNeedEmail': 'Type your owner email above first.',
  'owner.forgotSent': 'If this is the owner email, a link to choose a new password has been sent. Open it on this phone.',
  'owner.newPassTitle': 'Choose a new password',
  'owner.newPass': 'New password (at least 8 characters)',
  'owner.newPassSave': 'Save new password',
}, {
  'owner.title': 'मालिक साइन इन',
  'owner.intro': 'ऐप का यह हिस्सा सिर्फ़ दुकान के मालिक के लिए है। इस फ़ोन पर दुकान खोलने के लिए मालिक के खाते से साइन इन करें।',
  'owner.customer': 'दुकान से सामान मँगाना है? दुकान पर जाएँ',
  'owner.helper': 'आप दुकान के लिए सामान पहुँचाते हैं? सहायक साइन इन',
  'owner.email': 'मालिक का ईमेल',
  'owner.password': 'पासवर्ड',
  'owner.signIn': 'साइन इन करें',
  'owner.working': 'क्लाउड से आपकी दुकान ला रहे हैं…',
  'owner.notOwner': 'यह खाता इस दुकान के मालिक का नहीं है।',
  'owner.replaceNote': 'इस फ़ोन पर किसी दूसरी दुकान का डेटा है। पहले उसकी बैकअप फ़ाइल सेव होगी, फिर उसकी जगह आपकी दुकान आएगी।',
  'owner.offline': 'क्लाउड से जुड़ नहीं पा रहे। इंटरनेट चालू करके फिर कोशिश करें।',
  'owner.retry': 'फिर कोशिश करें',
  'owner.forgot': 'पासवर्ड भूल गए?',
  'owner.forgotNeedEmail': 'पहले ऊपर मालिक का ईमेल लिखें।',
  'owner.forgotSent': 'अगर यह मालिक का ईमेल है, तो नया पासवर्ड चुनने का लिंक भेज दिया गया है। उसे इसी फ़ोन पर खोलें।',
  'owner.newPassTitle': 'नया पासवर्ड चुनें',
  'owner.newPass': 'नया पासवर्ड (कम से कम 8 अक्षर)',
  'owner.newPassSave': 'नया पासवर्ड सेव करें',
});

type Step = 'signin' | 'newpass' | 'pin';

export function OwnerSignIn({ hasLocal, offline, onRetry, onDone }: {
  hasLocal: boolean; offline: boolean; onRetry: () => void; onDone: () => void;
}) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>(() => (location.hash.includes('type=recovery') ? 'newpass' : 'signin'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');

  // The "forgot password" email link signs in for a moment and lands here: ask for the new password.
  useEffect(() => {
    if (offline) return;
    const { data } = supabase().auth.onAuthStateChange((e) => { if (e === 'PASSWORD_RECOVERY') setStep('newpass'); });
    return () => data.subscription.unsubscribe();
  }, [offline]);

  const run = async (fn: () => Promise<void>) => {
    setErr(''); setInfo('');
    setBusy(true);
    try { await fn(); } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); }
  };

  /** Signed in: only the owner of the shop that owns the cloud gets past here. */
  const openShop = async () => {
    const me = await supabaseCloud.rpc<WhoAmI>('whoami');
    if (me.role !== 'owner' || !me.shop_id) {
      await signOut();
      throw new Error(t('owner.notOwner'));
    }
    if (hasLocal && !isDemo()) await downloadBackup(); // keep a copy of what this phone had
    await restoreFromCloud(supabaseCloud);
    setDemo(false);
    setCloudSyncOn(true);
    setPinRecord(null); // the PIN of whatever was on this phone before does not carry over
    setPinFails({ count: 0, until: 0 });
    setStep('pin');
  };

  if (step === 'pin') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-5 p-5">
        <PinSetup onDone={onDone} />
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-5 p-5">
      <div className="flex justify-end"><LanguageSwitch /></div>
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand text-white"><Icon name="lock" size={32} /></div>
        <h1 className="text-2xl font-bold">{step === 'newpass' ? t('owner.newPassTitle') : t('owner.title')}</h1>
        {step === 'signin' && <p className="text-lg text-gray-700">{t('owner.intro')}</p>}
      </div>

      {offline ? (
        <Card className="flex flex-col gap-3">
          <p className="font-semibold text-red-700" role="alert">{t('owner.offline')}</p>
          <Button big onClick={onRetry}>{t('owner.retry')}</Button>
        </Card>
      ) : step === 'newpass' ? (
        <Card>
          <form className="flex flex-col gap-3" onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await setNewPassword(password);
              history.replaceState(null, '', '/admin/');
              await openShop();
            });
          }}>
            <Field label={t('owner.newPass')} type="password" autoComplete="new-password"
              value={password} onChange={(e) => setPassword(e.target.value)} />
            {err && <p className="font-semibold text-red-700" role="alert">{err}</p>}
            <Button type="submit" big disabled={password.length < 8 || busy}>{busy ? t('owner.working') : t('owner.newPassSave')}</Button>
          </form>
        </Card>
      ) : (
        <Card>
          <form className="flex flex-col gap-3" onSubmit={(e) => {
            e.preventDefault();
            void run(async () => { await signIn(email, password); await openShop(); });
          }}>
            <Field label={t('owner.email')} type="email" autoComplete="email" inputMode="email" autoCapitalize="none"
              value={email} onChange={(e) => setEmail(e.target.value)} />
            <Field label={t('owner.password')} type="password" autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)} />
            {hasLocal && <p className="rounded-xl bg-amber-50 p-3 text-amber-900">{t('owner.replaceNote')}</p>}
            {err && <p className="font-semibold text-red-700" role="alert">{err}</p>}
            {info && <p className="rounded-xl bg-brand-light p-3 font-semibold" role="status">{info}</p>}
            <Button type="submit" big disabled={!/\S+@\S+\.\S+/.test(email) || !password || busy}>
              {busy ? t('owner.working') : t('owner.signIn')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => {
              if (!/\S+@\S+\.\S+/.test(email)) { setErr(t('owner.forgotNeedEmail')); setInfo(''); return; }
              void run(async () => { await sendPasswordReset(email); setInfo(t('owner.forgotSent')); });
            }}>{t('owner.forgot')}</Button>
          </form>
        </Card>
      )}

      <a href="/admin/helper" className="mt-auto py-3 text-center font-semibold text-brand underline">{t('owner.helper')}</a>
      <a href="/shop/" className="py-3 text-center text-lg font-semibold text-brand underline">{t('owner.customer')}</a>
    </main>
  );
}

export default OwnerSignIn;
