import { beepEnabled } from '../services/device';

let ctx: AudioContext | null = null;

/** Short beep + vibration on a successful scan. */
export function scanFeedback(kind: 'ok' | 'error' = 'ok'): void {
  try { navigator.vibrate?.(kind === 'ok' ? 60 : [80, 60, 80]); } catch { /* not supported */ }
  if (!beepEnabled()) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = kind === 'ok' ? 1900 : 300;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    const t = ctx.currentTime;
    osc.start(t);
    osc.stop(t + (kind === 'ok' ? 0.08 : 0.25));
  } catch { /* audio blocked */ }
}
