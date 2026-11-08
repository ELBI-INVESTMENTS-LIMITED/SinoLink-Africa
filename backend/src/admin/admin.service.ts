import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { ConfigStore } from '../config/config-store.module';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { AuditQuery, CreateAdminDto, ALL_ADMIN_ROLES, OrderListQuery, SetStatusDto, UserListQuery } from './admin.dto';

export interface Actor {
  id: string;
  role: string;
  ip?: string | null;
  correlationId?: string | null;
}

const USER_SELECT = { id: true, email: true, phone: true, role: true, status: true, createdAt: true } as const;

@Injectable()
export class AdminService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private configStore: ConfigStore,
    private outbox: OutboxService,
  ) {}

  async metrics() {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const [byRole, pending, outboxBacklog, failedOutbox, kycCases, pendingKyc, activeRequests, activeOrders, paymentsToday, openDisputes, pendingPayouts, failedNotifications, recentOrders] = await Promise.all([
      this.prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
      this.prisma.user.count({ where: { status: 'PENDING_VERIFICATION' } }),
      this.prisma.outboxEvent.count({ where: { publishedAt: null } }),
      this.prisma.outboxEvent.count({ where: { publishedAt: null, attempts: { gte: 5 } } }),
      this.prisma.kycCase.findMany({
        where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } },
        orderBy: { submittedAt: 'asc' },
        take: 5,
      }),
      this.prisma.kycCase.count({ where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
      this.prisma.sourcingRequest.count({ where: { status: { in: ['OPEN', 'ACCEPTED'] } } }),
      this.prisma.order.count({ where: { status: { in: ['AWAITING_PAYMENT', 'PAID', 'SHIPPED', 'DELIVERED', 'DISPUTED'] } } }),
      this.prisma.payment.count({ where: { status: 'CAPTURED', createdAt: { gte: startOfDay } } }),
      this.prisma.dispute.count({ where: { status: 'OPEN' } }),
      this.prisma.payout.count({ where: { status: 'PENDING' } }),
      this.prisma.notificationDelivery.count({ where: { status: 'FAILED' } }),
      this.prisma.order.findMany({ where: { createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }, select: { createdAt: true, buyerTotalMinor: true } }),
    ]);
    const applicants = await this.prisma.user.findMany({
      where: { id: { in: kycCases.map((c) => c.userId) } },
      select: { id: true, email: true, phone: true, role: true },
    });
    const who = new Map(applicants.map((u) => [u.id, u]));
    const usersByRole = Object.fromEntries(byRole.map((r) => [r.role, r._count._all]));
    const alerts: { id: string; level: 'warn' | 'error' | 'info'; text: string; at: string }[] = [];
    const now = new Date().toISOString();
    if (failedOutbox) alerts.push({ id: 'outbox-failed', level: 'error', text: `${failedOutbox} domain events failed after repeated retries`, at: now });
    if (outboxBacklog > 100) alerts.push({ id: 'outbox-backlog', level: 'warn', text: `Event queue backlog: ${outboxBacklog} unpublished`, at: now });
    if (failedNotifications) alerts.push({ id: 'notifications-failed', level: 'warn', text: `${failedNotifications} notification deliveries failed`, at: now });
    const dailyByDay = new Map<string, { orders: number; gmv: bigint }>();
    for (const order of recentOrders) {
      const day = order.createdAt.toISOString().slice(0, 10);
      const current = dailyByDay.get(day) ?? { orders: 0, gmv: 0n };
      current.orders++;
      current.gmv += order.buyerTotalMinor;
      dailyByDay.set(day, current);
    }
    return {
      kpis: {
        registeredUsers: byRole.reduce((n, r) => n + r._count._all, 0),
        pendingKyc,
        activeRequests,
        activeOrders,
        paymentsToday,
        openDisputes,
        pendingPayouts,
        failedNotifications,
      },
      usersByRole,
      unverifiedUsers: pending,
      daily: [...dailyByDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, orders: value.orders, gmv: value.gmv.toString() })),
      kyc: kycCases.map((c) => ({
        id: c.id,
        name: who.get(c.userId)?.email ?? who.get(c.userId)?.phone ?? 'Unknown',
        role: who.get(c.userId)?.role ?? '',
        submitted: c.submittedAt?.toISOString() ?? '',
        waitingHours: c.submittedAt ? Math.floor((Date.now() - c.submittedAt.getTime()) / 3_600_000) : 0,
      })),
      alerts,
    };
  }

  async listUsers(q: UserListQuery) {
    const limit = q.limit ?? 20;
    const where: Prisma.UserWhereInput = {
      ...(q.role ? { role: q.role as never } : {}),
      ...(q.status ? { status: q.status as never } : {}),
      ...(q.q
        ? { OR: [{ email: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }] }
        : {}),
    };
    const after = decodeCursor(q.cursor);
    const rows = await this.prisma.user.findMany({
      where,
      select: USER_SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    return toPage(rows, limit);
  }

  async listAgents(q: UserListQuery) {
    const limit = q.limit ?? 20;
    const after = decodeCursor(q.cursor);
    const rows = await this.prisma.user.findMany({
      where: {
        role: { in: ['AGENT', 'SUPPLIER', 'LOGISTICS'] },
        ...(q.status ? { status: q.status as never } : {}),
        ...(q.q ? { OR: [{ email: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { profile: { is: { displayName: { contains: q.q, mode: 'insensitive' } } } }] } : {}),
      },
      select: { ...USER_SELECT, profile: { include: { categories: { include: { category: true } } } } },
      orderBy: { id: 'asc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const cases = await this.prisma.kycCase.findMany({
      where: { userId: { in: rows.map((r) => r.id) } },
      orderBy: { version: 'desc' },
    });
    const latest = new Map<string, (typeof cases)[number]>();
    for (const c of cases) if (!latest.has(c.userId)) latest.set(c.userId, c);
    const page = toPage(rows, limit);
    return {
      ...page,
      items: page.items.map((agent) => ({
        ...agent,
        kyc: latest.get(agent.id) ? {
          status: latest.get(agent.id)!.status,
          version: latest.get(agent.id)!.version,
          submittedAt: latest.get(agent.id)!.submittedAt,
          decidedAt: latest.get(agent.id)!.decidedAt,
          payoutAccountHolderName: latest.get(agent.id)!.payoutAccountHolderName,
        } : null,
      })),
    };
  }

  // Read-only view of orders for support and finance.
  async listOrders(q: OrderListQuery) {
    const limit = q.limit ?? 20;
    const where: Prisma.OrderWhereInput = {
      ...(q.status ? { status: q.status as never } : {}),
      ...(q.q ? { id: { startsWith: q.q.trim().toLowerCase() } } : {}),
    };
    const after = decodeCursor(q.cursor);
    const rows = await this.prisma.order.findMany({
      where,
      select: { id: true, requestId: true, buyerId: true, providerId: true, status: true, buyerCurrency: true, buyerTotalMinor: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    const names = await this.namesFor(page.items);
    return { ...page, items: page.items.map((o) => ({ ...o, ...names(o) })) };
  }

  async getOrder(id: string) {
    const o = await this.prisma.order.findUnique({
      where: { id },
      include: {
        history: { orderBy: { createdAt: 'asc' } },
        shipment: { include: { events: { orderBy: { createdAt: 'asc' } } } },
        disputes: { select: { id: true, status: true, reason: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
        payments: { select: { id: true, status: true, amountMinor: true, currency: true, createdAt: true } },
      },
    });
    if (!o) throw new AppError('ORDER_NOT_FOUND', 'Order not found.', 404);
    const names = await this.namesFor([o]);
    // The delivery address is for the provider and the carrier; support sees only the country.
    const { shippingAddress, ...rest } = o;
    const shipToCountry = (shippingAddress as { country?: string } | null)?.country ?? null;
    return { ...rest, ...names(o), shipToCountry };
  }

  private async namesFor(orders: { requestId: string; buyerId: string; providerId: string }[]) {
    const [users, requests] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: [...new Set(orders.flatMap((o) => [o.buyerId, o.providerId]))] } }, select: { id: true, email: true, phone: true } }),
      this.prisma.sourcingRequest.findMany({ where: { id: { in: orders.map((o) => o.requestId) } }, select: { id: true, title: true } }),
    ]);
    const who = new Map(users.map((u) => [u.id, u.email ?? u.phone]));
    const title = new Map(requests.map((r) => [r.id, r.title]));
    return (o: { requestId: string; buyerId: string; providerId: string }) => ({
      requestTitle: title.get(o.requestId) ?? null,
      buyer: who.get(o.buyerId) ?? null,
      provider: who.get(o.providerId) ?? null,
    });
  }

  async getUser(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { ...USER_SELECT, profile: true, sessions: { where: { revokedAt: null }, select: { id: true, device: true, createdAt: true } } },
    });
    if (!user) throw new AppError('USER_NOT_FOUND', 'User not found.', 404);
    const kyc = await this.prisma.kycCase?.findFirst({
      where: { userId: id },
      orderBy: { version: 'desc' },
      select: { id: true, status: true, version: true, submittedAt: true, decidedAt: true, payoutAccountHolderName: true },
    });
    const activity = await this.prisma.auditLog.findMany({
      where: { OR: [{ actorId: id }, { entityType: 'User', entityId: id }] },
      orderBy: { seq: 'desc' },
      take: 20,
      select: { seq: true, ts: true, action: true, actorRole: true },
    });
    return { ...user, kyc: kyc ?? null, activity: activity.map((a) => ({ ...a, seq: a.seq.toString() })) };
  }

  // FR-ADM-02: suspend / restore / deactivate with a mandatory reason; suspension kills live sessions.
  async setStatus(actor: Actor, id: string, dto: SetStatusDto) {
    if (id === actor.id) throw new AppError('SELF_CHANGE', 'You cannot change your own account status.', 409);
    const target = await this.prisma.user.findUnique({ where: { id }, select: USER_SELECT });
    if (!target) throw new AppError('USER_NOT_FOUND', 'User not found.', 404);
    if (ALL_ADMIN_ROLES.includes(target.role) && actor.role !== 'ADMIN_SUPER')
      throw new AppError('FORBIDDEN', 'Only a Super Administrator can change administrator accounts.', 403);
    if (target.status === dto.status) return target;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id }, data: { status: dto.status }, select: USER_SELECT });
      if (dto.status !== 'ACTIVE') await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(
        {
          actorId: actor.id, actorRole: actor.role, action: 'USER_STATUS_CHANGED', entityType: 'User', entityId: id,
          before: { status: target.status }, after: { status: dto.status, reason: dto.reason },
          ip: actor.ip, correlationId: actor.correlationId,
        },
        tx,
      );
      return updated;
    });
  }

  // FR-AUTH-08: administrators are only ever created by a Super Administrator.
  async createAdmin(actor: Actor, dto: CreateAdminDto) {
    if (await this.prisma.user.findUnique({ where: { email: dto.email } }))
      throw new AppError('ACCOUNT_EXISTS', 'An account with this email already exists.', 409);
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email: dto.email, role: dto.role, passwordHash, status: 'ACTIVE' },
        select: USER_SELECT,
      });
      await this.audit.record(
        {
          actorId: actor.id, actorRole: actor.role, action: 'ADMIN_CREATED', entityType: 'User', entityId: user.id,
          after: { email: dto.email, role: dto.role }, ip: actor.ip, correlationId: actor.correlationId,
        },
        tx,
      );
      return user;
    });
  }

  async searchAudit(q: AuditQuery) {
    const limit = Math.min(Number(q.limit) || 50, 200);
    const where: Prisma.AuditLogWhereInput = {
      ...(q.action ? { action: q.action } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.cursor ? { seq: { lt: BigInt(q.cursor) } } : {}),
    };
    await this.audit.flush(); // show entries that have not been chained yet, so the screen never lags a change
    const rows = await this.prisma.auditLog.findMany({
      where, orderBy: { seq: 'desc' }, take: limit + 1,
      select: { seq: true, id: true, ts: true, actorId: true, actorRole: true, action: true, entityType: true, entityId: true, correlationId: true },
    });
    const items = rows.slice(0, limit).map((r) => ({ ...r, seq: r.seq.toString() }));
    return { items, next_cursor: rows.length > limit ? items[items.length - 1].seq : null };
  }

  async verifyAudit() {
    await this.audit.flush();
    const first = await this.prisma.auditLog.findFirst({ orderBy: { seq: 'asc' }, select: { seq: true } });
    if (!first) return { ok: true, brokenAt: null };
    const brokenAt = await this.audit.verify(first.seq, 10_000);
    return { ok: brokenAt === null, brokenAt };
  }

  listConfig() {
    return this.prisma.configSetting.findMany({ orderBy: { key: 'asc' } });
  }

  async setConfig(actor: Actor, key: string, value: Record<string, unknown>) {
    const row = await this.prisma.$transaction(async (tx) => {
      const prev = await tx.configSetting.findUnique({ where: { key } });
      const json = value as Prisma.InputJsonValue;
      const saved = prev
        ? await tx.configSetting.update({ where: { key }, data: { value: json, version: { increment: 1 }, changedBy: actor.id, effectiveFrom: new Date() } })
        : await tx.configSetting.create({ data: { key, value: json, changedBy: actor.id } });
      await this.audit.record(
        {
          actorId: actor.id, actorRole: actor.role, action: 'CONFIG_CHANGED', entityType: 'ConfigSetting', entityId: key,
          before: prev?.value, after: value, ip: actor.ip, correlationId: actor.correlationId,
        },
        tx,
      );
      await this.outbox.enqueue('config.changed', { key }, tx);
      return saved;
    });
    await this.configStore.invalidate(key);
    return row;
  }
}
