import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatDate, istDate } from '../../lib/dates';
import { formatINR, paiseToInput, parseRupees, priceTimesQty } from '../../lib/money';
import { formatQty, parseQty, qtyToInput } from '../../lib/qty';
import { copiesOf, pagesOf } from '../../services/billPageService';
import { getDraft } from '../../services/draftService';
import { finishTyped, itemsAgain, saveTyped, typedOf, usualFrom, type Typed } from '../../services/manualPurchaseService';
import { findDuplicate } from '../../services/purchaseService';
import { displayName, listProducts } from '../../services/productService';
import { createSupplier, listSuppliers } from '../../services/supplierService';
import { Button, Card, Field, IconButton, PageHeader, Toggle } from '../../ui/kit';
import { MoneyInput, QtyInput, Select } from '../../ui/inputs';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/toast';
import { BillStart, DraftList } from '../billscan/BillStart';
import { startBill } from '../billscan/start';
import { ProductSearch } from '../products/ProductSearch';
import { QuickAddSheet } from '../products/QuickAddSheet';
import { PinnedBill } from './PinnedBill';
import { takePrefill, type BuyItem } from './prefill';
import './purchaseStrings';

interface Line { product: Product; qty: string; cost: string; sell: string }

/** A purchase typed by hand, with or without photos of the bill. `id`: an unfinished one to go on with. */
export function PurchaseNewPage({ id }: { id?: string }) {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const suppliers = useLiveQuery(listSuppliers, []);
  const [supplierId, setSupplierId] = useState('');
  const [newSup, setNewSup] = useState<string | null>(null);
  const [invoice, setInvoice] = useState('');
  const [date, setDate] = useState(istDate());
  const [lines, setLines] = useState<Line[]>([]);
  const [paid, setPaid] = useState<string | null>(null);
  const [fromCash, setFromCash] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [gone, setGone] = useState(false);

  // ---- saved as you type. The address names the unfinished bill, so a phone that reloads the app comes back to it.
  const [draftId, setDraftId] = useState<string | null>(() => id ?? new URLSearchParams(window.location.search).get('bill'));
  const hard = new URLSearchParams(window.location.search).has('hard');
  const draftRef = useRef(draftId);
  /** Nothing is written before the owner changes something: only looking must not leave an unfinished bill behind. */
  const [changed, setChanged] = useState(0);
  const touch = () => setChanged((n) => n + 1);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const typed: Typed = { invoice, date, paid, fromCash, lines: lines.map(({ product, ...l }) => ({ product_id: product.id, ...l })) };
  const store = (): Promise<unknown> => {
    const sup = supplierId || null;
    saving.current = saving.current.then(async () => {
      const first = !draftRef.current;
      const saved = await saveTyped(draftRef.current, typed, sup);
      if (!saved) { setGone(true); return; }
      draftRef.current = saved;
      if (first) { setDraftId(saved); navigate(`/purchase/new?bill=${saved}`, { replace: true }); }
    }).catch((e: Error) => toast(e.message, 'error'));
    return saving.current;
  };
  useEffect(() => { if (changed && (draftRef.current || lines.length)) void store(); }, [changed]);
  const pages = useLiveQuery(async () => (draftId ? pagesOf(draftId) : []), [draftId]) ?? [];
  const usual = useLiveQuery(async () => (supplierId ? usualFrom(supplierId) : null), [supplierId]);
  const lastItems = useLiveQuery(async () => (usual?.last ? itemsAgain(usual.last.id) : []), [usual?.last?.id]) ?? [];

  const parsed = lines.map((l) => ({ qty: parseQty(l.qty), cost: parseRupees(l.cost), sell: l.sell ? parseRupees(l.sell) : null }));
  const valid = lines.length > 0 && parsed.every((p) => p.qty !== null && p.qty > 0 && p.cost !== null);
  const total = valid ? parsed.reduce((s, p) => s + priceTimesQty(p.cost!, p.qty!), 0) : 0;
  const paidP = paid === null ? total : parseRupees(paid) ?? 0;
  const due = total - paidP;

  const fill = async (buy: BuyItem[]) => {
    const all = new Map((await listProducts()).map((p) => [p.id, p]));
    setLines(buy.flatMap((b) => {
      const p = all.get(b.product_id);
      return p ? [{ product: p, qty: qtyToInput(b.qty), cost: paiseToInput(b.cost ?? p.purchase_price), sell: '' }] : [];
    }));
  };
  useEffect(() => {
    if (draftId) {
      void (async () => {
        const d = await getDraft(draftId);
        if (!d) { setGone(true); return; }
        setSupplierId(d.supplier_id ?? '');
        const was = typedOf(d);
        // "Type it yourself" after the app has read the bill: what it found at the top is worth keeping
        if (!was) { setInvoice((d.state.review as { invoiceNo?: string | null } | undefined)?.invoiceNo ?? ''); return; }
        const all = new Map((await listProducts()).map((p) => [p.id, p]));
        setInvoice(was.invoice); setDate(was.date); setPaid(was.paid); setFromCash(was.fromCash);
        setLines(was.lines.flatMap(({ product_id, ...l }) => { const p = all.get(product_id); return p ? [{ product: p, ...l }] : []; }));
      })();
      return;
    }
    // coming from the pre-order purchase list or an earlier purchase: the prices paid are checked by hand
    const buy = takePrefill();
    if (!buy) return;
    setSupplierId(buy.supplierId ?? '');
    void fill(buy.items);
  }, []);

  const qtyId = (productId: string) => `qty-${productId}`;
  // together with the line appearing, not later: a delay could pull the cursor out of a box that is already being typed in
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (focusNext.current) document.getElementById(qtyId(focusNext.current))?.focus();
    focusNext.current = null;
  }, [lines]);
  const add = (p: Product, cost = p.purchase_price) => {
    // scanned again: the line comes to the top with the cursor in its quantity
    setLines((ls) => [ls.find((l) => l.product.id === p.id) ?? { product: p, qty: '', cost: paiseToInput(cost), sell: '' }, ...ls.filter((l) => l.product.id !== p.id)]);
    touch();
    focusNext.current = p.id;
  };
  const setLine = (i: number, k: keyof Omit<Line, 'product'>, v: string) => { setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l))); touch(); };
  const photos = async (camera: boolean) => {
    await store(); // so that the photo belongs to this purchase, and nothing typed is lost
    if (!draftRef.current) return;
    if (camera) startBill({ camera: true });
    navigate(`/purchase/scan/${draftRef.current}`);
  };

  const save = async () => {
    setBusy(true);
    try {
      let sup = supplierId || null;
      const twin = newSup?.trim() ? null : await findDuplicate(sup, invoice, null, total);
      if (twin && !confirm(t('pn.double', { date: formatDate(twin.purchase_date), amt: formatINR(twin.total) }))) return;
      const pictures = await copiesOf(pages, (n) => toast(t('bs.r.noPicture', { n }), 'error'));
      await saving.current; // the last thing typed
      if (newSup?.trim()) {
        sup = (await createSupplier({ name: newSup })).id;
        setSupplierId(sup); setNewSup(null); // if saving fails now, a second try must not make the supplier twice
      }
      await finishTyped(draftRef.current, {
        supplier_id: sup, invoice_no: invoice, purchase_date: date, paid_amount: paidP, paid_from_cash: fromCash,
        lines: lines.map((l, i) => ({ product_id: l.product.id, qty: parsed[i]!.qty!, cost_price: parsed[i]!.cost!, new_selling_price: parsed[i]!.sell })),
      }, pictures);
      toast(t('purchase.saved'));
      navigate('/purchases');
    } catch (e) {
      const why = (e as Error).message;
      toast(why === 'gone' ? t('bs.gone') : why, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (gone) {
    return <><PageHeader title={t('stock.newPurchase')} onBack={() => navigate('/purchases')} /><p role="alert" className="p-6 text-center text-lg">{t('bs.gone')}</p></>;
  }
  const supplierName = suppliers?.find((s) => s.id === supplierId)?.name ?? '';
  const offers = usual?.items.filter((u) => !lines.some((l) => l.product.id === u.product.id)) ?? [];
  return (
    <>
      <PageHeader title={t('stock.newPurchase')} onBack={() => navigate('/')} />
      {pages.length > 0 && <PinnedBill pages={pages} />}
      {/* with the bill pinned, the last boxes must be able to scroll up past the keyboard */}
      <div className={`flex flex-col gap-3 px-3 pt-1 ${pages.length ? 'pb-[45dvh] [&_input]:scroll-mt-[48dvh]' : 'pb-6'}`}>
        {hard && <p role="status" className="rounded-xl bg-amber-50 p-3 text-lg font-semibold text-amber-950 ring-1 ring-amber-700/40">{t('pn.hard')}</p>}
        {lines.length === 0 && !draftId && <><BillStart /><DraftList /></>}
        <Card className="flex flex-col gap-3">
          {newSup === null ? (
            <Select label={t('purchase.supplier')} value={supplierId} onChange={(e) => { if (e.target.value === '__new') setNewSup(''); else { setSupplierId(e.target.value); touch(); } }}>
              <option value="">—</option>
              {suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value="__new">{t('purchase.newSupplier')}</option>
            </Select>
          ) : (
            <div className="flex items-end gap-2">
              <Field className="flex-1" label={t('supplier.name')} value={newSup} onChange={(e) => setNewSup(e.target.value)} autoFocus />
              <IconButton icon="x" label={t('common.cancel')} onClick={() => setNewSup(null)} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('purchase.invoice')} value={invoice} onChange={(e) => { setInvoice(e.target.value); touch(); }} />
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-gray-700">{t('purchase.date')}</span>
              <input type="date" value={date} max={istDate()} onChange={(e) => { setDate(e.target.value); touch(); }}
                className="h-14 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg" />
            </label>
          </div>
        </Card>

        {lines.length === 0 && usual?.last && lastItems.length > 0 && (
          <Button icon="repeat" variant="secondary" onClick={() => void fill(lastItems).then(touch)}>
            {t('pn.repeat', { date: formatDate(usual.last.purchase_date), n: lastItems.length })}
          </Button>
        )}

        <div>
          <ProductSearch onPick={(p) => add(p)} onUnknown={setUnknown} placeholder={t('purchase.addItem')} />
          <p className="mt-1 px-1 text-sm text-gray-700">{t('pn.scanTip')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" icon="plus" onClick={() => setUnknown('')}>{t('pn.newItem')}</Button>
          {pages.length > 0
            ? <Button variant="secondary" icon="scan" onClick={() => void photos(false)}>{t('pn.photos')}</Button>
            : (lines.length > 0 || draftId) && <Button variant="secondary" icon="scan" onClick={() => void photos(true)}>{t('pn.addPhoto')}</Button>}
        </div>

        {offers.length > 0 && (
          <section aria-label={t('pn.usual', { name: supplierName })} className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5">
            <h2 className="mb-2 text-lg font-bold">{t('pn.usual', { name: supplierName })}</h2>
            <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
              {offers.map((u) => (
                <li key={u.product.id}>
                  <button type="button" onClick={() => add(u.product, u.cost)} className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-surface px-3 py-2 text-left active:bg-gray-200">
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-semibold break-words">{displayName(u.product, lang)}</span>
                      <span className="tabular block text-sm text-gray-700">{t('pn.usualLast', { qty: formatQty(u.qty, u.product.unit), cost: formatINR(u.cost) })}</span>
                    </span>
                    <Icon name="plus" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {lines.map((l, i) => (
          <Card key={l.product.id} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-lg font-semibold">{displayName(l.product, lang)}</span>
              <IconButton icon="trash" label={t('common.delete')} onClick={() => { setLines((ls) => ls.filter((_, j) => j !== i)); touch(); }} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <QtyInput label={t('purchase.qty')} value={l.qty} onChange={(v) => setLine(i, 'qty', v)} unit={l.product.unit} decimals={l.product.is_loose}
                id={qtyId(l.product.id)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
              <MoneyInput label={t('purchase.cost', { unit: l.product.unit })} value={l.cost} onChange={(v) => setLine(i, 'cost', v)} />
              <MoneyInput label={t('purchase.newSell')} value={l.sell} onChange={(v) => setLine(i, 'sell', v)} placeholder={paiseToInput(l.product.selling_price)} />
            </div>
          </Card>
        ))}

        {lines.length > 0 && (
          <Card className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <span className="text-lg">{t('purchase.total')}</span>
              <span className="tabular text-3xl font-bold" data-testid="purchase-total">{formatINR(total)}</span>
            </div>
            <MoneyInput label={t('purchase.paid')} value={paid ?? paiseToInput(total)} onChange={(v) => { setPaid(v); touch(); }} />
            {due > 0 && <p className="text-lg font-bold text-red-700">{t('purchase.due', { amt: formatINR(due) })}</p>}
            {paidP > 0 && <Toggle label={t('purchase.fromCash')} checked={fromCash} onChange={(v) => { setFromCash(v); touch(); }} />}
            <Button big disabled={!valid || busy || due < 0} onClick={() => void save()}>{t('purchase.save')}</Button>
            <p className="text-sm text-gray-700">{t('pn.noStockYet')}</p>
          </Card>
        )}
      </div>
      <QuickAddSheet barcode={unknown} forPurchase onClose={() => setUnknown(null)} onSaved={(p) => { setUnknown(null); add(p); }} />
    </>
  );
}
