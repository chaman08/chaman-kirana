/** One product: big name and price, availability, and for loose items a choice of 250 g / 500 g / 1 kg / other. */
import { useState } from 'react';
import { useLocation } from 'wouter';
import { priceTimesQty, type Milli } from '../../lib/money';
import { Icon } from '../../ui/Icon';
import { PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { addAlert, removeAlert, useAlerts } from '../alertStore';
import { DetailsForm } from '../DetailsForm';
import { errorText } from '../errors';
import { NotifyCard } from '../extras';
import { cachedProfile } from '../profile';
import { addItem, qtyIn, setQty, MAX_QTY, MIN_LOOSE } from '../cart';
import { isOffPhoto, itemName, looseChoices, otherName } from '../catalogue';
import { setCart, useCart } from '../cartStore';
import { useT } from '../i18n';
import { useShop } from '../store';
import { PreorderBadge, PreorderNote } from '../Preorder';
import { AvailBadge, Price, Stepper, Thumb, money, qtyLabel, stepFor, unitName } from '../ui';

export default function ProductPage({ id }: { id: string }) {
  const { t, lang } = useT();
  const toast = useToast();
  const [, go] = useLocation();
  const { items, shopId } = useShop();
  const alerts = useAlerts();
  const [askDetails, setAskDetails] = useState(false);
  const [alertBusy, setAlertBusy] = useState(false);
  const lines = useCart();
  const item = items.find((i) => i.id === id);
  const [custom, setCustom] = useState('');
  const back = () => (history.length > 1 ? history.back() : go('/catalogue'));

  if (!item) {
    return (<div><PageHeader title="" onBack={back} /><p className="p-6 text-center text-lg">{t('product.gone')}</p></div>);
  }
  const name = itemName(item, lang);
  const other = otherName(item, lang);
  const inCart = qtyIn(lines, item.id);
  const out = item.availability === 'out';
  const step = stepFor(item.unit, item.is_loose);
  const add = (qty: Milli) => { setCart((ls) => addItem(ls, item, qty)); toast(t('product.added')); };

  const asked = alerts.includes(item.id);
  const notifyMe = () => {
    if (!shopId) return;
    if (!cachedProfile()) { setAskDetails(true); return; }
    setAlertBusy(true);
    addAlert(shopId, item.id).then(() => setAskDetails(false)).catch((e) => toast(errorText(t, e), 'error')).finally(() => setAlertBusy(false));
  };

  const customQty = (() => {
    const n = Number(custom);
    if (!custom || !Number.isFinite(n)) return null;
    const m = Math.round(n * 1000);
    return m >= MIN_LOOSE && m <= MAX_QTY ? m : null;
  })();

  return (
    <div>
      <PageHeader title="" onBack={back} />
      <div className="space-y-4 px-4">
        <div className="flex justify-center"><Thumb item={item} size={160} /></div>
        {isOffPhoto(item.image_path) && <p className="text-center text-xs text-gray-700">{t('photo.credit')}</p>}
        <div>
          <h1 className="text-2xl font-bold">{name}</h1>
          {other && <p className="text-lg text-gray-700">{other}</p>}
        </div>
        <Price item={item} t={t} big />
        {item.regular_price !== undefined && <p className="font-semibold text-green-800">{t('price.saveMember', { amount: money(item.regular_price - item.selling_price) })}</p>}
        {item.regular_price === undefined && item.mrp > item.selling_price && <p className="font-semibold text-green-800">{t('price.save', { amount: money(item.mrp - item.selling_price) })}</p>}
        <div className="flex flex-wrap gap-2">
          {item.pre_order ? <PreorderBadge /> : <AvailBadge a={item.availability} t={t} />}
          {item.offer_label && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">{item.offer_label}</span>}
        </div>

        {item.pre_order && <PreorderNote />}

        {out && shopId && (
          <section className="space-y-3" data-testid="alert.box">
            {asked ? (
              <>
                <p className="flex items-center justify-between gap-2 rounded-2xl bg-green-50 p-4 font-semibold text-green-900 ring-1 ring-green-700">
                  <span>{t('alert.on')}</span>
                  <button type="button" className="min-h-12 px-2 underline" onClick={() => void removeAlert(shopId, item.id)}>{t('alert.stop')}</button>
                </p>
                <NotifyCard shopId={shopId} hint={t('push.alertHint')} />
              </>
            ) : askDetails ? (
              <>
                <p className="text-gray-700">{t('alert.needDetails')}</p>
                <DetailsForm shopId={shopId} initial={cachedProfile()} onSaved={notifyMe} />
              </>
            ) : (
              <button type="button" disabled={alertBusy} onClick={notifyMe}
                className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border-2 border-brand bg-white text-lg font-bold text-brand-dark disabled:opacity-50">
                <Icon name="bell" />{t('alert.notify')}
              </button>
            )}
          </section>
        )}

        {!out && item.is_loose && (
          <section className="space-y-3">
            <h2 className="text-lg font-bold">{t('product.amount')}</h2>
            <div className="grid grid-cols-2 gap-2">
              {looseChoices(item.unit).map((q) => (
                <button key={q} type="button" onClick={() => add(q)}
                  className="min-h-14 rounded-xl border-2 border-brand bg-white px-2 text-lg font-bold text-brand-dark active:bg-brand-light">
                  {qtyLabel(t, q, item.unit, true)}
                  <span className="block text-sm font-semibold text-gray-700">{money(priceTimesQty(item.selling_price, q))}</span>
                </button>
              ))}
            </div>
            <label className="block">
              <span className="mb-1 block font-semibold">{t('product.customLabel', { unit: unitName(t, item.unit) })}</span>
              <span className="flex gap-2">
                <input value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder="0.75"
                  className="tabular h-14 w-28 rounded-xl border-2 border-gray-300 bg-white px-3 text-xl font-semibold outline-none focus:border-brand" />
                <button type="button" disabled={customQty === null} onClick={() => { if (customQty) { add(customQty); setCustom(''); } }}
                  className="min-h-14 flex-1 rounded-xl bg-brand px-3 font-bold text-white disabled:bg-gray-400">
                  {customQty ? t('product.addAmount', { amount: qtyLabel(t, customQty, item.unit, true), price: money(priceTimesQty(item.selling_price, customQty)) }) : t('add')}
                </button>
              </span>
              <span className="mt-1 block text-sm text-gray-600">{t('product.customHint')}</span>
            </label>
            <p className="rounded-xl bg-brand-light p-3 text-brand-dark">{t('product.looseNote')}</p>
          </section>
        )}

        {!out && (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-white p-3 ring-1 ring-black/5">
            {inCart > 0 ? (
              <>
                <span className="font-semibold">{t('inCart', { qty: qtyLabel(t, inCart, item.unit, item.is_loose) })}</span>
                <Stepper qty={inCart} label={name} t={t} unit={item.unit} isLoose={item.is_loose}
                  onMinus={() => setCart((ls) => setQty(ls, item.id, inCart - step < (item.is_loose ? MIN_LOOSE : 1000) ? 0 : inCart - step))}
                  onPlus={() => setCart((ls) => addItem(ls, item, step))} />
              </>
            ) : !item.is_loose ? (
              <button type="button" onClick={() => add(1000)} className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white">{t('add')}</button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
