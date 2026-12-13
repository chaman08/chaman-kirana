/**
 * Scan & pay in the shop: the customer scans each item's barcode (or searches for items without one),
 * then makes the bill. Needs the shop QR token from the poster inside the shop.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useOnline } from '../../app/useOnline';
import { priceTimesQty, type Milli } from '../../lib/money';
import type { Order } from '../../lib/orders';
import { scanFeedback } from '../../scanner/feedback';
import { ScannerView } from '../../scanner/ScannerView';
import { Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { ApiError, rpc } from '../api';
import { rpcAuth } from '../auth';
import { addItem, applyCheck, cartTotals, setQty, MAX_QTY, MIN_LOOSE, type CheckResult } from '../cart';
import { findByCode, itemName, looseChoices, searchCatalogue, type CatalogueItem } from '../catalogue';
import { DetailsForm } from '../DetailsForm';
import { errorText } from '../errors';
import { useT, type CT } from '../i18n';
import { cartHash, clearRequestId, refreshMyOrders, requestIdFor, saveOrder, useOrders } from '../orderStore';
import { cachedProfile, getProfile, NOTICE_VERSION, type Profile } from '../profile';
import { clearToken, savedToken, saveToken, setBasket, tokenFromQr, useBasket } from '../scanStore';
import { useShop } from '../store';
import { money, qtyLabel, Stepper, stepFor, unitName } from '../ui';

type PlaceResult = { result: 'ok'; order: Order } | { result: 'changed'; changes: { product_id: string; change: string; new?: number }[] };

export function scannerLabels(t: CT) {
  return {
    camera: t('scan.camera'), paused: t('scan.paused'), starting: t('scan.starting'), torch: t('scan.torch'), close: t('scan.close'),
    err: { denied: t('scan.err.denied'), 'no-camera': t('scan.err.no-camera'), insecure: t('scan.err.insecure'), other: t('scan.err.other') },
  };
}

/** Where the phone is, if it can tell within a few seconds. Never blocks: no answer is fine. */
function position(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) { resolve(null); return; }
    const timer = setTimeout(() => resolve(null), 4000);
    navigator.geolocation.getCurrentPosition(
      (p) => { clearTimeout(timer); resolve({ lat: p.coords.latitude, lng: p.coords.longitude }); },
      () => { clearTimeout(timer); resolve(null); },
      { timeout: 4000, maximumAge: 300_000, enableHighAccuracy: false },
    );
  });
}

