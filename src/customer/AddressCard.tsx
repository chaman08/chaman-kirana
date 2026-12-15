/** House number and block inside the colony, for home delivery. Kept in the customer's profile in the cloud. */
import { useState } from 'react';
import { errorText } from './errors';
import { useT } from './i18n';
import { saveAddress, type Profile } from './profile';

export function AddressCard({ shopId, profile, onSaved }: { shopId: string; profile: Profile; onSaved: (p: Profile) => void }) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const [house, setHouse] = useState(profile.house ?? '');
  const [block, setBlock] = useState(profile.block ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const input = 'h-14 w-full rounded-xl border-2 border-gray-300 px-3 text-lg outline-none focus:border-brand';

  if (profile.house && !editing) {
    return (
      <section className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-black/5" data-testid="address">
        <div><p className="text-sm font-semibold text-gray-600">{t('addr.title')}</p><p className="text-lg font-semibold">{profile.house}{profile.block ? `, ${profile.block}` : ''}</p></div>
        <button type="button" onClick={() => { setHouse(profile.house ?? ''); setBlock(profile.block ?? ''); setEditing(true); }} className="min-h-12 rounded-xl px-3 font-semibold text-brand-dark underline">{t('addr.change')}</button>
      </section>
    );
  }
  return (
    <form className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5" onSubmit={(e) => {
      e.preventDefault();
      if (!house.trim()) return;
      setBusy(true); setErr('');
      saveAddress(shopId, profile, house, block).then((p) => { setEditing(false); onSaved(p); }).catch((x) => setErr(errorText(t, x))).finally(() => setBusy(false));
    }}>
      <h2 className="text-lg font-bold">{t('addr.title')}</h2>
      <label className="block">
        <span className="mb-1 block font-semibold">{t('addr.house')}</span>
        <input value={house} onChange={(e) => setHouse(e.target.value)} maxLength={40} autoComplete="address-line1" className={input} />
      </label>
      <label className="block">
        <span className="mb-1 block font-semibold">{t('addr.block')}</span>
        <input value={block} onChange={(e) => setBlock(e.target.value)} maxLength={80} autoComplete="address-line2" className={input} />
      </label>
      <p className="text-sm text-gray-700">{t('addr.why')}</p>
      {err && <p role="alert" className="font-semibold text-red-800">{err}</p>}
      <button type="submit" disabled={busy || !house.trim()} className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:bg-gray-400">{busy ? t('loading') : t('addr.save')}</button>
    </form>
  );
}
