import { useState } from 'react';
import { useLocation } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { downloadText, parseCsv, toCsv } from '../../lib/csv';
import { previewImport, runImport, TEMPLATE_HEADER, TEMPLATE_ROWS, type ImportPreview } from '../../services/importService';
import { Button, Card, PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';

export default function ImportPage() {
  const { t } = useI18n();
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
    const n = await runImport(preview.ok, setProgress);
    setBusy(false);
    toast(t('import.done', { n }));
    navigate('/');
  };

  return (
    <>
      <PageHeader title={t('import.title')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3">
        <p className="text-gray-700">{t('import.hint')}</p>
        <Button variant="secondary" icon="download" onClick={() => downloadText('kirana-items-template.csv', toCsv([TEMPLATE_HEADER, ...TEMPLATE_ROWS]))}>
          {t('import.template')}
        </Button>
        <label className="flex min-h-16 cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 text-xl font-semibold text-white">
          {t('import.choose')} (.csv / .xlsx)
          <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ''; }} />
        </label>
        {preview && (
          <Card className="flex flex-col gap-2">
            <p className="text-lg font-semibold">
              {t('import.rows', { ok: preview.ok.length, bad: preview.errors.length, dup: preview.duplicates.length })}
            </p>
            {preview.errors.slice(0, 50).map((e) => (
              <p key={e.row} className="text-red-700">{t('import.row', { n: e.row })}: {e.problems.map((p) => t(p)).join(', ')}</p>
            ))}
            {preview.duplicates.slice(0, 20).map((d) => (
              <p key={d.row} className="text-gray-600">{t('import.row', { n: d.row })}: {d.barcode}</p>
            ))}
            <Button big disabled={busy || !preview.ok.length} onClick={() => void run()}>
              {busy && progress ? `${progress} / ${preview.ok.length}` : t('import.run', { n: preview.ok.length })}
            </Button>
          </Card>
        )}
      </div>
    </>
  );
}
