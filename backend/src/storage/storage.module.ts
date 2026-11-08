import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { Socket } from 'net';
import { ConfigService } from '@nestjs/config';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { LocalStorageAdapter, LocalStorageController } from './local-storage';
import { PresignedUpload, StorageAdapter } from './storage.adapter';

export { PresignedUpload, StorageAdapter };

// Keys come from the environment for MinIO in development. In production they must come from the platform (a task
// role), so nothing is substituted there. In development with nothing configured, the docker-compose MinIO keys are
// used so signing still works offline, as it did before.
function staticCredentials(config: ConfigService) {
  const accessKeyId = config.get<string>('S3_ACCESS_KEY');
  const secretAccessKey = config.get<string>('S3_SECRET_KEY');
  if (accessKeyId && secretAccessKey) return { credentials: { accessKeyId, secretAccessKey } };
  if (process.env.NODE_ENV !== 'production' && !process.env.AWS_ACCESS_KEY_ID && !process.env.AWS_PROFILE)
    return { credentials: { accessKeyId: 'sinolink', secretAccessKey: 'sinolink-secret' } };
  return {};
}

@Injectable()
export class S3StorageAdapter extends StorageAdapter {
  private readonly log = new Logger('Storage');
  private readonly s3: S3Client;
  private readonly bucket: string;

  constructor(config: ConfigService) {
    super();
    this.bucket = config.get('S3_BUCKET') ?? 'sinolink-private';
    const style = config.get<string>('S3_UPLOAD_STYLE');
    this.putStyle = style ? style === 'put' : (config.get<string>('S3_ENDPOINT') ?? '').includes('r2.cloudflarestorage.com');
    this.s3 = new S3Client({
      region: config.get('S3_REGION') ?? 'us-east-1',
      endpoint: config.get('S3_ENDPOINT'),
      forcePathStyle: config.get('S3_FORCE_PATH_STYLE') !== 'false', // MinIO needs path style
      // Static keys are for MinIO in development. When none are set the SDK's default chain applies, which is how a
      // cloud task role supplies short-lived credentials; passing empty keys here would block that and break signing.
      ...staticCredentials(config),
    });
  }

  // R2 (and some other S3-compatible stores) cannot verify POST policies; they take a signed PUT instead. Set
  // S3_UPLOAD_STYLE=post|put to force one; by default an R2 endpoint uses PUT and everything else uses POST.
  private readonly putStyle: boolean;

  async presignUpload(key: string, contentType: string, maxBytes: number, ttlSeconds = 300): Promise<PresignedUpload> {
    if (this.putStyle) {
      const url = await getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }), {
        expiresIn: ttlSeconds,
        signableHeaders: new Set(['content-type']),
      });
      return { url, fields: {}, method: 'PUT', headers: { 'Content-Type': contentType } };
    }
    return createPresignedPost(this.s3, {
      Bucket: this.bucket,
      Key: key,
      Expires: ttlSeconds,
      Fields: { 'Content-Type': contentType },
      Conditions: [['content-length-range', 1, maxBytes], ['eq', '$Content-Type', contentType]],
    });
  }

  // Short-lived (default five minutes) per SDD 6.x; callers must authorise before asking.
  presignDownload(key: string, ttlSeconds = 300) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: ttlSeconds });
  }

  async read(key: string) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }

  async write(key: string, body: Buffer, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  async head(key: string) {
    try {
      const r = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: r.ContentLength ?? 0, contentType: r.ContentType };
    } catch (e) {
      if ((e as { name?: string }).name === 'NotFound') return null;
      this.log.error(`head ${key} failed: ${(e as Error).message}`);
      throw e;
    }
  }
}

// Malware scanning adapter (FR-KYC-02). The real scanner (ClamAV) is chosen later; until then the stub
// accepts any object that exists, so it must never be used in production.
export abstract class ScannerAdapter {
  abstract scan(key: string): Promise<'CLEAN' | 'INFECTED'>;
}

@Injectable()
export class StubScanner extends ScannerAdapter {
  private readonly log = new Logger('Scanner');
  async scan(key: string) {
    this.log.warn(`[DEV ONLY] stub scanner marked ${key} CLEAN without scanning`);
    return 'CLEAN' as const;
  }

}

@Injectable()
export class ClamAvScanner extends ScannerAdapter {
  constructor(private config: ConfigService, private storage: StorageAdapter) { super(); }
    async scan(key: string) {
      const host = this.config.get<string>('CLAMAV_HOST') ?? 'clamav';
      const port = Number(this.config.get<string>('CLAMAV_PORT') ?? 3310);
      const data = await this.storage.read(key);
      return new Promise<'CLEAN' | 'INFECTED'>((resolve, reject) => {
        const socket = new Socket();
        const chunks: Buffer[] = [];
        socket.setTimeout(30_000);
        socket.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        socket.on('error', reject);
        socket.on('timeout', () => { socket.destroy(); reject(new Error('ClamAV scan timed out')); });
        socket.on('close', () => {
          const result = Buffer.concat(chunks).toString('utf8');
          if (result.includes('OK')) resolve('CLEAN');
          else if (result.includes('FOUND')) resolve('INFECTED');
          else reject(new Error(`Unexpected ClamAV response for ${key}`));
        });
        socket.connect(port, host, () => {
          socket.write('zINSTREAM\0');
          for (let offset = 0; offset < data.length; offset += 64 * 1024) {
            const part = data.subarray(offset, Math.min(offset + 64 * 1024, data.length));
            const header = Buffer.alloc(4);
            header.writeUInt32BE(part.length);
            socket.write(header);
            socket.write(part);
          }
          socket.write(Buffer.alloc(4));
        });
      });
    }
}

@Global()
@Module({
  controllers: [LocalStorageController],
  providers: [
    {
      provide: StorageAdapter,
      inject: [ConfigService],
      // STORAGE_DRIVER=local keeps files on disk for development machines without MinIO; the default is S3 or MinIO.
      useFactory: (c: ConfigService): StorageAdapter => (c.get('STORAGE_DRIVER') === 'local' ? new LocalStorageAdapter(c) : new S3StorageAdapter(c)),
    },
    {
      provide: ScannerAdapter,
      inject: [ConfigService, StorageAdapter],
      useFactory: (c: ConfigService, storage: StorageAdapter): ScannerAdapter => {
        const provider = c.get('SCANNER_PROVIDER') ?? 'stub';
        if (process.env.NODE_ENV === 'production' && provider !== 'clamav') throw new Error('SCANNER_PROVIDER must be clamav in production');
        return provider === 'clamav' ? new ClamAvScanner(c, storage) : new StubScanner();
      },
    },
  ],
  exports: [StorageAdapter, ScannerAdapter],
})
export class StorageModule {}
