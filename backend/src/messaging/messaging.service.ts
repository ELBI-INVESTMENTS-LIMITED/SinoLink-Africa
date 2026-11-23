import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { intakeImage, intakePdf } from '../storage/image';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';
import { ChatGateway } from './chat.gateway';
import { leaksContactDetails } from './contact-leak';

export const MAX_MESSAGE_CHARS = 2000; // FR-MSG-02
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // FR-MSG-02
const ATTACH_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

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
    const t = await this.member(userId, threadId);
    // FR-MSG-04: fetching the conversation is what "delivered" means for the other side's messages.
    await this.prisma.message.updateMany({ where: { threadId, senderId: { not: userId }, deliveredAt: null }, data: { deliveredAt: new Date() } });
    const peerId = t.buyerId === userId ? t.providerId : t.buyerId;
    const peerRead = (await this.prisma.threadRead.findUnique({ where: { threadId_userId: { threadId, userId: peerId } } }))?.lastReadAt ?? null;
    const after = decodeCursor(cursor);
    const rows = await this.prisma.message.findMany({
      where: { threadId },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    return { ...page, items: await Promise.all(page.items.map((m) => this.view(m, userId, peerRead))) };
  }

  async attachmentUpload(userId: string, threadId: string, contentType: string, sizeBytes: number) {
    await this.member(userId, threadId);
    const ext = ATTACH_EXT[contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG, PNG and PDF files can be attached.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (sizeBytes < 1 || sizeBytes > MAX_ATTACHMENT_BYTES)
      throw new AppError('VALIDATION_FAILED', 'Attachments must be 10 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    const key = `messages/${threadId}/${randomUUID()}.${ext}`;
    return { key, upload: await this.storage.presignUpload(key, contentType, MAX_ATTACHMENT_BYTES) };
  }

  async send(userId: string, threadId: string, body: string, attachmentKeys: string[] = []) {
    const t = await this.member(userId, threadId);
    await this.assertNotBlocked(t.buyerId, t.providerId);
    const text = body.trim();
    if (!text && !attachmentKeys.length) throw new AppError('VALIDATION_FAILED', 'Write a message or attach a file.', 400, [{ field: 'body', issue: 'empty' }]);
    if (text.length > MAX_MESSAGE_CHARS) throw new AppError('VALIDATION_FAILED', 'That message is too long.', 400, [{ field: 'body', issue: 'too_long' }]);
    if (attachmentKeys.length > MAX_ATTACHMENTS) throw new AppError('VALIDATION_FAILED', `You can attach up to ${MAX_ATTACHMENTS} files to a message.`, 400, [{ field: 'attachmentKeys', issue: 'too_many' }]);
    for (const key of new Set(attachmentKeys)) {
      if (!key.startsWith(`messages/${threadId}/`)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'attachmentKeys', issue: 'invalid' }]);
      if (key.endsWith('.pdf')) await intakePdf(this.storage, this.scanner, key);
      else await intakeImage(this.storage, this.scanner, key, 1600);
    }
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.message.create({ data: { threadId, senderId: userId, body: text, attachmentKeys: [...new Set(attachmentKeys)], flagged: leaksContactDetails(text) } });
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
    const t = await this.member(userId, threadId);
    const now = new Date();
    await this.prisma.message.updateMany({ where: { threadId, senderId: { not: userId }, deliveredAt: null }, data: { deliveredAt: now } });
    await this.prisma.threadRead.upsert({ where: { threadId_userId: { threadId, userId } }, create: { threadId, userId }, update: { lastReadAt: now } });
    // The sender's ticks turn to "read" without them reopening the conversation.
    this.gateway.emitToUser(t.buyerId === userId ? t.providerId : t.buyerId, 'read', { threadId, at: now.toISOString() });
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
    const t = await this.member(userId, threadId);
    const other = this.otherParty(t, userId);
    const live = await this.prisma.order.count({
      where: { buyerId: t.buyerId, providerId: t.providerId, status: { notIn: ['COMPLETED', 'CANCELLED', 'REFUNDED'] } },
    });
    if (live > 0) throw new AppError('BLOCK_NOT_ALLOWED', 'You cannot block someone while an order with them is in progress. Report them instead.', 409);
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

  private async view(m: { id: string; threadId: string; senderId: string; body: string; attachmentKey: string | null; attachmentKeys?: string[]; createdAt: Date; flagged?: boolean; deliveredAt?: Date | null }, viewerId: string, peerReadAt: Date | null = null) {
    const keys = m.attachmentKeys?.length ? m.attachmentKeys : m.attachmentKey ? [m.attachmentKey] : [];
    const attachments = await Promise.all(keys.map(async (k) => ({ url: await this.storage.presignDownload(k, 3600), kind: k.endsWith('.pdf') ? 'pdf' : 'image' })));
    return {
      id: m.id, threadId: m.threadId, body: m.body, createdAt: m.createdAt, mine: m.senderId === viewerId,
      // Only the sender is told, so they can think again; the other person sees nothing different.
      ...(m.senderId === viewerId && m.flagged ? { flagged: true } : {}),
      attachments,
      // FR-MSG-04: the sender sees SENT, DELIVERED or READ on their own messages.
      ...(m.senderId === viewerId ? { status: peerReadAt && peerReadAt >= m.createdAt ? 'READ' : m.deliveredAt ? 'DELIVERED' : 'SENT' } : {}),
      attachmentUrl: attachments[0]?.url ?? null, // for older app versions
    };
  }
}
