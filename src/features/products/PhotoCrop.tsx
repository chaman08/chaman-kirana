/** Cut a photo to a square: slide it with a finger, enlarge it with the slider. Arrow keys work too. */
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/i18n';
import { cropSquare } from '../../lib/image';
import { Button } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import './setupStrings';

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] };

export function PhotoCrop({ file, onDone, onCancel }: { file: Blob; onDone: (photo: Blob) => void | Promise<void>; onCancel: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [pic, setPic] = useState<{ w: number; h: number } | null>(null);
  /** 1: as large as fits without white edges. Below 1: more of the picture, with white edges. */
  const [zoom, setZoom] = useState(1);
  const [mid, setMid] = useState({ x: 0.5, y: 0.5 });
  const [busy, setBusy] = useState(false);
  const from = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  useEffect(() => { const u = URL.createObjectURL(file); setUrl(u); return () => URL.revokeObjectURL(u); }, [file]);

  const size = pic ? Math.min(pic.w, pic.h) / zoom : 1;
  /** Keeps the square on the picture; a side that is too short is centred. */
  const keep = (v: number, side: number) => (size >= side ? 0.5 : Math.min(1 - size / 2 / side, Math.max(size / 2 / side, v)));
  const at = pic ? { x: keep(mid.x, pic.w), y: keep(mid.y, pic.h) } : mid;
  const left = pic ? at.x * pic.w - size / 2 : 0, top = pic ? at.y * pic.h - size / 2 : 0;

  const use = async () => {
    setBusy(true);
    try { await onDone(await cropSquare(file, { x: left, y: top, size })); } catch { toast(t('su.badPhoto'), 'error'); setBusy(false); }
  };
  const pct = (n: number) => `${(n / size) * 100}%`;
  return (
    <div className="flex flex-col gap-3">
      <p>{t('su.cropHint')}</p>
      <div role="application" tabIndex={0} aria-label={t('su.crop')} data-testid="crop"
        className="relative mx-auto aspect-square w-full max-w-sm touch-none overflow-hidden rounded-xl bg-white ring-2 ring-brand"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = { px: e.clientX, py: e.clientY, x: at.x, y: at.y }; }}
        onPointerMove={(e) => {
          const f = from.current, width = e.currentTarget.clientWidth;
          if (f && pic) setMid({ x: f.x - ((e.clientX - f.px) / width) * (size / pic.w), y: f.y - ((e.clientY - f.py) / width) * (size / pic.h) });
        }}
        onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}
        onKeyDown={(e) => {
          const s = STEPS[e.key];
          if (!s || !pic) return;
          e.preventDefault();
          setMid({ x: at.x + (s[0] * size) / pic.w, y: at.y + (s[1] * size) / pic.h });
        }}>
        {url && (
          <img src={url} alt="" draggable={false} className="absolute max-w-none select-none"
            onLoad={(e) => setPic({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => { toast(t('su.badPhoto'), 'error'); onCancel(); }}
            style={pic ? { width: pct(pic.w), height: pct(pic.h), left: pct(-left), top: pct(-top) } : { opacity: 0 }} />
        )}
      </div>
      <label className="flex min-h-12 items-center gap-3 font-semibold">
        {t('su.zoom')}
        <input type="range" min={pic ? Math.min(pic.w, pic.h) / Math.max(pic.w, pic.h) : 1} max={4} step="any" value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))} className="h-11 flex-1" />
      </label>
      <Button big icon="check" disabled={!pic || busy} onClick={() => void use()}>{t('su.cropUse')}</Button>
      <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
    </div>
  );
}
