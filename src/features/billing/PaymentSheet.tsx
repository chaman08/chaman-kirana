import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/AppContext';
import type { CartLine, PaymentMethod } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { cashChange } from '../../lib/billing';
import { formatINR, parseRupees, paiseToInput, type Paise } from '../../lib/money';
import { isValidUpiId, upiLink } from '../../lib/upi';
import { checkKhata } from '../../lib/khata';
import { checkout, peekNextBillNo, type CheckoutResult } from '../../services/billService';
import { khataInfo, KhataBlockedError } from '../../services/khataService';
import { Icon } from '../../ui/Icon';
import { Button, Sheet } from '../../ui/kit';
import { MoneyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';
import { CustomerPicker } from '../khata/CustomerPicker';
import { KhataBlocked } from '../khata/KhataStatus';

type Mode = 'cash' | 'upi' | 'khata' | 'split';

/** The QR drawing code is loaded only when a UPI QR is first shown (keeps app start small; works offline from the cache). */
const loadQr = () => import('../../lib/qr');

function QrImage({ text }: { text: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    let live = true;
    void loadQr().then((m) => { if (live) setSvg(m.qrSvg(text)); });
    return () => { live = false; };
  }, [text]);
  return <div className="aspect-square" dangerouslySetInnerHTML={{ __html: svg }} />;
}

function UpiQr({ amount, billNo }: { amount: Paise; billNo: string }) {
  const { t } = useI18n();
  const { shop } = useApp();
  if (!isValidUpiId(shop.upi_id)) return <p className="rounded-xl bg-amber-100 p-3 font-semibold text-amber-900">{t('pay.upiNoId')}</p>;
  const link = upiLink({ upiId: shop.upi_id, payeeName: shop.upi_payee_name || shop.name, amount, billNo });
  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-center font-semibold">{t('pay.upiScan')}</p>
      <div className="w-56 max-w-full rounded-xl bg-white p-2 ring-1 ring-gray-200" data-testid="upi-qr" data-link={link}
      >
        <QrImage text={link} />
      </div>
      <p className="tabular text-3xl font-bold">{formatINR(amount)}</p>
      <p className="text-sm text-gray-600">{shop.upi_id} · {billNo}</p>
      <a href={link} className="text-brand underline">{t('pay.upiOpen')}</a>
    </div>
  );
}

function UpiWarning() {
  const { t } = useI18n();
  return (
    <p className="flex gap-2 rounded-xl bg-amber-100 p-3 text-amber-900" role="note">
      <Icon name="alert" className="mt-0.5 shrink-0" />{t('pay.upiWarn')}
    </p>
  );
}

