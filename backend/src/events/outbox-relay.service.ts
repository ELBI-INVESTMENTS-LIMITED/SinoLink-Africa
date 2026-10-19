import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module';
import { EventBus } from './event-bus';

const MAX_ATTEMPTS = 10;
const BATCH = 50;
const INTERVAL_MS = 1000;

@Injectable()
export class OutboxRelay implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(OutboxRelay.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private prisma: PrismaService, private bus: EventBus) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    this.timer = setInterval(() => void this.drain().catch((e) => this.log.error(e)), INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // Claims a batch with SKIP LOCKED so several API instances can relay without double delivery.
  async drain(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string; type: string; payload: unknown }[]>`
          SELECT id, type, payload FROM "OutboxEvent"
          WHERE "publishedAt" IS NULL AND attempts < ${MAX_ATTEMPTS}
          ORDER BY "createdAt" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
        for (const row of rows) {
          try {
            await this.bus.dispatch(row);
            await tx.outboxEvent.update({ where: { id: row.id }, data: { publishedAt: new Date() } });
          } catch (e) {
            this.log.warn(`event ${row.id} (${row.type}) failed: ${(e as Error).message}`);
            await tx.outboxEvent.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
          }
        }
        return rows.length;
      });
    } finally {
      this.running = false;
    }
  }
}
