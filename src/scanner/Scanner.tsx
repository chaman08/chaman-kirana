import { useI18n } from '../i18n/i18n';
import { ScannerView } from './ScannerView';

/** The owner app's scanner: the shared camera view with the owner app's words. */
export function Scanner(props: { onScan: (code: string, format: string) => void; paused?: boolean; onClose?: () => void; className?: string }) {
  const { t } = useI18n();
  return (
    <ScannerView {...props} labels={{
      camera: t('scan.camera'), paused: t('scan.paused'), starting: t('scan.starting'), torch: t('scan.torch'), close: t('common.close'),
      err: { denied: t('scan.err.denied'), 'no-camera': t('scan.err.no-camera'), insecure: t('scan.err.insecure'), other: t('scan.err.other') },
    }} />
  );
}
