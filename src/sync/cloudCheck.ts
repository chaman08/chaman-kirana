/**
 * "Which shop owns this cloud?", asked with the public key before anyone signs in.
 * Always in the first download, so it uses a plain fetch (no Supabase library).
 */
const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export function cloudConfigured(): boolean {
  return !!URL && !!KEY;
}

/**
 * The id of the shop that owns the cloud; null if no shop has claimed it yet (first setup);
 * undefined if we could not find out (no internet, cloud down).
 */
export async function cloudOwnerShop(timeoutMs = 8000): Promise<string | null | undefined> {
  if (!URL || !KEY) return null;
  // cloud_shop comes with migration 0011; before that, get_default_shop gives the same answer
  // once the owner has opened Online shop settings.
  for (const fn of ['cloud_shop', 'get_default_shop']) {
    try {
      const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 404) continue; // function not in this cloud yet
      if (!res.ok) return undefined;
      const v: unknown = await res.json();
      return typeof v === 'string' && v ? v : null;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
