/**
 * Minimal one-page PDF containing a single JPEG image (the receipt drawn on a canvas).
 * Drawing on canvas lets Hindi names render with the phone's own fonts, with no heavy PDF/font library.
 */
export function jpegToPdf(jpeg: Uint8Array, imgW: number, imgH: number, pageWidthMm: number): Uint8Array {
  const ptPerMm = 72 / 25.4;
  const W = +(pageWidthMm * ptPerMm).toFixed(2);
  const H = +((pageWidthMm * imgH) / imgW * ptPerMm).toFixed(2);
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === 'string' ? enc.encode(b) : b;
    chunks.push(bytes);
    pos += bytes.length;
  };
  const obj = (n: number, body: string | (() => void)) => {
    offsets[n] = pos;
    if (typeof body === 'string') push(`${n} 0 obj\n${body}\nendobj\n`);
    else { push(`${n} 0 obj\n`); body(); push('\nendobj\n'); }
  };
  push('%PDF-1.4\n%');
  push(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // binary marker bytes, as the PDF spec recommends
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, () => {
    push(`<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
    push(jpeg);
    push('\nendstream');
  });
  const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = pos;
  push(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => String(offsets[n]).padStart(10, '0') + ' 00000 n \n').join('')}`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(pos);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