export default function ScanPage() {
  const { t, lang } = useT();
  const toast = useToast();
  const [, go] = useLocation();
  const online = useOnline();
  const { info, items, shopId } = useShop();
  const lines = useBasket();
  const orders = useOrders();
  const openCart = orders.find((o) => o.kind === 'self_checkout' && (o.status === 'awaiting_payment' || o.status === 'payment_claimed'));
  const [token, setToken] = useState<string | null>(savedToken);
  const [oldQr, setOldQr] = useState(false);
  const [camera, setCamera] = useState(false);
  const [code, setCode] = useState('');
  const [q, setQ] = useState('');
  const [loose, setLoose] = useState<CatalogueItem | null>(null);
  const [profile, setProfile] = useState<Profile | null>(cachedProfile);
  const [askDetails, setAskDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Is the saved shop QR still good? (It changes when the owner rotates it, and the daily one each day.)
  useEffect(() => {
    if (!token || !online || !shopId) return;
    rpc<{ ok: boolean }>('check_scan_token', { p_shop: shopId, p_token: token }).then((r) => {
      if (!r.ok) { clearToken(); setToken(null); setOldQr(true); }
    }).catch(() => {});
  }, [token, online, shopId]);
  useEffect(() => {
    if (online && shopId) void getProfile(shopId).then(setProfile).catch(() => {});
  }, [online, shopId]);

  const found = useMemo(() => (q.trim() ? searchCatalogue(items, q).slice(0, 8) : []), [items, q]);
  if (!info || !shopId) return null;
  if (!info.settings.self_checkout_enabled) {
    return <div className="p-6 text-center text-lg">{t('sp.off')}</div>;
  }

  const add = (item: CatalogueItem, qty: Milli) => {
    setBasket((ls) => addItem(ls, item, qty));
    toast(t('sp.added', { name: itemName(item, lang) }));
  };
  const onCode = (raw: string) => {
    const tok = tokenFromQr(raw);
    if (tok) { saveToken(tok); setToken(tok); setOldQr(false); toast(t('sp.qrSaved')); return; }
    if (!token) { toast(t('sp.needQr'), 'error'); return; }
    const item = findByCode(items, raw);
    if (!item) { scanFeedback('error'); toast(t('sp.unknown'), 'error'); return; }
    if (item.is_loose) setLoose(item);
    else add(item, 1000);
  };

  const totals = cartTotals(lines, info.shop.round_off_enabled);
  const needDetails = !profile || profile.consent?.version !== NOTICE_VERSION;

  const pay = async () => {
    if (!token) return;
    if (needDetails) { setAskDetails(true); return; }
    setBusy(true); setErr('');
    try {
      const pos = info.settings.location_check_enabled ? await position() : null;
      const r = await rpcAuth<PlaceResult>('place_order', {
        p_shop: shopId,
        p_request: {
          client_request_id: requestIdFor('scan:' + cartHash(lines)), kind: 'self_checkout', token, device: navigator.userAgent.slice(0, 120),
          ...(pos ? { lat: pos.lat, lng: pos.lng } : {}),
          lines: lines.map((l) => ({ product_id: l.product_id, qty: l.qty, price: l.price })),
        },
      });
      if (r.result === 'changed') {
        const checks: CheckResult[] = r.changes.map((c) => c.change === 'gone'
          ? { product_id: c.product_id, state: 'hidden' } : { product_id: c.product_id, state: 'ok', ...(c.change === 'price' ? { price: c.new } : {}) });
        setBasket((ls) => applyCheck(ls, checks).lines);
        setErr(t('sp.changed'));
        return;
      }
      saveOrder(r.order);
      setBasket([]);
      clearRequestId();
      go(`/scan/order/${r.order.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'bad_token') { clearToken(); setToken(null); setOldQr(true); }
      if (e instanceof ApiError && e.code === 'open_cart') void refreshMyOrders(shopId).catch(() => {});
      setErr(errorText(t, e));
    } finally { setBusy(false); }
  };

  return (
    <div>
      <div className="bg-brand px-4 pb-4 pt-[calc(0.75rem+env(safe-area-inset-top))] text-white">
        <h1 className="text-2xl font-bold">{t('sp.title')}</h1>
        <p className="mt-1">{t('sp.howTo')}</p>
      </div>
      <div className="space-y-3 p-3 pb-40">
        {openCart && (
          <Link href={`/scan/order/${openCart.id}`} className="block rounded-2xl bg-amber-100 p-4 font-bold text-amber-950 ring-2 ring-amber-500">
            {t('sp.openCart')} ({openCart.order_no}) →
          </Link>
        )}
        {oldQr && <p role="alert" className="rounded-xl bg-red-50 p-3 font-semibold text-red-900">{t('sp.oldQr')}</p>}
        {!token && !oldQr && <p className="rounded-xl bg-amber-50 p-3 font-semibold">{t('sp.needQr')}</p>}

        {camera ? (
          <ScannerView labels={scannerLabels(t)} onScan={onCode} onClose={() => setCamera(false)} className="h-[38dvh] rounded-2xl" />
        ) : (
          <button type="button" onClick={() => setCamera(true)} className="flex min-h-16 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-xl font-bold text-white">
            {token ? t('sp.camera') : t('sp.scanQr')}
          </button>
        )}

        {token && (
          <>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { onCode(code.trim()); setCode(''); } }}>
              <label className="flex-1">
                <span className="sr-only">{t('sp.typeCode')}</span>
                <input value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9A-Za-z]/g, ''))} placeholder={t('sp.typeCode')} inputMode="numeric"
                  className="tabular h-12 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg outline-none focus:border-brand" />
              </label>
              <button type="submit" className="min-h-12 rounded-xl border-2 border-brand bg-white px-4 font-bold text-brand-dark">{t('sp.typeAdd')}</button>
            </form>
            <label className="block">
              <span className="sr-only">{t('sp.search')}</span>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('sp.search')}
                className="h-12 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg outline-none focus:border-brand" />
            </label>
            {found.length > 0 && (
              <ul className="divide-y divide-gray-100 rounded-2xl bg-white ring-1 ring-black/5">
                {found.map((i) => (
                  <li key={i.id}>
                    <button type="button" onClick={() => { if (i.is_loose) setLoose(i); else add(i, 1000); setQ(''); }}
                      className="flex min-h-14 w-full items-center justify-between gap-2 px-3 text-left" aria-label={t('add.label', { name: itemName(i, lang) })}>
                      <span className="font-semibold">{itemName(i, lang)}</span>
                      <span className="tabular">{money(i.selling_price)}{i.is_loose ? ` / ${unitName(t, i.unit)}` : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        <section className="rounded-2xl bg-white p-3 ring-1 ring-black/5">
          <div className="mb-1 flex items-center justify-between">
            <h2 className="font-bold">{t('sp.items', { n: lines.length })}</h2>
            {lines.length > 0 && <button type="button" onClick={() => setBasket([])} className="min-h-11 px-2 text-sm font-semibold text-red-800">{t('sp.clear')}</button>}
          </div>
          {lines.length === 0 ? <p className="py-3 text-center text-gray-600">{t('sp.empty')}</p> : (
            <ul className="divide-y divide-gray-100">
              {lines.map((l) => {
                const step = stepFor(l.unit, l.is_loose);
                const n = itemName(l, lang);
                return (
                  <li key={l.product_id} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{n}</span>
                      <span className="tabular block text-sm text-gray-700">{money(priceTimesQty(l.price, l.qty))}</span>
                    </span>
                    <Stepper qty={l.qty} label={n} t={t} unit={l.unit} isLoose={l.is_loose}
                      onMinus={() => setBasket((ls) => setQty(ls, l.product_id, l.qty - step < (l.is_loose ? MIN_LOOSE : 1000) ? 0 : l.qty - step))}
                      onPlus={() => setBasket((ls) => setQty(ls, l.product_id, Math.min(MAX_QTY, l.qty + step)))} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {askDetails && needDetails && <DetailsForm shopId={shopId} initial={profile} onSaved={(p) => { setProfile(p); setAskDetails(false); }} />}
        {err && <p role="alert" className="rounded-xl bg-red-50 p-3 font-semibold text-red-900">{err}</p>}
      </div>

      {lines.length > 0 && token && (
        <div className="fixed inset-x-0 bottom-16 z-30 mb-[env(safe-area-inset-bottom)] border-t border-gray-200 bg-white p-3">
          <div className="mx-auto max-w-lg">
            {!online && <p className="mb-2 text-sm font-semibold text-red-800">{t('cart.offline')}</p>}
            <button type="button" disabled={!online || busy || !!openCart} onClick={() => void pay()}
              className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:bg-gray-400">
              {busy ? t('sp.paying') : t('sp.pay', { amount: money(totals.total) })}
            </button>
          </div>
        </div>
      )}

      {loose && <LooseSheet item={loose} onClose={() => setLoose(null)} onAdd={(qty) => { add(loose, qty); setLoose(null); }} />}
    </div>
  );
}

function LooseSheet({ item, onClose, onAdd }: { item: CatalogueItem; onClose: () => void; onAdd: (qty: Milli) => void }) {
  const { t, lang } = useT();
  const [custom, setCustom] = useState('');
  const n = Number(custom);
  const qty = custom && Number.isFinite(n) ? Math.round(n * 1000) : 0;
  const ok = qty >= MIN_LOOSE && qty <= MAX_QTY;
  return (
    <Sheet open onClose={onClose} title={t('sp.amountFor', { name: itemName(item, lang) })}>
      <div className="grid grid-cols-2 gap-2">
        {looseChoices(item.unit).map((c) => (
          <button key={c} type="button" onClick={() => onAdd(c)} className="min-h-14 rounded-xl border-2 border-brand bg-white text-lg font-bold text-brand-dark">
            {qtyLabel(t, c, item.unit, true)}<span className="block text-sm text-gray-700">{money(priceTimesQty(item.selling_price, c))}</span>
          </button>
        ))}
      </div>
      <label className="mt-3 block">
        <span className="mb-1 block font-semibold">{t('product.customLabel', { unit: unitName(t, item.unit) })}</span>
        <span className="flex gap-2">
          <input value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder="0.75"
            className="tabular h-14 w-28 rounded-xl border-2 border-gray-300 px-3 text-xl font-semibold" />
          <button type="button" disabled={!ok} onClick={() => onAdd(qty)} className="min-h-14 flex-1 rounded-xl bg-brand font-bold text-white disabled:bg-gray-400">
            {ok ? t('product.addAmount', { amount: qtyLabel(t, qty, item.unit, true), price: money(priceTimesQty(item.selling_price, qty)) }) : t('add')}
          </button>
        </span>
      </label>
    </Sheet>
  );
}
