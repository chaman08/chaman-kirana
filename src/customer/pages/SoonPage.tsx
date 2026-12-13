import { useT } from '../i18n';

/** Placeholder for screens that arrive in the next phases (pickup checkout: phase 3, scan & pay: phase 4). */
export default function SoonPage({ kind }: { kind: 'checkout' | 'scan' }) {
  const { t } = useT();
  return (
    <div className="flex min-h-[50dvh] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-bold">{t('soon.title')}</h1>
      <p className="text-lg text-gray-700">{t(kind === 'checkout' ? 'soon.checkout' : 'soon.scan')}</p>
      <button type="button" onClick={() => history.back()} className="min-h-12 rounded-xl bg-brand px-5 font-semibold text-white">{t('back')}</button>
    </div>
  );
}
