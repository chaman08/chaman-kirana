/**
 * The cart. Opening it re-checks every line with the shop (price, stock, still sold online) and says clearly what changed.
 * The real order total is always worked out again by the cloud when the order is placed.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useOnline } from '../../app/useOnline';
import { priceTimesQty } from '../../lib/money';
import { Icon } from '../../ui/Icon';
import { PageHeader, Sheet } from '../../ui/kit';
import { rpc } from '../api';
import { hasSession, rpcAuth } from '../auth';
import { applyCheck, cartTotals, checkPayload, setQty, updateLine, MAX_QTY, MIN_LOOSE, type CartChange, type CartLine, type CheckResult } from '../cart';
import { itemName, memberPrice } from '../catalogue';
import { cartLines, setCart, useCart } from '../cartStore';
import { useT } from '../i18n';
import { PreorderCart } from '../Preorder';
import { shopState, useShop } from '../store';
import type { CKey } from '../strings';
import { Stepper, money, qtyLabel, stepFor } from '../ui';

type CheckState = 'idle' | 'checking' | 'done' | 'failed';

export default function CartPage() {
  const { t, lang } = useT();
  const [, go] = useLocation();
  const online = useOnline();
  const { info, items } = useShop();
  const lines = useCart();
  const [check, setCheck] = useState<CheckState>('idle');
  const [changes, setChanges] = useState<CartChange[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);

  // Re-check prices and stock each time the cart opens (and when the phone comes back online).
  useEffect(() => {
    const shopId = shopState().shopId;
    const current = cartLines();
    if (!online || !shopId || current.length === 0) return;
    let live = true;
    setCheck('checking');
    // signed in: the shop then knows whether member prices apply
    (hasSession() ? rpcAuth : rpc)<CheckResult[]>('check_cart', { p_shop: shopId, p_lines: checkPayload(current) })
      .then((res) => {
        if (!live) return;
        const r = applyCheck(cartLines(), res);
        setCart(r.lines);
        setChanges(r.changes);
        setCheck('done');
      })
      .catch(() => { if (live) setCheck('failed'); });
    return () => { live = false; };
  }, [online]);

  if (!info) return null;
  const totals = cartTotals(lines, info.shop.round_off_enabled);
  const memberSave = lines.reduce((s, l) => {
    const item = items.find((i) => i.id === l.product_id);
    const m = item && l.issue !== 'out' ? memberPrice(item) : null;
    return m === null ? s : s + Math.max(0, priceTimesQty(l.price, l.qty) - priceTimesQty(m, l.qty));
  }, 0);
  const memberSaved = lines.reduce((s, l) => {
    const regular = l.issue !== 'out' ? items.find((i) => i.id === l.product_id)?.regular_price : undefined;
    return regular === undefined ? s : s + Math.max(0, priceTimesQty(regular, l.qty) - priceTimesQty(l.price, l.qty));
  }, 0);
  const delivers = !!info.settings.delivery_enabled;
  const minOrder = info.settings.min_order;
  const belowMin = minOrder > 0 && totals.total < minOrder;
  const hasShort = lines.some((l) => l.issue === 'short');
  const blocked = !online ? t('cart.offline') : !info.settings.accepting_orders ? t(delivers ? 'cart.closedAny' : 'cart.closed') : hasShort ? t('cart.fixFirst') : totals.items === 0 ? t('cart.nothing')
    : belowMin ? t('cart.minOrder', { amount: money(minOrder), more: money(minOrder - totals.total) }) : null;

  if (lines.length === 0) {
    return (
      <div>
        <PageHeader title={t('cart.title')} />
        <div className="flex flex-col items-center gap-4 p-8 text-center">
          <Icon name="cart" size={56} className="text-gray-400" />
          <p className="text-lg">{t('cart.empty')}</p>
          <Link href="/catalogue" className="flex min-h-12 items-center rounded-xl bg-brand px-5 font-semibold text-white">{t('cart.browse')}</Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title={t('cart.title')} right={
        <button type="button" onClick={() => setConfirmClear(true)} className="min-h-12 rounded-xl px-3 font-semibold text-red-800">{t('cart.clear')}</button>
      } />
      <div className="space-y-3 px-3">
        {check === 'checking' && <p role="status" className="text-gray-700">{t('cart.checking')}</p>}
        {check === 'failed' && <p role="status" className="rounded-xl bg-amber-100 p-3 text-amber-950">{t('cart.checkFailed')}</p>}
        {changes.length > 0 && (
          <section role="alert" className="rounded-2xl border-2 border-amber-500 bg-amber-50 p-3">
            <h2 className="mb-1 font-bold">{t('cart.changesTitle')}</h2>
            <ul className="list-disc space-y-1 pl-5">
              {changes.map((c) => (
                <li key={c.product_id + c.kind}>{t(`cart.ch.${c.kind}` as CKey, {
                  name: itemName(c, lang), old: c.old !== undefined ? money(c.old) : '', new: c.new !== undefined ? money(c.new) : '' })}</li>
              ))}
            </ul>
            <button type="button" onClick={() => setChanges([])} className="mt-2 min-h-11 rounded-xl bg-white px-4 font-semibold ring-1 ring-black/10">{t('cart.ok')}</button>
          </section>
        )}

        <ul className="space-y-2">
          {lines.map((l) => <Line key={l.product_id} line={l} />)}
        </ul>

        <PreorderCart lines={lines} />

        <section className="space-y-1 rounded-2xl bg-white p-4 ring-1 ring-black/5">
          <Row label={t('cart.subtotal')} value={money(totals.subtotal)} />
          {totals.roundOff !== 0 && <Row label={t('cart.roundOff')} value={money(totals.roundOff)} />}
          <Row label={t('cart.total')} value={money(totals.total)} strong />
          {totals.savings > memberSaved && <p className="font-semibold text-green-800">{t('cart.savings', { amount: money(totals.savings) })}</p>}
          {memberSaved > 0 && <p className="font-semibold text-green-800">{t('cart.memberSaved', { amount: money(memberSaved) })}</p>}
          {memberSave > 0 && <p className="font-semibold text-green-800">{t('cart.memberSave', { amount: money(memberSave) })}</p>}
          {totals.hasLoose && <p className="pt-1 text-sm text-gray-700">{t('cart.looseNote')}</p>}
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-16 z-30 mb-[env(safe-area-inset-bottom)] border-t border-gray-200 bg-white p-3">
        <div className="mx-auto max-w-lg">
          {blocked && <p role="status" className="mb-2 text-sm font-semibold text-red-800">{blocked}</p>}
          <button type="button" disabled={!!blocked || check === 'checking'} onClick={() => go('/checkout')}
            className="flex min-h-14 w-full items-center justify-between rounded-xl bg-brand px-4 text-lg font-bold text-white disabled:bg-gray-400">
            <span>{t(delivers ? 'cart.nextBoth' : 'cart.next')}</span><span className="tabular">{money(totals.total)}</span>
          </button>
        </div>
      </div>
      <div className="h-28" />

      <Sheet open={confirmClear} onClose={() => setConfirmClear(false)} title={t('cart.clearConfirm')}>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setConfirmClear(false)} className="min-h-14 rounded-xl border-2 border-gray-300 bg-white font-semibold">{t('no')}</button>
          <button type="button" onClick={() => { setCart([]); setChanges([]); setConfirmClear(false); }} className="min-h-14 rounded-xl bg-red-700 font-semibold text-white">{t('yes')}</button>
        </div>
      </Sheet>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <p className={`flex justify-between ${strong ? 'border-t border-gray-200 pt-2 text-xl font-bold' : ''}`}>
      <span>{label}</span><span className="tabular">{value}</span>
    </p>
  );
}

function Line({ line: l }: { line: CartLine }) {
  const { t, lang } = useT();
  const [open, setOpen] = useState(!!l.note);
  const name = itemName(l, lang);
  const step = stepFor(l.unit, l.is_loose);
  const opt = (v: CartLine['if_unavailable'], key: CKey) => (
    <button type="button" aria-pressed={l.if_unavailable === v} onClick={() => setCart((ls) => updateLine(ls, l.product_id, { if_unavailable: v }))}
      className={`min-h-11 rounded-full border-2 px-3 text-sm font-semibold ${l.if_unavailable === v ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white'}`}>{t(key)}</button>
  );
  return (
    <li className={`rounded-2xl bg-white p-3 ring-1 ${l.issue ? 'ring-2 ring-red-600' : 'ring-black/5'}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className={`text-lg font-semibold ${l.issue === 'out' ? 'text-gray-500 line-through' : ''}`}>{name}</p>
          <p className="tabular text-sm text-gray-700">
            {money(l.price)}{l.is_loose ? ` / ${qtyLabel(t, 1000, l.unit, true)}` : ''} · <b>{money(priceTimesQty(l.price, l.qty))}</b>
          </p>
          {l.issue && <p className="text-sm font-semibold text-red-800">{t(l.issue === 'out' ? 'cart.issue.out' : 'cart.issue.short')}</p>}
        </div>
        <Stepper qty={l.qty} label={name} t={t} unit={l.unit} isLoose={l.is_loose}
          onMinus={() => setCart((ls) => setQty(ls, l.product_id, l.qty - step < (l.is_loose ? MIN_LOOSE : 1000) ? 0 : l.qty - step))}
          onPlus={() => setCart((ls) => setQty(ls, l.product_id, Math.min(MAX_QTY, l.qty + step)))} plusDisabled={l.qty >= MAX_QTY} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-gray-700">{t('cart.ifUnavailable')}:</span>
        {opt('skip', 'cart.skip')}{opt('call', 'cart.callMe')}
      </div>
      {open ? (
        <label className="mt-2 block">
          <span className="mb-1 block text-sm font-semibold text-gray-700">{t('cart.note')}</span>
          <input value={l.note} maxLength={140} placeholder={t('cart.notePh')} onChange={(e) => setCart((ls) => updateLine(ls, l.product_id, { note: e.target.value }))}
            className="h-12 w-full rounded-xl border-2 border-gray-300 px-3 outline-none focus:border-brand" />
        </label>
      ) : (
        <div className="mt-1 flex gap-2">
          <button type="button" onClick={() => setOpen(true)} className="min-h-11 rounded-xl px-2 text-sm font-semibold text-brand-dark underline">+ {t('cart.note')}</button>
          <button type="button" onClick={() => setCart((ls) => setQty(ls, l.product_id, 0))} className="min-h-11 rounded-xl px-2 text-sm font-semibold text-red-800">{t('cart.remove')}</button>
        </div>
      )}
    </li>
  );
}
