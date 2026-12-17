import { useI18n } from '../../i18n/i18n';
import { Button, Card } from '../../ui/kit';
import './strings';

/** What is being done, how far it is (if known), and a way out. */
export function Progress({ label, share, onStop }: { label: string; share?: number; onStop: () => void }) {
  const { t } = useI18n();
  return (
    <Card className="flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p role="status" className="font-semibold">{label}</p>
        {share !== undefined && <progress aria-label={label} value={share} max={1} className="mt-2 block h-3 w-full accent-brand" />}
      </div>
      <Button variant="secondary" onClick={onStop}>{t('bs.stop')}</Button>
    </Card>
  );
}
