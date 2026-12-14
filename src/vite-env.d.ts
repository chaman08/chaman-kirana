/// <reference types="vite/client" />
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** Your Supabase project's address, e.g. https://abcd1234.supabase.co (public) */
  readonly VITE_SUPABASE_URL?: string;
  /** Your Supabase project's "anon public" key (public; the database rules decide what it can do) */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Optional: pin the customer app to one shop id (otherwise it asks the cloud for the shop) */
  readonly VITE_SHOP_ID?: string;
  /** Optional: public key for push notifications (from `node scripts/make-vapid.mjs`); without it the notification buttons stay hidden */
  readonly VITE_VAPID_PUBLIC_KEY?: string;
  /** Optional: set to 1 once Google sign-in is set up in Supabase, to show "Save my account with Google" */
  readonly VITE_GOOGLE_AUTH?: string;
  /** Optional: Cloudflare Turnstile site key (public). Turns on the bot check at sign-up and sign-in (README "Bot protection") */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}
