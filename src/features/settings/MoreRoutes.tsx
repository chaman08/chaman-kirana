import { Route, Switch } from 'wouter';
import { MorePage } from './MorePage';
import { ShopSettingsPage } from './ShopSettingsPage';

export default function MoreRoutes() {
  return (
    <Switch>
      <Route path="/" component={MorePage} />
      <Route path="/shop" component={ShopSettingsPage} />
    </Switch>
  );
}
