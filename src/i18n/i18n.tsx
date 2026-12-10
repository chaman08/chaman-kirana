import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { en, hi, type StringKey } from './strings';
import type { Lang } from '../db/types';
import { getLang, setLang as saveLang } from '../services/device';

/** Extra strings registered by lazily loaded screens (reports etc.), so they don't bloat the first download. */
const extra: Record<Lang, Record<string, string>> = { en: {}, hi: {} };
export function registerStrings(e: Record<string, string>, h: Record<string, string>): void {
  Object.assign(extra.en, e);
  Object.assign(extra.hi, h);
}

export type TFn = (key: StringKey | (string & {}), vars?: Record<string, string | number>) => string;

export function translate(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const table = (lang === 'hi' ? hi : en) as Record<string, string>;
  let s = table[key] ?? extra[lang][key] ?? (en as Record<string, string>)[key] ?? extra.en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

interface I18nCtx { lang: Lang; setLang: (l: Lang) => void; t: TFn }
const Ctx = createContext<I18nCtx | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(getLang());
  const setLang = useCallback((l: Lang) => {
    saveLang(l);
    document.documentElement.lang = l === 'hi' ? 'hi-IN' : 'en-IN';
    setLangState(l);
  }, []);
  const t = useCallback<TFn>((key, vars) => translate(lang, key, vars), [lang]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('I18nProvider missing');
  return c;
}
