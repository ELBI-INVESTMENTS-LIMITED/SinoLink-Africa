import { S3StorageAdapter } from './storage.module';

const cfg = (values: Record<string, string>) => ({ get: (k: string) => values[k] }) as any;
const creds = async (a: S3StorageAdapter) => (a as any).s3.config.credentials();

describe('S3StorageAdapter credentials', () => {
  const saved = { id: process.env.AWS_ACCESS_KEY_ID, secret: process.env.AWS_SECRET_ACCESS_KEY, env: process.env.NODE_ENV };
  afterEach(() => {
    process.env.NODE_ENV = saved.env;
    process.env.AWS_ACCESS_KEY_ID = saved.id;
    process.env.AWS_SECRET_ACCESS_KEY = saved.secret;
    if (saved.id === undefined) delete process.env.AWS_ACCESS_KEY_ID;
    if (saved.secret === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
  });

  it('in development with nothing configured, signing still works using the docker-compose MinIO keys', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_PROFILE;
    expect(await creds(new S3StorageAdapter(cfg({})))).toMatchObject({ accessKeyId: 'sinolink' });
  });

  it('uses the configured keys for local MinIO', async () => {
    const c = await creds(new S3StorageAdapter(cfg({ S3_ACCESS_KEY: 'minio-key', S3_SECRET_KEY: 'minio-secret' })));
    expect(c).toMatchObject({ accessKeyId: 'minio-key', secretAccessKey: 'minio-secret' });
  });

  it('falls back to the default credential chain (a cloud task role) when no keys are configured', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AWS_ACCESS_KEY_ID = 'role-supplied-key';
    process.env.AWS_SECRET_ACCESS_KEY = 'role-supplied-secret';
    const c = await creds(new S3StorageAdapter(cfg({})));
    expect(c.accessKeyId).toBe('role-supplied-key'); // would be '' if empty static keys were passed
  });

  it('does not treat a half-configured pair as static credentials', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AWS_ACCESS_KEY_ID = 'role-supplied-key';
    process.env.AWS_SECRET_ACCESS_KEY = 'role-supplied-secret';
    const c = await creds(new S3StorageAdapter(cfg({ S3_ACCESS_KEY: 'only-one' })));
    expect(c.accessKeyId).toBe('role-supplied-key');
  });
});
