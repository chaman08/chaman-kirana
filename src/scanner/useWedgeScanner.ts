import { useEffect, useRef } from 'react';

/**
 * Bluetooth/USB barcode scanners act like a keyboard that types very fast and presses Enter.
 * This listens for ≥ 6 characters typed with < 80 ms between keys, ending in Enter.
 * People can't type that fast, so normal typing is not affected.
 * Timing uses each key's own timestamp, so a busy phone handling keys late doesn't break detection.
 */
export function useWedgeScanner(onScan: (code: string) => void, enabled = true): void {
  const buf = useRef('');
  const last = useRef(0);
  const cb = useRef(onScan);
  cb.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const now = e.timeStamp || performance.now();
      const gap = now - last.current;
      last.current = now;
      if (e.key === 'Enter') {
        const code = buf.current;
        buf.current = '';
        if (code.length >= 6 && gap < 80) {
          e.preventDefault();
          e.stopPropagation();
          // If the scanner typed into a text box, remove what it typed there.
          const el = document.activeElement;
          if (el instanceof HTMLInputElement && el.value.endsWith(code)) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            setter?.call(el, el.value.slice(0, -code.length));
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
          cb.current(code);
        }
        return;
      }
      if (e.key.length !== 1) return;
      if (gap > 80) buf.current = '';
      buf.current += e.key;
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [enabled]);
}
