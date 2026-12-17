/** Background sync while the owner app is open: on start, every minute, when the internet returns, and soon after each change. */
import { onQueued } from '../db/write';
import { uploadBillPictures } from './billPictures';
import { getLink, syncNow } from './engine';
import { watchOrders } from './orderWatch';
import { uploadProductPhotos } from './productPhotos';
import { currentSession, supabaseCloud } from './supabaseCloud';

const EVERY_MS = 60_000;
const AFTER_CHANGE_MS = 3_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let busy = false;

async function tick(): Promise<void> {
  if (busy || !navigator.onLine || document.visibilityState === 'hidden') return;
  busy = true;
  try {
    if (!(await getLink()) || !(await currentSession())) return;
    await uploadProductPhotos().catch(() => undefined); // first, so the item goes up with its photo
    await syncNow(supabaseCloud);
    await uploadBillPictures();
  } catch {
    /* recorded in the status by syncNow; we just try again later */
  } finally {
    busy = false;
  }
}

function soon(ms: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void tick(); }, ms);
}

export function runAutoSync(): void {
  void tick();
  setInterval(() => void tick(), EVERY_MS);
  window.addEventListener('online', () => soon(500));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon(500); });
  onQueued(() => soon(AFTER_CHANGE_MS));
  watchOrders();
}
