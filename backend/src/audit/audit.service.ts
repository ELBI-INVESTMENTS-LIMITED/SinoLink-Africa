import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';
import { AuditPayload, computeHash, GENESIS_HASH, verifyChain } from './hash-chain';

export interface AuditInput {
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  device?: string | null;
  correlationId?: string | null;
}

const SENSITIVE = /pass|secret|token|hash|code|otp/i;

// Keeps before/after values useful without storing credentials (SDD 5.1.3 "masked").
export function mask(v: unknown): unknown {
  // Normalise first so Decimal, Date and BigInt values keep their own JSON form instead of being walked as plain objects.
  const json = v === undefined ? null : JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));
  return maskPlain(json);
}

function maskPlain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(maskPlain);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, SENSITIVE.test(k) ? '***' : maskPlain(val)]),
    );
  }
  return v ?? null;
}

// Arbitrary constant for the transaction-scoped advisory lock that serialises chain appends.
const CHAIN_LOCK = 7_450_001;

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  // Pass `tx` to write the audit record in the caller's transaction.
  async record(input: AuditInput, tx?: Prisma.TransactionClient) {
    if (tx) return this.append(tx, input);
    return this.prisma.$transaction((t) => this.append(t, input));
  }

  private async append(tx: Prisma.TransactionClient, input: AuditInput) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CHAIN_LOCK})`;
    const last = await tx.auditLog.findFirst({ orderBy: { seq: 'desc' }, select: { hash: true } });
    const prevHash = last?.hash ?? GENESIS_HASH;
    const payload: AuditPayload = {
      ts: new Date().toISOString(),
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      before: mask(input.before),
      after: mask(input.after),
      ip: input.ip ?? null,
      device: input.device ?? null,
      correlationId: input.correlationId ?? null,
    };
    return tx.auditLog.create({
      data: {
        ts: new Date(payload.ts),
        actorId: payload.actorId,
        actorRole: payload.actorRole,
        action: payload.action,
        entityType: payload.entityType,
        entityId: payload.entityId,
        correlationId: payload.correlationId,
        payload: payload as unknown as Prisma.InputJsonValue,
        prevHash,
        hash: computeHash(prevHash, payload),
      },
    });
  }

  // Verifies a window of the chain; returns the id of the first broken record or null.
  async verify(fromSeq: bigint, limit = 1000): Promise<string | null> {
    const rows = await this.prisma.auditLog.findMany({ where: { seq: { gte: fromSeq } }, orderBy: { seq: 'asc' }, take: limit });
    return verifyChain(rows.map((r) => ({ id: r.id, prevHash: r.prevHash, hash: r.hash, payload: r.payload as unknown as AuditPayload })));
  }
}
