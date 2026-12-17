/** Full-screen camera for a bill page: frame to fit it in, torch, shutter. The phone's own camera app is always one tap away. */
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/i18n';
import { startCamera, type CameraError, type CameraHandle } from '../../scanner/engine';
import { Icon } from '../../ui/Icon';
import { freeCanvas, toJpeg } from './picture';

type PhotoTaker = new (track: MediaStreamTrack) => { takePhoto(): Promise<Blob> };

/** A real photo where the browser can take one (much sharper than the live picture), otherwise the live picture itself. */
async function shoot(video: HTMLVideoElement, cam: CameraHandle): Promise<Blob> {
  const track = cam.stream.getVideoTracks()[0];
  const Taker = (window as unknown as { ImageCapture?: PhotoTaker }).ImageCapture;
  if (track && Taker) {
    try {
      return await Promise.race([
        new Taker(track).takePhoto(),
        new Promise<never>((_, no) => setTimeout(() => no(new Error('slow')), 5000)),
      ]);
    } catch { /* some phones refuse, for example while the torch is on: use the live picture */ }
  }
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext('2d')!.drawImage(video, 0, 0);
  const b = await toJpeg(c, 0.95);
  freeCanvas(c);
  return b;
}

export function BillCamera({ onPhoto, onClose }: { onPhoto: (b: Blob) => void; onClose: () => void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const cam = useRef<CameraHandle | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<CameraError | null>(null);
  const [torch, setTorch] = useState(false);
  const [torchOk, setTorchOk] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    void startCamera(video.current!, { width: 3840, height: 2160 }).then((h) => {
      if (gone) { h.stop(); return; }
      cam.current = h;
      setTorchOk(h.torchSupported);
      setReady(true);
    }).catch((e: { kind?: CameraError }) => { if (!gone) setError(e.kind ?? 'other'); });
    return () => { gone = true; cam.current?.stop(); cam.current = null; };
  }, []);

  const take = async () => {
    if (!cam.current || busy) return;
    setBusy(true);
    try { onPhoto(await shoot(video.current!, cam.current)); } catch { setError('other'); } finally { setBusy(false); }
  };
  const round = 'flex h-14 w-14 items-center justify-center rounded-full';
  return (
    <div role="dialog" aria-modal="true" aria-label={t('bs.cam')} className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <p className="p-3 text-center text-lg font-semibold">{t('bs.camHint')}</p>
      <div className="relative min-h-0 flex-1">
        <video ref={video} className="h-full w-full object-contain" muted playsInline aria-label={t('scan.camera')} />
        {ready && !error && <div className="pointer-events-none absolute inset-3 rounded-xl border-4 border-dashed border-white/80" />}
        {!ready && !error && <p className="absolute inset-0 flex items-center justify-center">{t('scan.starting')}</p>}
        {error && <p role="alert" className="absolute inset-0 flex items-center justify-center p-6 text-center text-lg font-semibold">{t(`scan.err.${error}`)}</p>}
      </div>
      <div className="grid grid-cols-3 items-center justify-items-center p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <button type="button" onClick={onClose} aria-label={t('common.close')} className={`${round} bg-white/20`}><Icon name="x" /></button>
        <button type="button" onClick={() => void take()} disabled={!ready || busy} aria-label={t('bs.shoot')}
          className="h-20 w-20 rounded-full border-4 border-black bg-white ring-4 ring-white active:bg-gray-400 disabled:opacity-40" />
        {torchOk ? (
          <button type="button" aria-label={t('scan.torch')} aria-pressed={torch} className={`${round} ${torch ? 'bg-accent text-black' : 'bg-white/20'}`}
            onClick={() => void cam.current?.setTorch(!torch).then((ok) => { if (ok) setTorch(!torch); })}><Icon name="torch" /></button>
        ) : <span />}
        <button type="button" onClick={() => file.current?.click()} className="col-span-3 mt-3 min-h-12 px-4 font-semibold underline">{t('bs.phoneCam')}</button>
        <input ref={file} type="file" accept="image/*" capture="environment" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPhoto(f); }} />
      </div>
    </div>
  );
}
