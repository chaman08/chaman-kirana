import { useEffect, useState } from 'react';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatINR } from '../../lib/money';
import { formatQty } from '../../lib/qty';
import { displayName, findByBarcode, searchProducts } from '../../services/productService';
import { Scanner } from '../../scanner/Scanner';
import { useWedgeScanner } from '../../scanner/useWedgeScanner';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/kit';
import { useToast } from '../../ui/toast';

/** Search box + camera/keyboard scanner that returns a chosen product. */
export function ProductSearch({ onPick, onUnknown, placeholder }: {
  onPick: (p: Product) => void; placeholder: string;
  /** A code that is not in the list. Without this, the app only says so. */
  onUnknown?: (code: string) => void;
}) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Product[]>([]);
  const [scan, setScan] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!q.trim()) { setResults([]); return; }
    void searchProducts(q, 10).then((r) => { if (alive) setResults(r); });
    return () => { alive = false; };
  }, [q]);

  const byCode = async (code: string) => {
    const p = await findByBarcode(code);
    if (p) { onPick(p); setQ(''); } else if (onUnknown) { setScan(false); onUnknown(code); } else toast(t('bill.notFound', { code }), 'error');
  };
  useWedgeScanner((c) => void byCode(c));

  return (
    <div className="relative">
      {scan && <Scanner className="mb-2 h-48 rounded-xl" onScan={(c) => void byCode(c)} onClose={() => setScan(false)} />}
      <div className="flex gap-2">
        <label className="flex h-14 flex-1 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3 focus-within:border-brand">
          <Icon name="search" className="text-gray-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} type="search" aria-label={placeholder}
            className="h-full min-w-0 flex-1 bg-transparent text-lg outline-none" />
        </label>
        <IconButton icon="scan" label={t('scan.open')} className="h-14 w-14 ring-2 ring-gray-300" onClick={() => setScan((s) => !s)} />
      </div>
      {results.length > 0 && (
        <ul aria-label={t('common.search')} className="absolute inset-x-0 z-30 mt-1 max-h-72 overflow-y-auto rounded-xl bg-white shadow-xl ring-1 ring-black/10">
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left active:bg-gray-100"
                onClick={() => { onPick(p); setQ(''); }}>
                <span className="min-w-0">
                  <span className="block truncate text-lg font-semibold">{displayName(p, lang)}</span>
                  <span className="block text-sm text-gray-600">{formatQty(p.stock_qty, p.unit)}</span>
                </span>
                <span className="tabular text-gray-700">{formatINR(p.purchase_price, { hideZeroPaise: true })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
