import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useApp } from '../../app/AppContext';
import type { CartLine, Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { billTotals } from '../../lib/billing';
import { tierOf } from '../../lib/membership';
import { formatINR, type Paise } from '../../lib/money';
import { billSavings, lineSaved, priceFor, repriceLines } from '../../lib/pricing';
import { formatQty, qtyToInput } from '../../lib/qty';
import { Scanner } from '../../scanner/Scanner';
import { scanFeedback } from '../../scanner/feedback';
import { useWedgeScanner } from '../../scanner/useWedgeScanner';
import {
  addToCart, discardHeld, getBillFull, holdCart, listHeld, loadCurrentCart, mostSold, resumeHeld, saveCurrentCart,
  savingsOf,
  type BillFull, type CheckoutResult,
} from '../../services/billService';
import { getCustomer } from '../../services/customerService';
import { getBillCamera, setBillCamera } from '../../services/device';
import { customerByMemberCode, MEMBER_CODE, memberInfo, useRules } from '../../services/membershipService';
import { displayName, findByBarcode, searchProducts } from '../../services/productService';
import { Icon } from '../../ui/Icon';
import { Button, Field, IconButton, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { CustomerPicker, MemberBadge } from '../khata/CustomerPicker';
import { QuickAddSheet } from '../products/QuickAddSheet';
import { CartLineSheet } from './CartLineSheet';
import { PaymentSheet } from './PaymentSheet';
import { ShareActions } from './ShareActions';

/** "You saved ₹Z" / "as a member you would have saved ₹Z" for a saved bill. */
export function SavingsNote({ full }: { full: BillFull }) {
  const { t } = useI18n();
  const s = savingsOf(full);
  if (!s.saved && !s.memberWouldSave) return null;
  return (
    <p className="tabular mt-1 font-semibold text-green-800">
      {s.saved ? <>{t('bill.regularTotal', { amt: formatINR(s.regularTotal) })} · {t('bill.youSaved', { amt: formatINR(s.saved) })}</>
        : t('bill.memberWouldSave', { amt: formatINR(s.memberWouldSave) })}
    </p>
  );
}

export default function BillPage() {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const toast = useToast();
  const [lines, setLines] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [camera, setCamera] = useState(getBillCamera());
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Product[]>([]);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState<{ full: BillFull; change: Paise } | null>(null);
  const [heldOpen, setHeldOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [holdLabel, setHoldLabel] = useState('');
  // Last removal (one item or the whole bill), kept for a few seconds so a wrong tap can be undone.
  const [undo, setUndo] = useState<{ lines: CartLine[]; customerId: string | null; text: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const quick = useLiveQuery(() => mostSold(12), [done]);
  const held = useLiveQuery(listHeld, []);
  const totals = useMemo(() => billTotals(lines, { gst: shop.gst_enabled, roundOff: shop.round_off_enabled }), [lines, shop]);

  // Who is this bill for, and which prices do they get? (Checked again when payment opens: a membership can end overnight.)
  const rules = useRules();
  const who = useLiveQuery(async () => (customerId
    ? { id: customerId, customer: await getCustomer(customerId), status: (await memberInfo(customerId)).status } : null), [customerId, paying]);
  const known = customerId ? (who?.id === customerId ? who : undefined) : null; // undefined = still looking
  const tier = known === undefined ? undefined : tierOf(known?.status ?? 'none');
  useEffect(() => {
    if (!tier || !loaded) return;
    const next = repriceLines(lines, tier);
    if (next !== lines) setLines(next);
  }, [tier, lines, loaded]);
  const savings = useMemo(() => billSavings(lines, tier ?? 'regular', totals.grand_total, shop.round_off_enabled), [lines, tier, totals, shop]);

  // The open bill survives closing the app.
  useEffect(() => { void loadCurrentCart().then((c) => { setLines(c.lines); setCustomerId(c.customer_id); setLoaded(true); }); }, []);
  useEffect(() => { if (loaded) void saveCurrentCart({ lines, customer_id: customerId }); }, [lines, customerId, loaded]);

  useEffect(() => {
    let alive = true;
    if (!q.trim()) { setResults([]); return; }
    void searchProducts(q, 12).then((r) => { if (alive) setResults(r); });
    return () => { alive = false; };
  }, [q]);

  const add = useCallback((p: Product) => {
    setLines((ls) => {
      const next = addToCart(ls, p, lang, undefined, { rules, tier: tier ?? 'regular' });
      if (p.is_loose) setEditKey(next[0]!.key); // ask for the weight straight away
      return next;
    });
    toast(t('bill.added', { name: displayName(p, lang) }), 'info');
  }, [lang, t, toast, rules, tier]);

  const onCode = useCallback(async (code: string) => {
    if (MEMBER_CODE.test(code.trim().toUpperCase())) { // the QR in a member's app
      const c = await customerByMemberCode(code);
      if (c) { setCustomerId(c.id); toast(c.name); } else { scanFeedback('error'); toast(t('bill.memberNotFound'), 'error'); }
      setQ('');
      return;
    }
    const p = await findByBarcode(code);
    if (p) { add(p); setQ(''); return; }
    scanFeedback('error');
    setUnknown(code);
  }, [add, t, toast]);

  useWedgeScanner((c) => { scanFeedback(); void onCode(c); }, !unknown && !paying && !editKey && !picking);

  const editing = lines.find((l) => l.key === editKey) ?? null;
  const sheetOpen = paying || !!editing || !!unknown || !!done || heldOpen || holdOpen || picking;

  const finishBill = async (r: CheckoutResult, change: Paise) => {
    setPaying(false);
    const full = await getBillFull(r.bill.id);
    setLines([]);
    setCustomerId(null);
    if (full) setDone({ full, change });
  };

  useEffect(() => {
    if (!undo) return;
    const id = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(id);
  }, [undo]);

  /** Customer did not want it, or it was billed by mistake: take it off the bill (can be undone). */
  const removeLine = (key: string) => {
    const line = lines.find((l) => l.key === key);
    if (!line) return;
    setUndo({ lines, customerId, text: t('bill.removed', { name: line.name }) });
    setLines(lines.filter((l) => l.key !== key));
    setEditKey(null);
  };

  const clearBill = () => {
    if (!lines.length || !confirm(t('bill.clearConfirm'))) return;
    setUndo({ lines, customerId, text: t('bill.cleared') });
    setLines([]); setCustomerId(null); setHoldOpen(false);
  };

  const hold = async () => {
    await holdCart(lines, customerId, holdLabel);
    setLines([]); setCustomerId(null); setHoldLabel(''); setHoldOpen(false);
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1 px-2 py-1">
        <h1 className="flex-1 px-2 text-2xl font-bold">{t('nav.bill')}</h1>
        {!!held?.length && (
          <Button variant="accent" icon="pause" onClick={() => setHeldOpen(true)}>{t('bill.held', { n: held.length })}</Button>
        )}
        <Link href="/history" className="flex h-12 items-center gap-1 rounded-xl px-3 font-semibold active:bg-gray-200">
          <Icon name="bill" />{t('bill.history')}
        </Link>
        <IconButton icon="scan" label={t('bill.camera')} aria-pressed={camera}
          className={camera ? 'bg-brand text-white' : ''} onClick={() => { setCamera(!camera); setBillCamera(!camera); }} />
      </div>

      <div className="px-3 pb-2">
        <div className={`flex items-center gap-1 rounded-xl ring-2 ${tier === 'member' ? 'bg-brand-light ring-brand' : 'bg-white ring-gray-300'}`}>
          <button type="button" onClick={() => setPicking(true)} data-testid="bill-customer"
            className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 text-left">
            <Icon name="user" className="shrink-0 text-brand" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-lg font-semibold">{known?.customer?.name ?? t('bill.walkIn')}</span>
              <span className="block text-sm text-gray-700">{tier === 'member' ? t('bill.memberPrices') : t('bill.regularPrices')}</span>
            </span>
            {known && <MemberBadge status={known.status} />}
            <span className="sr-only">{t('bill.changeCustomer')}</span>
          </button>
          {customerId && <IconButton icon="x" label={t('bill.removeCustomer')} onClick={() => setCustomerId(null)} />}
        </div>
      </div>

      {camera && <Scanner className="h-[26dvh]" onScan={(c) => void onCode(c)} paused={sheetOpen} />}

      <div className="sticky top-12 z-20 bg-surface px-3 py-2">
        <label className="flex h-14 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3 focus-within:border-brand">
          <Icon name="search" className="text-gray-500" />
          <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('bill.searchHint')} type="search"
            aria-label={t('bill.searchHint')} className="h-full flex-1 bg-transparent text-lg outline-none"
            onKeyDown={(e) => { if (e.key === 'Enter' && /^[A-Z0-9]{6,}$/i.test(q.trim())) { e.preventDefault(); void onCode(q.trim()); } }} />
          {q && <IconButton icon="x" label={t('common.close')} onClick={() => setQ('')} />}
        </label>
        {results.length > 0 && (
          <ul aria-label={t('common.search')} className="absolute inset-x-3 z-30 mt-1 max-h-[50dvh] overflow-y-auto rounded-xl bg-white shadow-xl ring-1 ring-black/10">
            {results.map((p) => (
              <li key={p.id}>
                <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left active:bg-gray-100"
                  onClick={() => { add(p); setQ(''); searchRef.current?.blur(); }}>
                  <span className="min-w-0">
                    <span className="block truncate text-lg font-semibold">{displayName(p, lang)}</span>
                    <span className="block text-sm text-gray-600">{formatQty(p.stock_qty, p.unit)}</span>
                  </span>
                  <span className="tabular text-lg font-bold">{formatINR(priceFor(p, rules, tier ?? 'regular'), { hideZeroPaise: true })}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Most-sold quick taps: a grid when the bill is empty, a scrolling strip otherwise */}
      {quick && quick.length > 0 && (
        <section aria-label={t('bill.quick')} className="px-3">
          {lines.length === 0 && <h2 className="mb-1 text-sm font-bold uppercase tracking-wide text-gray-600">{t('bill.quick')}</h2>}
          <div className={lines.length === 0 ? 'grid grid-cols-3 gap-2' : 'flex gap-2 overflow-x-auto pb-1'}>
            {quick.map((p) => (
              <button key={p.id} type="button" onClick={() => add(p)}
                className={`flex shrink-0 flex-col justify-between rounded-xl bg-white p-2 text-left shadow-sm ring-1 ring-black/10 active:bg-brand-light
                  ${lines.length === 0 ? 'h-20' : 'h-16 w-32'}`}>
                <span className="line-clamp-2 text-sm font-semibold leading-tight">{displayName(p, lang)}</span>
                <span className="tabular text-sm font-bold text-brand">{formatINR(priceFor(p, rules, tier ?? 'regular'), { hideZeroPaise: true })}/{p.unit}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {lines.length === 0 && <p className="p-6 text-center text-lg text-gray-600">{t('bill.empty')}</p>}

      <ul className="mt-2 divide-y divide-gray-200 bg-white pb-44" aria-label={t('nav.bill')}>
        {lines.map((l, i) => {
          const lt = totals.lines[i]!;
          const saved = tier === 'member' ? lineSaved(l) : 0;
          return (
            <li key={l.key} className="flex items-center">
              <button type="button" onClick={() => setEditKey(l.key)} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2 text-left active:bg-gray-100">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-lg font-semibold">{l.name}</div>
                  <div className="tabular text-base text-gray-700">
                    {qtyToInput(l.qty)} {l.unit} × {formatINR(l.unit_price, { hideZeroPaise: true })}
                    {lt.discount > 0 && <span className="text-green-800"> −{formatINR(lt.discount)}</span>}
                  </div>
                  {saved > 0 && (
                    <div className="tabular text-sm text-green-800">
                      <s className="text-gray-600">{t('bill.regularWas', { amt: formatINR(l.regular_price!, { hideZeroPaise: true }) })}</s>
                      {' · '}{t('bill.youSaved', { amt: formatINR(saved) })}
                    </div>
                  )}
                </div>
                <div className="tabular text-xl font-bold">{formatINR(lt.total)}</div>
              </button>
              <IconButton icon="trash" label={t('bill.removeLine', { name: l.name })} className="mr-2 text-red-700"
                onClick={() => removeLine(l.key)} />
            </li>
          );
        })}
      </ul>

      {undo && (
        <div role="status" className={`no-print fixed inset-x-3 z-30 mx-auto flex max-w-md items-center gap-3 rounded-xl bg-gray-900 py-2 pl-4 pr-2 text-white shadow-lg
          ${lines.length > 0 ? 'bottom-[calc(13.5rem+env(safe-area-inset-bottom))]' : 'bottom-[calc(5rem+env(safe-area-inset-bottom))]'}`}>
          <span className="min-w-0 flex-1 truncate text-base font-semibold">{undo.text}</span>
          <button type="button" className="h-11 rounded-lg px-4 text-base font-bold text-amber-300 active:bg-white/10"
            onClick={() => { setLines(undo.lines); setCustomerId(undo.customerId); setUndo(null); }}>{t('bill.undo')}</button>
        </div>
      )}

      {lines.length > 0 && (
        <div className="no-print fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-gray-200 bg-white px-3 py-2 shadow-[0_-4px_12px_rgba(0,0,0,0.08)]">
          {(savings.saved > 0 || savings.memberWouldSave > 0) && (
            <p className="tabular mx-auto mb-1 max-w-3xl text-sm font-semibold text-green-800" data-testid="bill-savings">
              {savings.saved > 0
                ? <>{t('bill.regularTotal', { amt: formatINR(savings.regularTotal) })} · {t('bill.youPay', { amt: formatINR(totals.grand_total) })} · {t('bill.youSaved', { amt: formatINR(savings.saved) })}</>
                : t('bill.memberWouldSave', { amt: formatINR(savings.memberWouldSave) })}
            </p>
          )}
          <div className="mx-auto max-w-3xl">
            <div className="mb-1 flex items-center justify-between gap-2">
              <div className="text-sm text-gray-600">{t('bill.items', { n: lines.length })}{totals.round_off ? ` · ${t('bill.roundOff')} ${formatINR(totals.round_off)}` : ''}</div>
              <div className="tabular text-3xl font-extrabold" data-testid="bill-total">{formatINR(totals.grand_total)}</div>
            </div>
            <div className="flex items-center gap-2">
            <IconButton icon="trash" label={t('bill.clear')} className="text-red-700" onClick={clearBill} />
            <Button variant="secondary" icon="pause" onClick={() => setHoldOpen(true)}>{t('bill.hold')}</Button>
            <Button big className="min-w-28 flex-1" disabled={!tier} onClick={() => setPaying(true)}>{t('bill.pay')}</Button>
            </div>
          </div>
        </div>
      )}

      <CartLineSheet line={editing} gst={shop.gst_enabled} onClose={() => setEditKey(null)}
        onSave={(nl) => { setLines((ls) => ls.map((l) => (l.key === nl.key ? nl : l))); setEditKey(null); }}
        onRemove={removeLine} />

      <QuickAddSheet barcode={unknown} onClose={() => setUnknown(null)} onSaved={(p) => { setUnknown(null); add(p); }} />

      <PaymentSheet open={paying} lines={lines} total={totals.grand_total} customerId={customerId} onCustomer={setCustomerId}
        onClose={() => setPaying(false)} onDone={(r, c) => void finishBill(r, c)} />

      <Sheet open={!!done} onClose={() => setDone(null)} title={t('done.title')}>
        {done && (
          <div className="flex flex-col gap-4">
            <div className="rounded-2xl bg-brand-light p-4 text-center">
              <div className="text-lg">{t('done.billNo', { no: done.full.bill.bill_no })}</div>
              <div className="tabular text-4xl font-extrabold">{formatINR(done.full.bill.grand_total)}</div>
              <SavingsNote full={done.full} />
              {done.change > 0 && <div className="mt-1 text-xl font-bold">{t('pay.change')}: {formatINR(done.change)}</div>}
            </div>
            <ShareActions full={done.full} />
            <Button big onClick={() => setDone(null)}>{t('done.new')}</Button>
          </div>
        )}
      </Sheet>

      <CustomerPicker open={picking} onClose={() => setPicking(false)} onPick={(c) => { setCustomerId(c.id); setPicking(false); }} />

      <Sheet open={holdOpen} onClose={() => setHoldOpen(false)} title={t('bill.hold')}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void hold(); }}>
          <Field label={t('bill.holdName')} value={holdLabel} onChange={(e) => setHoldLabel(e.target.value)} autoFocus />
          <Button big type="submit" icon="pause">{t('bill.hold')}</Button>
          <Button variant="ghost" className="text-red-700" onClick={clearBill}>
            {t('bill.clear')}
          </Button>
        </form>
      </Sheet>

      <Sheet open={heldOpen} onClose={() => setHeldOpen(false)} title={t('bill.held', { n: held?.length ?? 0 })}>
        <ul className="divide-y divide-gray-200">
          {held?.map((h) => {
            const tot = billTotals(h.lines, { gst: shop.gst_enabled, roundOff: shop.round_off_enabled }).grand_total;
            return (
              <li key={h.id} className="flex items-center gap-2 py-3">
                <div className="flex-1">
                  <div className="text-lg font-semibold">{h.label}</div>
                  <div className="text-sm text-gray-600">{t('bill.items', { n: h.lines.length })} · {formatINR(tot)}</div>
                </div>
                <IconButton icon="trash" label={t('bill.discard')} onClick={() => { if (confirm(t('bill.discardConfirm'))) void discardHeld(h.id); }} />
                <Button onClick={async () => {
                  const c = await resumeHeld(h.id);
                  if (!c) return;
                  // keep the current bill safe: if it has items, hold it first
                  if (lines.length) await holdCart(lines, customerId);
                  setLines(c.lines); setCustomerId(c.customer_id); setHeldOpen(false);
                }}>{t('bill.resume')}</Button>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </div>
  );
}
