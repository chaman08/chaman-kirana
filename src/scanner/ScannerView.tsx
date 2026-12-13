import { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { getDecoder, startCamera, type CameraError, type CameraHandle } from './engine';
export type { CameraError };
import { scanFeedback } from './feedback';

export interface ScannerLabels {
  camera: string; paused: string; starting: string; torch: string; close: string;
  err: Record<CameraError, string>;
}

/**
 * Live camera scanner (no app text inside: both the owner and the customer app pass their own words). Stays open after each scan (continuous mode).
 * The same barcode is not reported again while it stays in front of the camera;
 * take it away for a moment and show it again to add it again.
 */
export function ScannerView({ labels, onScan, paused = false, onClose, className = 'h-[34dvh]' }: {
  labels: ScannerLabels;
  onScan: (code: string, format: string) => void;
  paused?: boolean;
  onClose?: () => void;
  className?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const cam = useRef<CameraHandle | null>(null);
  const [error, setError] = useState<CameraError | null>(null);
  const [ready, setReady] = useState(false);
  const [torch, setTorch] = useState(false);
  const [torchOk, setTorchOk] = useState(false);
  const [flash, setFlash] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastCode = '';
    let lastSeen = 0;

    (async () => {
      try {
        const v = video.current!;
        const [handle, decoder] = await Promise.all([startCamera(v), getDecoder()]);
        if (stopped) { handle.stop(); return; }
        cam.current = handle;
        setTorchOk(handle.torchSupported);
        setReady(true);
        const interval = decoder.kind === 'native' ? 120 : 250;
        const tick = async () => {
          if (stopped) return;
          if (!pausedRef.current && v.readyState >= 2 && document.visibilityState === 'visible') {
            try {
              const found = await decoder.detect(v);
              const now = performance.now();
              const hit = found[0];
              if (hit && hit.code) {
                const repeat = hit.code === lastCode && now - lastSeen < 1500;
                lastCode = hit.code;
                lastSeen = now;
                if (!repeat && !stopped && !pausedRef.current) {
                  scanFeedback('ok');
                  setFlash(true);
                  setTimeout(() => setFlash(false), 180);
                  onScanRef.current(hit.code.trim(), hit.format);
                }
              }
            } catch { /* frame not ready */ }
          }
          timer = setTimeout(() => void tick(), interval);
        };
        void tick();
      } catch (e) {
        setError(((e as { kind?: CameraError }).kind) ?? 'other');
      }
    })();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      cam.current?.stop();
      cam.current = null;
    };
  }, []);

  const toggleTorch = async () => {
    if (!cam.current) return;
    const ok = await cam.current.setTorch(!torch);
    if (ok) setTorch(!torch);
  };

  return (
    <div className={`relative w-full overflow-hidden bg-black ${className}`}>
      <video ref={video} className="h-full w-full object-cover" muted playsInline aria-label={labels.camera} />
      {ready && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className={`relative h-2/5 w-4/5 rounded-xl border-4 transition-colors ${flash ? 'border-green-400 bg-green-400/20' : 'border-white/80'}`}>
            <div className="absolute inset-x-2 top-1/2 h-0.5 bg-red-500/80" />
          </div>
        </div>
      )}
      {paused && ready && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-lg font-semibold text-white">{labels.paused}</div>
      )}
      {!ready && !error && <div className="absolute inset-0 flex items-center justify-center text-white">{labels.starting}</div>}
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-white" role="alert">
          <Icon name="alert" size={32} />
          <p className="text-lg font-semibold">{labels.err[error]}</p>
        </div>
      )}
      <div className="absolute right-2 top-2 flex gap-2">
        {torchOk && (
          <button type="button" onClick={() => void toggleTorch()} aria-pressed={torch} aria-label={labels.torch}
            className={`flex h-12 w-12 items-center justify-center rounded-full ${torch ? 'bg-accent text-black' : 'bg-black/60 text-white'}`}>
            <Icon name="torch" />
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} aria-label={labels.close}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white">
            <Icon name="x" />
          </button>
        )}
      </div>
    </div>
  );
}
