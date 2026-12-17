import { lazy, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import { MorePage } from './MorePage';
import { ShopSettingsPage } from './ShopSettingsPage';

// Its own download: it carries the Supabase library, which most visits to "More" don't need.
const CloudPage = lazy(() => import('./CloudPage'));
const OnlineShopPage = lazy(() => import('./OnlineShopPage'));
const MembersPage = lazy(() => import('../members/MembersPage'));
const PricingPage = lazy(() => import('./PricingPage'));
const HelpersPage = lazy(() => import('./HelpersPage'));
const ReaderPage = lazy(() => import('../billscan/ReaderPage'));
const PostersPage = lazy(() => import('./PostersPage'));

export default function MoreRoutes() {
  return (
    <Switch>
      <Route path="/" component={MorePage} />
      <Route path="/shop" component={ShopSettingsPage} />
      <Route path="/cloud"><Suspense fallback={null}><CloudPage /></Suspense></Route>
      <Route path="/online"><Suspense fallback={null}><OnlineShopPage /></Suspense></Route>
      <Route path="/members"><Suspense fallback={null}><MembersPage /></Suspense></Route>
      <Route path="/pricing"><Suspense fallback={null}><PricingPage /></Suspense></Route>
      <Route path="/helpers"><Suspense fallback={null}><HelpersPage /></Suspense></Route>
      <Route path="/reader"><Suspense fallback={null}><ReaderPage /></Suspense></Route>
      <Route path="/posters"><Suspense fallback={null}><PostersPage /></Suspense></Route>
    </Switch>
  );
}
