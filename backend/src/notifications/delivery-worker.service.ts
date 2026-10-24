import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module';
import { EmailAdapter, PushAdapter, SmsAdapter } from './adapters';
import { MAX_ATTEMPTS, nextAttemptAt } from './event-notifications';

const INTERVAL_MS = 15_000;
const BATCH = 50;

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

  async drain(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      // SKIP LOCKED lets several API instances share the queue without sending anything twice.
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "NotificationDelivery"
          WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now}
          ORDER BY "nextAttemptAt" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
        let sent = 0;
        for (const { id } of rows) {
          const d = await tx.notificationDelivery.findUniqueOrThrow({ where: { id }, include: { notification: { select: { title: true, body: true, type: true, data: true } } } });
          try {
            await this.send(d.channel, d.destination, d.notification);
            await tx.notificationDelivery.update({ where: { id }, data: { status: 'SENT', sentAt: new Date(), attempts: d.attempts + 1, lastError: null } });
            sent++;
          } catch (e) {
            const attempts = d.attempts + 1;
            const next = attempts >= MAX_ATTEMPTS ? null : nextAttemptAt(attempts, now);
            await tx.notificationDelivery.update({
              where: { id },
              data: { attempts, lastError: (e as Error).message.slice(0, 300), status: next ? 'PENDING' : 'FAILED', ...(next ? { nextAttemptAt: next } : {}) },
            });
            this.log.warn(`${d.channel} delivery ${id} failed (attempt ${attempts}): ${(e as Error).message}`);
          }
        }
        return sent;
      });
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
