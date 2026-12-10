import qrcode from 'qrcode-generator';

/** QR code as an SVG string that scales to its container. */
export function qrSvg(text: string, ecc: 'L' | 'M' | 'Q' | 'H' = 'M'): string {
  const qr = qrcode(0, ecc);
  qr.addData(text, 'Byte');
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