export function PaymentSheet({ open, lines, total, customerId, onCustomer, onClose, onDone }: {
  open: boolean; lines: CartLine[]; total: Paise; customerId: string | null;
  onCustomer: (id: string | null) => void; onClose: () => void; onDone: (r: CheckoutResult, change: Paise) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('cash');
  const [received, setReceived] = useState('');
  const [split, setSplit] = useState({ cash: '', upi: '', khata: '' });
  const [billNo, setBillNo] = useState('');
  const info = useLiveQuery(async () => (customerId ? khataInfo(customerId) : null), [customerId]);
  const customer = info && info.customer.id === customerId ? info.customer : null; // not the one shown before
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setReceived(''); setSplit({ cash: '', upi: '', khata: '' }); setMode('cash');
    void peekNextBillNo().then(setBillNo);
  }, [open]);

  const rec = received ? parseRupees(received) : null;
  const splitVals = useMemo(() => {
    const v = { cash: parseRupees(split.cash) ?? 0, upi: parseRupees(split.upi) ?? 0, khata: parseRupees(split.khata) ?? 0 };
    return { ...v, remaining: total - v.cash - v.upi - v.khata };
  }, [split, total]);

  const quickNotes = useMemo(() => {
    const out = new Set<number>([total]);
    for (const n of [1000, 5000, 10000, 20000, 50000, 200000]) {
      const up = Math.ceil(total / n) * n;
      if (up > total) out.add(up);
    }
    return [...out].sort((a, b) => a - b).slice(0, 5);
  }, [total]);

  const finish = async (payments: { method: PaymentMethod; amount: Paise; confirmed?: boolean }[], change = 0, khataOverride = false): Promise<void> => {
    setBusy(true);
    try {
      const r = await checkout({ lines, payments, customer_id: customerId, khataOverride });
      onDone(r, change);
    } catch (e) {
      // normally the screen already shows why; this is for something that changed at the last moment
      toast(e instanceof KhataBlockedError ? t('pay.khataBlocked') : e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const customerRow = (
    <button type="button" onClick={() => setPicker(true)}
      className="flex w-full items-center justify-between rounded-xl bg-white px-4 py-3 text-left ring-2 ring-gray-300">
      <span>
        <span className="block text-sm text-gray-600">{t('pay.customer')}</span>
        <span className="block text-lg font-semibold">{customer?.name ?? t('pay.chooseCustomer')}</span>
      </span>
      {customer && (
        <span className="text-right text-sm">
          <span className="block font-bold text-red-700">{t('pay.balance', { amt: formatINR(info!.state.balance) })}</span>
          <span className="block text-gray-600">{t('pay.limit', { amt: formatINR(info!.state.limit) })}</span>
        </span>
      )}
    </button>
  );

  const khataAmount = mode === 'khata' ? total : mode === 'split' ? splitVals.khata : 0;
  const check = customer && khataAmount > 0 ? checkKhata(info!.status, info!.state, khataAmount) : null;
  const splitPayments = () => (['cash', 'upi', 'khata'] as const).filter((m) => splitVals[m] > 0).map((m) => ({ method: m, amount: splitVals[m], confirmed: m === 'upi' }));
  const blocked = check && !check.ok && (mode === 'khata' || splitVals.remaining === 0) && (
    <KhataBlocked check={check} state={info!.state} amount={khataAmount} name={customer!.name} busy={busy}
      onOverride={() => void finish(mode === 'khata' ? [{ method: 'khata', amount: total }] : splitPayments(), 0, true)} />
  );

  const tabs: { m: Mode; label: string; icon: 'cash' | 'scan' | 'book' | 'menu' }[] = [
    { m: 'cash', label: t('pay.cash'), icon: 'cash' },
    { m: 'upi', label: t('pay.upi'), icon: 'scan' },
    { m: 'khata', label: t('pay.khata'), icon: 'book' },
    { m: 'split', label: t('pay.split'), icon: 'menu' },
  ];

  return (
    <Sheet open={open} onClose={onClose} title={t('pay.title')}>
      <div className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between rounded-2xl bg-brand px-4 py-3 text-white">
          <span className="text-lg">{t('bill.total')}</span>
          <span className="tabular text-4xl font-bold" data-testid="pay-total">{formatINR(total)}</span>
        </div>
        <div className="grid grid-cols-4 gap-2" role="tablist">
          {tabs.map((x) => (
            <button key={x.m} type="button" role="tab" aria-selected={mode === x.m} onClick={() => setMode(x.m)}
              className={`flex h-16 flex-col items-center justify-center rounded-xl text-base font-bold ring-2
                ${mode === x.m ? 'bg-brand text-white ring-brand' : 'bg-white ring-gray-300'}`}>
              <Icon name={x.icon} size={20} />{x.label}
            </button>
          ))}
        </div>

        {mode === 'cash' && (
          <>
            <div className="flex flex-wrap gap-2">
              {quickNotes.map((n) => (
                <button key={n} type="button" onClick={() => setReceived(paiseToInput(n))}
                  className="h-12 rounded-xl bg-white px-4 text-lg font-bold ring-2 ring-gray-300 active:bg-gray-100">
                  {n === total ? t('pay.exact') : formatINR(n, { hideZeroPaise: true })}
                </button>
              ))}
            </div>
            <MoneyInput label={t('pay.received')} value={received} onChange={setReceived} />
            {rec !== null && rec >= total && (
              <div className="flex items-baseline justify-between rounded-xl bg-accent/30 px-4 py-3">
                <span className="text-lg font-semibold">{t('pay.change')}</span>
                <span className="tabular text-3xl font-bold" data-testid="change">{formatINR(cashChange(rec, total))}</span>
              </div>
            )}
            <Button big disabled={busy || (rec !== null && rec < total)}
              onClick={() => void finish([{ method: 'cash', amount: total }], rec !== null ? cashChange(rec, total) : 0)}>
              {t('pay.complete')}
            </Button>
          </>
        )}

        {mode === 'upi' && (
          <>
            <UpiQr amount={total} billNo={billNo} />
            <Button big disabled={busy} icon="check" onClick={() => void finish([{ method: 'upi', amount: total, confirmed: true }])}>
              {t('pay.upiConfirm')}
            </Button>
            <UpiWarning />
          </>
        )}

        {mode === 'khata' && (
          <>
            {customerRow}
            {blocked}
            <Button big disabled={busy || !customer || !!blocked} onClick={() => void finish([{ method: 'khata', amount: total }])}>{t('pay.complete')}</Button>
          </>
        )}

        {mode === 'split' && (
          <>
            <p className="text-gray-700">{t('pay.splitHint')}</p>
            <div className="grid grid-cols-3 gap-2">
              {(['cash', 'upi', 'khata'] as const).map((m) => (
                <MoneyInput key={m} label={t(`pay.${m}`)} value={split[m]} placeholder={splitVals.remaining > 0 && !split[m] ? paiseToInput(splitVals.remaining) : ''}
                  onChange={(v) => setSplit((s) => ({ ...s, [m]: v }))}
                  onFocus={(e) => {
                    // "The rest goes to the last box": auto-fill only when another box already has an amount.
                    const othersFilled = (['cash', 'upi', 'khata'] as const).some((o) => o !== m && split[o]);
                    if (!split[m] && othersFilled && splitVals.remaining > 0) setSplit((s) => ({ ...s, [m]: paiseToInput(splitVals.remaining) }));
                    const el = e.currentTarget;
                    requestAnimationFrame(() => el.select()); // typing replaces, never appends
                  }} />
              ))}
            </div>
            <p className={`text-lg font-bold ${splitVals.remaining === 0 ? 'text-green-800' : 'text-red-700'}`}>
              {t('pay.remaining', { amt: formatINR(splitVals.remaining) })}
            </p>
            {splitVals.khata > 0 && customerRow}
            {blocked}
            {splitVals.upi > 0 && <><UpiQr amount={splitVals.upi} billNo={billNo} /><UpiWarning /></>}
            <Button big disabled={busy || splitVals.remaining !== 0 || (splitVals.khata > 0 && !customer) || !!blocked}
              onClick={() => void finish(splitPayments())}>
              {splitVals.upi > 0 ? `${t('pay.upiConfirm')} · ${t('pay.complete')}` : t('pay.complete')}
            </Button>
          </>
        )}
      </div>
      <CustomerPicker open={picker} onClose={() => setPicker(false)} onPick={(c) => { onCustomer(c.id); setPicker(false); }} />
    </Sheet>
  );
}
