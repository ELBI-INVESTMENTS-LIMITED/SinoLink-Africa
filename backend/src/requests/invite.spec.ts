import { jest } from '@jest/globals';
import { RequestsService } from './requests.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { status?: string; provider?: any; approved?: number; existing?: any } = {}) {
  const prisma: any = {
    sourcingRequest: { findUnique: jest.fn<Fn>().mockResolvedValue({ id: 'r1', buyerId: 'b1', status: o.status ?? 'OPEN', title: 'LED panels' }) },
    user: { findFirst: jest.fn<Fn>().mockResolvedValue(o.provider === undefined ? { id: 'p1' } : o.provider) },
    kycCase: { count: jest.fn<Fn>().mockResolvedValue(o.approved ?? 1) },
    requestRecipient: {
      findUnique: jest.fn<Fn>().mockResolvedValue(o.existing ?? null),
      create: jest.fn<Fn>().mockResolvedValue({}),
      update: jest.fn<Fn>().mockResolvedValue({}),
    },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>().mockResolvedValue({ id: 'a' }) };
  const outbox: any = { enqueue: jest.fn<Fn>().mockResolvedValue(undefined) };
  return { svc: new RequestsService(prisma, {} as any, {} as any, audit, outbox, {} as any), prisma, audit, outbox };
}

describe('inviting a provider to a request (FR-REQ-06)', () => {
  it('adds the provider, audits it and tells them', async () => {
    const { svc, prisma, outbox, audit } = setup();
    expect(await svc.invite('b1', 'r1', 'p1')).toEqual({ invited: true, alreadyAsked: false });
    expect(prisma.requestRecipient.create).toHaveBeenCalledWith({ data: { requestId: 'r1', providerId: 'p1' } });
    expect(outbox.enqueue.mock.calls[0][0]).toBe('request.invited');
    expect(audit.record.mock.calls[0][0]).toMatchObject({ action: 'REQUEST_PROVIDER_INVITED', actorId: 'b1' });
  });

  it('does not ask the same provider twice', async () => {
    const { svc, outbox, prisma } = setup({ existing: { id: 'rr1', declinedAt: null } });
    expect(await svc.invite('b1', 'r1', 'p1')).toEqual({ invited: false, alreadyAsked: true });
    expect(prisma.requestRecipient.create).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('brings back a provider who had declined', async () => {
    const { svc, prisma } = setup({ existing: { id: 'rr1', declinedAt: new Date() } });
    expect((await svc.invite('b1', 'r1', 'p1')).invited).toBe(true);
    expect(prisma.requestRecipient.update).toHaveBeenCalledWith({ where: { id: 'rr1' }, data: { declinedAt: null } });
  });

  it('only works on an open request', async () => {
    const { svc } = setup({ status: 'DRAFT' });
    await expect(svc.invite('b1', 'r1', 'p1')).rejects.toMatchObject({ code: 'REQUEST_LOCKED' });
  });

  it('refuses a provider who is not approved, active and a sourcing provider', async () => {
    await expect(setup({ approved: 0 }).svc.invite('b1', 'r1', 'p1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ provider: null }).svc.invite('b1', 'r1', 'p1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('will not touch another buyer request', async () => {
    const { svc } = setup();
    await expect(svc.invite('someone-else', 'r1', 'p1')).rejects.toMatchObject({ status: 404 });
  });
});
