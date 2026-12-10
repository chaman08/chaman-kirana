import { useI18n } from '../i18n/i18n';

/**
 * Customer-facing route group (/shop). Not built yet. See ARCHITECTURE.md.
 * It will reuse src/services/* through a Supabase-backed client and its own minimal layout.
 */
export default function ShopLayout() {
  const { t } = useI18n();
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-3xl font-bold">{t('app.name')}</h1>
      <p className="text-lg text-gray-700">{t('shop.comingSoon')}</p>
    </main>
  );
}
