/** Name, mobile number and (first time) the privacy notice. Used before a pickup order and before scan & pay. */
import { useState } from 'react';
import { errorText } from './errors';
import { useT } from './i18n';
import { NOTICE_VERSION, saveProfile, type Profile } from './profile';

export function DetailsForm({ shopId, initial, onSaved }: { shopId: string; initial: Profile | null; onSaved: (p: Profile) => void }) {
  const { t, lang } = useT();
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const needConsent = initial?.consent?.version !== NOTICE_VERSION;
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const phoneOk = /^[6-9]\d{9}$/.test(phone);
  const ok = name.trim().length >= 2 && phoneOk && (!needConsent || agree);

  return (
    <form className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5" onSubmit={(e) => {
      e.preventDefault();
      if (!ok) return;
      setBusy(true); setErr('');
      saveProfile(shopId, { name: name.trim(), phone, lang, consentText: needConsent ? t('consent.text') : undefined })
        .then(onSaved).catch((x) => setErr(errorText(t, x))).finally(() => setBusy(false));
    }}>
      <h2 className="text-lg font-bold">{t('co.you')}</h2>
      <label className="block">
        <span className="mb-1 block font-semibold">{t('co.name')}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60}
          className="h-14 w-full rounded-xl border-2 border-gray-300 px-3 text-lg outline-none focus:border-brand" />
      </label>
      <label className="block">
        <span className="mb-1 block font-semibold">{t('co.phone')}</span>
        <span className="flex h-14 items-center rounded-xl border-2 border-gray-300 px-3 focus-within:border-brand">
          <span className="mr-2 text-gray-600">+91</span>
          <input value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(-10))} inputMode="numeric" autoComplete="tel-national"
            className="tabular h-full w-full text-lg outline-none" />
        </span>
        <span className="mt-1 block text-sm text-gray-600">{t('co.phoneHint')}</span>
      </label>
      {needConsent && (
        <div className="rounded-xl bg-surface p-3">
          <h3 className="font-bold">{t('consent.title')}</h3>
          <p className="mt-1 text-sm leading-relaxed text-gray-800">{t('consent.text')}</p>
          <a href="/shop/legal#privacy" target="_blank" rel="noopener" className="inline-flex min-h-12 items-center font-semibold text-brand-dark underline">{t('legal.read')}</a>
          <label className="mt-2 flex min-h-12 items-center gap-3 font-semibold">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="h-6 w-6 accent-[var(--color-brand)]" />
            {t('consent.tick')}
          </label>
        </div>
      )}
      {err && <p role="alert" className="font-semibold text-red-800">{err}</p>}
      <button type="submit" disabled={!ok || busy} className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:bg-gray-400">
        {busy ? t('loading') : t('co.saveDetails')}
      </button>
    </form>
  );
}
