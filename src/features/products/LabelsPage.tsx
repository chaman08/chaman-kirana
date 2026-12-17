import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { useApp } from '../../app/AppContext';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { code128Svg } from '../../lib/code128';
import { formatINR } from '../../lib/money';
import { qrSvg } from '../../lib/qr';
import { changeLabels, clearLabels, labelQueue } from '../../services/labelService';
import { barcodesOf, displayName, giveInternalCode, listProducts } from '../../services/productService';
import { Button, Card, PageHeader, Toggle } from '../../ui/kit';
import { Chips } from '../../ui/inputs';

interface LabelItem { product: Product; code: string }
const NONE: Record<string, number> = {};

/** Printable A4 sticker sheet: 3 columns × 8 rows (70 × 37 mm), Code 128 or QR. */
export default function LabelsPage() {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const [, navigate] = useLocation();
  const [format, setFormat] = useState<'code128' | 'qr'>('code128');
  const [onlyOwn, setOnlyOwn] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  /** Kept on the phone, so stickers asked for with a bill wait here until they are printed. */
  const copies = useLiveQuery(labelQueue, []) ?? NONE;

  const items = useLiveQuery(async () => {
    const out: LabelItem[] = [];
    for (const p of await listProducts()) {
      const code = p.internal_code ?? (await barcodesOf(p.id))[0]?.barcode;
      if (code) out.push({ product: p, code });
    }
    return out;
  }, []);
  const withoutCode = useLiveQuery(async () => {
    const all = await listProducts();
    const res: Product[] = [];
    for (const p of all) if (!p.internal_code && (await barcodesOf(p.id)).length === 0) res.push(p);
    return res;
  }, []);

  const shown = (items ?? []).filter((i) => !onlyOwn || i.product.internal_code);
  const sheet = useMemo(() => shown.flatMap((i) => Array.from({ length: copies[i.product.id] ?? 0 }, () => i)), [shown, copies]);

  return (
    <>
      <style>{`
        @media print {
          @page { size: A4; margin: 0; }
          body * { visibility: hidden; }
          .label-sheet, .label-sheet * { visibility: visible; }
          .label-sheet { position: absolute; left: 0; top: 0; display: grid !important; }
        }
      `}</style>
      <div className="no-print">
        <PageHeader title={t('labels.title')} onBack={() => navigate('/')} />
        <div className="flex flex-col gap-3 px-3">
          <p className="text-gray-700">{t('labels.hint')}</p>
          <Card className="flex flex-col gap-2">
            <Chips label={t('labels.format')} value={format} onChange={setFormat}
              options={[{ value: 'code128', label: 'Code 128' }, { value: 'qr', label: 'QR' }]} />
            <Toggle label={t('labels.onlyOwn')} checked={onlyOwn} onChange={setOnlyOwn} />
            <Toggle label={t('labels.showPrice')} checked={showPrice} onChange={setShowPrice} />
            {!!withoutCode?.length && (
              <Button variant="secondary" onClick={async () => { for (const p of withoutCode) await giveInternalCode(p.id); }}>
                {t('labels.giveCodes', { n: withoutCode.length })}
              </Button>
            )}
          </Card>
          <Card className="divide-y divide-gray-100 py-1">
            {shown.map(({ product, code }) => (
              <div key={product.id} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{displayName(product, lang)}</div>
                  <div className="tabular text-sm text-gray-600">{code}</div>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="secondary" className="w-12 px-0" aria-label="−"
                    onClick={() => void changeLabels(product.id, (n) => n - 1)}>−</Button>
                  <input className="tabular h-12 w-14 rounded-lg border border-gray-400 text-center text-lg font-bold" inputMode="numeric"
                    aria-label={`${t('labels.copies')}: ${displayName(product, lang)}`} value={copies[product.id] ?? 0} onFocus={(e) => e.target.select()}
                    onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '')); void changeLabels(product.id, () => n); }} />
                  <Button variant="secondary" className="w-12 px-0" aria-label="+"
                    onClick={() => void changeLabels(product.id, (n) => n + 1)}>+</Button>
                </div>
              </div>
            ))}
          </Card>
          <Button big icon="print" disabled={!sheet.length} onClick={() => window.print()}>{t('labels.print', { n: sheet.length })}</Button>
          {sheet.length > 0 && <Button variant="ghost" onClick={() => void clearLabels()}>{t('labels.clear')}</Button>}
        </div>
      </div>
      <div className="label-sheet hidden" style={{ width: '210mm', gridTemplateColumns: 'repeat(3, 70mm)', gridAutoRows: '37.125mm' }}>
        {sheet.map((i, idx) => (
          <div key={idx} style={{ padding: '2.5mm 3mm', overflow: 'hidden', breakInside: 'avoid', fontFamily: 'sans-serif', color: '#000' }}>
            <div style={{ fontSize: '7pt' }}>{shop.name}</div>
            <div style={{ fontSize: '9pt', fontWeight: 700, lineHeight: 1.15, maxHeight: '2.3em', overflow: 'hidden' }}>{displayName(i.product, lang)}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '2mm', marginTop: '1mm' }}>
              {format === 'qr' ? (
                <div style={{ width: '17mm', height: '17mm' }} dangerouslySetInnerHTML={{ __html: qrSvg(i.code) }} />
              ) : (
                <div style={{ width: '42mm', height: '12mm' }} dangerouslySetInnerHTML={{ __html: code128Svg(i.code, { height: 40 }) }} />
              )}
              {showPrice && <div style={{ fontSize: '13pt', fontWeight: 800 }}>{formatINR(i.product.selling_price, { hideZeroPaise: true })}</div>}
            </div>
            <div style={{ fontSize: '8pt', letterSpacing: '0.5px' }}>{i.code}</div>
          </div>
        ))}
      </div>
    </>
  );
}
