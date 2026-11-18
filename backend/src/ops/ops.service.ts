import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.module';

export type OpsKind = 'PAYMENT_UNKNOWN_AT_PLATFORM' | 'PAYMENT_MISSING_AT_GATEWAY' | 'PAYMENT_AMOUNT_MISMATCH' | 'AUDIT_CHAIN_BROKEN';

// Exceptions raised by the nightly jobs, for a person to look at and sign off (FR-PAY-05, FR-ADM finance monitoring).
@Injectable()
export class OpsService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  // Raises an exception once; asking again for the same (kind, ref) changes nothing. Returns true when it is new.
  async raise(kind: OpsKind, ref: string, detail: string): Promise<boolean> {
    const res = await this.prisma.opsException.createMany({ data: [{ kind, ref, detail }], skipDuplicates: true });
    return res.count === 1;
  }

  async list(status: 'OPEN' | 'RESOLVED', limit: number, cursor?: string) {
    const after = decodeCursor(cursor);
    const rows = await this.prisma.opsException.findMany({
      where: { status },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    return toPage(rows, limit);
  }

  async openCount(): Promise<number> {
    return this.prisma.opsException.count({ where: { status: 'OPEN' } });
  }

  // A person signs it off with a note saying what was found and done; both go to the audit log.
  async resolve(adminId: string, adminRole: string, id: string, note: string) {
    const res = await this.prisma.opsException.updateMany({
      where: { id, status: 'OPEN' },
      data: { status: 'RESOLVED', resolvedBy: adminId, resolvedAt: new Date(), note: note.trim() },
    });
    if (res.count !== 1) {
      const exists = await this.prisma.opsException.findUnique({ where: { id }, select: { id: true } });
      throw exists ? new AppError('ALREADY_RESOLVED', 'This has already been signed off.', 409) : new AppError('NOT_FOUND', 'Exception not found.', 404);
    }
    await this.audit.record({ actorId: adminId, actorRole: adminRole, action: 'OPS_EXCEPTION_RESOLVED', entityType: 'OpsException', entityId: id, after: { note: note.trim() } });
    return { id, status: 'RESOLVED' };
  }
}
