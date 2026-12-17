import { lazy, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import { ExpiryPage, LowStockPage } from './StockLists';
import { PurchaseDetailPage, PurchasesPage } from './PurchasesPages';
import { PurchaseNewPage } from './PurchaseNewPage';
import { StockHub } from './StockHub';
import { SupplierLedgerPage, SuppliersPage } from './SuppliersPages';

/** Bill scanning: loaded only when it is opened. */
const BillPagesPage = lazy(() => import('../billscan/BillPagesPage'));
const NeedsDetailsPage = lazy(() => import('../products/NeedsDetailsPage'));

export default function StockRoutes() {
  return (
    <Switch>
      <Route path="/" component={StockHub} />
      <Route path="/purchase/new"><PurchaseNewPage key="new" /></Route>
      <Route path="/purchase/draft/:id">{(p) => <PurchaseNewPage key={p.id} id={p.id} />}</Route>
      <Route path="/purchase/scan/:id?">{(p) => <Suspense fallback={null}><BillPagesPage id={p.id} /></Suspense>}</Route>
      <Route path="/purchases" component={PurchasesPage} />
      <Route path="/purchases/:id" component={PurchaseDetailPage} />
      <Route path="/needs"><Suspense fallback={null}><NeedsDetailsPage /></Suspense></Route>
      <Route path="/low" component={LowStockPage} />
      <Route path="/expiry" component={ExpiryPage} />
      <Route path="/suppliers" component={SuppliersPage} />
      <Route path="/suppliers/:id" component={SupplierLedgerPage} />
    </Switch>
  );
}
