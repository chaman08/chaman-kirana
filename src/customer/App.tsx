/** The customer app shell: language, data refresh, offline banner, bottom navigation and lazy-loaded screens. */
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Link, Route, Router, Switch, useLocation } from 'wouter';
import { useOnline } from '../app/useOnline';
import { Icon, type IconName } from '../ui/Icon';
import { ToastProvider } from '../ui/toast';
import { useCart } from './cartStore';
import { CustomerI18n, useT } from './i18n';
import HomePage from './pages/HomePage';
import { onPushMessage } from '../lib/push';
import { refreshMyOrders, refreshOrder } from './orderStore';
import { shopState, startRefreshing, useShop, refresh } from './store';
import { SkeletonList } from './ui';
import type { CKey } from './strings';

const CataloguePage = lazy(() => import('./pages/CataloguePage'));
const ProductPage = lazy(() => import('./pages/ProductPage'));
const CartPage = lazy(() => import('./pages/CartPage'));
const ScanPage = lazy(() => import('./pages/ScanPage'));
const ScanOrderPage = lazy(() => import('./pages/ScanOrderPage'));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage'));
const OrdersPage = lazy(() => import('./pages/OrdersPage'));
const OrderPage = lazy(() => import('./pages/OrderPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const MemberPage = lazy(() => import('./pages/MemberPage'));
const HelpPage = lazy(() => import('./pages/HelpPage'));
const LegalPage = lazy(() => import('./pages/LegalPage'));

export function CustomerApp() {
  useEffect(() => startRefreshing(), []);
  // A push arrived while the app is open: refresh now instead of waiting for the next check.
  useEffect(() => onPushMessage((m) => {
    if (m.order_id) void refreshOrder(m.order_id).catch(() => undefined);
    else if (m.kind === 'back_in_stock') void refresh();
    const id = shopState().shopId;
    if (id && m.order_id) void refreshMyOrders(id).catch(() => undefined);
  }), []);
  return (
    <CustomerI18n>
      <ToastProvider>
        <Router base="/shop">
          <Shell />
        </Router>
      </ToastProvider>
    </CustomerI18n>
  );
}

function Shell() {
  const { t } = useT();
  const shop = useShop();
  const online = useOnline();
  useEffect(() => { document.title = shop.info?.shop.name || t('app.name'); }, [shop.info, t]);

  let body: ReactNode;
  if (shop.status === 'unconfigured') body = <Notice text={t('notConfigured')} />;
  else if (shop.status === 'noshop') body = <Notice text={t('noShop')} retry />;
  else if (shop.status === 'error') body = <Notice text={online ? t('error.generic') : t('offline.never')} retry />;
  else if (shop.status === 'loading') body = <SkeletonList />;
  else {
    body = (
      <Suspense fallback={<SkeletonList />}>
        <Switch>
          <Route path="/" component={HomePage} />
          <Route path="/catalogue" component={CataloguePage} />
          <Route path="/p/:id">{(p) => <ProductPage id={p.id} />}</Route>
          <Route path="/cart" component={CartPage} />
          <Route path="/checkout" component={CheckoutPage} />
          <Route path="/orders" component={OrdersPage} />
          <Route path="/orders/:id">{(p) => <OrderPage id={p.id} />}</Route>
          <Route path="/scan" component={ScanPage} />
          <Route path="/scan/order/:id">{(p) => <ScanOrderPage id={p.id} />}</Route>
          <Route path="/account" component={AccountPage} />
          <Route path="/member" component={MemberPage} />
          <Route path="/help" component={HelpPage} />
          <Route path="/legal" component={LegalPage} />
          <Route component={HomePage} />
        </Switch>
      </Suspense>
    );
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:p-3">Skip to content</a>
      <StatusBanner />
      <main id="main" className="flex-1 pb-24">{body}</main>
      {shop.status === 'ready' && <BottomNav />}
    </div>
  );
}

function StatusBanner() {
  const { t, lang } = useT();
  const shop = useShop();
  const online = useOnline();
  if (shop.status !== 'ready') return null;
  if (!online) {
    return <div role="status" className="flex items-center gap-2 bg-gray-900 px-3 py-2 text-sm font-semibold text-white"><Icon name="wifiOff" size={18} />{t('offline.banner')}</div>;
  }
  if (shop.stale && shop.savedAt) {
    const when = new Date(shop.savedAt).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    return (
      <div role="status" className="flex items-center gap-2 bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-950">
        <span className="flex-1">{t('stale.banner', { when })}</span>
        <button type="button" onClick={() => void refresh()} className="min-h-10 rounded-lg px-2 underline">{t('retry')}</button>
      </div>
    );
  }
  return null;
}

function Notice({ text, retry }: { text: string; retry?: boolean }) {
  const { t } = useT();
  const shop = useShop();
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-bold">{t('app.name')}</h1>
      <p className="text-lg text-gray-700">{text}</p>
      {retry && (
        <button type="button" onClick={() => void refresh()} disabled={shop.refreshing}
          className="min-h-12 rounded-xl bg-brand px-5 font-semibold text-white disabled:opacity-60">{shop.refreshing ? t('loading') : t('retry')}</button>
      )}
    </div>
  );
}

function BottomNav() {
  const { t } = useT();
  const [loc] = useLocation();
  const lines = useCart();
  const count = lines.length;
  const tabs: { to: string; icon: IconName; label: CKey; active: boolean }[] = [
    { to: '/', icon: 'home', label: 'nav.home', active: loc === '/' },
    { to: '/catalogue', icon: 'search', label: 'nav.shop', active: loc.startsWith('/catalogue') || loc.startsWith('/p/') },
    { to: '/cart', icon: 'cart', label: 'nav.cart', active: loc.startsWith('/cart') || loc.startsWith('/checkout') },
    { to: '/orders', icon: 'bill', label: 'nav.orders', active: loc.startsWith('/orders') },
  ];
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-lg">
        {tabs.map((tab) => (
          <Link key={tab.to} href={tab.to} aria-current={tab.active ? 'page' : undefined}
            className={`relative flex min-h-16 flex-1 flex-col items-center justify-center text-sm font-semibold ${tab.active ? 'text-brand' : 'text-gray-600'}`}>
            <Icon name={tab.icon} />
            {t(tab.label)}
            {tab.to === '/cart' && count > 0 && (
              <span className="absolute right-[calc(50%-1.6rem)] top-1.5 min-w-5 rounded-full bg-brand px-1 text-center text-xs font-bold text-white"
                aria-label={t('cart.items', { n: count })}>{count}</span>
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}

export function LangButton() {
  const { t, lang, setLang } = useT();
  return (
    <button type="button" onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')}
      className="min-h-12 rounded-xl border-2 border-white/60 px-3 text-base font-semibold">
      {/* the spoken name starts with the word on the button, then says what it does */}
      <span lang={lang === 'hi' ? 'en' : 'hi'}>{t('lang.switch')}</span><span className="sr-only">: {t('lang.switchLabel')}</span>
    </button>
  );
}
