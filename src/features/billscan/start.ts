/** What was chosen on the purchase screen, handed to the bill screen. Taken once. */
export type BillStartWith = { camera: true } | { files: File[] };
let waiting: BillStartWith | null = null;
export function startBill(w: BillStartWith): void { waiting = w; }
export function takeBillStart(): BillStartWith | null { const w = waiting; waiting = null; return w; }

export const BILL_FILES = 'image/*,application/pdf';
