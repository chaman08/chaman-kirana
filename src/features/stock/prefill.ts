/** Items handed from the purchase list (pre-orders) to the new purchase screen. Taken once. */
import type { Milli } from '../../lib/money';

export interface BuyItem { product_id: string; qty: Milli }
let waiting: BuyItem[] = [];
export function prefillPurchase(items: BuyItem[]) { waiting = items; }
export function takePrefill(): BuyItem[] { const w = waiting; waiting = []; return w; }
