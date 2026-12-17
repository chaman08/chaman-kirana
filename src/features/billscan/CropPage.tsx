/** Drag the four corners onto the bill, turn it if needed, then it is straightened and cleaned. */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../../i18n/i18n';
import { FULL, turnQuad, validQuad, type Pt, type Quad } from '../../lib/billImage';
import type { NewPage } from '../../services/billPageService';
import { Button } from '../../ui/kit';
import { cleanPicture, drawPreview, guessTurn, openPicture } from './picture';

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] };

export function CropPage({ photo, quad: startQuad, turn: startTurn, onDone, onRetake, onError }: {
  photo: Blob;
  /** Adjusting a page again: where the corners were, and how it was turned. */
  quad?: Quad;
  turn?: number;
  onDone: (p: NewPage) => Promise<void>;
  /** Not given for uploaded files. */
  onRetake?: () => void;
  onError: (e: unknown) => void;
}) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const bmp = useRef<ImageBitmap | null>(null);
  const [quad, setQuad] = useState<Quad>(startQuad ?? FULL);
  const [turn, setTurn] = useState(startTurn ?? 0);
  const [auto, setAuto] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = useRef(onError);
  fail.current = onError;
  const again = startTurn !== undefined;

  useEffect(() => {
    let gone = false;
    void (async () => {
      try {
        const b = await openPicture(photo);
        if (gone) { b.close(); return; }
        bmp.current = b;
        if (!again) { const g = guessTurn(b); setTurn(g); setAuto(g !== 0); }
        setReady(true);
      } catch (e) { if (!gone) fail.current(e); }
    })();
    return () => { gone = true; bmp.current?.close(); bmp.current = null; };
  }, [photo, again]);
  useEffect(() => { if (ready && bmp.current && canvas.current) drawPreview(canvas.current, bmp.current, turn); }, [ready, turn]);

  const move = (i: number, p: Pt) => setQuad((q) => q.map((c, k) => (k === i ? { x: clamp(p.x), y: clamp(p.y) } : c)) as Quad);
  const drag = (i: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId);
    else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = box.current!.getBoundingClientRect();
    move(i, { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  };
  const key = (i: number) => (e: KeyboardEvent) => {
    const d = ARROWS[e.key];
    if (!d) return;
    e.preventDefault();
    move(i, { x: quad[i]!.x + d[0], y: quad[i]!.y + d[1] });
  };

  const ok = validQuad(quad);
  const use = async () => {
    if (!bmp.current || !ok || busy) return;
    setBusy(true);
    try {
      const c = await cleanPicture(bmp.current, quad, turn);
      await onDone({ kind: 'photo', original: photo, clean: c.blob, w: c.w, h: c.h, quad, turn, words: null });
    } catch (e) { fail.current(e); } finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col gap-3 px-3 pb-6">
      <p className="text-gray-700">{auto ? t('bs.turned') : t('bs.cropHint')}</p>
      {/* room around the picture, so corners at its very edge can still be grabbed */}
      <div className="flex justify-center rounded-xl bg-gray-800 p-7">
        <div ref={box} className="relative touch-none select-none">
          <canvas ref={canvas} data-testid="crop-canvas" className="block max-h-[56dvh] max-w-full" />
          {ready && (
            <>
              <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                <path fillRule="evenodd" fill="rgb(0 0 0 / 0.5)" d={`M0 0H1V1H0Z M${quad.map((p) => `${p.x} ${p.y}`).join(' L')}Z`} />
                <polygon points={quad.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={ok ? '#22c55e' : '#ef4444'} strokeWidth={3} vectorEffect="non-scaling-stroke" />
              </svg>
              {quad.map((p, i) => (
                <button key={i} type="button" aria-label={t(`bs.corner${i}`)} disabled={busy}
                  onPointerDown={drag(i)} onPointerMove={drag(i)} onKeyDown={key(i)}
                  style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                  className="absolute flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center">
                  <span className="h-7 w-7 rounded-full border-4 border-green-500 bg-white/60" />
                </button>
              ))}
            </>
          )}
        </div>
      </div>
      {!ok && <p role="alert" className="font-semibold text-red-700">{t('bs.badCorners')}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" icon="repeat" disabled={!ready || busy}
          onClick={() => { setTurn((n) => (n + 1) % 4); setQuad(turnQuad); }}>{t('bs.turn')}</Button>
        <Button variant="secondary" disabled={!ready || busy} onClick={() => setQuad(FULL)}>{t('bs.whole')}</Button>
      </div>
      <Button big icon="check" disabled={!ready || !ok || busy} onClick={() => void use()}>{busy ? t('bs.cleaning') : t('bs.use')}</Button>
      {onRetake && <Button variant="ghost" disabled={busy} onClick={onRetake}>{t('bs.retake')}</Button>}
    </div>
  );
}
