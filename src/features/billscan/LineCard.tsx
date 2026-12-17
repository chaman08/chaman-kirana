/** One line of the bill: what it says, which item that is, what goes into stock, and what still has to be settled. */
import { useState, type ReactNode } from 'react';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import type { Item, LineEdit, Todo } from '../../lib/billReview';
import { formatINR, paiseToInput } from '../../lib/money';
import { normalizeUnit } from '../../lib/packs';
import { autoMemberPrice, type PricingRules } from '../../lib/pricing';
import { qtyToInput, UNITS, type Unit } from '../../lib/qty';
import { displayName } from '../../services/productService';
import { Icon } from '../../ui/Icon';
import { Select } from '../../ui/inputs';
import { Button, Toggle } from '../../ui/kit';
import { DateBox, MoneyBox, QtyBox, TextBox } from './inputs';
import '../products/setupStrings';

const BILL_UNITS = ['pcs', 'packet', 'case', 'box', 'dozen', 'jar', 'bag', 'patta', 'kg', 'g', 'litre', 'ml'];
const GST = [0, 3, 5, 12, 18, 28, 40];
const rupees = (v: number) => formatINR(v, { hideZeroPaise: true });

export const productLabel = (p: Product, lang: 'en' | 'hi'): string => `${displayName(p, lang)}${p.mrp ? ` · MRP ${rupees(p.mrp)}` : ''}`;

interface Props {
  item: Item;
  rules: PricingRules;
  picture: ReactNode;
  startOpen: boolean;
  onEdit: (e: LineEdit) => void;
  onChoose: () => void;
  onNew: () => void;
  onSetup: (() => void) | null;
  onMerge: (() => void) | null;
  onUnmerge: (() => void) | null;
}

