import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { istDate } from '../../lib/dates';
import { formatINR, paiseToInput, parseRupees, priceTimesQty } from '../../lib/money';
import { parseQty, qtyToInput } from '../../lib/qty';
import { createPurchase } from '../../services/purchaseService';
import { displayName, listProducts } from '../../services/productService';
import { createSupplier, listSuppliers } from '../../services/supplierService';
import { Button, Card, Field, IconButton, PageHeader, Toggle } from '../../ui/kit';
import { MoneyInput, QtyInput, Select } from '../../ui/inputs';
import { useToast } from '../../ui/toast';
import { BillStart, DraftList } from '../billscan/BillStart';
import { ProductSearch } from '../products/ProductSearch';
import { takePrefill } from './prefill';

interface Line { product: Product; qty: string; cost: string; sell: string }

export function PurchaseNewPage() {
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

  const parsed = lines.map((l) => ({ qty: parseQty(l.qty), cost: parseRupees(l.cost), sell: l.sell ? parseRupees(l.sell) : null }));
  const valid = lines.length > 0 && parsed.every((p) => p.qty !== null && p.qty > 0 && p.cost !== null);
  const total = valid ? parsed.reduce((s, p) => s + priceTimesQty(p.cost!, p.qty!), 0) : 0;
  const paidP = paid === null ? total : parseRupees(paid) ?? 0;
  const due = total - paidP;

  // coming from the pre-order purchase list: the items and amounts are filled in, the prices paid are checked by hand
  useEffect(() => {
    const buy = takePrefill();
    if (!buy.length) return;
    void listProducts().then((all) => setLines(buy.flatMap((b) => {
      const p = all.find((x) => x.id === b.product_id);
      return p ? [{ product: p, qty: qtyToInput(b.qty), cost: paiseToInput(p.purchase_price), sell: '' }] : [];
    })));
  }, []);

  const add = (p: Product) => {
    if (lines.some((l) => l.product.id === p.id)) return;
    setLines((ls) => [{ product: p, qty: '', cost: paiseToInput(p.purchase_price), sell: '' }, ...ls]);
  };
  const setLine = (i: number, k: keyof Omit<Line, 'product'>, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  const save = async () => {
    setBusy(true);
    try {
      let sup = supplierId || null;
      if (newSup?.trim()) sup = (await createSupplier({ name: newSup })).id;
      await createPurchase({
        supplier_id: sup, invoice_no: invoice, purchase_date: date, paid_amount: paidP, paid_from_cash: fromCash,
        lines: lines.map((l, i) => ({ product_id: l.product.id, qty: parsed[i]!.qty!, cost_price: parsed[i]!.cost!, new_selling_price: parsed[i]!.sell })),
      });
      toast(t('purchase.saved'));
      navigate('/purchases');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={t('stock.newPurchase')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        {lines.length === 0 && <><BillStart /><DraftList /></>}
        <Card className="flex flex-col gap-3">
          {newSup === null ? (
            <Select label={t('purchase.supplier')} value={supplierId} onChange={(e) => (e.target.value === '__new' ? setNewSup('') : setSupplierId(e.target.value))}>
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
            <Field label={t('purchase.invoice')} value={invoice} onChange={(e) => setInvoice(e.target.value)} />
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-gray-700">{t('purchase.date')}</span>
              <input type="date" value={date} max={istDate()} onChange={(e) => setDate(e.target.value)}
                className="h-14 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg" />
            </label>
          </div>
        </Card>

        <ProductSearch onPick={add} placeholder={t('purchase.addItem')} />

        {lines.map((l, i) => (
          <Card key={l.product.id} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-lg font-semibold">{displayName(l.product, lang)}</span>
              <IconButton icon="trash" label={t('common.delete')} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <QtyInput label={t('purchase.qty')} value={l.qty} onChange={(v) => setLine(i, 'qty', v)} unit={l.product.unit} decimals={l.product.is_loose} autoFocus={i === 0} />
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
            <MoneyInput label={t('purchase.paid')} value={paid ?? paiseToInput(total)} onChange={setPaid} />
            {due > 0 && <p className="text-lg font-bold text-red-700">{t('purchase.due', { amt: formatINR(due) })}</p>}
            {paidP > 0 && <Toggle label={t('purchase.fromCash')} checked={fromCash} onChange={setFromCash} />}
            <Button big disabled={!valid || busy || due < 0} onClick={() => void save()}>{t('purchase.save')}</Button>
          </Card>
        )}
      </div>
    </>
  );
}
