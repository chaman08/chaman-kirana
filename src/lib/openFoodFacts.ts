/**
 * One barcode asked at Open Food Facts or a sister site (free, open databases). Only the number is sent.
 * Many Indian items are missing there: that is fine, you just type the name. Answers are kept by services/barcodeLookup.ts.
 */
export interface OffSuggestion { name: string; brand: string; quantity: string; image_url: string }

export const OFF_SITES = [
  { host: 'openfoodfacts', title: 'Open Food Facts' },
  { host: 'openproductsfacts', title: 'Open Products Facts' },
  { host: 'openbeautyfacts', title: 'Open Beauty Facts' },
] as const;
export type OffHost = (typeof OFF_SITES)[number]['host'];
export const siteTitle = (host: string): string => OFF_SITES.find((s) => s.host === host)?.title ?? OFF_SITES[0].title;

/** null: not known there. Throws if there was no proper answer (no internet, too slow, site down). */
export async function askSite(host: OffHost, barcode: string, timeoutMs = 5000): Promise<OffSuggestion | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // a web page cannot set its own User-Agent, so the app says what it is in the address
    const res = await fetch(`https://world.${host}.org/api/v2/product/${barcode}.json?fields=product_name,product_name_en,brands,quantity,image_front_url&app_name=KiranaStockApp`,
      { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok && res.status !== 404) throw new Error(`status ${res.status}`);
    const data = (await res.json()) as { status?: number; product?: Record<string, string | undefined> };
    if (data.status !== 1 || !data.product) return null;
    const p = data.product, text = (s: string | undefined) => (s ?? '').trim().slice(0, 120);
    const image = p.image_front_url ?? '';
    const found = {
      name: text(p.product_name_en || p.product_name), brand: text((p.brands ?? '').split(',')[0]), quantity: text(p.quantity),
      image_url: /^https:\/\/images\.open(food|products|beauty)facts\.org\//.test(image) ? image : '',
    };
    return found.name || found.image_url ? found : null;
  } finally {
    clearTimeout(timer);
  }
}

/** "Maggi 2-Minute Noodles 70 g" from the parts, without repeating the brand or the size. */
export function suggestionText(s: Pick<OffSuggestion, 'name' | 'brand' | 'quantity'>): string {
  if (!s.name) return '';
  const has = (part: string) => s.name.toLowerCase().replace(/\s/g, '').includes(part.toLowerCase().replace(/\s/g, ''));
  return [s.brand && !has(s.brand) ? s.brand : '', s.name, s.quantity && !has(s.quantity) ? s.quantity : ''].filter(Boolean).join(' ');
}
