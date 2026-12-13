import { Redirect, Route, Switch } from 'wouter';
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
          <Route><Redirect to="/admin/bill" /></Route>
        </Switch>
      </ToastProvider>
    </I18nProvider>
  );
}
