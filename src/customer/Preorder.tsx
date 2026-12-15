/** Telling the customer that an item is bought fresh when ordered, until when to order, and which day it comes. */
import { addDays, istDate } from '../lib/dates';
import { formatTime } from '../lib/hours';
import { preorderDay } from '../lib/preorder';
import { Icon } from '../ui/Icon';
import type { CartLine } from './cart';
import { itemName, type CatalogueItem } from './catalogue';
import { useT } from './i18n';
import { dayLabel } from './SlotPicker';
import { useShop } from './store';

/** The day a pre-order placed now comes on, and whether that is tomorrow. */
function useDay(): { tomorrow: boolean; day: string; time: string } | null {
  const { t, lang } = useT();
  const { info } = useShop();
  const cutoff = info?.settings.preorder_cutoff;
  if (!info || !cutoff) return null;
  const d = preorderDay(cutoff, info.settings.opening_hours);
  return d ? { tomorrow: d === addDays(istDate(), 1), day: dayLabel(t, lang, d), time: formatTime(cutoff) } : null;
}

export const isPreorder = (lines: readonly Pick<CartLine, 'product_id'>[], items: readonly CatalogueItem[]) => lines.some((l) => items.find((i) => i.id === l.product_id)?.pre_order);

export function PreorderBadge() {
  const { t } = useT();
  return <span className="inline-block rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-950">{t('pre.badge')}</span>;
}

/** On the item's own page. */
export function PreorderNote() {
  const { t } = useT();
  const d = useDay();
  return (
    <p className="rounded-xl bg-sky-50 p-3 text-sky-950" data-testid="preorder-note">
      <b>{t('pre.fresh')}</b>{d && <> {t(d.tomorrow ? 'pre.tomorrow' : 'pre.later', { time: d.time, day: d.day })}</>}
    </p>
  );
}

/** In the cart and at checkout: the whole order comes on the pre-order day. Nothing when the cart has no pre-order item. */
export function PreorderCart({ lines }: { lines: readonly CartLine[] }) {
  const { t, lang } = useT();
  const { items } = useShop();
  const d = useDay();
  const pre = lines.filter((l) => l.issue !== 'out' && isPreorder([l], items));
  if (!pre.length) return null;
  const mixed = pre.length < lines.filter((l) => l.issue !== 'out').length;
  const names = pre.map((l) => itemName(l, lang)).join(', ');
  return (
    <section className="space-y-1 rounded-2xl bg-sky-50 p-4 text-sky-950 ring-1 ring-sky-700" data-testid="preorder-cart">
      <p className="flex items-center gap-2 font-bold"><Icon name="clock" size={20} className="shrink-0" />{t(d?.tomorrow ? 'pre.cartTomorrow' : 'pre.cartLater', { day: d?.day ?? '' })}</p>
      <p>{t('pre.cartWhy', { names })}</p>
      {mixed && <p>{t('pre.cartMixed')}</p>}
    </section>
  );
}
