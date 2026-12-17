/**
 * "Photo for the customer app" on an item. The photo is cut to a square and made small on this phone, kept here, and
 * uploaded to the shop's folder in Supabase Storage: now if there is internet, otherwise with a later sync.
 * Loaded only when cloud backup is on.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import type { Product } from '../../db/types';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { isOffPhoto, photoOf, savePhoto } from '../../services/photoService';
import { photoUrl, removePhoto, uploadProductPhotos } from '../../sync/productPhotos';
import { Button, Card, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { PhotoCrop } from './PhotoCrop';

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

export default function ProductPhoto({ product }: { product: Product }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [crop, setCrop] = useState<File | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const local = useLiveQuery(() => photoOf(product.id), [product.id]);
  // a newer photo from another phone counts more than this phone's copy
  const mine = local && (!local.uploaded || local.path === product.image_path) ? local : undefined;
  const blob = mine?.blob;
  useEffect(() => {
    if (!blob) { setSrc(null); return; }
    const u = URL.createObjectURL(blob);
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  const shown = src ?? (product.image_path ? photoUrl(product.image_path) : null);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try { toast(await fn()); } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(false); }
  };
  const use = (photo: Blob) => {
    setCrop(null);
    return run(async () => {
      await savePhoto(product.id, photo, false);
      if (navigator.onLine) await uploadProductPhotos().catch(() => undefined); // otherwise with the next sync
      return t('ph.saved');
    });
  };

  return (
    <Card className="flex flex-col gap-2">
      <h2 className="text-lg font-bold">{t('ph.title')}</h2>
      <div className="flex items-center gap-3">
        {shown
          ? <img src={shown} alt={lang === 'hi' ? product.name_hi || product.name_en : product.name_en} width={96} height={96}
              className="h-24 w-24 rounded-xl object-cover ring-1 ring-black/10" data-testid="ph-img" />
          : <p className="text-sm text-gray-700">{t('ph.hint')}</p>}
        {isOffPhoto(mine?.path ?? product.image_path) && <p className="text-xs text-gray-700">{t('su.photoCredit')}</p>}
      </div>
      <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={shown ? t('ph.change') : t('ph.add')}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setCrop(f); }} />
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" icon="upload" disabled={busy} onClick={() => input.current?.click()}>{busy ? t('ph.busy') : shown ? t('ph.change') : t('ph.add')}</Button>
        {shown && (
          <Button variant="ghost" className="text-red-700" disabled={busy} onClick={() => void run(async () => { await removePhoto(product.id); return t('ph.removed'); })}>
            {t('ph.remove')}
          </Button>
        )}
      </div>
      <Sheet open={!!crop} onClose={() => setCrop(null)} title={t('su.photo')}>
        {crop && <PhotoCrop file={crop} onCancel={() => setCrop(null)} onDone={use} />}
      </Sheet>
    </Card>
  );
}
