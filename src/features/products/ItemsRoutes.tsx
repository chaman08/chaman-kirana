import { lazy, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import { ItemsListPage } from './ItemsListPage';
import { ProductDetailPage } from './ProductDetailPage';
import { ProductEditPage, ProductNewPage } from './ProductEditPages';
import { StocktakePage } from './StocktakePage';

const LabelsPage = lazy(() => import('./LabelsPage'));
const ImportPage = lazy(() => import('./ImportPage'));

export default function ItemsRoutes() {
  return (
    <Suspense fallback={null}>
      <Switch>
        <Route path="/" component={ItemsListPage} />
        <Route path="/new" component={ProductNewPage} />
        <Route path="/labels" component={LabelsPage} />
        <Route path="/import" component={ImportPage} />
        <Route path="/stocktake" component={StocktakePage} />
        <Route path="/:id/edit" component={ProductEditPage} />
        <Route path="/:id" component={ProductDetailPage} />
      </Switch>
    </Suspense>
  );
}
