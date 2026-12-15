import { useState } from 'react';
import { useLocation } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { downloadText, parseCsv, toCsv } from '../../lib/csv';
import { formatINR } from '../../lib/money';
import { displayName } from '../../services/productService';
import { exportItemRows, previewImport, runImport, runUpdates, TEMPLATE_HEADER, TEMPLATE_ROWS, type ImportPreview } from '../../services/importService';
import { Button, Card, PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';

export default function ImportPage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);

  const onFile = async (file: File) => {
    setBusy(true);
    try {
      let rows: unknown[][];
      if (/\.xlsx$/i.test(file.name)) {
        const { default: readXlsxFile } = await import('read-excel-file/browser');
        const sheets = await readXlsxFile(file);
        rows = (sheets[0]?.data ?? []) as unknown[][];
      } else {
        rows = parseCsv(await file.text());
      }
      setPreview(await previewImport(rows));
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const upd = await runUpdates(preview.updates);
      const add = await runImport(preview.ok, setProgress);
      toast(upd ? t('import.doneBoth', { add, upd }) : t('import.done', { n: add }));
      navigate('/');
    } catch (e) {
      toast((e as Error).message, 'error');
      setPreview(null); // some rows may be saved already: choosing the file again shows what is left
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={t('import.title')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3">
        <p className="text-gray-700">{t('import.hint')}</p>
        <Button variant="secondary" icon="download" onClick={() => downloadText('kirana-items-template.csv', toCsv([TEMPLATE_HEADER, ...TEMPLATE_ROWS]))}>
          {t('import.template')}
        </Button>
        <p className="text-gray-700">{t('import.exportHint')}</p>
        <Button variant="secondary" icon="download" onClick={async () => downloadText('kirana-items-prices.csv', toCsv(await exportItemRows()))}>
          {t('import.export')}
        </Button>
        <label className="flex min-h-16 cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 text-xl font-semibold text-white">
          {t('import.choose')} (.csv / .xlsx)
          <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ''; }} />
        </label>
        {preview && (
          <Card className="flex flex-col gap-2">
            <p className="text-lg font-semibold">
              {t('import.rows', { ok: preview.ok.length, bad: preview.errors.length })}
            </p>
            {preview.updates.length > 0 && <p className="text-lg font-semibold">{t('import.updates', { n: preview.updates.length })}</p>}
            {preview.unchanged > 0 && <p className="text-gray-600">{t('import.unchanged', { n: preview.unchanged })}</p>}
            {preview.errors.slice(0, 50).map((e) => (
              <p key={e.row} className="text-red-700">{t('import.row', { n: e.row })}: {e.problems.map((p) => t(p)).join(', ')}</p>
            ))}
            <ul className="divide-y divide-gray-100">
              {preview.updates.slice(0, 200).map(({ row, product: p, changes: c }) => (
                <li key={row} className="py-1">
                  <span className="font-semibold">{displayName(p, lang)}</span>
                  {([['purchase_price', 'items.purchasePrice'], ['selling_price', 'items.sellingPrice'], ['member_price', 'items.memberPrice'], ['mrp', 'items.mrp']] as const)
                    .filter(([k]) => k in c).map(([k, label]) => (
                      <span key={k} className="tabular block text-sm text-gray-700">
                        {t(label)}: {p[k] != null ? formatINR(p[k]) : t('items.autoTag')} → <b>{c[k] != null ? formatINR(c[k]) : t('items.autoTag')}</b>
                      </span>
                    ))}
                  {'is_perishable' in c && <span className="block text-sm text-gray-700">{t('items.perishable')}: <b>{c.is_perishable ? '✓' : '✗'}</b></span>}
                  {c.perishable_margin_bp != null && <span className="block text-sm text-gray-700">{t('items.perishableMargin')}: <b>{c.perishable_margin_bp / 100}</b></span>}
                </li>
              ))}
            </ul>
            <Button big disabled={busy || (!preview.ok.length && !preview.updates.length)} onClick={() => void run()}>
              {busy && progress ? `${progress} / ${preview.ok.length}`
                : preview.updates.length ? t('import.save', { add: preview.ok.length, upd: preview.updates.length }) : t('import.run', { n: preview.ok.length })}
            </Button>
          </Card>
        )}
      </div>
    </>
  );
}
