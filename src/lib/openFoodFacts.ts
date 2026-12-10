/**
 * Optional name suggestion for an unknown barcode from Open Food Facts (free, open database).
 * Only works online, and many Indian brands are missing: that's fine, you just type the name.
 */
export interface OffSuggestion { name: string; brand: string; quantity: string }

export async function lookupOpenFoodFacts(barcode: string, timeoutMs = 4000): Promise<OffSuggestion | null> {
  if (!/^\d{8,14}$/.test(barcode) || !navigator.onLine) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=product_name,product_name_en,brands,quantity`,
      { signal: ctrl.signal },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { status?: number; product?: Record<string, string | undefined> };
    if (data.status !== 1 || !data.product) return null;
    const p = data.product;
    const name = (p.product_name_en || p.product_name || '').trim();
    if (!name) return null;
    return { name, brand: (p.brands ?? '').split(',')[0]!.trim(), quantity: (p.quantity ?? '').trim() };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** "Maggi 2-Minute Noodles 70 g" from the parts, without repeating the brand. */
export function suggestionText(s: OffSuggestion): string {
  const parts = [s.brand && !s.name.toLowerCase().includes(s.brand.toLowerCase()) ? s.brand : '', s.name, s.quantity];
  return parts.filter(Boolean).join(' ');
}
