/** More → Bill reader: download it on Wi-Fi before it is needed, choose the language, or remove it again. */
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { Button, Card, PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { Progress } from './Progress';
import { downloadReader, getReaderLang, missingFiles, ReadError, removeReader, setReaderLang } from './reader';
import { downloadMB, type ReaderFileName, type ReaderLang } from './readerFiles';
import './strings';

export default function ReaderPage() {
  const { t } = useI18n();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [lang, setLang] = useState(getReaderLang());
  const [missing, setMissing] = useState<ReaderFileName[] | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const stop = useRef<AbortController | null>(null);

  const look = () => missingFiles(lang).then(setMissing);
  useEffect(() => { void look(); }, [lang]);
  useEffect(() => () => stop.current?.abort(), []);

  const download = async () => {
    const ctrl = new AbortController();
    stop.current = ctrl;
    setShare(0);
    try { await downloadReader(lang, ctrl.signal, setShare); } catch (e) {
      if (!ctrl.signal.aborted) toast(t(e instanceof ReadError ? `bs.err.${e.code}` : 'bs.err.full'), 'error');
    }
    if (stop.current !== ctrl) return;
    setShare(null);
    await look();
  };
  const choose = (l: ReaderLang) => { setReaderLang(l); setLang(l); };

  return (
    <>
      <PageHeader title={t('bs.reader')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        <p className="px-1 text-gray-700">{t('bs.readerHint')}</p>
        <Card>
          <p className="mb-2 font-semibold" id="reader-lang">{t('bs.readerLang')}</p>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="reader-lang">
            {(['eng', 'eng+hin'] as const).map((l) => (
              <button key={l} type="button" aria-pressed={lang === l} disabled={share !== null} onClick={() => choose(l)}
                className={`h-12 rounded-xl px-4 font-semibold ring-2 ${lang === l ? 'bg-brand text-white ring-brand' : 'bg-white ring-gray-300'}`}>
                {t(l === 'eng' ? 'bs.langEn' : 'bs.langHi')}
              </button>
            ))}
          </div>
          <p className="mt-2 text-sm text-gray-700">{t('bs.langHint')}</p>
        </Card>
        {share !== null ? (
          <Progress label={t('bs.downloading')} share={share} onStop={() => stop.current?.abort()} />
        ) : missing && (missing.length ? (
          <Button big icon="download" onClick={() => void download()}>{t('bs.download', { n: downloadMB(missing) })}</Button>
        ) : (
          <Card className="flex flex-col gap-2">
            <p role="status" className="text-lg font-semibold text-green-800">{t('bs.readerReady')}</p>
            <Button variant="ghost" className="text-red-700" icon="trash" onClick={() => void removeReader().then(look)}>{t('bs.readerRemove')}</Button>
          </Card>
        ))}
      </div>
    </>
  );
}
