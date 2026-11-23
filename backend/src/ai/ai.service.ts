import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.module';
import { AiAdvisor } from './advisor';

// FR-ADM-10: the governed path for AI help. Every suggestion is stored with the facts behind it and who asked, labelled
// as advisory, and audited. A person must accept or dismiss it; no code reads a suggestion to change anything.
@Injectable()
export class AiService {
  constructor(private prisma: PrismaService, private advisor: AiAdvisor, private audit: AuditService) {}

  async summariseDispute(admin: { id: string; role: string }, disputeId: string) {
    const d = await this.prisma.dispute.findUnique({ where: { id: disputeId }, include: { order: true, responses: true } });
    if (!d) throw new AppError('NOT_FOUND', 'Dispute not found.', 404);
    const [evidence, flagged] = await Promise.all([
      this.prisma.orderEvidence.count({ where: { orderId: d.orderId } }),
      this.prisma.message.count({ where: { flagged: true, thread: { requestId: d.order.requestId, buyerId: d.order.buyerId, providerId: d.order.providerId } } }),
    ]);
    // Only what a decision needs: no names, emails, phone numbers or addresses.
    const facts = {
      amount: `${d.order.buyerCurrency} ${d.order.buyerTotalMinor.toString()} (minor units)`,
      openedBy: d.openedBy === d.order.buyerId ? 'BUYER' : 'PROVIDER',
      category: d.category,
      reason: d.reason,
      priorStatus: d.priorStatus,
      evidenceCount: evidence,
      buyerResponses: d.responses.filter((r) => r.authorId === d.order.buyerId).length,
      providerResponses: d.responses.filter((r) => r.authorId === d.order.providerId).length,
      photoCount: d.responses.reduce((n, r) => n + r.storageKeys.length, 0),
      messagesFlagged: flagged,
      hoursOpen: Math.floor((Date.now() - d.createdAt.getTime()) / 3_600_000),
      firstResponseBreached: !d.firstResponseAt && Date.now() - d.createdAt.getTime() > 24 * 3_600_000,
    };
    const advice = await this.advisor.advise('DISPUTE_SUMMARY', facts);
    const row = await this.prisma.aiSuggestion.create({
      data: { kind: 'DISPUTE_SUMMARY', entityType: 'Dispute', entityId: disputeId, facts, output: advice.text, advisor: advice.advisor, requestedBy: admin.id },
    });
    await this.audit.record({ actorId: admin.id, actorRole: admin.role, action: 'AI_SUGGESTION_CREATED', entityType: 'Dispute', entityId: disputeId, after: { suggestionId: row.id, advisor: advice.advisor } });
    return this.view(row);
  }

  async forEntity(entityType: string, entityId: string) {
    const rows = await this.prisma.aiSuggestion.findMany({ where: { entityType, entityId }, orderBy: { createdAt: 'desc' }, take: 10 });
    return rows.map((r) => this.view(r));
  }

  async decide(admin: { id: string; role: string }, id: string, accept: boolean, note?: string) {
    const done = await this.prisma.aiSuggestion.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: accept ? 'ACCEPTED' : 'DISMISSED', decidedBy: admin.id, decisionNote: note ?? null, decidedAt: new Date() },
    });
    if (done.count !== 1) throw new AppError('NOT_FOUND', 'Suggestion not found, or already decided.', 404);
    await this.audit.record({ actorId: admin.id, actorRole: admin.role, action: accept ? 'AI_SUGGESTION_ACCEPTED' : 'AI_SUGGESTION_DISMISSED', entityType: 'AiSuggestion', entityId: id, after: { note: note ?? null } });
    return { id, status: accept ? 'ACCEPTED' : 'DISMISSED' };
  }

  private view(r: { id: string; kind: string; output: string; advisor: string; status: string; createdAt: Date }) {
    return { id: r.id, kind: r.kind, output: r.output, advisor: r.advisor, status: r.status, createdAt: r.createdAt, advisory: true };
  }
}
