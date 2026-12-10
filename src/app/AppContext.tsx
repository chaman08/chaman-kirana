import { createContext, useContext } from 'react';
import type { Shop } from '../db/types';

export interface AppCtx {
  shop: Shop;
  reloadShop: () => Promise<void>;
  lock: () => void;
  hasPin: boolean;
  refreshPin: () => void;
}
export const AppContext = createContext<AppCtx | null>(null);
export function useApp(): AppCtx {
  const c = useContext(AppContext);
  if (!c) throw new Error('AppContext missing');
  return c;
}
