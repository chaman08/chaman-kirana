/**
 * Camera + barcode decoding.
 * Uses the browser's built-in BarcodeDetector (fast, no download) when it supports our formats,
 * otherwise loads the zxing decoder on demand.
 */
export interface Detection { code: string; format: string }
export interface Decoder { detect(video: HTMLVideoElement): Promise<Detection[]>; kind: 'native' | 'zxing' }

const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code'];

let decoderPromise: Promise<Decoder> | null = null;

export function getDecoder(): Promise<Decoder> {
  decoderPromise ??= createDecoder();
  return decoderPromise;
}

async function createDecoder(): Promise<Decoder> {
  const BD = window.BarcodeDetector;
  if (BD) {
    try {
      const supported = await BD.getSupportedFormats();
      const formats = NATIVE_FORMATS.filter((f) => supported.includes(f));
      if (formats.includes('ean_13') && formats.includes('code_128')) {
        const det = new BD({ formats });
        return {
          kind: 'native',
          async detect(video) {
            const found = await det.detect(video);
            return found.map((b) => ({ code: b.rawValue, format: b.format }));
          },
        };
      }
    } catch { /* fall through to zxing */ }
  }
  return createZxingDecoder();
}

async function createZxingDecoder(): Promise<Decoder> {
  const [{ BrowserMultiFormatReader }, lib] = await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
  const { BarcodeFormat, DecodeHintType, NotFoundException } = lib;
  const hints = new Map<import('@zxing/library').DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.QR_CODE,
    ]],
  ]);
  const reader = new BrowserMultiFormatReader(hints);
  const canvas = document.createElement('canvas');
  const c2d = canvas.getContext('2d', { willReadFrequently: true })!;
  return {
    kind: 'zxing',
    async detect(video) {
      const w = video.videoWidth, h = video.videoHeight;
      if (!w || !h) return [];
      // Decode a downscaled frame: much faster on cheap phones and still readable.
      const scale = Math.min(1, 800 / w);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      c2d.drawImage(video, 0, 0, canvas.width, canvas.height);
      try {
        const r = reader.decodeFromCanvas(canvas);
        return [{ code: r.getText(), format: BarcodeFormat[r.getBarcodeFormat()] ?? 'unknown' }];
      } catch (e) {
        if (e instanceof NotFoundException) return [];
        return [];
      }
    },
  };
}

export interface CameraHandle {
  stream: MediaStream;
  torchSupported: boolean;
  setTorch(on: boolean): Promise<boolean>;
  stop(): void;
}

export type CameraError = 'denied' | 'no-camera' | 'insecure' | 'other';

export async function startCamera(video: HTMLVideoElement, size = { width: 1280, height: 720 }): Promise<CameraHandle> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('insecure'), { kind: 'insecure' as CameraError });
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: size.width }, height: { ideal: size.height } },
    });
  } catch (e) {
    const name = (e as DOMException).name;
    const kind: CameraError = name === 'NotAllowedError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no-camera' : 'other';
    throw Object.assign(new Error(name), { kind });
  }
  video.srcObject = stream;
  video.setAttribute('playsinline', 'true');
  video.muted = true;
  await video.play().catch(() => {});
  const track = stream.getVideoTracks()[0]!;
  const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };
  if (caps.focusMode?.includes('continuous')) {
    await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
  }
  return {
    stream,
    torchSupported: !!caps.torch,
    async setTorch(on) {
      try {
        await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
        return true;
      } catch { return false; }
    },
    stop() {
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}
