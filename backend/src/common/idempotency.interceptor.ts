import {
  CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { Observable, from, of } from 'rxjs';
import { catchError, mergeMap } from 'rxjs/operators';
import { PrismaService } from '../prisma/prisma.module';
import { AppError } from './app-error';

export const IDEMPOTENT_KEY = 'idempotent';
// Opt a retryable POST in. The client must then send `Idempotency-Key` (SDD 6.1).
export const Idempotent = () => SetMetadata(IDEMPOTENT_KEY, true);

const TTL_MS = 24 * 3_600_000;
const KEY_FORMAT = /^[A-Za-z0-9_-]{16,128}$/;

export const hashRequest = (body: unknown) => createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex');

// Same key + same request replays the stored response; same key + different request is rejected;
// a second request while the first is still running is told to retry rather than run twice.
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private prisma: PrismaService, private reflector: Reflector) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (!this.reflector.getAllAndOverride<boolean>(IDEMPOTENT_KEY, [ctx.getHandler(), ctx.getClass()])) return next.handle();

    const http = ctx.switchToHttp();
    const req = http.getRequest();
    const res = http.getResponse();
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !KEY_FORMAT.test(key))
      throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'An Idempotency-Key header (16-128 URL-safe characters) is required.', 400);

    const scope = `${req.method} ${req.route?.path ?? req.path}:${req.user?.sub ?? 'anon'}`;
    const requestHash = hashRequest(req.body);

    const existing = await this.prisma.idempotencyKey.findUnique({ where: { key_scope: { key, scope } } });
    if (existing && existing.expiresAt > new Date()) {
      if (existing.requestHash !== requestHash)
        throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used with a different request.', 422);
      if (existing.responseCode === null)
        throw new AppError('IDEMPOTENCY_IN_PROGRESS', 'A request with this key is still being processed.', 409, [], true);
      res.status(existing.responseCode);
      res.setHeader('Idempotent-Replayed', 'true');
      return of(existing.responseBody);
    }

    try {
      if (existing) await this.prisma.idempotencyKey.delete({ where: { key_scope: { key, scope } } });
      await this.prisma.idempotencyKey.create({ data: { key, scope, requestHash, expiresAt: new Date(Date.now() + TTL_MS) } });
    } catch (e) {
      // Lost the insert race to a concurrent request with the same key.
      if ((e as { code?: string }).code === 'P2002' || (e as { code?: string }).code === 'P2025')
        throw new AppError('IDEMPOTENCY_IN_PROGRESS', 'A request with this key is still being processed.', 409, [], true);
      throw e;
    }

    return next.handle().pipe(
      mergeMap((body) =>
        from(
          this.prisma.idempotencyKey
            .update({
              where: { key_scope: { key, scope } },
              data: { responseCode: res.statusCode, responseBody: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue },
            })
            .then(() => body),
        ),
      ),
      // A failed attempt must not block the client's retry.
      catchError((err) =>
        from(this.prisma.idempotencyKey.deleteMany({ where: { key, scope } }).then(() => { throw err; })),
      ),
    );
  }
}
