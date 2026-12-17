/** Items handed to the new purchase screen, from the pre-order purchase list or an earlier purchase. Taken once. */
import type { Milli, Paise } from '../../lib/money';

export interface BuyItem { product_id: string; qty: Milli; cost?: Paise }
interface Prefill { items: BuyItem[]; supplierId: string | null }
let waiting: Prefill | null = null;
export function prefillPurchase(items: BuyItem[], supplierId: string | null = null) { waiting = { items, supplierId }; }
export function takePrefill(): Prefill | null { const w = waiting; waiting = null; return w; }
