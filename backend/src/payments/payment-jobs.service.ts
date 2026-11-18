import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OpsService } from '../ops/ops.service';
import { PrismaService } from '../prisma/prisma.module';
import { PaymentGateway } from './gateway';
import { PaymentsService } from './payments.service';

const HOUR_MS = 3_600_000;
const STALE_AFTER_MS = 30 * 60_000; // SDD: payments still pending after 30 minutes are asked about
const GIVE_UP_AFTER_MS = 7 * 24 * HOUR_MS;
const BATCH = 50;

// Payment housekeeping from SRS 8.5 and FR-PAY-05: the hourly status check for payments whose webhook never came, and the
// daily reconciliation of what the gateway settled against what the ledger holds. Both are safe to repeat.
@Injectable()
export class PaymentJobs implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('PaymentJobs');
  private timer?: NodeJS.Timeout;
  private lastReconciled = '';

  constructor(private prisma: PrismaService, private gateway: PaymentGateway, private payments: PaymentsService, private ops: OpsService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    this.timer = setInterval(() => {
      void this.checkPending().catch((e) => this.log.error(`status check failed: ${(e as Error).message}`));
      void this.reconcileYesterday().catch((e) => this.log.error(`reconciliation failed: ${(e as Error).message}`));
    }, HOUR_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // Asks the gateway about payments still waiting after 30 minutes and settles the ones it has an answer for, through
  // the same path a webhook takes. Returns how many it settled.
  async checkPending(now = new Date()): Promise<number> {
    const stale = await this.prisma.payment.findMany({
      where: { status: 'INITIATED', createdAt: { lt: new Date(+now - STALE_AFTER_MS), gt: new Date(+now - GIVE_UP_AFTER_MS) } },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
    let settled = 0;
    for (const p of stale) {
      try {
        const st = await this.gateway.status(p.gatewayRef);
        if (st.state !== 'SUCCEEDED' && st.state !== 'FAILED') continue;
        await this.payments.processEvent({
          id: `check_${p.id}_${st.state.toLowerCase()}`,
          type: st.state === 'SUCCEEDED' ? 'payment.succeeded' : 'payment.failed',
          gatewayRef: p.gatewayRef,
          amountMinor: st.amountMinor ?? p.amountMinor,
          currency: st.currency ?? p.currency,
        });
        settled++;
      } catch (e) {
        this.log.warn(`status check of ${p.id} failed: ${(e as Error).message}`);
      }
    }
    return settled;
  }

  async reconcileYesterday(now = new Date()): Promise<number> {
    const key = now.toISOString().slice(0, 10);
    if (this.lastReconciled === key) return 0;
    this.lastReconciled = key;
    return this.reconcile(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)));
  }

  // Compares the gateway's settlement records for a UTC day with the payments the platform captured that day. Each
  // difference is raised once for finance to look at. Returns how many it raised, or -1 when the provider lists nothing.
  async reconcile(day: Date): Promise<number> {
    const theirs = await this.gateway.settlements(day);
    if (theirs === null) return -1;
    const from = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
    const to = new Date(+from + 24 * HOUR_MS);
    const label = from.toISOString().slice(0, 10);
    const ours = await this.prisma.payment.findMany({ where: { status: { in: ['CAPTURED', 'REFUNDED'] }, updatedAt: { gte: from, lt: to } } });
    const byRef = new Map(ours.map((p) => [p.gatewayRef, p]));
    const seen = new Set<string>();
    let raised = 0;
    const raise = async (kind: Parameters<OpsService['raise']>[0], ref: string, detail: string) => {
      if (await this.ops.raise(kind, ref, detail)) raised++;
    };

    for (const t of theirs) {
      seen.add(t.gatewayRef);
      const mine = byRef.get(t.gatewayRef) ?? (await this.prisma.payment.findUnique({ where: { gatewayRef: t.gatewayRef } }));
      if (!mine) await raise('PAYMENT_UNKNOWN_AT_PLATFORM', t.gatewayRef, `The gateway settled ${t.amountMinor} ${t.currency} on ${label} for a payment the platform has no record of.`);
      else if (mine.amountMinor !== t.amountMinor || mine.currency !== t.currency)
        await raise('PAYMENT_AMOUNT_MISMATCH', t.gatewayRef, `On ${label} the gateway settled ${t.amountMinor} ${t.currency}; the platform holds ${mine.amountMinor} ${mine.currency}.`);
    }
    for (const p of ours)
      if (!seen.has(p.gatewayRef)) await raise('PAYMENT_MISSING_AT_GATEWAY', p.gatewayRef, `The platform captured ${p.amountMinor} ${p.currency} on ${label}, but the gateway's settlement records do not list it.`);
    this.log.log(`reconciliation for ${label}: ${theirs.length} settled, ${ours.length} captured, ${raised} exceptions`);
    return raised;
  }
}
