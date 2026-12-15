/** Small building blocks shared by the customer screens. */
import { useState } from 'react';
import { formatINR, type Milli, type Paise } from '../lib/money';
import type { OrderStatus } from '../lib/orders';
import type { Unit } from '../lib/qty';
import { Icon } from '../ui/Icon';
import { apiBase } from './api';
import { imageUrl, memberPrice, type Availability, type CatalogueItem } from './catalogue';
import type { CT } from './i18n';
import type { CKey } from './strings';

export const money = (p: Paise) => formatINR(p, { hideZeroPaise: true });

export function unitName(t: CT, unit: Unit): string {
  return t(`unit.${unit}` as CKey);
}

/** 250 → "250 g", 1500 → "1.5 kg", 3000 (packed) → "3". */
export function qtyLabel(t: CT, qty: Milli, unit: Unit, isLoose: boolean): string {
  if (!isLoose) return String(qty / 1000);
  if (unit === 'kg' && qty < 1000) return `${qty} ${t('unit.g')}`;
  if (unit === 'litre' && qty < 1000) return `${qty} ${t('unit.ml')}`;
  return `${Math.round(qty) / 1000} ${unitName(t, unit)}`;
}

/** How much one tap of + or − changes: 250 g for loose kg/litre items, one piece otherwise. */
export function stepFor(unit: Unit, isLoose: boolean): Milli {
  return isLoose && (unit === 'kg' || unit === 'litre') ? 250 : 1000;
}

const AVAIL: Record<Availability, { key: CKey; cls: string }> = {
  in: { key: 'avail.in', cls: 'bg-green-100 text-green-900' },
  few: { key: 'avail.few', cls: 'bg-amber-100 text-amber-900' },
  out: { key: 'avail.out', cls: 'bg-gray-200 text-gray-700' },
};

export function AvailBadge({ a, t }: { a: Availability; t: CT }) {
  const v = AVAIL[a];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-bold ${v.cls}`}>{t(v.key)}</span>;
}

/** "₹10 | Member ₹8", with MRP struck through when it is higher. A member sees "₹8 [₹10] Member price", the regular price struck through. */
export function Price({ item, t, big = false }: { item: Pick<CatalogueItem, 'selling_price' | 'member_price' | 'regular_price' | 'mrp' | 'unit' | 'is_loose'>; t: CT; big?: boolean }) {
  const member = memberPrice(item);
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className={`tabular font-bold ${big ? 'text-3xl' : 'text-lg'}`}>{money(item.selling_price)}</span>
      {item.is_loose && <span className="text-sm text-gray-600">{t('price.per', { unit: unitName(t, item.unit) })}</span>}
      {item.regular_price !== undefined && (
        <>
          <span className="text-sm text-gray-600"><span className="sr-only">{t('price.regular')} </span><s className="tabular">{money(item.regular_price)}</s></span>
          <span className="text-sm font-bold text-green-800">{t('price.memberTag')}</span>
        </>
      )}
      {member !== null && (
        <span className={`tabular border-l-2 border-gray-300 pl-2 font-bold text-green-800 ${big ? 'text-xl' : 'text-base'}`}>{t('price.member', { amount: money(member) })}</span>
      )}
      {item.mrp > (item.regular_price ?? item.selling_price) && (
        <span className="text-sm text-gray-600">
          {t('price.mrp')} <s className="tabular">{money(item.mrp)}</s>
        </span>
      )}
    </span>
  );
}

/** Product photo if there is one (loaded only when scrolled near), otherwise a coloured letter tile. */
export function Thumb({ item, size = 56 }: { item: Pick<CatalogueItem, 'image_path' | 'name_en' | 'name_hi'>; size?: number }) {
  const [failed, setFailed] = useState(false);
  const src = imageUrl(apiBase, item.image_path);
  if (src && !failed) {
    return <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setFailed(true)}
      className="shrink-0 rounded-xl bg-white object-contain" style={{ width: size, height: size }} />;
  }
  const letter = (item.name_en || item.name_hi || '?').trim().charAt(0).toUpperCase();
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center justify-center rounded-xl bg-brand-light font-bold text-brand-dark"
      style={{ width: size, height: size, fontSize: size * 0.45 }}>{letter}</span>
  );
}

export function Stepper({ qty, label, onMinus, onPlus, plusDisabled, t, unit, isLoose }: {
  qty: Milli; label: string; onMinus: () => void; onPlus: () => void; plusDisabled?: boolean; t: CT; unit: Unit; isLoose: boolean;
}) {
  return (
    <span className="inline-flex items-center rounded-xl bg-brand text-white">
      <button type="button" onClick={onMinus} aria-label={t('less.label', { name: label })} className="flex h-12 w-12 items-center justify-center rounded-l-xl active:bg-brand-dark">
        <Icon name="minus" />
      </button>
      <span className="tabular min-w-12 px-1 text-center text-lg font-bold" aria-live="polite">{qtyLabel(t, qty, unit, isLoose)}</span>
      <button type="button" onClick={onPlus} disabled={plusDisabled} aria-label={t('more.label', { name: label })}
        className="flex h-12 w-12 items-center justify-center rounded-r-xl active:bg-brand-dark disabled:opacity-50">
        <Icon name="plus" />
      </button>
    </span>
  );
}

export function SkeletonList({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-3" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-2xl bg-white p-3">
          <div className="skeleton h-14 w-14" />
          <div className="flex-1 space-y-2"><div className="skeleton h-4 w-3/4" /><div className="skeleton h-4 w-1/3" /></div>
          <div className="skeleton h-12 w-20" />
        </div>
      ))}
    </div>
  );
}

export function statusLabel(t: CT, s: OrderStatus, delivery = false): string {
  if (delivery && (s === 'ready' || s === 'collected' || s === 'expired')) return t(`ord.dst.${s}`);
  return t(`ord.st.${s}` as CKey);
}
