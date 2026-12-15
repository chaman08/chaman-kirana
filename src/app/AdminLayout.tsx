import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Link, Redirect, Route, Switch, useLocation } from 'wouter';
import { useI18n } from '../i18n/i18n';
import type { StringKey } from '../i18n/strings';
import { cloudSyncOn, isDemo } from '../services/device';
import { needsAttention, useOwnerOrders } from '../features/orders/orderStore';
import { Icon, type IconName } from '../ui/Icon';
import { useApp } from './AppContext';
import { useOnline } from './useOnline';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { BillRoutes } from '../features/billing/BillRoutes';
import { startAutoSync } from '../sync/auto';

// Everything except the billing screen is loaded on first visit, to keep the first download small.
const ItemsRoutes = lazy(() => import('../features/products/ItemsRoutes'));
const KhataPage = lazy(() => import('../features/khata/KhataPage'));
const ReportsPage = lazy(() => import('../features/reports/ReportsPage'));
const MoreRoutes = lazy(() => import('../features/settings/MoreRoutes'));
const StockRoutes = lazy(() => import('../features/stock/StockRoutes'));
const OrdersRoutes = lazy(() => import('../features/orders/OrdersRoutes'));

const TABS: { path: string; label: StringKey; icon: IconName }[] = [
  { path: '/bill', label: 'nav.bill', icon: 'bill' },
  { path: '/orders', label: 'nav.orders', icon: 'cart' },
  { path: '/items', label: 'nav.items', icon: 'box' },
  { path: '/khata', label: 'nav.khata', icon: 'book' },
  { path: '/reports', label: 'nav.reports', icon: 'chart' },
  { path: '/more', label: 'nav.more', icon: 'menu' },
];

function TopBar() {
  const { shop } = useApp();
  const { t } = useI18n();
  const online = useOnline();
  return (
    <header className="no-print sticky top-0 z-30 flex h-12 items-center gap-2 bg-brand px-3 pt-[env(safe-area-inset-top)] text-white">
      <span className="flex-1 truncate text-lg font-bold">{shop.name}</span>
      {isDemo() && <span className="rounded-md bg-accent px-2 py-0.5 text-sm font-bold text-black">{t('common.demo')}</span>}
      {!online && (
        <span className="flex items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 text-sm font-semibold" role="status">
          <Icon name="wifiOff" size={16} /> {t('common.offline')}
        </span>
      )}
    </header>
  );
}

function BottomNav() {
  const { t } = useI18n();
  const [loc] = useLocation();
  const { orders, scan, joins } = useOwnerOrders();
  const badge: Record<string, number> = { '/orders': needsAttention(orders, scan), '/more': joins?.length ?? 0 };
  // The Orders tab appears once the online shop can work (cloud backup on).
  const tabs = TABS.filter((tab) => tab.path !== '/orders' || (cloudSyncOn() && !isDemo()));
  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)]" aria-label="Main">
      <ul className="mx-auto grid max-w-3xl" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((tab) => {
          const active = loc === tab.path || loc.startsWith(tab.path + '/') || (tab.path === '/items' && loc.startsWith('/stock'));
          return (
            <li key={tab.path}>
              <Link href={tab.path} aria-current={active ? 'page' : undefined}
                className={`flex h-16 flex-col items-center justify-center gap-0.5 text-sm font-semibold
                  ${active ? 'text-brand' : 'text-gray-600'}`}>
                <span className={`relative flex h-8 w-14 items-center justify-center rounded-full ${active ? 'bg-brand-light' : ''}`}>
                  <Icon name={tab.icon} strokeWidth={active ? 2.5 : 2} />
                  {(badge[tab.path] ?? 0) > 0 && (
                    <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-700 px-1 text-center text-xs font-bold text-white" aria-label={`${badge[tab.path]} new`}>{badge[tab.path]}</span>
                  )}
                </span>
                {t(tab.label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Lazy({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return <Suspense fallback={<div className="p-6 text-center text-gray-600">{t('common.loading')}</div>}>{children}</Suspense>;
}

export function AdminLayout() {
  const [loc] = useLocation();
  // Cloud sync runs in the background only if it was switched on (More → Backup & cloud)
  useEffect(() => { startAutoSync(); }, []);
  return (
    <div className="min-h-dvh bg-surface">
      <TopBar />
      <main className="mx-auto max-w-3xl pb-[calc(5rem+env(safe-area-inset-bottom))]">
        <ErrorBoundary key={loc}>
        <Switch>
          <Route path="/bill" nest><BillRoutes /></Route>
          <Route path="/items" nest><Lazy><ItemsRoutes /></Lazy></Route>
          <Route path="/khata" nest><Lazy><KhataPage /></Lazy></Route>
          <Route path="/reports" nest><Lazy><ReportsPage /></Lazy></Route>
          <Route path="/more" nest><Lazy><MoreRoutes /></Lazy></Route>
          <Route path="/stock" nest><Lazy><StockRoutes /></Lazy></Route>
          <Route path="/orders" nest><Lazy><OrdersRoutes /></Lazy></Route>
          <Route><Redirect to="/bill" /></Route>
        </Switch>
        </ErrorBoundary>
      </main>
      <BottomNav />
    </div>
  );
}
