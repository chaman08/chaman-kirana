import { lazy, Suspense } from 'react';
import { Redirect, Route, Switch } from 'wouter';
import { I18nProvider } from '../i18n/i18n';
import { ToastProvider } from '../ui/toast';
import { AdminGate } from './AdminGate';
import { AdminLayout } from './AdminLayout';

/** The future customer side is a separate route group with its own layout, loaded only when visited. */
const ShopLayout = lazy(() => import('./ShopLayout'));

export function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <Switch>
          <Route path="/shop" nest>
            <Suspense fallback={null}><ShopLayout /></Suspense>
          </Route>
          <Route path="/admin" nest>
            <AdminGate>
              <AdminLayout />
            </AdminGate>
          </Route>
          <Route><Redirect to="/admin/bill" /></Route>
        </Switch>
      </ToastProvider>
    </I18nProvider>
  );
}
