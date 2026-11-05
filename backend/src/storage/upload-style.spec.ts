import { S3StorageAdapter } from './storage.module';

const cfg = (values: Record<string, string>) => ({ get: (k: string) => values[k] }) as any;
const keys = { S3_ACCESS_KEY: 'k', S3_SECRET_KEY: 's', S3_BUCKET: 'b', S3_REGION: 'auto' };

describe('S3StorageAdapter upload style', () => {
  it('uses a signed PUT for Cloudflare R2, which cannot verify POST policies', async () => {
    const a = new S3StorageAdapter(cfg({ ...keys, S3_ENDPOINT: 'https://abc123.r2.cloudflarestorage.com', S3_FORCE_PATH_STYLE: 'false' }));
    const up = await a.presignUpload('avatars/u/x.png', 'image/png', 1000);
    expect(up.method).toBe('PUT');
    expect(up.headers).toEqual({ 'Content-Type': 'image/png' });
    expect(up.url).toContain('avatars/u/x.png');
    expect(up.url).toContain('X-Amz-Signature=');
  });

  it('keeps the POST policy for AWS S3', async () => {
    const up = await new S3StorageAdapter(cfg({ ...keys, S3_REGION: 'eu-west-1' })).presignUpload('avatars/u/x.png', 'image/png', 1000);
    expect(up.method).toBeUndefined();
    expect(up.fields.key).toBe('avatars/u/x.png');
  });

  it('S3_UPLOAD_STYLE overrides the guess', async () => {
    const up = await new S3StorageAdapter(cfg({ ...keys, S3_UPLOAD_STYLE: 'put' })).presignUpload('k.png', 'image/png', 10);
    expect(up.method).toBe('PUT');
  });
});
