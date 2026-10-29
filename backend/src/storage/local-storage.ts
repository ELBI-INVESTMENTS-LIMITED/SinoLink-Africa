import { Controller, Get, Injectable, Logger, NotFoundException, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import { AppError } from '../common/app-error';
import { PresignedUpload, StorageAdapter } from './storage.adapter';

// Development storage on the local disk, for machines that cannot run MinIO. It speaks the same adapter contract as S3:
// uploads and downloads go through short-lived signed URLs, so the app and the rest of the API behave exactly as they
// do against a bucket. Never available in production.
export const LOCAL_ROUTE = 'dev-storage';

export function signToken(secret: string, parts: (string | number)[]): string {
  return createHmac('sha256', secret).update(parts.join('\n')).digest('hex');
}

function matches(secret: string, parts: (string | number)[], given: string | undefined): boolean {
  if (!given) return false;
  const want = Buffer.from(signToken(secret, parts));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}

@Injectable()
export class LocalStorageAdapter extends StorageAdapter {
  private readonly log = new Logger('Storage');
  readonly root: string;
  readonly secret: string;
  private readonly publicUrl: string;

  constructor(config: ConfigService) {
    super();
    if (process.env.NODE_ENV === 'production') throw new Error('STORAGE_DRIVER=local is for development only');
    this.root = path.resolve(config.get('LOCAL_STORAGE_DIR') ?? '.local-storage');
    this.secret = config.get<string>('JWT_ACCESS_SECRET') ?? 'dev-only-secret';
    this.publicUrl = (config.get<string>('PUBLIC_API_URL') ?? `http://localhost:${config.get('PORT') ?? 3000}`).replace(/\/$/, '');
    this.log.warn(`[DEV ONLY] storing files on disk at ${this.root}`);
  }

  // Resolves a key to a file inside the storage folder; anything that would step outside it is refused.
  fileFor(key: string): string {
    const file = path.resolve(this.root, key);
    if (!file.startsWith(this.root + path.sep)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'key', issue: 'invalid' }]);
    return file;
  }

  async presignUpload(key: string, contentType: string, maxBytes: number, ttlSeconds = 300): Promise<PresignedUpload> {
    const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
    return {
      url: `${this.publicUrl}/api/v1/${LOCAL_ROUTE}/upload`,
      fields: { key, 'Content-Type': contentType, maxBytes: String(maxBytes), expires: String(expires), signature: signToken(this.secret, ['up', key, contentType, maxBytes, expires]) },
    };
  }

  async presignDownload(key: string, ttlSeconds = 300): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
    const q = new URLSearchParams({ key, expires: String(expires), signature: signToken(this.secret, ['down', key, expires]) });
    return `${this.publicUrl}/api/v1/${LOCAL_ROUTE}/download?${q}`;
  }

  async head(key: string) {
    try {
      const file = this.fileFor(key);
      const [st, meta] = await Promise.all([fs.stat(file), fs.readFile(file + '.type', 'utf8').catch(() => undefined)]);
      return { size: st.size, contentType: meta };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  async read(key: string) {
    return fs.readFile(this.fileFor(key));
  }

  async write(key: string, body: Buffer, contentType: string) {
    const file = this.fileFor(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await Promise.all([fs.writeFile(file, body), fs.writeFile(file + '.type', contentType)]);
  }
}

// The two endpoints the signed URLs point at. They carry no login: the signature is the authority, as with a bucket.
@Controller(LOCAL_ROUTE)
export class LocalStorageController {
  constructor(private storage: StorageAdapter) {}

  private local(): LocalStorageAdapter {
    if (!(this.storage instanceof LocalStorageAdapter)) throw new NotFoundException();
    return this.storage;
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024 } }))
  async upload(@Req() req: any, @UploadedFile() file?: { buffer: Buffer }) {
    const s = this.local();
    const { key, 'Content-Type': contentType, maxBytes, expires, signature } = req.body ?? {};
    if (!matches(s.secret, ['up', key, contentType, maxBytes, expires], signature) || Number(expires) < Date.now() / 1000)
      throw new AppError('FORBIDDEN', 'This upload link is not valid or has expired.', 403);
    if (!file?.buffer?.length) throw new AppError('VALIDATION_FAILED', 'No file was sent.', 400, [{ field: 'file', issue: 'required' }]);
    if (file.buffer.length > Number(maxBytes)) throw new AppError('VALIDATION_FAILED', 'The file is too large.', 400, [{ field: 'file', issue: 'too_large' }]);
    await s.write(key, file.buffer, contentType);
    return { ok: true };
  }

  @Get('download')
  async download(@Query('key') key: string, @Query('expires') expires: string, @Query('signature') signature: string, @Res() res: any) {
    const s = this.local();
    if (!matches(s.secret, ['down', key, expires], signature) || Number(expires) < Date.now() / 1000)
      throw new AppError('FORBIDDEN', 'This link is not valid or has expired.', 403);
    const head = await s.head(key);
    if (!head) throw new NotFoundException();
    res.setHeader('Content-Type', head.contentType ?? 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(await s.read(key));
  }
}
