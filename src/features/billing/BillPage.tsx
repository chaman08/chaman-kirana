import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useApp } from '../../app/AppContext';
import type { CartLine, Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { billTotals } from '../../lib/billing';
import { formatINR, type Paise } from '../../lib/money';
import { formatQty, qtyToInput } from '../../lib/qty';
import { Scanner } from '../../scanner/Scanner';
import { scanFeedback } from '../../scanner/feedback';
import { useWedgeScanner } from '../../scanner/useWedgeScanner';
import {
  addToCart, discardHeld, getBillFull, holdCart, listHeld, loadCurrentCart, mostSold, resumeHeld, saveCurrentCart,
  type BillFull, type CheckoutResult,
} from '../../services/billService';
import { getBillCamera, setBillCamera } from '../../services/device';
import { displayName, findByBarcode, searchProducts } from '../../services/productService';
import { Icon } from '../../ui/Icon';
import { Button, Field, IconButton, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { QuickAddSheet } from '../products/QuickAddSheet';
import { CartLineSheet } from './CartLineSheet';
import { PaymentSheet } from './PaymentSheet';
import { ShareActions } from './ShareActions';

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
  const searchRef = useRef<HTMLInputElement>(null);

  const quick = useLiveQuery(() => mostSold(12), [done]);
  const held = useLiveQuery(listHeld, []);
  const totals = useMemo(() => billTotals(lines, { gst: shop.gst_enabled, roundOff: shop.round_off_enabled }), [lines, shop]);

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
      const next = addToCart(ls, p, lang);
      if (p.is_loose) setEditKey(next[0]!.key); // ask for the weight straight away
      return next;
    });
    toast(t('bill.added', { name: displayName(p, lang) }), 'info');
  }, [lang, t, toast]);

  const onCode = useCallback(async (code: string) => {
    const p = await findByBarcode(code);
    if (p) { add(p); setQ(''); return; }
    scanFeedback('error');
    setUnknown(code);
  }, [add]);

  useWedgeScanner((c) => { scanFeedback(); void onCode(c); }, !unknown && !paying && !editKey);

  const editing = lines.find((l) => l.key === editKey) ?? null;
  const sheetOpen = paying || !!editing || !!unknown || !!done || heldOpen || holdOpen;

  const finishBill = async (r: CheckoutResult, change: Paise) => {
    setPaying(false);
    const full = await getBillFull(r.bill.id);
    setLines([]);
    setCustomerId(null);
    if (full) setDone({ full, change });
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
                  <span className="tabular text-lg font-bold">{formatINR(p.selling_price, { hideZeroPaise: true })}</span>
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
                <span className="tabular text-sm font-bold text-brand">{formatINR(p.selling_price, { hideZeroPaise: true })}/{p.unit}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {lines.length === 0 && <p className="p-6 text-center text-lg text-gray-600">{t('bill.empty')}</p>}

      <ul className="mt-2 divide-y divide-gray-200 bg-white pb-28" aria-label={t('nav.bill')}>
        {lines.map((l, i) => {
          const lt = totals.lines[i]!;
          return (
            <li key={l.key}>
              <button type="button" onClick={() => setEditKey(l.key)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-gray-100">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-lg font-semibold">{l.name}</div>
                  <div className="tabular text-base text-gray-700">
                    {qtyToInput(l.qty)} {l.unit} × {formatINR(l.unit_price, { hideZeroPaise: true })}
                    {lt.discount > 0 && <span className="text-green-800"> −{formatINR(lt.discount)}</span>}
                  </div>
                </div>
                <div className="tabular text-xl font-bold">{formatINR(lt.total)}</div>
              </button>
            </li>
          );
        })}
      </ul>

      {lines.length > 0 && (
        <div className="no-print fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-gray-200 bg-white px-3 py-2 shadow-[0_-4px_12px_rgba(0,0,0,0.08)]">
          <div className="mx-auto flex max-w-3xl items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-sm text-gray-600">{t('bill.items', { n: lines.length })}{totals.round_off ? ` · ${t('bill.roundOff')} ${formatINR(totals.round_off)}` : ''}</div>
              <div className="tabular text-3xl font-extrabold" data-testid="bill-total">{formatINR(totals.grand_total)}</div>
            </div>
            <Button variant="secondary" icon="pause" onClick={() => setHoldOpen(true)}>{t('bill.hold')}</Button>
            <Button big className="min-w-28" onClick={() => setPaying(true)}>{t('bill.pay')}</Button>
          </div>
        </div>
      )}

      <CartLineSheet line={editing} gst={shop.gst_enabled} onClose={() => setEditKey(null)}
        onSave={(nl) => { setLines((ls) => ls.map((l) => (l.key === nl.key ? nl : l))); setEditKey(null); }}
        onRemove={(key) => { setLines((ls) => ls.filter((l) => l.key !== key)); setEditKey(null); }} />

      <QuickAddSheet barcode={unknown} onClose={() => setUnknown(null)} onSaved={(p) => { setUnknown(null); add(p); }} />

      <PaymentSheet open={paying} lines={lines} total={totals.grand_total} customerId={customerId} onCustomer={setCustomerId}
        onClose={() => setPaying(false)} onDone={(r, c) => void finishBill(r, c)} />

      <Sheet open={!!done} onClose={() => setDone(null)} title={t('done.title')}>
        {done && (
          <div className="flex flex-col gap-4">
            <div className="rounded-2xl bg-brand-light p-4 text-center">
              <div className="text-lg">{t('done.billNo', { no: done.full.bill.bill_no })}</div>
              <div className="tabular text-4xl font-extrabold">{formatINR(done.full.bill.grand_total)}</div>
              {done.change > 0 && <div className="mt-1 text-xl font-bold">{t('pay.change')}: {formatINR(done.change)}</div>}
            </div>
            <ShareActions full={done.full} />
            <Button big onClick={() => setDone(null)}>{t('done.new')}</Button>
          </div>
        )}
      </Sheet>

      <Sheet open={holdOpen} onClose={() => setHoldOpen(false)} title={t('bill.hold')}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void hold(); }}>
          <Field label={t('bill.holdName')} value={holdLabel} onChange={(e) => setHoldLabel(e.target.value)} autoFocus />
          <Button big type="submit" icon="pause">{t('bill.hold')}</Button>
          <Button variant="ghost" className="text-red-700" onClick={() => { if (confirm(t('bill.clearConfirm'))) { setLines([]); setCustomerId(null); setHoldOpen(false); } }}>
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
