import { jest } from '@jest/globals';
import { AdminService } from './admin.service';

const mk = (target: { role: string; status: string } | null) => {
  const tx = { user: { update: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue({}) }, session: { updateMany: jest.fn() } };
  const prisma: any = {
    user: { findUnique: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(target && { id: 't', ...target }) },
    $transaction: (fn: (t: unknown) => unknown) => fn(tx),
  };
  const audit: any = { record: jest.fn() };
  return { svc: new AdminService(prisma, audit, { invalidate: jest.fn() } as any, { enqueue: jest.fn() } as any), tx, audit };
};
const dto = { status: 'SUSPENDED' as const, reason: 'fraud report' };

describe('AdminService.setStatus', () => {
  it('refuses to change your own account', async () => {
    await expect(mk(null).svc.setStatus({ id: 'a', role: 'ADMIN_SUPER' }, 'a', dto)).rejects.toMatchObject({ code: 'SELF_CHANGE' });
  });

  it('only a super admin may change an admin account', async () => {
    const { svc } = mk({ role: 'ADMIN_FINANCE', status: 'ACTIVE' });
    await expect(svc.setStatus({ id: 'a', role: 'ADMIN_SUPPORT' }, 't', dto)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('suspension revokes sessions and writes an audit record with the reason', async () => {
    const { svc, tx, audit } = mk({ role: 'BUYER_INDIVIDUAL', status: 'ACTIVE' });
    await svc.setStatus({ id: 'a', role: 'ADMIN_SUPPORT' }, 't', dto);
    expect(tx.session.updateMany).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'USER_STATUS_CHANGED', after: { status: 'SUSPENDED', reason: 'fraud report' } }), tx);
  });
});
