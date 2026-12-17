/** Stickers waiting to be printed, on this phone: product id → how many. */
import { getSetting, setSetting, tx } from '../db/write';
import type { Milli } from '../lib/money';
import type { Unit } from '../lib/qty';

const KEY = 'label_queue', MAX = 480;
export type LabelQueue = Record<string, number>;

export const labelQueue = (): Promise<LabelQueue> => getSetting<LabelQueue>(KEY, {});

export async function changeLabels(productId: string, change: (n: number) => number): Promise<void> {
  await tx(['settings'], async () => {
    const q = { ...(await labelQueue()) };
    const n = Math.max(0, Math.min(MAX, Math.round(change(q[productId] ?? 0))));
    if (n) q[productId] = n; else delete q[productId];
    await setSetting(KEY, q);
  });
}
export const clearLabels = (): Promise<void> => setSetting(KEY, {});

/** One sticker for each piece. Loose goods need one for the shelf. */
export const labelsFor = (unit: Unit, stock: Milli): number => (unit === 'pcs' || unit === 'packet' ? Math.max(1, Math.min(MAX, Math.round(stock / 1000))) : 1);
