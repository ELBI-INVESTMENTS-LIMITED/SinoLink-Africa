import sharp from 'sharp';
import { AppError } from '../common/app-error';
import { ScannerAdapter, StorageAdapter } from './storage.module';

// Re-encoding drops EXIF (including GPS) and anything that is not really pixels; throws if the bytes are not an image.
export async function reencodeImage(input: Buffer, png: boolean, maxEdge = 1024): Promise<Buffer> {
  return sharp(input).rotate().resize(maxEdge, maxEdge, { fit: 'inside', withoutEnlargement: true }).toFormat(png ? 'png' : 'jpeg').toBuffer();
}

// Verifies an uploaded image object, scans it and replaces it with the re-encoded copy. Throws AppError on any failure.
export async function intakeImage(storage: StorageAdapter, scanner: ScannerAdapter, key: string, maxEdge = 1024) {
  if (!(await storage.head(key))) throw new AppError('UPLOAD_MISSING', 'The image was not uploaded.', 409);
  if ((await scanner.scan(key)) !== 'CLEAN') throw new AppError('UPLOAD_REJECTED', 'That image was rejected.', 422);
  const png = key.endsWith('.png');
  let clean: Buffer;
  try {
    clean = await reencodeImage(await storage.read(key), png, maxEdge);
  } catch {
    throw new AppError('UPLOAD_REJECTED', 'That file is not a valid image.', 422);
  }
  await storage.write(key, clean, png ? 'image/png' : 'image/jpeg');
}

// A PDF is scanned and checked for the PDF signature, but never re-encoded; the caller only ever offers it as a download.
export async function intakePdf(storage: StorageAdapter, scanner: ScannerAdapter, key: string) {
  if (!(await storage.head(key))) throw new AppError('UPLOAD_MISSING', 'The file was not uploaded.', 409);
  if ((await scanner.scan(key)) !== 'CLEAN') throw new AppError('UPLOAD_REJECTED', 'That file was rejected.', 422);
  const bytes = await storage.read(key);
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new AppError('UPLOAD_REJECTED', 'That file is not a valid PDF.', 422);
}
