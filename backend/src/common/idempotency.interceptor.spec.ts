import { jest } from '@jest/globals';
import { firstValueFrom, of, throwError } from 'rxjs';
import { hashRequest, IdempotencyInterceptor } from './idempotency.interceptor';

type Fn = (...a: any[]) => Promise<any>;
const KEY = 'k'.repeat(20); // arbitrary well-formed test value, not a credential

function setup(opts: { header?: string; existing?: any; createError?: any; body?: unknown } = {}) {
  const store = {
    findUnique: jest.fn<Fn>().mockResolvedValue(opts.existing ?? null),
    delete: jest.fn<Fn>().mockResolvedValue({}),
    create: opts.createError ? jest.fn<Fn>().mockRejectedValue(opts.createError) : jest.fn<Fn>().mockResolvedValue({}),
    update: jest.fn<Fn>().mockResolvedValue({}),
    deleteMany: jest.fn<Fn>().mockResolvedValue({}),
  };
  const res = { statusCode: 201, status: jest.fn(), setHeader: jest.fn() };
  const req = { method: 'POST', route: { path: '/x' }, user: { sub: 'u1' }, body: opts.body ?? { a: 1 }, headers: opts.header === undefined ? { 'idempotency-key': KEY } : opts.header ? { 'idempotency-key': opts.header } : {} };
  const ctx: any = { getHandler: () => 0, getClass: () => 0, switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) };
  const reflector: any = { getAllAndOverride: () => true };
  const interceptor = new IdempotencyInterceptor({ idempotencyKey: store } as any, reflector);
  return { interceptor, ctx, store, res };
}
const run = (i: IdempotencyInterceptor, ctx: any, handler: any) => i.intercept(ctx, { handle: () => handler }).then((o) => firstValueFrom(o));

describe('IdempotencyInterceptor', () => {
  it('passes through routes that did not opt in', async () => {
    const { interceptor, ctx } = setup();
    (interceptor as any).reflector = { getAllAndOverride: () => undefined };
    expect(await run(interceptor, ctx, of('ok'))).toBe('ok');
  });

  it('requires a well-formed key on opted-in routes', async () => {
    for (const header of ['', 'short']) {
      const { interceptor, ctx } = setup({ header });
      await expect(run(interceptor, ctx, of('x'))).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    }
  });

  it('runs the handler once and stores the response', async () => {
    const { interceptor, ctx, store } = setup();
    expect(await run(interceptor, ctx, of({ id: 1 }))).toEqual({ id: 1 });
    expect(store.create).toHaveBeenCalledTimes(1);
    expect(store.update).toHaveBeenCalledWith(expect.objectContaining({ data: { responseCode: 201, responseBody: { id: 1 } } }));
  });

  it('replays a stored response without running the handler', async () => {
    const existing = { requestHash: hashRequest({ a: 1 }), responseCode: 201, responseBody: { id: 1 }, expiresAt: new Date(Date.now() + 1000) };
    const { interceptor, ctx, res } = setup({ existing });
    const handler = jest.fn();
    expect(await interceptor.intercept(ctx, { handle: handler as any }).then((o) => firstValueFrom(o))).toEqual({ id: 1 });
    expect(handler).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('Idempotent-Replayed', 'true');
  });

  it('rejects a reused key with a different body, and an in-flight duplicate', async () => {
    const live = { expiresAt: new Date(Date.now() + 1000) };
    const a = setup({ existing: { ...live, requestHash: 'other', responseCode: 201 } });
    await expect(run(a.interceptor, a.ctx, of('x'))).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', status: 422 });
    const b = setup({ existing: { ...live, requestHash: hashRequest({ a: 1 }), responseCode: null } });
    await expect(run(b.interceptor, b.ctx, of('x'))).rejects.toMatchObject({ code: 'IDEMPOTENCY_IN_PROGRESS', status: 409 });
  });

  it('treats a lost insert race as in progress', async () => {
    const { interceptor, ctx } = setup({ createError: { code: 'P2002' } });
    await expect(run(interceptor, ctx, of('x'))).rejects.toMatchObject({ code: 'IDEMPOTENCY_IN_PROGRESS' });
  });

  it('frees the key when the handler fails so the client can retry', async () => {
    const { interceptor, ctx, store } = setup();
    await expect(run(interceptor, ctx, throwError(() => new Error('boom')))).rejects.toThrow('boom');
    expect(store.deleteMany).toHaveBeenCalled();
  });

  it('ignores an expired record and starts fresh', async () => {
    const { interceptor, ctx, store } = setup({ existing: { requestHash: 'x', responseCode: 200, expiresAt: new Date(Date.now() - 1) } });
    await run(interceptor, ctx, of('ok'));
    expect(store.delete).toHaveBeenCalled();
    expect(store.create).toHaveBeenCalled();
  });
});
