import { Injectable } from '@nestjs/common';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.module';

export const TRANSLATION_TARGETS = ['en', 'zh'] as const;
export type TranslationTarget = (typeof TRANSLATION_TARGETS)[number];

// Machine translation of one chat message (FR-MSG-08), kept behind a plain HTTP adapter (FR-EXT-02). It speaks the
// LibreTranslate request shape, which self-hosted and hosted translators share. Nothing is stored and nothing is sent
// until TRANSLATE_URL is set, so a deployment without a translator simply answers "not available".
@Injectable()
export class TranslationService {
  constructor(private prisma: PrismaService) {}

  get enabled() {
    return !!process.env.TRANSLATE_URL;
  }

  async translateMessage(userId: string, threadId: string, messageId: string, target: TranslationTarget) {
    if (!this.enabled) throw new AppError('TRANSLATION_UNAVAILABLE', 'Translation is not available right now.', 503);
    const thread = await this.prisma.thread.findUnique({ where: { id: threadId } });
    if (!thread || (thread.buyerId !== userId && thread.providerId !== userId)) throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
    const msg = await this.prisma.message.findFirst({ where: { id: messageId, threadId } });
    if (!msg) throw new AppError('NOT_FOUND', 'Message not found.', 404);
    if (!msg.body.trim()) return { text: '', target };
    return { text: await this.translate(msg.body, target), target };
  }

  async translate(text: string, target: TranslationTarget): Promise<string> {
    const res = await fetch(process.env.TRANSLATE_URL as string, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: text, source: 'auto', target, format: 'text', ...(process.env.TRANSLATE_API_KEY ? { api_key: process.env.TRANSLATE_API_KEY } : {}) }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!res || !res.ok) throw new AppError('TRANSLATION_UNAVAILABLE', 'Translation is not available right now.', 503);
    const data = (await res.json().catch(() => null)) as { translatedText?: string } | null;
    if (!data?.translatedText) throw new AppError('TRANSLATION_UNAVAILABLE', 'Translation is not available right now.', 503);
    return data.translatedText;
  }
}
