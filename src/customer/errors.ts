import { ApiError } from './api';
import type { CT } from './i18n';
import type { CKey } from './strings';
import { en } from './strings';

/** A message the customer can act on, in their language when we have it, otherwise the server's own words. */
export function errorText(t: CT, e: unknown): string {
  if (e instanceof ApiError) {
    const key = `err.${e.code}` as CKey;
    if (key in en) return t(key);
    if (e.message) return e.message;
  }
  return t('error.generic');
}
