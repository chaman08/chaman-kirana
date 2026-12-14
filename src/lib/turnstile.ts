/**
 * Bot check (Cloudflare Turnstile) for sign-ups and sign-ins, so a script can't make thousands of guest
 * accounts. Off until VITE_TURNSTILE_SITE_KEY is set; then also switch on CAPTCHA protection in Supabase
 * (README "Bot protection"), which makes Supabase refuse sign-ups and sign-ins without a token.
 *
 * Most people never see anything: the check runs in the background and shows a box only when Cloudflare
 * is unsure. Each token works once, so a new one is fetched for every call.
 */

interface Turnstile {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  remove(id: string): void;
}
declare global { interface Window { turnstile?: Turnstile } }

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export const captchaOn = (): boolean => !!SITE_KEY;

/** Why a token could not be had: 'offline' (script did not load) or 'failed' (check failed or timed out). */
export class CaptchaError extends Error {
  constructor(public reason: 'offline' | 'failed') { super(reason === 'offline' ? 'No internet connection' : 'Bot check failed. Please try again.'); }
}

let loading: Promise<Turnstile> | null = null;
function load(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new CaptchaError('offline')));
    s.onerror = () => { loading = null; s.remove(); reject(new CaptchaError('offline')); };
    document.head.appendChild(s);
  });
  return loading;
}

/** A fresh one-time token, or undefined when the check is switched off. */
export async function captchaToken(lang: 'en' | 'hi' = 'en'): Promise<string | undefined> {
  if (!SITE_KEY) return undefined;
  const ts = await load();
  // a fixed spot at the bottom of the screen: stays empty unless Cloudflare needs the person to tick a box
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647';
  document.body.appendChild(box);
  let id = '';
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new CaptchaError('failed')), 120_000);
      const done = (fn: () => void) => { clearTimeout(timer); fn(); };
      id = ts.render(box, {
        sitekey: SITE_KEY, appearance: 'interaction-only', language: lang, retry: 'auto',
        callback: (token: string) => done(() => resolve(token)),
        'error-callback': () => done(() => reject(new CaptchaError('failed'))),
        'expired-callback': () => done(() => reject(new CaptchaError('failed'))),
        'timeout-callback': () => done(() => reject(new CaptchaError('failed'))),
      });
    });
  } finally {
    if (id) try { ts.remove(id); } catch { /* already gone */ }
    box.remove();
  }
}
