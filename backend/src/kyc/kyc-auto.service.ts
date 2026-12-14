import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { IdentityVerifier, VerificationResult } from './identity-verifier';
import { applyDecision, canDecide, KycStatus } from './kyc-state';

// Automatic KYC (FR-KYC-06), off by default.
//   KYC_AUTO=on           run the verifier on each submitted case and record the result in the audit trail;
//                         staff still make every decision
//   KYC_AUTO_DECIDE=true  also let a clear PASS approve and a clear FAIL reject. REVIEW always goes to staff.
//   KYC_VENDOR=fake       use the stand-in vendor (see FakeIdentityVerifier); a real vendor is added later
// A vendor error never blocks a submission: the case simply stays in the staff queue.
@Injectable()
export class KycAutoService {
  private readonly log = new Logger('KycAuto');
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private outbox: OutboxService,
    private config: ConfigService,
    @Optional() private verifier?: IdentityVerifier | null,
  ) {}

  get enabled() {
    return ['on', 'true'].includes((this.config.get<string>('KYC_AUTO') ?? 'off').toLowerCase()) && !!this.verifier;
  }
  private get mayDecide() {
    return this.config.get<string>('KYC_AUTO_DECIDE') === 'true';
  }

  async run(caseId: string): Promise<VerificationResult | null> {
    if (!this.enabled) return null;
    try {
      const c = await this.prisma.kycCase.findUnique({ where: { id: caseId }, include: { documents: true } });
      if (!c || !canDecide(c.status as KycStatus)) return null;
      const result = await this.verifier!.verify({
        caseId,
        userId: c.userId,
        documents: c.documents.map((d) => ({ docType: d.docType, storageKey: d.storageKey, expiryDate: d.expiryDate })),
      });
      await this.audit.record({
        actorRole: 'SYSTEM', action: 'KYC_AUTO_CHECK', entityType: 'KycCase', entityId: caseId,
        after: { vendor: this.verifier!.name, outcome: result.outcome, reasons: result.reasons, reference: result.reference ?? null, decides: this.mayDecide },
      });
      if (this.mayDecide && result.outcome !== 'REVIEW') await this.decide(caseId, c.userId, c.status as KycStatus, result);
      return result;
    } catch (e) {
      this.log.error(`automatic check failed for case ${caseId}; it stays in the staff queue: ${(e as Error).message}`);
      return null;
    }
  }

  private async decide(caseId: string, userId: string, from: KycStatus, r: VerificationResult) {
    const status = applyDecision(from, r.outcome === 'PASS' ? 'APPROVE' : 'REJECT');
    const reason = `Automatic check (${this.verifier!.name}): ${r.reasons.join('; ') || r.outcome}`;
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    const buyer = u?.role === 'BUYER_INDIVIDUAL' || u?.role === 'BUYER_BUSINESS';
    await this.prisma.$transaction(async (tx) => {
      // The status guard stops a staff decision made a moment earlier from being overwritten.
      const done = await tx.kycCase.updateMany({ where: { id: caseId, status: from }, data: { status, decisionReason: reason, decidedAt: new Date() } });
      if (!done.count) return;
      await this.audit.record(
        { actorRole: 'SYSTEM', action: status === 'APPROVED' ? 'KYC_APPROVE' : 'KYC_REJECT', entityType: 'KycCase', entityId: caseId, before: { status: from }, after: { status, reason } },
        tx,
      );
      await this.outbox.enqueue(status === 'APPROVED' ? 'kyc.approved' : 'kyc.rejected', { caseId, userId, buyer }, tx);
    });
  }
}
