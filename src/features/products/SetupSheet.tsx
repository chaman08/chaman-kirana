/**
 * Finish one new item: barcode, photo, name, prices. Used while a bill is checked (the item does not exist yet) and
 * afterwards from "Needs details". Where things are saved is up to the screen that opens it.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BarcodeCacheRow, Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { isValidGs1 } from '../../lib/barcode';
import { guessBrand, guessCategory } from '../../lib/guess';
import { formatINR, type Paise } from '../../lib/money';
import { siteTitle, suggestionText } from '../../lib/openFoodFacts';
import { Scanner } from '../../scanner/Scanner';
import { useWedgeScanner } from '../../scanner/useWedgeScanner';
import { lookupBarcode } from '../../services/barcodeLookup';
import { displayName, findByBarcode, listCategories, listProducts } from '../../services/productService';
import { Select } from '../../ui/inputs';
import { Button, Card, Field, IconButton, Sheet, Toggle } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { MoneyBox, TextBox } from '../billscan/inputs';
import { PhotoCrop } from './PhotoCrop';
import './setupStrings';

/** brand / category undefined: nobody has said anything yet, so the app guesses. */
export interface SetupValue {
  name: string; brand?: string; category?: string | null; mrp: Paise | null; sell: Paise | null; barcode: string; own: boolean; isPublic: boolean;
}
export type FullValue = SetupValue & { brand: string; category: string | null };

interface Props {
  title: string;
  initial: SetupValue;
  /** The item itself, if it exists already: its own barcode is no clash. */
  productId?: string;
  ownCode?: string | null;
  cost: Paise | null;
  picture?: ReactNode;
  photo: { blob: Blob; off: boolean } | null;
  /** A photo that is only in the cloud. */
  photoSrc?: string | null;
  last: boolean;
  onPhoto: (photo: Blob | null, off: boolean) => Promise<void>;
  /** Every change, for screens that save while typing. */
  onChange?: (change: Partial<SetupValue>) => void;
  /** Name of another new item that already has this barcode. */
  clash?: (code: string) => string | null;
  /** "It is an item I already have." Missing: the item exists by now, so that cannot be chosen any more. */
  onExisting?: (p: Product) => void;
  /** done false: "Finish later". Throws with a message if it cannot be saved. */
  onSave: (v: FullValue, done: boolean) => Promise<void>;
  onClose: () => void;
}

