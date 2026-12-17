import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useApp } from '../../app/AppContext';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { parseDate } from '../../lib/dates';
import { formatINR, paiseToInput, parseRupees } from '../../lib/money';
import { autoMemberPrice, priceWarnings, type PricedItem } from '../../lib/pricing';
import { parseQty, qtyToInput, unitAllowsDecimals, UNITS, type Unit } from '../../lib/qty';
import { createCategory, createProduct, listCategories, listProducts, updateProduct } from '../../services/productService';
import { useRules } from '../../services/membershipService';
import { listSuppliers } from '../../services/supplierService';
import { Scanner } from '../../scanner/Scanner';
import { Button, Card, Field, IconButton, Sheet, Toggle } from '../../ui/kit';
import { Chips, MoneyInput, QtyInput, Select } from '../../ui/inputs';
import { useToast } from '../../ui/toast';
import './setupStrings';

const GST_RATES = [0, 500, 1200, 1800, 2800];

/** Add or edit an item. For a new item, `initialBarcode` comes from the scanner. */
export function ProductForm({ product, initialBarcode, onSaved }: { product?: Product; initialBarcode?: string; onSaved: (p: Product) => void }) {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const toast = useToast();
  const categories = useLiveQuery(listCategories, []);
  const rules = useRules();
  const suppliers = useLiveQuery(listSuppliers, []);
  const packs = useLiveQuery(async () => (await listProducts()).filter((p) => !p.is_loose && p.id !== product?.id), [product?.id]);

  const [f, setF] = useState({
    name_en: product?.name_en ?? '',
    name_hi: product?.name_hi ?? '',
    brand: product?.brand ?? '',
    category_id: product?.category_id ?? '',
    unit: (product?.unit ?? 'pcs') as Unit,
    is_loose: product?.is_loose ?? false,
    mrp: product ? paiseToInput(product.mrp) : '',
    purchase_price: product ? paiseToInput(product.purchase_price) : '',
    selling_price: product ? paiseToInput(product.selling_price) : '',
    member_price: product?.member_price != null ? paiseToInput(product.member_price) : '',
    is_perishable: product?.is_perishable ?? false,
    pre_order_only: product?.pre_order_only ?? false,
    margin: product?.perishable_margin_bp != null ? paiseToInput(product.perishable_margin_bp) : '',
    gst_rate: product?.gst_rate ?? 0,
    stock: '',
    low: product ? qtyToInput(product.low_stock_level) : '',
    expiry: product?.expiry_date ?? '',
    supplier: product?.default_supplier_id ?? '',
    parent: product?.parent_product_id ?? '',
    parentQty: product?.parent_conversion_qty ? qtyToInput(product.parent_conversion_qty) : '',
    is_public: product?.is_public ?? true,
    holdBack: product?.hold_back_qty != null ? qtyToInput(product.hold_back_qty) : '',
    offer: product?.offer_label ?? '',
    shelf: product?.shelf_no != null ? String(product.shelf_no) : '',
  });
  const [barcodes, setBarcodes] = useState<string[]>(initialBarcode ? [initialBarcode] : []);
  const [ownCode, setOwnCode] = useState(false);
  const [newBarcode, setNewBarcode] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [newCat, setNewCat] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const decimals = f.is_loose || unitAllowsDecimals(f.unit);

  const sell = parseRupees(f.selling_price);
  const cost = f.purchase_price ? parseRupees(f.purchase_price) : 0;
  const mrp = f.mrp ? parseRupees(f.mrp) : sell;
  const member = f.member_price.trim() ? parseRupees(f.member_price) : null;
  const margin = f.margin.trim() ? parseRupees(f.margin) : null; // "5" → 500 = 5% in basis points
  const priced: PricedItem = {
    purchase_price: cost ?? 0, selling_price: sell ?? 0, unit: f.unit, member_price: member, is_perishable: f.is_perishable, perishable_margin_bp: margin,
  };
  const auto = autoMemberPrice(priced, rules);
  const stock = f.stock ? parseQty(f.stock) : 0;
  const low = f.low ? parseQty(f.low) : 0;
  const parentQty = f.parentQty ? parseQty(f.parentQty) : null;
  const holdBack = f.holdBack.trim() ? parseQty(f.holdBack) : null;
  const shelf = f.shelf.trim() ? Number.parseInt(f.shelf, 10) : null;
  const errors = {
    name: !f.name_en.trim() && !f.name_hi.trim() ? t('items.nameRequired') : null,
    sell: sell === null ? t('items.priceInvalid') : null,
    cost: cost === null ? t('items.priceInvalid') : null,
    mrp: mrp === null ? t('items.priceInvalid') : null,
    member: f.member_price.trim() && member === null ? t('items.priceInvalid') : null,
    margin: f.is_perishable && f.margin.trim() && (margin === null || margin > 10000) ? t('items.marginInvalid') : null,
    stock: stock === null ? t('items.priceInvalid') : null,
    holdBack: f.holdBack.trim() && holdBack === null ? t('items.priceInvalid') : null,
    shelf: shelf !== null && (!Number.isSafeInteger(shelf) || shelf < 0 || shelf > 9999) ? t('items.priceInvalid') : null,
  };
  const valid = Object.values(errors).every((e) => !e) && low !== null;

  const save = async () => {
    setTried(true);
    if (!valid || sell === null) return;
    setBusy(true);
    try {
      const common = {
        name_en: f.name_en.trim(), name_hi: f.name_hi.trim(), category_id: f.category_id || null, unit: f.unit, is_loose: f.is_loose,
        mrp: mrp ?? sell, purchase_price: cost ?? 0, selling_price: sell, gst_rate: f.gst_rate,
        low_stock_level: low ?? 0, expiry_date: f.expiry ? parseDate(f.expiry) : null, default_supplier_id: f.supplier || null,
        parent_product_id: f.parent || null, parent_conversion_qty: f.parent ? parentQty : null,
        is_public: f.is_public, hold_back_qty: holdBack, offer_label: f.offer.trim().slice(0, 40), shelf_no: shelf,
        member_price: member, is_perishable: f.is_perishable, perishable_margin_bp: f.is_perishable ? margin : null, pre_order_only: f.pre_order_only,
      };
      const saved = product
        ? await updateProduct(product.id, { ...common, brand: f.brand.trim(), ...(product.needs_details && { needs_details: false }) })
        : await createProduct({ ...common, opening_stock: stock ?? 0, barcodes, with_internal_code: ownCode && barcodes.length === 0 });
      toast(t('items.saved'));
      onSaved(saved);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const addCategory = async () => {
    if (!newCat?.trim()) return;
    const c = await createCategory(newCat);
    set('category_id', c.id);
    setNewCat(null);
  };

  return (
    <form className="flex flex-col gap-4 px-3 pb-6" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Card className="flex flex-col gap-4">
        <Field label={t('items.nameEn')} value={f.name_en} onChange={(e) => set('name_en', e.target.value)} autoFocus={!product}
          error={tried ? errors.name : null} />
        <Field label={t('items.nameHi')} value={f.name_hi} onChange={(e) => set('name_hi', e.target.value)} lang="hi" />
        {!!product && <Field label={t('su.brand')} value={f.brand} onChange={(e) => set('brand', e.target.value)} />}
        <Chips label={t('items.unit')} value={f.unit} onChange={(u) => { set('unit', u); if (unitAllowsDecimals(u)) set('is_loose', true); }}
          options={UNITS.map((u) => ({ value: u, label: u }))} />
        <Toggle label={t('items.loose')} hint={t('items.looseHint')} checked={f.is_loose} onChange={(v) => set('is_loose', v)} />
      </Card>

      <Card className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <MoneyInput label={`${t('items.sellingPrice')} ${t('items.perUnit', { unit: f.unit })}`} value={f.selling_price}
            onChange={(v) => set('selling_price', v)} error={tried ? errors.sell : null} />
        </div>
        <MoneyInput label={t('items.mrp')} value={f.mrp} onChange={(v) => set('mrp', v)} error={errors.mrp} />
        <MoneyInput label={t('items.purchasePrice')} value={f.purchase_price} onChange={(v) => set('purchase_price', v)} error={errors.cost} />
        <div className="col-span-2">
          <MoneyInput label={t('items.memberPrice')} value={f.member_price} onChange={(v) => set('member_price', v)} error={errors.member}
            placeholder={auto !== null ? paiseToInput(auto) : ''}
            hint={auto !== null ? t('items.memberAuto', { amt: formatINR(auto) }) : t('items.memberNoCost')} />
        </div>
        <div className="col-span-2">
          <Toggle label={t('items.perishable')} hint={t('items.perishableHint')} checked={f.is_perishable} onChange={(v) => set('is_perishable', v)} />
          {f.is_perishable && (
            <Field label={t('items.perishableMargin')} hint={t('items.perishableMarginHint', { pct: paiseToInput(rules.perishable_margin_bp) })}
              value={f.margin} inputMode="decimal" error={errors.margin} onChange={(e) => set('margin', e.target.value.replace(/[^\d.]/g, ''))} />
          )}
        </div>
        {sell !== null && priceWarnings(priced, rules).map((w) => (
          <p key={w} role="alert" className="col-span-2 font-semibold text-amber-800">{t(`items.warn.${w}`)}</p>
        ))}
        {shop.gst_enabled && (
          <div className="col-span-2">
            <Chips label={t('items.gstRate')} value={f.gst_rate} onChange={(v) => set('gst_rate', v)}
              options={GST_RATES.map((r) => ({ value: r, label: `${r / 100}%` }))} />
          </div>
        )}
      </Card>

      <Card className="grid grid-cols-2 gap-3">
        {!product && (
          <QtyInput label={t('items.openingStock')} value={f.stock} onChange={(v) => set('stock', v)} unit={f.unit} decimals={decimals}
            error={errors.stock} />
        )}
        <QtyInput label={t('items.lowLevel')} value={f.low} onChange={(v) => set('low', v)} unit={f.unit} decimals={decimals} />
        <label className="col-span-2 block">
          <span className="mb-1 block text-sm font-semibold text-gray-700">{t('items.expiry')} ({t('common.optional')})</span>
          <input type="date" value={f.expiry} onChange={(e) => set('expiry', e.target.value)}
            className="h-14 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg" />
        </label>
      </Card>

      <Card className="flex flex-col gap-3">
        {newCat === null ? (
          <Select label={t('items.category')} value={f.category_id}
            onChange={(e) => (e.target.value === '__new' ? setNewCat('') : set('category_id', e.target.value))}>
            <option value="">{t('items.noCategory')}</option>
            {categories?.map((c) => <option key={c.id} value={c.id}>{lang === 'hi' && c.name_hi ? c.name_hi : c.name_en}</option>)}
            <option value="__new">{t('items.newCategory')}</option>
          </Select>
        ) : (
          <div className="flex items-end gap-2">
            <Field className="flex-1" label={t('items.newCategoryPrompt')} value={newCat} onChange={(e) => setNewCat(e.target.value)} autoFocus />
            <Button onClick={() => void addCategory()}>{t('common.add')}</Button>
            <IconButton icon="x" label={t('common.cancel')} onClick={() => setNewCat(null)} />
          </div>
        )}
        <Select label={t('items.supplier')} value={f.supplier} onChange={(e) => set('supplier', e.target.value)}>
          <option value="">{t('items.noSupplier')}</option>
          {suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        {f.is_loose && (
          <>
            <Select label={t('items.parent')} value={f.parent} onChange={(e) => set('parent', e.target.value)}>
              <option value="">{t('items.parentNone')}</option>
              {packs?.map((p) => <option key={p.id} value={p.id}>{p.name_en || p.name_hi}</option>)}
            </Select>
            {f.parent && (
              <QtyInput label={t('items.parentQty', { unit: f.unit })} value={f.parentQty} onChange={(v) => set('parentQty', v)}
                unit={f.unit} decimals />
            )}
          </>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <span className="text-sm font-semibold text-gray-700">{t('items.online')}</span>
        <Toggle label={t('items.onlineShow')} hint={t('items.onlineShowHint')} checked={f.is_public} onChange={(v) => set('is_public', v)} />
        {f.is_public && (
          <>
            <Toggle label={t('items.preOrder')} hint={t('items.preOrderHint')} checked={f.pre_order_only} onChange={(v) => set('pre_order_only', v)} />
            <QtyInput label={t('items.holdBack')} value={f.holdBack} onChange={(v) => set('holdBack', v)} unit={f.unit} decimals={decimals}
              error={tried ? errors.holdBack : null} />
            <p className="-mt-2 text-sm text-gray-600">{t('items.holdBackHint')}</p>
            <Field label={t('items.offerLabel')} hint={t('items.offerHint')} value={f.offer} maxLength={40} onChange={(e) => set('offer', e.target.value)} />
          </>
        )}
        <Field label={t('items.shelf')} value={f.shelf} inputMode="numeric" error={tried ? errors.shelf : null}
          onChange={(e) => set('shelf', e.target.value.replace(/\D/g, '').slice(0, 4))} />
      </Card>

      {!product && (
        <Card className="flex flex-col gap-3">
          <span className="text-sm font-semibold text-gray-700">{t('items.barcodes')}</span>
          {barcodes.map((b) => (
            <div key={b} className="flex items-center justify-between rounded-xl bg-gray-100 px-3 py-2">
              <span className="tabular text-lg">{b}</span>
              <IconButton icon="x" label={t('common.delete')} onClick={() => setBarcodes((xs) => xs.filter((x) => x !== b))} />
            </div>
          ))}
          <div className="flex gap-2">
            <input value={newBarcode} onChange={(e) => setNewBarcode(e.target.value.trim())} placeholder={t('scan.typeCode')}
              inputMode="numeric" className="h-12 min-w-0 flex-1 rounded-xl border-2 border-gray-300 px-3 text-lg"
              onKeyDown={(e) => { if (e.key === 'Enter' && newBarcode) { e.preventDefault(); setBarcodes((x) => [...new Set([...x, newBarcode])]); setNewBarcode(''); } }} />
            <Button variant="secondary" icon="plus" disabled={!newBarcode} onClick={() => { setBarcodes((x) => [...new Set([...x, newBarcode])]); setNewBarcode(''); }}>
              {t('common.add')}
            </Button>
            <Button variant="secondary" icon="scan" onClick={() => setScanOpen(true)} aria-label={t('items.scanBarcode')} />
          </div>
          {barcodes.length === 0 && <Toggle label={t('items.noBarcode')} checked={ownCode} onChange={setOwnCode} />}
        </Card>
      )}

      <Button big type="submit" disabled={busy}>{t('common.save')}</Button>

      <Sheet open={scanOpen} onClose={() => setScanOpen(false)} title={t('items.scanBarcode')}>
        <Scanner className="h-72 rounded-xl" onScan={(code) => { setBarcodes((x) => [...new Set([...x, code])]); setScanOpen(false); }} />
      </Sheet>
    </form>
  );
}
