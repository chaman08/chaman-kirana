/// <reference types="vite/client" />
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** Your Supabase project's address, e.g. https://abcd1234.supabase.co (public) */
  readonly VITE_SUPABASE_URL?: string;
  /** Your Supabase project's "anon public" key (public; the database rules decide what it can do) */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}
