/** Browse and search the shop: categories, "in stock" and "offers" filters, add to cart with one tap. */
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { Icon } from '../../ui/Icon';
import { addItem, qtyIn, setQty } from '../cart';
import { applyFilters, isOffPhoto, itemName, otherName, searchCatalogue, type CatalogueItem, type Filters } from '../catalogue';
import { setCart, useCart } from '../cartStore';
import { useT } from '../i18n';
import { useOrders } from '../orderStore';
import { usualItems } from '../reorder';
import { useShop } from '../store';
import { PreorderBadge } from '../Preorder';
import { AvailBadge, Price, Stepper, Thumb, stepFor } from '../ui';

const PAGE = 40;
// Remember the search while the customer looks at a product and comes back.
let saved: { q: string; f: Filters; shown: number } = { q: '', f: { category: null, inStockOnly: false, offersOnly: false }, shown: PAGE };

export default function CataloguePage() {
  const { t, lang } = useT();
  const { info, items } = useShop();
  const [q, setQ] = useState(saved.q);
  const [f, setF] = useState<Filters>(saved.f);
  const [shown, setShown] = useState(saved.shown);
  const dq = useDeferredValue(q);
  useEffect(() => { saved = { q, f, shown }; }, [q, f, shown]);

  const results = useMemo(() => applyFilters(searchCatalogue(items, dq), f), [items, dq, f]);
  const categories = (info?.categories ?? []).filter((c) => items.some((i) => i.category_id === c.id));
  const orders = useOrders();
  const usual = useMemo(() => usualItems(orders, items), [orders, items]);
  const showUsual = usual.length > 0 && !dq && !f.category && !f.inStockOnly && !f.offersOnly;
  const more = useRef<HTMLDivElement>(null);

  // Load the next page automatically when the customer scrolls near the end.
  useEffect(() => {
    const el = more.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setShown((n) => n + PAGE); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [results.length > shown]);

  const chip = (active: boolean) => `min-h-11 shrink-0 rounded-full border-2 px-4 text-base font-semibold ${active ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white'}`;

  return (
    <div>
      <div className="sticky top-0 z-30 space-y-2 bg-surface px-3 pb-2 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <label className="flex h-14 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3 focus-within:border-brand">
          <Icon name="search" className="text-gray-500" />
          <span className="sr-only">{t('cat.searchLabel')}</span>
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder={t('cat.search')}
            enterKeyHint="search" autoComplete="off" className="h-full w-full bg-transparent text-lg outline-none" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="Clear" className="flex h-10 w-10 items-center justify-center"><Icon name="x" /></button>}
        </label>
        <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3" role="group" aria-label="Filters">
          <button type="button" className={chip(f.inStockOnly)} aria-pressed={f.inStockOnly} onClick={() => setF({ ...f, inStockOnly: !f.inStockOnly })}>{t('cat.inStock')}</button>
          <button type="button" className={chip(f.offersOnly)} aria-pressed={f.offersOnly} onClick={() => setF({ ...f, offersOnly: !f.offersOnly })}>{t('cat.offers')}</button>
          <span className="w-px shrink-0 bg-gray-300" />
          <button type="button" className={chip(!f.category)} aria-pressed={!f.category} onClick={() => setF({ ...f, category: null })}>{t('cat.all')}</button>
          {categories.map((c) => (
            <button key={c.id} type="button" className={chip(f.category === c.id)} aria-pressed={f.category === c.id}
              onClick={() => { setF({ ...f, category: f.category === c.id ? null : c.id }); setShown(PAGE); }}>
              {lang === 'hi' ? c.name_hi || c.name_en : c.name_en || c.name_hi}
            </button>
          ))}
        </div>
      </div>

      {showUsual && (
        <section className="px-3 pb-3" data-testid="usual">
          <h2 className="px-1 pb-2 text-lg font-bold">{t('usual.title')}</h2>
          <ul className="space-y-2">{usual.map((i) => <Row key={i.id} item={i} />)}</ul>
        </section>
      )}
      <p className="px-4 pb-1 text-sm text-gray-600" aria-live="polite">{t('cat.count', { n: results.length })}</p>
      {results.length === 0 && <p className="p-6 text-center text-lg text-gray-700">{t('cat.none')}</p>}
      <ul className="space-y-2 px-3">
        {results.slice(0, shown).map((i) => <Row key={i.id} item={i} />)}
      </ul>
      {results.slice(0, shown).some((i) => isOffPhoto(i.image_path)) && <p className="px-4 pt-2 text-xs text-gray-700">{t('photo.creditSome')}</p>}
      {results.length > shown && (
        <div ref={more} className="p-3">
          <button type="button" onClick={() => setShown((n) => n + PAGE)} className="min-h-12 w-full rounded-xl border-2 border-gray-300 bg-white font-semibold">{t('cat.more')}</button>
        </div>
      )}
    </div>
  );
}

function Row({ item }: { item: CatalogueItem }) {
  const { t, lang } = useT();
  const lines = useCart();
  const inCart = qtyIn(lines, item.id);
  const name = itemName(item, lang);
  const other = otherName(item, lang);
  const step = stepFor(item.unit, item.is_loose);
  const out = item.availability === 'out';
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5">
      <Link href={`/p/${item.id}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Thumb item={item} />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-lg font-semibold ${out ? 'text-gray-500' : ''}`}>{name}</span>
          {other && <span className="block truncate text-sm text-gray-600">{other}</span>}
          <Price item={item} t={t} />
          <span className="mt-0.5 flex flex-wrap gap-1">
            {item.pre_order ? <PreorderBadge /> : <AvailBadge a={item.availability} t={t} />}
            {item.offer_label && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">{item.offer_label}</span>}
          </span>
        </span>
      </Link>
      {out ? null : inCart > 0 ? (
        <Stepper qty={inCart} label={name} t={t} unit={item.unit} isLoose={item.is_loose}
          onMinus={() => setCart((ls) => setQty(ls, item.id, inCart - step < (item.is_loose ? 50 : 1000) ? 0 : inCart - step))}
          onPlus={() => setCart((ls) => addItem(ls, item, step))} />
      ) : item.is_loose ? (
        <Link href={`/p/${item.id}`} aria-label={t('add.label', { name })}
          className="flex min-h-12 items-center rounded-xl border-2 border-brand px-4 font-bold text-brand-dark">{t('add')}</Link>
      ) : (
        <button type="button" onClick={() => setCart((ls) => addItem(ls, item, 1000))} aria-label={t('add.label', { name })}
          className="min-h-12 rounded-xl border-2 border-brand px-4 font-bold text-brand-dark active:bg-brand-light">{t('add')}</button>
      )}
    </li>
  );
}
