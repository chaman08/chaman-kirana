import { lazy, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import { ClosingPage } from './ClosingPage';
import { ExpensesPage, MonthlyPage } from './ExpensesPages';
import { MemberReportPage } from './MemberReportPage';
import { ReportsHome } from './ReportsHome';
import { SlowStockPage } from './SlowStockPage';

// Needs the cloud library, so it loads only when opened.
const OnlineReportPage = lazy(() => import('./OnlineReportPage').then((m) => ({ default: m.OnlineReportPage })));

/** Everything under /admin/reports. Loaded only when you open Reports, so billing stays fast. */
export default function ReportsPage() {
  return (
    <Switch>
      <Route path="/" component={ReportsHome} />
      <Route path="/closing" component={ClosingPage} />
      <Route path="/expenses" component={ExpensesPage} />
      <Route path="/monthly" component={MonthlyPage} />
      <Route path="/members" component={MemberReportPage} />
      <Route path="/slow" component={SlowStockPage} />
      <Route path="/online"><Suspense fallback={null}><OnlineReportPage /></Suspense></Route>
    </Switch>
  );
}
