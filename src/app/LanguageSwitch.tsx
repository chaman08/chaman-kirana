import { useI18n } from '../i18n/i18n';

/** EN | हिं toggle. */
export function LanguageSwitch() {
  const { lang, setLang } = useI18n();
  const btn = (active: boolean) => `h-11 min-w-14 px-3 text-base font-bold ${active ? 'bg-brand text-white' : 'bg-white text-ink'}`;
  return (
    <div className="inline-flex overflow-hidden rounded-xl ring-2 ring-brand" role="group" aria-label="Language">
      <button type="button" className={btn(lang === 'en')} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
      <button type="button" className={btn(lang === 'hi')} aria-pressed={lang === 'hi'} onClick={() => setLang('hi')}>हिं</button>
    </div>
  );
}
