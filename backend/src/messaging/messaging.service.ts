import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { intakeImage } from '../storage/image';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';
import { ChatGateway } from './chat.gateway';

export const MAX_MESSAGE_CHARS = 4000;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const ATTACH_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };

@Injectable()
export class MessagingService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageAdapter,
    private scanner: ScannerAdapter,
    private outbox: OutboxService,
    private gateway: ChatGateway,
  ) {}

  // A buyer opens a thread with a provider the request was routed to; a provider opens one on a request routed to them.
  async open(userId: string, role: string, requestId: string, providerId?: string) {
    const req = await this.prisma.sourcingRequest.findUnique({ where: { id: requestId }, select: { buyerId: true } });
    if (!req) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    const isBuyer = role.startsWith('BUYER');
    const buyerId = req.buyerId;
    const pid = isBuyer ? providerId : userId;
    if ((isBuyer && buyerId !== userId) || !pid) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    const routed = await this.prisma.requestRecipient.findUnique({ where: { requestId_providerId: { requestId, providerId: pid } } });
    if (!routed || routed.declinedAt) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    return this.prisma.thread.upsert({
      where: { requestId_buyerId_providerId: { requestId, buyerId, providerId: pid } },
      create: { requestId, buyerId, providerId: pid },
      update: {},
    });
  }

  async list(userId: string) {
    const threads = await this.prisma.thread.findMany({
      where: { OR: [{ buyerId: userId }, { providerId: userId }] },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        reads: { where: { userId } },
      },
    });
    const peerIds = threads.map((t) => (t.buyerId === userId ? t.providerId : t.buyerId));
    const [profiles, requests] = await Promise.all([
      this.prisma.profile.findMany({ where: { userId: { in: peerIds } }, select: { userId: true, displayName: true } }),
      this.prisma.sourcingRequest.findMany({ where: { id: { in: threads.map((t) => t.requestId) } }, select: { id: true, title: true } }),
    ]);
    const out = await Promise.all(
      threads.map(async (t) => {
        const peerId = t.buyerId === userId ? t.providerId : t.buyerId;
        const lastRead = t.reads[0]?.lastReadAt ?? new Date(0);
        const unread = await this.prisma.message.count({ where: { threadId: t.id, senderId: { not: userId }, createdAt: { gt: lastRead } } });
        return {
          id: t.id, requestId: t.requestId, requestTitle: requests.find((r) => r.id === t.requestId)?.title ?? null,
          peerName: profiles.find((p) => p.userId === peerId)?.displayName ?? null,
          lastMessage: t.messages[0] ? { body: t.messages[0].body, createdAt: t.messages[0].createdAt, mine: t.messages[0].senderId === userId } : null,
          unread,
        };
      }),
    );
    return out.sort((a, b) => +(b.lastMessage?.createdAt ?? 0) - +(a.lastMessage?.createdAt ?? 0));
  }

  async messages(userId: string, threadId: string, limit: number, cursor?: string) {
    await this.member(userId, threadId);
    const after = decodeCursor(cursor);
    const rows = await this.prisma.message.findMany({
      where: { threadId },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    return { ...page, items: await Promise.all(page.items.map((m) => this.view(m, userId))) };
  }

  async attachmentUpload(userId: string, threadId: string, contentType: string, sizeBytes: number) {
    await this.member(userId, threadId);
    const ext = ATTACH_EXT[contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG and PNG images can be attached.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (sizeBytes < 1 || sizeBytes > MAX_ATTACHMENT_BYTES)
      throw new AppError('VALIDATION_FAILED', 'Attachments must be 5 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    const key = `messages/${threadId}/${randomUUID()}.${ext}`;
    return { key, upload: await this.storage.presignUpload(key, contentType, MAX_ATTACHMENT_BYTES) };
  }

  async send(userId: string, threadId: string, body: string, attachmentKey?: string) {
    const t = await this.member(userId, threadId);
    const text = body.trim();
    if (!text && !attachmentKey) throw new AppError('VALIDATION_FAILED', 'Write a message or attach an image.', 400, [{ field: 'body', issue: 'empty' }]);
    if (text.length > MAX_MESSAGE_CHARS) throw new AppError('VALIDATION_FAILED', 'That message is too long.', 400, [{ field: 'body', issue: 'too_long' }]);
    if (attachmentKey) {
      if (!attachmentKey.startsWith(`messages/${threadId}/`)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'attachmentKey', issue: 'invalid' }]);
      await intakeImage(this.storage, this.scanner, attachmentKey, 1600);
    }
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.message.create({ data: { threadId, senderId: userId, body: text, attachmentKey: attachmentKey ?? null } });
      await tx.threadRead.upsert({ where: { threadId_userId: { threadId, userId } }, create: { threadId, userId }, update: { lastReadAt: m.createdAt } });
      const recipientId = t.buyerId === userId ? t.providerId : t.buyerId;
      await this.outbox.enqueue('message.sent', { threadId, messageId: m.id, senderId: userId, recipientId }, tx);
      return m;
    });
    // Each participant gets the message in their own view (it carries the `mine` flag), over their user room.
    for (const uid of [t.buyerId, t.providerId]) this.gateway.emitToUser(uid, 'message', { threadId, message: await this.view(msg, uid) });
    return this.view(msg, userId);
  }

  async markRead(userId: string, threadId: string) {
    await this.member(userId, threadId);
    await this.prisma.threadRead.upsert({ where: { threadId_userId: { threadId, userId } }, create: { threadId, userId }, update: { lastReadAt: new Date() } });
  }

  private async member(userId: string, threadId: string) {
    const t = await this.prisma.thread.findUnique({ where: { id: threadId } });
    if (!t || (t.buyerId !== userId && t.providerId !== userId)) throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
    return t;
  }

  private async view(m: { id: string; threadId: string; senderId: string; body: string; attachmentKey: string | null; createdAt: Date }, viewerId: string) {
    return {
      id: m.id, threadId: m.threadId, body: m.body, createdAt: m.createdAt, mine: m.senderId === viewerId,
      attachmentUrl: m.attachmentKey ? await this.storage.presignDownload(m.attachmentKey, 3600) : null,
    };
  }
}