export function SetupSheet(p: Props) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [v, setV] = useState(p.initial);
  const [typed, setTyped] = useState('');
  const [scan, setScan] = useState(false);
  const [crop, setCrop] = useState<{ file: Blob; off: boolean } | null>(null);
  const [taken, setTaken] = useState<Product | string | null>(null);
  const [found, setFound] = useState<BarcodeCacheRow | null>(null);
  const [looking, setLooking] = useState(false);
  const [loading, setLoading] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null), gallery = useRef<HTMLInputElement>(null);
  const shop = useLiveQuery(async () => ({ categories: await listCategories(), products: await listProducts() }), []);

  const blob = p.photo?.blob;
  useEffect(() => {
    if (!blob) { setSrc(null); return; }
    const u = URL.createObjectURL(blob);
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  useEffect(() => {
    setFound(null);
    if (!v.barcode) return;
    let alive = true;
    setLooking(true);
    void lookupBarcode(v.barcode).catch(() => null).then((r) => { if (alive) { setFound(r); setLooking(false); } });
    return () => { alive = false; setLooking(false); };
  }, [v.barcode]);

  const set = (change: Partial<SetupValue>) => { setV((x) => ({ ...x, ...change })); p.onChange?.(change); };
  const brand = v.brand ?? (shop ? guessBrand(v.name, shop.products) : '');
  const category = v.category !== undefined ? v.category : shop ? guessCategory(v.name, shop.products, shop.categories) : null;

  const addCode = async (raw: string) => {
    const code = raw.trim().toUpperCase();
    if (!code) return;
    setTaken(null); setScan(false);
    const owner = await findByBarcode(code);
    if (owner && owner.id !== p.productId) { setTaken(owner); return; }
    const other = p.clash?.(code);
    if (other) { setTaken(other); return; }
    setTyped('');
    set({ barcode: code, own: false });
  };
  const type = () => {
    // only numbers of these lengths carry a check digit, so only those can be checked
    if (/^(\d{8}|\d{12}|\d{13})$/.test(typed) && !isValidGs1(typed)) { toast(t('su.badCode'), 'error'); return; }
    void addCode(typed);
  };
  useWedgeScanner((c) => void addCode(c), !crop);

  const pick = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (file) setCrop({ file, off: false });
  };
  const fetchPhoto = async () => {
    setLoading(true);
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const res = await fetch(found!.image_url, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      const file = await res.blob();
      if (!res.ok || !file.type.startsWith('image/')) throw new Error('no photo');
      setCrop({ file, off: true });
    } catch { toast(t('su.photoFailed'), 'error'); } finally { clearTimeout(timer); setLoading(false); }
  };

  const errors = {
    name: v.name.trim() ? null : t('su.needName'),
    sell: !v.sell ? t('su.needSell') : v.mrp && v.sell > v.mrp ? t('su.aboveMrp') : null,
  };
  const save = async (done: boolean) => {
    if (done) { setTried(true); if (errors.name || errors.sell) return; }
    setBusy(true);
    try { await p.onSave({ ...v, brand, category }, done); } catch (e) { toast((e as Error).message, 'error'); }
    setBusy(false);
  };
  const name = found ? suggestionText(found) : '';

  if (crop) {
    return (
      <Sheet open onClose={() => setCrop(null)} title={t('su.photo')}>
        <PhotoCrop file={crop.file} onCancel={() => setCrop(null)} onDone={async (b) => { await p.onPhoto(b, crop.off); setCrop(null); }} />
      </Sheet>
    );
  }
  const shown = src ?? p.photoSrc;
  return (
    <Sheet open onClose={p.onClose} title={p.title}>
      <div className="flex flex-col gap-3" data-testid="setup">
        {p.picture}
        <Card className="flex flex-col gap-3">
          <h3 className="text-lg font-bold">{t('su.barcode')}</h3>
          {v.barcode ? (
            <div className="flex items-center justify-between rounded-xl bg-green-50 px-3 py-1 text-green-950 ring-1 ring-green-700/30">
              <span className="tabular text-lg font-semibold" data-testid="setup-code">{v.barcode}</span>
              <IconButton icon="x" label={t('su.remove')} onClick={() => set({ barcode: '' })} />
            </div>
          ) : (
            <>
              {scan ? <Scanner className="h-56 rounded-xl" onScan={(c) => void addCode(c)} onClose={() => setScan(false)} />
                : <Button big variant="secondary" icon="scan" onClick={() => setScan(true)}>{t('su.scan')}</Button>}
              <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); type(); }}>
                <Field className="min-w-0 flex-1" label={t('su.type')} value={typed} inputMode="numeric" autoComplete="off" onChange={(e) => setTyped(e.target.value.trim())} />
                <Button type="submit" variant="secondary" className="h-14" disabled={!typed}>{t('su.use')}</Button>
              </form>
              {p.ownCode ? <p className="font-semibold">{t('su.ownHas', { code: p.ownCode })}</p>
                : <Toggle label={t('su.own')} hint={t('su.ownHint')} checked={v.own} onChange={(own) => set({ own })} />}
              {!v.own && !p.ownCode && <p className="text-sm text-gray-700">{t('su.barcodeHint')}</p>}
            </>
          )}
          {taken && (
            <div role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-700/40">
              <p className="font-semibold">{typeof taken === 'string' ? t('su.belongsLine', { name: taken }) : t('su.belongs', { name: displayName(taken, lang) })}</p>
              {typeof taken !== 'string' && p.onExisting && (
                <Button variant="secondary" className="mt-2 w-full" onClick={() => p.onExisting!(taken)}>{t('su.itIs', { name: displayName(taken, lang) })}</Button>
              )}
            </div>
          )}
          {looking && <p role="status" className="text-sm text-gray-700">{t('su.looking')}</p>}
          {found && (
            <div className="flex gap-3 rounded-xl bg-blue-50 p-3 text-blue-950" data-testid="setup-found">
              {found.image_url && <img src={found.image_url} alt="" referrerPolicy="no-referrer" className="h-20 w-20 shrink-0 rounded-lg bg-white object-contain" />}
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <p><span className="block text-sm">{t('su.found')}</span><b className="break-words">{name}</b></p>
                {name && name !== v.name && <Button variant="secondary" onClick={() => set({ name, ...(found.brand && { brand: found.brand }) })}>{t('su.useName')}</Button>}
                {found.image_url && !p.photo && <Button variant="secondary" disabled={loading} onClick={() => void fetchPhoto()}>{t(loading ? 'common.loading' : 'su.usePhoto')}</Button>}
                <p className="text-xs">
                  {t('su.credit', { site: siteTitle(found.source) })} ·{' '}
                  <a className="underline" href={`https://world.${found.source}.org/product/${found.barcode}`} target="_blank" rel="noreferrer">ODbL / CC BY-SA</a>
                </p>
              </div>
            </div>
          )}
        </Card>

        <Card className="flex flex-col gap-3">
          <h3 className="text-lg font-bold">{t('su.photo')}</h3>
          {shown ? (
            <div className="flex items-center gap-3">
              <img src={shown} alt={t('su.photoOf')} className="h-28 w-28 rounded-xl object-cover ring-1 ring-black/10" />
              <Button variant="ghost" className="text-red-700" icon="trash" onClick={() => void p.onPhoto(null, false)}>{t('su.removePhoto')}</Button>
            </div>
          ) : <p className="text-sm text-gray-700">{t('su.photoHint')}</p>}
          {p.photo?.off && <p className="text-xs text-gray-700">{t('su.photoCredit')}</p>}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => camera.current?.click()}>{t('su.take')}</Button>
            <Button variant="secondary" onClick={() => gallery.current?.click()}>{t('su.choose')}</Button>
          </div>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pick(e.target)} />
          <input ref={gallery} type="file" accept="image/*" className="hidden" data-testid="setup-photo" onChange={(e) => pick(e.target)} />
        </Card>

        <Card className="flex flex-col gap-3">
          <TextBox label={t('su.name')} value={v.name} onSave={(x) => set({ name: x })} error={tried ? errors.name : null} />
          <TextBox label={t('su.brand')} value={brand} onSave={(x) => set({ brand: x })} />
          <div>
            <Select label={t('su.category')} value={category ?? ''} onChange={(e) => set({ category: e.target.value || null })}>
              <option value="">{t('items.noCategory')}</option>
              {shop?.categories.map((c) => <option key={c.id} value={c.id}>{lang === 'hi' && c.name_hi ? c.name_hi : c.name_en}</option>)}
            </Select>
            {v.category === undefined && category && <p className="mt-1 text-sm text-gray-700">{t('su.guess')}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <MoneyBox label={t('su.mrp')} value={v.mrp} onSave={(mrp) => set({ mrp, ...(v.sell === v.mrp && { sell: mrp }) })} />
            <MoneyBox label={t('su.sell')} value={v.sell} onSave={(sell) => set({ sell })} error={tried || v.sell ? errors.sell : null} />
          </div>
          {!!p.cost && <p className="text-sm text-gray-700">{t('su.cost', { amt: formatINR(p.cost) })}</p>}
          <Toggle label={t('su.online')} checked={v.isPublic} onChange={(isPublic) => set({ isPublic })} />
        </Card>
        <Button big icon="check" disabled={busy} onClick={() => void save(true)}>{t(p.last ? 'su.doneLast' : 'su.done')}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void save(false)}>{t('su.skip')}</Button>
      </div>
    </Sheet>
  );
}
