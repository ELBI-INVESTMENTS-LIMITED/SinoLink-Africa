import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module';
import { EmailAdapter, PushAdapter, SmsAdapter } from './adapters';
import { MAX_ATTEMPTS, nextAttemptAt } from './event-notifications';

const INTERVAL_MS = 15_000;
const BATCH = 50;
const LEASE_MS = 2 * 60_000; // if this process dies mid-send, the row becomes due again after the lease
const SEND_TIMEOUT_MS = 15_000;

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms).unref())]);

const escapeHtml = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Sends queued email, SMS and push messages and retries failures with backoff (FR-NOT). A failing channel never
// blocks the others or the in-app notification, which already exists.
@Injectable()
export class DeliveryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Deliveries');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private prisma: PrismaService, private email: EmailAdapter, private sms: SmsAdapter, private push: PushAdapter) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    this.timer = setInterval(() => void this.drain().catch((e) => this.log.error(e)), INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // Claims a batch in a short transaction (a lease: the rows are pushed back by LEASE_MS so nobody else takes them),
  // then talks to the outside providers with no transaction open. Holding a transaction across a slow SMTP or SMS call
  // used to outlive the transaction limit, lose the "sent" mark and send the message twice.
  async drain(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const claimed = await this.prisma.$transaction(async (tx) => {
        // SKIP LOCKED lets several API instances share the queue without sending anything twice.
        const ids = (
          await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "NotificationDelivery"
            WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now}
            ORDER BY "nextAttemptAt" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`
        ).map((r) => r.id);
        if (ids.length === 0) return [];
        await tx.notificationDelivery.updateMany({ where: { id: { in: ids } }, data: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) } });
        return tx.notificationDelivery.findMany({ where: { id: { in: ids } }, include: { notification: { select: { title: true, body: true, type: true, data: true } } } });
      });

      let sent = 0;
      for (const d of claimed) {
        try {
          await withTimeout(this.send(d.channel, d.destination, d.notification), SEND_TIMEOUT_MS);
          await this.prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: 'SENT', sentAt: new Date(), attempts: d.attempts + 1, lastError: null } });
          sent++;
        } catch (e) {
          const attempts = d.attempts + 1;
          const next = attempts >= MAX_ATTEMPTS ? null : nextAttemptAt(attempts, now);
          await this.prisma.notificationDelivery.update({
            where: { id: d.id },
            data: { attempts, lastError: (e as Error).message.slice(0, 300), status: next ? 'PENDING' : 'FAILED', ...(next ? { nextAttemptAt: next } : {}) },
          });
          this.log.warn(`${d.channel} delivery ${d.id} failed (attempt ${attempts}): ${(e as Error).message}`);
        }
      }
      return sent;
    } finally {
      this.running = false;
    }
  }

  private send(channel: string, to: string, n: { title: string; body: string; type: string; data: unknown }) {
    const text = `${n.title}\n\n${n.body}`;
    if (channel === 'EMAIL') return this.email.send({ to, subject: n.title, text, html: `<p><strong>${escapeHtml(n.title)}</strong></p><p>${escapeHtml(n.body)}</p>` });
    if (channel === 'SMS') return this.sms.send({ to, text: `${n.title}: ${n.body}` });
    return this.push.send({ token: to, title: n.title, body: n.body, data: { type: n.type } });
  }
}
