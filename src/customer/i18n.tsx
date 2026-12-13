/** Customer app language (English / Hindi). Separate from the owner app so owner text never ships to customers. */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { en, hi, type CKey } from './strings';

export type Lang = 'en' | 'hi';
export type CT = (key: CKey, vars?: Record<string, string | number>) => string;

const KEY = 'ckc.lang';
function savedLang(): Lang {
  try { return localStorage.getItem(KEY) === 'hi' ? 'hi' : 'en'; } catch { return 'en'; }
}

export function translate(lang: Lang, key: CKey, vars?: Record<string, string | number>): string {
  let s: string = (lang === 'hi' ? hi : en)[key] ?? en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: CT } | null>(null);

export function CustomerI18n({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(savedLang);
  const setLang = useCallback((l: Lang) => {
    try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
    document.documentElement.lang = l === 'hi' ? 'hi-IN' : 'en-IN';
    setLangState(l);
  }, []);
  const t = useCallback<CT>((key, vars) => translate(lang, key, vars), [lang]);
  return <Ctx.Provider value={useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])}>{children}</Ctx.Provider>;
}

export function useT() {
  const c = useContext(Ctx);
  if (!c) throw new Error('CustomerI18n missing');
  return c;
}
