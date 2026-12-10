import { useI18n } from '../../i18n/i18n';
import { PageHeader } from '../../ui/kit';

export default function ReportsPage() {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={t('nav.reports')} />
      <p className="px-4 text-gray-700">{t('common.comingSoon')}</p>
    </>
  );
}
