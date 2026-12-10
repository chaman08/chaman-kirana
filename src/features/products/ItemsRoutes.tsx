import { Route, Switch } from 'wouter';
import { ItemsListPage } from './ItemsListPage';

export default function ItemsRoutes() {
  return (
    <Switch>
      <Route path="/" component={ItemsListPage} />
    </Switch>
  );
}
