/**
 * The files of the bill reader (Tesseract, open source) and where they are served: always our own site, never a CDN.
 * Also used by vite.config.ts, so nothing from the browser may be imported here.
 * When a file changes, change READER_DIR too: phones keep these files for good.
 */
export const READER_DIR = '/ocr/7.0.0/';
export const READER_CACHE = 'bill-reader';

export type ReaderLang = 'eng' | 'eng+hin';
export type Core = 'relaxedsimd-lstm' | 'simd-lstm' | 'lstm';

interface ReaderFile {
  /** Where the build takes it from. */
  from: string;
  /** Bytes in the file, for the progress bar. */
  size: number;
  /** Bytes that travel: the server compresses the scripts. */
  download: number;
}
export const READER_FILES = {
  'worker.min.js': { from: 'tesseract.js/dist/worker.min.js', size: 111_307, download: 34_000 },
  'tesseract-core-relaxedsimd-lstm.wasm.js': { from: 'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', size: 3_905_767, download: 1_467_000 },
  'tesseract-core-simd-lstm.wasm.js': { from: 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js', size: 3_899_472, download: 1_467_000 },
  'tesseract-core-lstm.wasm.js': { from: 'tesseract.js-core/tesseract-core-lstm.wasm.js', size: 3_896_484, download: 1_467_000 },
  'eng.traineddata.gz': { from: '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', size: 2_952_873, download: 2_952_873 },
  'hin.traineddata.gz': { from: '@tesseract.js-data/hin/4.0.0_best_int/hin.traineddata.gz', size: 1_389_692, download: 1_389_692 },
} satisfies Record<string, ReaderFile>;
export type ReaderFileName = keyof typeof READER_FILES;

export const coreFile = (core: Core) => `tesseract-core-${core}.wasm.js` as const;

/** What one phone needs: one of the three engines, and the languages chosen. */
export function filesFor(core: Core, lang: ReaderLang): ReaderFileName[] {
  return ['worker.min.js', coreFile(core), ...lang.split('+').map((l) => `${l as 'eng' | 'hin'}.traineddata.gz` as const)];
}
export const downloadMB = (files: ReaderFileName[]): string => (files.reduce((s, f) => s + READER_FILES[f].download, 0) / 1_000_000).toFixed(1);
