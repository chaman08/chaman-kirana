import { useLiveQuery } from 'dexie-react-hooks';
import { useLocation, useParams, useSearch } from 'wouter';
import { db } from '../../db/db';
import { useI18n } from '../../i18n/i18n';
import { PageHeader } from '../../ui/kit';
import { ProductForm } from './ProductForm';

export function ProductNewPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const barcode = new URLSearchParams(useSearch()).get('barcode') ?? undefined;
  return (
    <>
      <PageHeader title={t('items.add')} onBack={() => navigate('/')} />
      <ProductForm initialBarcode={barcode} onSaved={(p) => navigate(`/${p.id}`, { replace: true })} />
    </>
  );
}

export function ProductEditPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const product = useLiveQuery(() => db().products.get(id), [id]);
  if (!product) return null;
  return (
    <>
      <PageHeader title={t('items.edit')} onBack={() => navigate(`/${id}`)} />
      <ProductForm product={product} onSaved={() => navigate(`/${id}`, { replace: true })} />
    </>
  );
}
