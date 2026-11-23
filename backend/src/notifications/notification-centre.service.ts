import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { DomainEvent, EventBus } from '../events/event-bus';
import { ConfigStore } from '../config/config-store.module';
import { PrismaService } from '../prisma/prisma.module';
import {
  CATEGORIES, CHANNELS, TemplateOverrides, Category, Channel, DEFAULT_CHANNELS, enabledChannels, EVENT_TYPES, recipientsFor, renderEvent,
} from './event-notifications';

// Turns domain events into in-app notifications and queued deliveries (FR-NOT). Runs from the outbox relay, which
// delivers at least once, so everything here is idempotent: the dedupe key makes a replay a no-op.
@Injectable()
export class NotificationCentre implements OnModuleInit {
  private readonly log = new Logger('Notifications');

  constructor(private prisma: PrismaService, private bus: EventBus, private config: ConfigStore) {}

  onModuleInit() {
    for (const type of EVENT_TYPES) this.bus.on(type, async (e) => void (await this.handle(e)));
  }

  async handle(event: DomainEvent): Promise<number> {
    const recipients = recipientsFor(event.type, event.payload);
    let created = 0;
    for (const r of recipients) {
      const user = await this.prisma.user.findUnique({
        where: { id: r.userId },
        select: { id: true, email: true, phone: true, status: true, profile: { select: { locale: true } } },
      });
      if (!user || user.status === 'DEACTIVATED') continue;
      const locale = user.profile?.locale === 'zh' ? 'zh' : 'en';
      const text = renderEvent(event.type, r.audience, locale, await this.config.get<TemplateOverrides>('notifications.templates', {}));
      if (!text) continue;

      const saved = await this.prisma.notificationPreference.findMany({ where: { userId: user.id, category: text.category } });
      const channels = enabledChannels(text.category, saved);
      const tokens = channels.includes('PUSH') ? await this.prisma.deviceToken.findMany({ where: { userId: user.id }, select: { token: true } }) : [];

      const deliveries: { channel: Channel; destination: string }[] = [];
      if (channels.includes('EMAIL') && user.email) deliveries.push({ channel: 'EMAIL', destination: user.email });
      if (channels.includes('SMS') && user.phone) deliveries.push({ channel: 'SMS', destination: user.phone });
      for (const t of tokens) deliveries.push({ channel: 'PUSH', destination: t.token });

      try {
        await this.prisma.notification.create({
          data: {
            userId: user.id, category: text.category, type: event.type, title: text.title, body: text.body,
            data: event.payload as Prisma.InputJsonValue, dedupeKey: `${event.id}:${user.id}`,
            deliveries: { create: deliveries },
          },
        });
        created++;
      } catch (e) {
        if ((e as Prisma.PrismaClientKnownRequestError).code !== 'P2002') throw e; // already handled on an earlier delivery
      }
    }
    return created;
  }

  async list(userId: string, limit: number, cursor?: string, unreadOnly = false) {
    const after = decodeCursor(cursor);
    const rows = await this.prisma.notification.findMany({
      where: { userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: { id: true, category: true, type: true, title: true, body: true, data: true, readAt: true, createdAt: true },
    });
    const unread = await this.prisma.notification.count({ where: { userId, readAt: null } });
    return { ...toPage(rows, limit), unread };
  }

  async markRead(userId: string, id: string) {
    const res = await this.prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    if (res.count === 0 && !(await this.prisma.notification.findFirst({ where: { id, userId }, select: { id: true } })))
      throw new AppError('NOT_FOUND', 'Notification not found.', 404);
  }

  async markAllRead(userId: string) {
    await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
  }

  // One row per category and channel, defaults filled in, so the app can render a complete switch board.
  async preferences(userId: string) {
    const saved = await this.prisma.notificationPreference.findMany({ where: { userId } });
    return CATEGORIES.map((category) => ({ category, channels: Object.fromEntries(CHANNELS.map((ch) => [ch, enabledChannels(category, saved).includes(ch)])) }));
  }

  async setPreference(userId: string, category: Category, channel: Channel, enabled: boolean) {
    // Security and account notices cannot be fully silenced: at least one channel stays on for ACCOUNT.
    if (category === 'ACCOUNT' && !enabled) {
      const saved = await this.prisma.notificationPreference.findMany({ where: { userId, category } });
      const others = enabledChannels(category, saved).filter((c) => c !== channel);
      if (others.length === 0) throw new AppError('PREFERENCE_REQUIRED', 'Keep at least one way to receive account notices.', 409);
    }
    await this.prisma.notificationPreference.upsert({
      where: { userId_category_channel: { userId, category, channel } },
      create: { userId, category, channel, enabled },
      update: { enabled },
    });
    return this.preferences(userId);
  }

  async registerDevice(userId: string, token: string, platform: string) {
    // A token belongs to whoever signed in last on that device, so it moves between accounts instead of duplicating.
    await this.prisma.deviceToken.upsert({
      where: { token },
      create: { token, userId, platform },
      update: { userId, platform, lastSeen: new Date() },
    });
  }

  async removeDevice(userId: string, token: string) {
    await this.prisma.deviceToken.deleteMany({ where: { token, userId } });
  }
}

export { DEFAULT_CHANNELS };
