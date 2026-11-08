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
    await this.assertNotBlocked(buyerId, pid);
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
    const upload = await this.storage.presignUpload(key, contentType, MAX_ATTACHMENT_BYTES);
    if (!this.prisma.uploadIntent) return { key, upload };
    const intent = await this.prisma.uploadIntent.create({
      data: { ownerId: userId, scope: `message:${threadId}`, storageKey: key, contentType, sizeBytes, expiresAt: new Date(Date.now() + 15 * 60_000) },
      select: { id: true },
    });
    return { intentId: intent.id, key, upload };
  }

  async send(userId: string, threadId: string, body: string, attachmentKey?: string) {
    const t = await this.member(userId, threadId);
    await this.assertNotBlocked(t.buyerId, t.providerId);
    const text = body.trim();
    if (!text && !attachmentKey) throw new AppError('VALIDATION_FAILED', 'Write a message or attach an image.', 400, [{ field: 'body', issue: 'empty' }]);
    if (text.length > MAX_MESSAGE_CHARS) throw new AppError('VALIDATION_FAILED', 'That message is too long.', 400, [{ field: 'body', issue: 'too_long' }]);
    if (attachmentKey) {
      if (!attachmentKey.startsWith(`messages/${threadId}/`)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'attachmentKey', issue: 'invalid' }]);
      if (this.prisma.uploadIntent) {
        const intent = await this.prisma.uploadIntent.findFirst({ where: { ownerId: userId, scope: `message:${threadId}`, storageKey: attachmentKey, consumedAt: null, expiresAt: { gt: new Date() } } });
        if (!intent) throw new AppError('VALIDATION_FAILED', 'This attachment is missing or expired.', 400, [{ field: 'attachmentKey', issue: 'invalid' }]);
        const object = await this.storage.head(attachmentKey);
        if (!object || object.size < 1 || object.size > MAX_ATTACHMENT_BYTES || (object.contentType && object.contentType !== intent.contentType))
          throw new AppError('VALIDATION_FAILED', 'This attachment is unavailable or has the wrong type.', 400, [{ field: 'attachmentKey', issue: 'invalid' }]);
        if ((await this.scanner.scan(attachmentKey)) !== 'CLEAN') throw new AppError('VALIDATION_FAILED', 'This attachment failed the security scan.', 400, [{ field: 'attachmentKey', issue: 'infected' }]);
      }
      await intakeImage(this.storage, this.scanner, attachmentKey, 1600);
    }
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.message.create({ data: { threadId, senderId: userId, body: text, attachmentKey: attachmentKey ?? null } });
      if (attachmentKey && tx.uploadIntent) await tx.uploadIntent.updateMany({ where: { ownerId: userId, scope: `message:${threadId}`, storageKey: attachmentKey, consumedAt: null }, data: { consumedAt: new Date() } });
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

  // FR-MSG-06: a block in either direction stops new threads and new messages between the two people.
  private async assertNotBlocked(a: string, b: string) {
    const hit = await this.prisma.userBlock.findFirst({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] }, select: { blockerId: true } });
    if (hit) throw new AppError('MESSAGING_BLOCKED', 'You cannot message this person.', 403);
  }

  private otherParty(t: { buyerId: string; providerId: string }, userId: string) {
    return t.buyerId === userId ? t.providerId : t.buyerId;
  }

  // Blocks the other person in a conversation. Safe to repeat.
  async block(userId: string, threadId: string) {
    const other = this.otherParty(await this.member(userId, threadId), userId);
    await this.prisma.userBlock.upsert({ where: { blockerId_blockedId: { blockerId: userId, blockedId: other } }, create: { blockerId: userId, blockedId: other }, update: {} });
    return { blocked: true };
  }

  async unblock(userId: string, threadId: string) {
    const other = this.otherParty(await this.member(userId, threadId), userId);
    await this.prisma.userBlock.deleteMany({ where: { blockerId: userId, blockedId: other } });
    return { blocked: false };
  }

  // Lets the app offer Block or Unblock, and say when the other person has blocked you.
  async blockState(userId: string, threadId: string) {
    const other = this.otherParty(await this.member(userId, threadId), userId);
    const [mine, theirs] = await Promise.all([
      this.prisma.userBlock.findUnique({ where: { blockerId_blockedId: { blockerId: userId, blockedId: other } } }),
      this.prisma.userBlock.findUnique({ where: { blockerId_blockedId: { blockerId: other, blockedId: userId } } }),
    ]);
    return { blockedByMe: !!mine, blockedByThem: !!theirs };
  }

  // A report about the other person. The reported message is copied so an administrator can judge it without opening the thread.
  async report(userId: string, threadId: string, reason: string, messageId?: string) {
    const other = this.otherParty(await this.member(userId, threadId), userId);
    let messageBody: string | null = null;
    if (messageId) {
      const m = await this.prisma.message.findFirst({ where: { id: messageId, threadId, senderId: other }, select: { body: true } });
      if (!m) throw new AppError('NOT_FOUND', 'Message not found.', 404);
      messageBody = m.body;
    }
    const r = await this.prisma.messageReport.create({ data: { threadId, messageId: messageId ?? null, reporterId: userId, reportedId: other, reason: reason.trim(), messageBody } });
    return { id: r.id };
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
