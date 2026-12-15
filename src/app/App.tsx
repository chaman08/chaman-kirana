import { lazy, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import { I18nProvider } from '../i18n/i18n';
import { ToastProvider } from '../ui/toast';
import { AdminGate } from './AdminGate';
import { AdminLayout } from './AdminLayout';

/** Family members who deliver: their own login and screen, nothing of the owner app (loaded only there). */
const HelperApp = lazy(() => import('../features/helper/HelperApp'));

export function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <Switch>
          <Route path="/admin/helper"><Suspense fallback={null}><HelperApp /></Suspense></Route>
          <Route path="/admin" nest>
            <AdminGate>
              <AdminLayout />
            </AdminGate>
          </Route>
          {/* Anything outside /admin is for customers: send it to the shop (the owner app lives only under /admin). */}
          <Route>{() => { window.location.replace('/shop/'); return null; }}</Route>
        </Switch>
      </ToastProvider>
    </I18nProvider>
  );
}
