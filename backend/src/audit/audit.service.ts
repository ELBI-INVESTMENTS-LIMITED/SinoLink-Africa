import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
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

// Arbitrary constant for the transaction-scoped advisory lock that makes the chain writer a single writer.
const CHAIN_LOCK = 7_450_001;
const FLUSH_BATCH = 500;
const FLUSH_INTERVAL_MS = 500;

@Injectable()
export class AuditService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Audit');
  private timer?: NodeJS.Timeout;

  constructor(private prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    this.timer = setInterval(() => void this.flush().catch((e) => this.log.error(e)), FLUSH_INTERVAL_MS);
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.flush().catch((e) => this.log.error(e)); // do not leave entries unchained on a clean shutdown
  }

  // Pass `tx` so the entry commits atomically with the change it records. The entry is durable the moment the
  // transaction commits; it joins the tamper-evident chain within about half a second (see flush).
  async record(input: AuditInput, tx?: Prisma.TransactionClient): Promise<{ id: string }> {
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
    const row = await (tx ?? this.prisma).auditInbox.create({ data: { payload: payload as unknown as Prisma.InputJsonValue }, select: { id: true } });
    return { id: row.id };
  }

  // The only writer of AuditLog. One transaction takes the chain lock, links the waiting entries in arrival order onto
  // the end of the chain and removes them from the inbox. Several API instances can run this; the lock keeps it single.
  async flush(max = FLUSH_BATCH): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CHAIN_LOCK})`;
      const waiting = await tx.auditInbox.findMany({ orderBy: { seq: 'asc' }, take: max });
      if (waiting.length === 0) return 0;
      let prevHash = (await tx.auditLog.findFirst({ orderBy: { seq: 'desc' }, select: { hash: true } }))?.hash ?? GENESIS_HASH;
      const data = waiting.map((w) => {
        const payload = w.payload as unknown as AuditPayload;
        const hash = computeHash(prevHash, payload);
        const row = {
          id: w.id, ts: new Date(payload.ts), actorId: payload.actorId, actorRole: payload.actorRole, action: payload.action,
          entityType: payload.entityType, entityId: payload.entityId, correlationId: payload.correlationId,
          payload: payload as unknown as Prisma.InputJsonValue, prevHash, hash,
        };
        prevHash = hash;
        return row;
      });
      await tx.auditLog.createMany({ data });
      await tx.auditInbox.deleteMany({ where: { seq: { in: waiting.map((w) => w.seq) } } });
      return waiting.length;
    }, { timeout: 30_000 });
  }

  // Verifies a window of the chain; returns the id of the first broken record or null.
  async verify(fromSeq: bigint, limit = 1000): Promise<string | null> {
    await this.flush(); // include entries that are still waiting, so a fresh change is never reported as missing
    const rows = await this.prisma.auditLog.findMany({ where: { seq: { gte: fromSeq } }, orderBy: { seq: 'asc' }, take: limit });
    return verifyChain(rows.map((r) => ({ id: r.id, prevHash: r.prevHash, hash: r.hash, payload: r.payload as unknown as AuditPayload })));
  }
}
