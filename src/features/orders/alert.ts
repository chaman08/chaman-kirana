/**
 * New order alert: loud, repeated, and with vibration, so it is noticed in a busy shop.
 * Browsers only allow sound after the person has touched the page once; the owner always has (PIN, billing),
 * so we unlock audio on the first touch.
 */
let ctx: AudioContext | null = null;

export function unlockAudioOnFirstTouch() {
  const unlock = () => {
    try { ctx ??= new AudioContext(); void ctx.resume(); } catch { /* no audio */ }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

/** Three rising tones, played twice (about 2 seconds), plus a long vibration pattern. */
export function newOrderAlert() {
  try { navigator.vibrate?.([500, 200, 500, 200, 500]); } catch { /* not supported */ }
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.05;
    [0, 1].forEach((round) => [660, 880, 1320].forEach((f, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'square';
      osc.frequency.value = f;
      const at = t0 + round * 1.1 + i * 0.3;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.6, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(at);
      osc.stop(at + 0.27);
    }));
  } catch { /* audio blocked */ }
}
