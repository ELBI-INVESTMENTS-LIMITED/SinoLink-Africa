import { jest } from '@jest/globals';
import { RuleAdvisor, summariseDispute } from './advisor';
import { AiService } from './ai.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { dispute?: any } = {}) {
  const dispute = o.dispute === undefined
    ? {
        id: 'd1', orderId: 'o1', openedBy: 'b1', category: 'DAMAGED_IN_TRANSIT', reason: 'Three lanterns arrived cracked', priorStatus: 'SHIPPED', firstResponseAt: null,
        createdAt: new Date(Date.now() - 30 * 3_600_000),
        order: { buyerId: 'b1', providerId: 'p1', requestId: 'r1', buyerCurrency: 'USD', buyerTotalMinor: 10_300n },
        responses: [{ authorId: 'b1', storageKeys: ['a', 'b'] }],
      }
    : o.dispute;
  const prisma: any = {
    dispute: { findUnique: jest.fn<Fn>().mockResolvedValue(dispute) },
    orderEvidence: { count: jest.fn<Fn>().mockResolvedValue(0) },
    message: { count: jest.fn<Fn>().mockResolvedValue(1) },
    aiSuggestion: {
      create: jest.fn<Fn>().mockImplementation(async (a: any) => ({ id: 's1', createdAt: new Date(), status: 'PENDING', ...a.data })),
      findMany: jest.fn<Fn>().mockResolvedValue([]),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
    },
  };
  const audit: any = { record: jest.fn<Fn>() };
  return { svc: new AiService(prisma, new RuleAdvisor(), audit), prisma, audit };
}

describe('AI suggestions for administrators (FR-ADM-10)', () => {
  it('drafts a dispute summary from the facts, stores it as advisory and audits who asked', async () => {
    const { svc, prisma, audit } = setup();
    const r = await svc.summariseDispute({ id: 'adm', role: 'ADMIN_SUPPORT' }, 'd1');
    expect(r).toMatchObject({ advisory: true, status: 'PENDING', advisor: 'rules-v1' });
    expect(r.output).toContain('damaged in transit');
    expect(r.output).toContain('the provider has not answered');
    expect(r.output).toContain('first-response target was missed');
    expect(prisma.aiSuggestion.create.mock.calls[0][0].data).toMatchObject({ entityType: 'Dispute', entityId: 'd1', requestedBy: 'adm' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'AI_SUGGESTION_CREATED', actorId: 'adm' }));
  });

  it('gives the advisor no names, contact details or addresses', async () => {
    const { svc, prisma } = setup();
    await svc.summariseDispute({ id: 'adm', role: 'ADMIN_SUPPORT' }, 'd1');
    const facts = JSON.stringify(prisma.aiSuggestion.create.mock.calls[0][0].data.facts);
    expect(facts).not.toMatch(/@|\+\d|b1|p1/);
  });

  it('needs a person to accept or dismiss, once, and audits it', async () => {
    const { svc, prisma, audit } = setup();
    expect(await svc.decide({ id: 'adm', role: 'ADMIN_SUPPORT' }, 's1', true, 'useful')).toEqual({ id: 's1', status: 'ACCEPTED' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'AI_SUGGESTION_ACCEPTED' }));
    expect(prisma.aiSuggestion.updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'PENDING' }, data: expect.objectContaining({ decidedBy: 'adm' }) });
    prisma.aiSuggestion.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.decide({ id: 'adm', role: 'ADMIN_SUPPORT' }, 's1', false)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses an unknown dispute, and the summary says when nothing is missing', async () => {
    await expect(setup({ dispute: null }).svc.summariseDispute({ id: 'a', role: 'ADMIN_SUPER' }, 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(summariseDispute({ providerResponses: 1, evidenceCount: 2 })).not.toContain('Gaps to close');
  });
});
