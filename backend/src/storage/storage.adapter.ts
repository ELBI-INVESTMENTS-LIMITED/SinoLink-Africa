export interface PresignedUpload {
  url: string;
  fields: Record<string, string>;
  // POST (default): send a multipart form of `fields` then the file. PUT: send the raw bytes to `url` with `headers`.
  // Cloudflare R2 and similar stores do not accept POST policies, so they use PUT.
  method?: 'POST' | 'PUT';
  headers?: Record<string, string>;
}

// Storage adapter (SDD 3.x, FR-EXT-02): business code never sees the S3 SDK, so the backend can change.
export abstract class StorageAdapter {
  // Browser/mobile uploads straight to the bucket; the policy caps size and pins the content type.
  abstract presignUpload(key: string, contentType: string, maxBytes: number, ttlSeconds?: number): Promise<PresignedUpload>;
  abstract presignDownload(key: string, ttlSeconds?: number): Promise<string>;
  abstract head(key: string): Promise<{ size: number; contentType?: string } | null>;
  abstract read(key: string): Promise<Buffer>;
  abstract write(key: string, body: Buffer, contentType: string): Promise<void>;
}
