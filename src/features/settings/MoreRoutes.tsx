import { lazy, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import { MorePage } from './MorePage';
import { ShopSettingsPage } from './ShopSettingsPage';

// Its own download: it carries the Supabase library, which most visits to "More" don't need.
const CloudPage = lazy(() => import('./CloudPage'));
const OnlineShopPage = lazy(() => import('./OnlineShopPage'));
const PostersPage = lazy(() => import('./PostersPage'));

export default function MoreRoutes() {
  return (
    <Switch>
      <Route path="/" component={MorePage} />
      <Route path="/shop" component={ShopSettingsPage} />
      <Route path="/cloud"><Suspense fallback={null}><CloudPage /></Suspense></Route>
      <Route path="/online"><Suspense fallback={null}><OnlineShopPage /></Suspense></Route>
      <Route path="/posters"><Suspense fallback={null}><PostersPage /></Suspense></Route>
    </Switch>
  );
}
