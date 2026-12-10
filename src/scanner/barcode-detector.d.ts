// Shape Detection API (Chrome on Android). Not yet in TypeScript's DOM types.
interface DetectedBarcode {
  rawValue: string;
  format: string;
  boundingBox: DOMRectReadOnly;
}
interface BarcodeDetectorOptions { formats?: string[] }
declare class BarcodeDetector {
  constructor(options?: BarcodeDetectorOptions);
  static getSupportedFormats(): Promise<string[]>;
  detect(source: ImageBitmapSource): Promise<DetectedBarcode[]>;
}
interface Window { BarcodeDetector?: typeof BarcodeDetector }
