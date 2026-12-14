import { Route, Switch } from 'wouter';
import { I18nProvider } from '../i18n/i18n';
import { ToastProvider } from '../ui/toast';
import { AdminGate } from './AdminGate';
import { AdminLayout } from './AdminLayout';

export function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <Switch>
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
