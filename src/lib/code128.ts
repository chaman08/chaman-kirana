/**
 * Code 128 barcode encoder (code set B, plus set C for long digit runs) → bar widths → SVG.
 * Small enough to avoid a barcode library.
 */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104, START_C = 105, CODE_B = 100, CODE_C = 99, STOP = 106;

/** Symbol values for the text (start, data, checksum, stop). Printable ASCII only. */
export function code128Values(text: string): number[] {
  if (!/^[\x20-\x7e]+$/.test(text)) throw new Error('Code 128 label text must be plain English letters and numbers');
  const vals: number[] = [];
  let i = 0;
  let set: 'B' | 'C' = /^\d{4}/.test(text) && text.length >= 4 ? 'C' : 'B';
  vals.push(set === 'C' ? START_C : START_B);
  while (i < text.length) {
    const run = /^\d+/.exec(text.slice(i))?.[0] ?? '';
    if (set === 'B' && run.length >= 6) { set = 'C'; vals.push(CODE_C); }
    if (set === 'C') {
      if (run.length >= 2) { vals.push(Number(text.slice(i, i + 2))); i += 2; continue; }
      set = 'B'; vals.push(CODE_B);
    }
    vals.push(text.charCodeAt(i) - 32);
    i++;
  }
  let sum = vals[0]!;
  for (let k = 1; k < vals.length; k++) sum += vals[k]! * k;
  vals.push(sum % 103, STOP);
  return vals;
}

/** Module widths, alternating bar/space, starting with a bar. */
export function code128Widths(text: string): number[] {
  return code128Values(text).flatMap((v) => PATTERNS[v]!.split('').map(Number));
}

export function code128Svg(text: string, opts: { height?: number; module?: number; quiet?: number } = {}): string {
  const { height = 40, module = 1, quiet = 10 } = opts;
  const widths = code128Widths(text);
  let x = quiet;
  let rects = '';
  widths.forEach((w, idx) => {
    if (idx % 2 === 0) rects += `<rect x="${x * module}" y="0" width="${w * module}" height="${height}"/>`;
    x += w;
  });
  const total = (x + quiet) * module;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges">${rects}</svg>`;
}
