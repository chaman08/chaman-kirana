import { lazy, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import BillPage from './BillPage';

const History = lazy(() => import('./BillHistory').then((m) => ({ default: m.BillHistoryPage })));
const Detail = lazy(() => import('./BillHistory').then((m) => ({ default: m.BillDetailPage })));

export function BillRoutes() {
  return (
    <Suspense fallback={null}>
      <Switch>
        <Route path="/" component={BillPage} />
        <Route path="/history" component={History} />
        <Route path="/history/:id" component={Detail} />
      </Switch>
    </Suspense>
  );
}
