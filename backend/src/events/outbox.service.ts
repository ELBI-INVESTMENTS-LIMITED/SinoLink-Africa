import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';

@Injectable()
export class OutboxService {
  constructor(private prisma: PrismaService) {}

  // Pass `tx` so the event commits atomically with the state change (ADR-009).
  async enqueue(type: string, payload: unknown, tx?: Prisma.TransactionClient) {
    const db = tx ?? this.prisma;
    return db.outboxEvent.create({ data: { type, payload: payload as Prisma.InputJsonValue } });
  }
}