export function LineCard({ item: i, rules, picture, startOpen, onEdit, onChoose, onNew, onSetup, onMerge, onUnmerge }: Props) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(startOpen);
  const l = i.line, p = i.product, done = !i.todo.length;
  const unit = normalizeUnit(l.unit);
  const error = (...ks: Todo[]) => { const k = ks.find((x) => i.todo.includes(x)); return k ? t(`bs.r.todo.${k}`) : null; };
  const packLabel = t('bs.r.pack', { stock: i.stockUnit, unit: l.unit || t('bs.r.unit') });

  const cost = l.free ? null : i.cost;
  const member = p && cost && p.member_price == null ? autoMemberPrice({ ...p, purchase_price: cost }, rules) : null;
  const regular = i.sell ?? p?.selling_price ?? 0;
  const amber = 'rounded-lg bg-amber-50 p-2 text-amber-950 ring-1 ring-amber-700/40';

  return (
    <li id={`line-${l.id}`} className={`flex scroll-mt-16 flex-col gap-2 rounded-2xl bg-white p-3 shadow-sm ${done ? 'ring-1 ring-black/10' : 'ring-2 ring-amber-600'}`}>
      <div className="flex items-start gap-2">
        <span className={done ? 'text-green-800' : 'text-amber-800'}><Icon name={done ? 'check' : 'alert'} size={20} /></span>
        <p className="min-w-0 flex-1 font-semibold break-words">{l.text || (p ? displayName(p, lang) : i.name) || t('bs.f.noName')}</p>
        <p className="tabular font-bold whitespace-nowrap">{i.total === null ? '?' : formatINR(i.total)}</p>
      </div>
      {picture}

      <p className="text-sm text-gray-700">
        {l.qty === null ? '?' : qtyToInput(l.qty)} {l.unit}
        {i.pieces !== null && i.pack !== 1000 && <b className="text-ink"> = {qtyToInput(i.pieces)} {i.stockUnit}</b>}
        {l.free ? <b className="text-green-800"> · {t('bs.r.free')}</b> : cost !== null && <> · {t('bs.r.each', { amt: formatINR(cost) })}</>}
        {cost !== null && !!p?.purchase_price && p.purchase_price !== cost && <> ({t('bs.r.before', { amt: formatINR(p.purchase_price) })})</>}
        {member !== null && <> · {t('bs.r.member', { amt: formatINR(Math.min(member, regular || member)) })}</>}
      </p>

      {p || i.isNew ? (
        <button type="button" onClick={onChoose} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg bg-green-50 px-3 py-2 text-left text-green-950 ring-1 ring-green-700/30">
          <span className="min-w-0">
            <span className="block font-semibold break-words">{p ? productLabel(p, lang) : i.name || t('bs.f.noName')}</span>
            <span className="block text-sm">{t(p ? `bs.f.by.${i.state}` : 'bs.r.willAdd')}{i.isNew && i.sell ? ` · ${t('bs.r.sellAt', { amt: rupees(i.sell) })}` : ''}</span>
          </span>
          <span className="text-sm font-semibold underline">{t('bs.f.change')}</span>
        </button>
      ) : (
        <div className={amber}>
          <p className="mb-2 font-semibold">{i.options[0] ? t('bs.f.maybe', { name: productLabel(i.options[0], lang) }) : t('bs.f.isNew')}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={onChoose}>{t('bs.f.choose')}</Button>
            <Button variant="secondary" icon="plus" onClick={onNew}>{t('bs.r.newItem')}</Button>
          </div>
        </div>
      )}

      {onSetup && (
        <Button variant="secondary" icon={l.setup?.done ? 'check' : 'tag'} onClick={onSetup}>
          {t(l.setup?.done ? 'su.ready' : 'su.open')}{l.setup?.barcode ? ` · ${l.setup.barcode}` : ''}
        </Button>
      )}

      {l.doubt && (
        <div className={amber}>
          <p className="font-semibold">{t('bs.f.check')}</p>
          <p className="mb-2 text-sm">{t('bs.r.reads', { qty: l.qty === null ? '?' : qtyToInput(l.qty), unit: l.unit, rate: l.rate === null ? '?' : formatINR(l.rate), total: l.total === null ? '?' : formatINR(l.total) })}</p>
          <div className="grid grid-cols-2 gap-2">
            {l.qty !== null && l.total !== null && <Button variant="secondary" icon="check" onClick={() => onEdit({ doubt: false })}>{t('bs.r.right')}</Button>}
            <Button variant="secondary" onClick={() => setOpen(true)}>{t('bs.r.correct')}</Button>
          </div>
        </div>
      )}
      {!l.doubt && l.mended.length > 0 && <p className="text-sm text-gray-700">{t('bs.f.mended', { what: l.mended.map((f) => t(`bs.f.${f}`)).join(', ') })}</p>}

      {!open && (
        <>
          {i.todo.includes('pack') && <QtyBox label={packLabel} value={l.pack} unit={i.stockUnit} onSave={(pack) => onEdit({ pack: pack || null })} />}
          {(i.todo.includes('sell') || i.todo.includes('sellAboveMrp')) && (
            <MoneyBox label={t('bs.r.sell')} value={l.sell} onSave={(sell) => onEdit({ sell })} error={error('sellAboveMrp')} />
          )}
          {!l.doubt && error('qty', 'total', 'whole', 'name') && <p className="text-sm font-semibold text-red-700">{error('qty', 'total', 'whole', 'name')}</p>}
        </>
      )}

      {i.warn.map((w) => <p key={w.k} className="rounded-lg bg-amber-50 px-2 py-1.5 text-sm text-amber-950">{t(`bs.r.warn.${w.k}`, 'n' in w ? { n: w.n } : undefined)}</p>)}
      {onMerge && <Button variant="secondary" onClick={onMerge}>{t('bs.r.merge')}</Button>}
      {onUnmerge && <Button variant="ghost" onClick={onUnmerge}>{t('bs.r.unmerge')}</Button>}
      {p && i.suggest && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-blue-50 p-2 text-sm text-blue-950">
          <span>{t(i.suggest.newMrp ? 'bs.r.suggestMrp' : 'bs.r.suggest', { now: rupees(p.selling_price), mrp: rupees(l.mrp ?? 0) })}</span>
          <Button variant="secondary" onClick={() => onEdit(i.suggest!)}>{t('bs.r.sellAt', { amt: rupees(i.suggest.sell) })}</Button>
        </div>
      )}
      {p && l.sell !== null && l.sell !== p.selling_price && (
        <p className="text-sm">{t('bs.r.newPrice', { old: rupees(p.selling_price), amt: rupees(l.sell) })}{' '}
          <button type="button" className="min-h-11 px-2 font-semibold underline" onClick={() => onEdit({ sell: null, newMrp: false })}>{t('bs.r.undo')}</button>
        </p>
      )}

      {open && (
        <div className="flex flex-col gap-3 rounded-xl bg-surface p-3">
          {i.isNew && <TextBox label={t('bs.r.name')} value={l.name ?? i.name} onSave={(name) => onEdit({ name })} error={error('name')} />}
          <div className="grid grid-cols-2 gap-3">
            <QtyBox label={t('bs.r.qty')} value={l.qty} onSave={(qty) => onEdit({ qty })} error={error('qty', 'whole')} />
            <Select label={t('bs.r.unitOnBill')} value={unit} onChange={(e) => onEdit({ unit: e.target.value, pack: null })}>
              <option value="">—</option>
              {[...new Set([...BILL_UNITS, unit])].filter(Boolean).map((u) => <option key={u} value={u}>{u}</option>)}
            </Select>
            <MoneyBox label={t('bs.r.rate')} value={l.rate} onSave={(rate) => onEdit({ rate })} />
            <MoneyBox label={t('bs.r.total')} value={l.total} onSave={(total) => onEdit({ total })} error={error('total')} />
          </div>
          <QtyBox label={packLabel} value={l.pack ?? i.pack} unit={i.stockUnit} onSave={(pack) => onEdit({ pack: pack || null })} error={error('pack')} />
          <div className="grid grid-cols-2 gap-3">
            <MoneyBox label="MRP" value={l.mrp} onSave={(mrp) => onEdit({ mrp })} />
            <MoneyBox label={t('bs.r.sell')} value={l.sell ?? (i.isNew ? i.sell : null)} placeholder={p ? paiseToInput(p.selling_price) : undefined}
              onSave={(sell) => onEdit({ sell })} error={error('sellAboveMrp')} />
            <Select label="GST %" value={l.gst ?? ''} onChange={(e) => onEdit({ gst: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value="">—</option>
              {[...new Set([...GST, ...(l.gst === null ? [] : [l.gst])])].sort((a, b) => a - b).map((g) => <option key={g} value={g}>{g}%</option>)}
            </Select>
            {i.isNew && (
              <Select label={t('bs.r.stockUnit')} value={i.stockUnit} onChange={(e) => onEdit({ stockUnit: e.target.value as Unit, pack: null })}>
                {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
              </Select>
            )}
            <TextBox label={t('bs.r.batch')} value={l.batch} onSave={(batch) => onEdit({ batch })} />
            <DateBox label={t('bs.r.expiry')} value={l.expiry} onSave={(expiry) => onEdit({ expiry })} />
          </div>
          {p && !!l.mrp && l.mrp !== p.mrp && <Toggle label={t('bs.r.takeMrp', { mrp: rupees(l.mrp), old: rupees(p.mrp) })} checked={l.newMrp} onChange={(newMrp) => onEdit({ newMrp })} />}
          <Toggle label={t('bs.r.isFree')} hint={t('bs.r.freeHint')} checked={l.free} onChange={(free) => onEdit({ free })} />
        </div>
      )}
      <div className="flex justify-between">
        <Button variant="ghost" className="text-red-700" icon="trash" onClick={() => onEdit({ skipped: true })}>{t('bs.r.skip')}</Button>
        <Button variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{t(open ? 'bs.r.close' : 'bs.r.edit')}</Button>
      </div>
    </li>
  );
}
