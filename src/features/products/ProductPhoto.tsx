/**
 * "Photo for the customer app" on an item. The photo is shrunk on this phone (~400 px, a few KB), uploaded to the
 * shop's folder in Supabase Storage, and its path saved on the item, which syncs like any other change.
 * Loaded only when cloud backup is on (it needs the Supabase library).
 */
import { useRef, useState } from 'react';
import type { Product } from '../../db/types';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { shrinkImage } from '../../lib/image';
import { updateProduct } from '../../services/productService';
import { getLink, syncNow } from '../../sync/engine';
import { friendlyError, supabase, supabaseCloud } from '../../sync/supabaseCloud';
import { Button, Card } from '../../ui/kit';
import { useToast } from '../../ui/toast';

registerStrings({
  'ph.title': 'Photo for the customer app',
  'ph.hint': 'Optional. A clear photo of the pack on a plain background. It is made small on this phone before upload.',
  'ph.add': 'Take or choose photo',
  'ph.change': 'Change photo',
  'ph.remove': 'Remove photo',
  'ph.saved': 'Photo saved. Customers see it after the next sync.',
  'ph.removed': 'Photo removed.',
  'ph.busy': 'Uploading…',
}, {
  'ph.title': 'ग्राहक ऐप के लिए फ़ोटो',
  'ph.hint': 'ज़रूरी नहीं। सादे पीछे वाले हिस्से पर पैक की साफ़ फ़ोटो। अपलोड से पहले इसी फ़ोन पर छोटी की जाती है।',
  'ph.add': 'फ़ोटो लें या चुनें',
  'ph.change': 'फ़ोटो बदलें',
  'ph.remove': 'फ़ोटो हटाएँ',
  'ph.saved': 'फ़ोटो सेव हो गई। अगले सिंक के बाद ग्राहकों को दिखेगी।',
  'ph.removed': 'फ़ोटो हटा दी गई।',
  'ph.busy': 'अपलोड हो रहा है…',
});

const BUCKET = 'product-images';
const base = import.meta.env.VITE_SUPABASE_URL as string | undefined;
export const photoUrl = (path: string) => `${base}/storage/v1/object/public/${BUCKET}/${encodeURI(path)}`;

export default function ProductPhoto({ product }: { product: Product }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const path = product.image_path ?? null;

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast(await fn());
      void syncNow(supabaseCloud).catch(() => undefined);
    } catch (e) { toast(friendlyError(e), 'error'); } finally { setBusy(false); }
  };
  const removeOld = async (old: string | null) => {
    if (old) await supabase().storage.from(BUCKET).remove([old]).catch(() => undefined);
  };

  const upload = (file: File) => run(async () => {
    const link = await getLink();
    if (!link) throw new Error('Cloud backup is not on');
    const blob = await shrinkImage(file);
    const name = `${link.shop_id}/${product.id}-${Date.now().toString(36)}.jpg`;
    const { error } = await supabase().storage.from(BUCKET).upload(name, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
    if (error) throw new Error(error.message);
    await updateProduct(product.id, { image_path: name });
    await removeOld(path);
    return t('ph.saved');
  });

  return (
    <Card className="flex flex-col gap-2">
      <h2 className="text-lg font-bold">{t('ph.title')}</h2>
      <div className="flex items-center gap-3">
        {path
          ? <img src={photoUrl(path)} alt={lang === 'hi' ? product.name_hi || product.name_en : product.name_en} width={96} height={96}
              className="h-24 w-24 rounded-xl object-cover ring-1 ring-black/10" data-testid="ph-img" />
          : <p className="text-sm text-gray-700">{t('ph.hint')}</p>}
      </div>
      <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={path ? t('ph.change') : t('ph.add')}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" icon="upload" disabled={busy} onClick={() => input.current?.click()}>{busy ? t('ph.busy') : path ? t('ph.change') : t('ph.add')}</Button>
        {path && (
          <Button variant="ghost" className="text-red-700" disabled={busy}
            onClick={() => void run(async () => { await updateProduct(product.id, { image_path: null }); await removeOld(path); return t('ph.removed'); })}>
            {t('ph.remove')}
          </Button>
        )}
      </div>
    </Card>
  );
}
