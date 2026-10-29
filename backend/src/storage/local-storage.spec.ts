import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { LocalStorageAdapter, LocalStorageController } from './local-storage';

const cfg = (values: Record<string, string>) => ({ get: (k: string) => values[k] }) as any;

describe('local development storage', () => {
  let dir: string;
  let adapter: LocalStorageAdapter;
  let controller: LocalStorageController;
  const saved = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    dir = mkdtempSync(path.join(tmpdir(), 'sinolink-storage-'));
    adapter = new LocalStorageAdapter(cfg({ LOCAL_STORAGE_DIR: dir, JWT_ACCESS_SECRET: 's3cret', PUBLIC_API_URL: 'http://localhost:3000' }));
    controller = new LocalStorageController(adapter);
  });
  afterEach(() => {
    process.env.NODE_ENV = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  const upload = async (key = 'avatars/u1/a.png', body = Buffer.from('png-bytes'), tweak: (f: Record<string, string>) => void = () => {}) => {
    const { fields, url } = await adapter.presignUpload(key, 'image/png', 1000);
    tweak(fields);
    expect(url).toBe('http://localhost:3000/api/v1/dev-storage/upload');
    return controller.upload({ body: fields }, { buffer: body });
  };

  const downloadQuery = async (key: string) => {
    const u = new URL(await adapter.presignDownload(key));
    return { key: u.searchParams.get('key')!, expires: u.searchParams.get('expires')!, signature: u.searchParams.get('signature')! };
  };

  const fakeRes = () => {
    const res: any = { headers: {} as Record<string, string>, body: undefined };
    res.setHeader = (k: string, v: string) => (res.headers[k] = v);
    res.send = (b: Buffer) => (res.body = b);
    return res;
  };

  it('stores an upload made with a valid signed form and serves it back through a signed link', async () => {
    await upload();
    expect(await adapter.head('avatars/u1/a.png')).toEqual({ size: 9, contentType: 'image/png' });
    const q = await downloadQuery('avatars/u1/a.png');
    const res = fakeRes();
    await controller.download(q.key, q.expires, q.signature, res);
    expect(res.body.toString()).toBe('png-bytes');
    expect(res.headers['Content-Type']).toBe('image/png');
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('refuses an upload whose fields were changed after signing', async () => {
    await expect(upload('avatars/u1/a.png', Buffer.from('x'), (f) => (f.key = 'avatars/u2/stolen.png'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(upload('avatars/u1/a.png', Buffer.from('x'), (f) => (f['Content-Type'] = 'text/html'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(upload('avatars/u1/a.png', Buffer.from('x'), (f) => (f.maxBytes = '99999999'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await adapter.head('avatars/u2/stolen.png')).toBeNull();
  });

  it('refuses an expired upload link and a file over the size limit', async () => {
    const { fields } = await adapter.presignUpload('a/b.png', 'image/png', 1000, -10);
    await expect(controller.upload({ body: fields }, { buffer: Buffer.from('x') })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(upload('a/big.png', Buffer.alloc(1001))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses a missing file', async () => {
    await expect(upload('a/none.png', Buffer.alloc(0))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses a download link that was changed or has expired', async () => {
    await upload();
    const q = await downloadQuery('avatars/u1/a.png');
    await expect(controller.download('avatars/u2/other.png', q.expires, q.signature, fakeRes())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(controller.download(q.key, String(Number(q.expires) - 1000), q.signature, fakeRes())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(controller.download(q.key, q.expires, 'deadbeef', fakeRes())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('cannot be tricked into reading or writing outside its folder', async () => {
    const outside = '../../etc/passwd';
    await expect(adapter.write(outside, Buffer.from('x'), 'text/plain')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(adapter.read(outside)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const { fields } = await adapter.presignUpload(outside, 'image/png', 1000);
    await expect(controller.upload({ body: fields }, { buffer: Buffer.from('x') })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('reports a missing object as absent', async () => {
    expect(await adapter.head('nothing/here.png')).toBeNull();
  });

  it('refuses to start in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() => new LocalStorageAdapter(cfg({ LOCAL_STORAGE_DIR: dir }))).toThrow(/development only/);
  });

  it('its endpoints are not found when another storage driver is in use', async () => {
    const other = new LocalStorageController({} as any);
    await expect(other.upload({ body: {} }, undefined)).rejects.toMatchObject({ status: 404 });
  });
});
