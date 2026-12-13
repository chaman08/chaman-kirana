/**
 * Always in the first download, so it must stay tiny. Starts cloud sync only if it was switched on
 * (More → Cloud backup) and we're not in demo mode; only then is the sync code and Supabase library loaded.
 */
import { cloudSyncOn, isDemo } from '../services/device';

let started = false;

export function startAutoSync(): void {
  if (started || isDemo() || !cloudSyncOn()) return;
  started = true;
  void import('./runner').then((m) => m.runAutoSync()).catch(() => { started = false; });
}
