import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { ConfigStore } from '../config/config-store.module';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { RULES, TemplateOverrides } from '../notifications/event-notifications';
import { computeFee, DEFAULT_FEE_RULE, FeeRule, FeeTier, pickFeeTier, tierToRule } from '../quotations/quotation-calc';
import { ActivityListQuery, FeeSimulateDto, TemplateDto, AuditQuery, CreateAdminDto, ALL_ADMIN_ROLES, OrderListQuery, SetRoleDto, SetStatusDto, UserListQuery } from './admin.dto';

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

  // FR-ADM-01. Counts and the 7-day orders series are live.
  async metrics() {
    const [byRole, pending, outboxBacklog, failedOutbox, kycCases, pendingKyc] = await Promise.all([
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
    // FR-ADM-08: things that need a person, beyond the event queue.
    const stuckSince = new Date(Date.now() - 30 * 60_000);
    const lateSince = new Date(Date.now() - 24 * 3_600_000);
    const startOfDay = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    const weekAgo = new Date(startOfDay.getTime() - 6 * 86_400_000);
    const recentOrders = await this.prisma.order.findMany({ where: { createdAt: { gte: weekAgo } }, select: { createdAt: true }, take: 20_000 });
    const perDay = new Map<string, number>();
    for (const o of recentOrders) perDay.set(o.createdAt.toISOString().slice(0, 10), (perDay.get(o.createdAt.toISOString().slice(0, 10)) ?? 0) + 1);
    const paidOrders = await this.prisma.order.findMany({ where: { paidAt: { gte: weekAgo } }, select: { paidAt: true }, take: 20_000 });
    const paidPerDay = new Map<string, number>();
    for (const o of paidOrders) if (o.paidAt) { const d = o.paidAt.toISOString().slice(0, 10); paidPerDay.set(d, (paidPerDay.get(d) ?? 0) + 1); }
    const daily = Array.from({ length: 7 }, (_, i) => {
      const day = new Date(weekAgo.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      return { day: day.slice(5), orders: perDay.get(day) ?? 0, paid: paidPerDay.get(day) ?? 0 };
    });
    // Value paid in the last 7 days. Orders are in several currencies, so it is kept per currency, never added across them
    // (same basis as the "Sales by day" report: the buyer's total of orders that have been paid).
    const paidGroups = await this.prisma.order.groupBy({ by: ['buyerCurrency'], where: { paidAt: { gte: weekAgo } }, _sum: { buyerTotalMinor: true }, _count: { _all: true } });
    const paidValue = paidGroups
      .map((g) => ({ currency: g.buyerCurrency, totalMinor: String(g._sum.buyerTotalMinor ?? 0n), orders: g._count._all }))
      .sort((a, b) => b.orders - a.orders);
    const [activeRequests, activeOrders, paymentsToday, openDisputes, unroutedRequests] = await Promise.all([
      this.prisma.sourcingRequest.count({ where: { status: 'OPEN' } }),
      this.prisma.order.count({ where: { status: { in: ['AWAITING_PAYMENT', 'PAID', 'SHIPPED', 'DELIVERED'] } } }),
      this.prisma.payment.count({ where: { status: 'CAPTURED', createdAt: { gte: startOfDay } } }),
      this.prisma.dispute.count({ where: { status: { in: ['OPEN', 'UNDER_REVIEW', 'AWAITING_INFO'] } } }),
      // Open requests that reached no provider (none approved, available and matching): nobody will ever quote them.
      this.prisma.sourcingRequest.count({ where: { status: 'OPEN', recipients: { none: {} } } }),
    ]);
    const [stuckPayments, openExceptions, lateDisputes] = await Promise.all([
      this.prisma.payment.count({ where: { status: 'INITIATED', createdAt: { lte: stuckSince } } }),
      this.prisma.opsException.count({ where: { status: 'OPEN' } }),
      this.prisma.dispute.count({ where: { status: { in: ['OPEN', 'UNDER_REVIEW', 'AWAITING_INFO'] }, firstResponseAt: null, createdAt: { lte: lateSince } } }),
    ]);
    if (stuckPayments) alerts.push({ id: 'payments-stuck', level: 'warn', text: `${stuckPayments} payments have waited over 30 minutes for the gateway to confirm`, at: now });
    if (openExceptions) alerts.push({ id: 'ops-exceptions', level: 'error', text: `${openExceptions} payment or audit differences need a decision (see Exceptions)`, at: now });
    if (lateDisputes) alerts.push({ id: 'disputes-late', level: 'warn', text: `${lateDisputes} disputes have had no response from us for over 24 hours`, at: now });
    if (unroutedRequests) alerts.push({ id: 'requests-unrouted', level: 'warn', text: `${unroutedRequests} open requests reached no provider (none approved, available and matching); see Activity`, at: now });
    if (outboxBacklog > 100) alerts.push({ id: 'outbox-backlog', level: 'warn', text: `Event queue backlog: ${outboxBacklog} unpublished`, at: now });
    return {
      kpis: {
        registeredUsers: byRole.reduce((n, r) => n + r._count._all, 0),
        pendingKyc,
        activeRequests,
        activeOrders,
        paymentsToday,
        openDisputes,
        unroutedRequests,
      },
      usersByRole,
      unverifiedUsers: pending,
      daily, // orders per day, last 7 days
      paidValue,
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

  // FR-ADM-03: read-only monitoring lists. No buyer or provider contact details; names only.
  async listRequests(q: ActivityListQuery) {
    const limit = q.limit ?? 20;
    const after = decodeCursor(q.cursor);
    const rows = await this.prisma.sourcingRequest.findMany({
      where: q.status ? { status: q.status as never } : {},
      select: { id: true, title: true, status: true, quantity: true, destinationCountry: true, buyerId: true, createdAt: true, _count: { select: { quotations: true, recipients: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    const n = await this.displayNames(page.items.map((r) => r.buyerId));
    // `providers` is how many providers were sent the request; an open request with none is flagged so it is not left waiting.
    return { ...page, items: page.items.map(({ _count, buyerId, ...r }) => ({ ...r, buyer: n(buyerId), quotations: _count.quotations, providers: _count.recipients, noProvider: r.status === 'OPEN' && _count.recipients === 0 })) };
  }

  async listQuotations(q: ActivityListQuery) {
    const limit = q.limit ?? 20;
    const after = decodeCursor(q.cursor);
    const rows = await this.prisma.quotation.findMany({
      where: q.status ? { status: q.status as never } : {},
      select: { id: true, requestId: true, providerId: true, status: true, currentVersion: true, createdAt: true, request: { select: { title: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    const n = await this.displayNames(page.items.map((r) => r.providerId));
    return { ...page, items: page.items.map(({ request, providerId, ...r }) => ({ ...r, requestTitle: request.title, provider: n(providerId) })) };
  }

  async listShipments(q: ActivityListQuery) {
    const limit = q.limit ?? 20;
    const after = decodeCursor(q.cursor);
    const rows = await this.prisma.shipment.findMany({
      where: q.status ? { status: q.status } : {},
      select: { id: true, orderId: true, carrier: true, mode: true, trackingRef: true, status: true, eta: true, logisticsPartnerId: true, createdAt: true, order: { select: { reference: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    const n = await this.displayNames(page.items.map((r) => r.logisticsPartnerId).filter((x): x is string => !!x));
    return { ...page, items: page.items.map(({ order, logisticsPartnerId, ...r }) => ({ ...r, orderReference: order.reference, partner: logisticsPartnerId ? n(logisticsPartnerId) : null })) };
  }

  private async displayNames(ids: string[]) {
    const rows = ids.length ? await this.prisma.profile.findMany({ where: { userId: { in: [...new Set(ids)] } }, select: { userId: true, displayName: true } }) : [];
    const m = new Map(rows.map((r) => [r.userId, r.displayName]));
    return (id: string) => m.get(id) ?? id.slice(0, 8);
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
      select: { ...USER_SELECT, sessions: { where: { revokedAt: null }, select: { id: true, device: true, createdAt: true } } },
    });
    if (!user) throw new AppError('USER_NOT_FOUND', 'User not found.', 404);
    const activity = await this.prisma.auditLog.findMany({
      where: { OR: [{ actorId: id }, { entityType: 'User', entityId: id }] },
      orderBy: { seq: 'desc' },
      take: 20,
      select: { seq: true, ts: true, action: true, actorRole: true },
    });
    return { ...user, activity: activity.map((a) => ({ ...a, seq: a.seq.toString() })) };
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

  // A Super Administrator moves another administrator to a different administrator role. Only administrators are
  // covered: buyers and providers keep the role they registered with. The change takes effect at once, because
  // every call re-reads the live role, and the person's sessions are ended so they sign in again with the new role.
  async setRole(actor: Actor, id: string, dto: SetRoleDto) {
    if (id === actor.id) throw new AppError('SELF_CHANGE', 'You cannot change your own role.', 409);
    const target = await this.prisma.user.findUnique({ where: { id }, select: USER_SELECT });
    if (!target) throw new AppError('USER_NOT_FOUND', 'User not found.', 404);
    if (!ALL_ADMIN_ROLES.includes(target.role)) throw new AppError('NOT_AN_ADMIN', 'Only administrator accounts can be given a different role here.', 409);
    if (target.role === dto.role) return target;
    return this.prisma.$transaction(async (tx) => {
      // The platform must always keep a Super Administrator who can sign in.
      if (target.role === 'ADMIN_SUPER' && (await tx.user.count({ where: { role: 'ADMIN_SUPER', status: 'ACTIVE', id: { not: id } } })) < 1)
        throw new AppError('LAST_SUPER_ADMIN', 'There must be at least one other active Super Administrator before this one can be moved.', 409);
      const updated = await tx.user.update({ where: { id }, data: { role: dto.role }, select: USER_SELECT });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(
        {
          actorId: actor.id, actorRole: actor.role, action: 'ADMIN_ROLE_CHANGED', entityType: 'User', entityId: id,
          before: { role: target.role }, after: { role: dto.role, reason: dto.reason },
          ip: actor.ip, correlationId: actor.correlationId,
        },
        tx,
      );
      return updated;
    });
  }

  // An administrator lost their authenticator: clear it, end their sessions, and they enrol a new one at next sign-in.
  async resetMfa(actor: Actor, id: string, reason: string) {
    if (id === actor.id) throw new AppError('SELF_CHANGE', 'You cannot reset your own authenticator; ask another Super Administrator.', 409);
    const target = await this.prisma.user.findUnique({ where: { id }, select: { ...USER_SELECT, totpEnabledAt: true } });
    if (!target) throw new AppError('USER_NOT_FOUND', 'User not found.', 404);
    if (!ALL_ADMIN_ROLES.includes(target.role)) throw new AppError('NOT_AN_ADMIN', 'Only administrator accounts have an authenticator to reset.', 409);
    return this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { totpSecret: null, totpEnabledAt: null } });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(
        {
          actorId: actor.id, actorRole: actor.role, action: 'ADMIN_MFA_RESET', entityType: 'User', entityId: id,
          before: { mfaEnabled: !!target.totpEnabledAt }, after: { mfaEnabled: false, reason },
          ip: actor.ip, correlationId: actor.correlationId,
        },
        tx,
      );
      return { id, mfaEnabled: false };
    });
  }

  // Shows which fee rule applies to a sample amount, using the same lookup and arithmetic as a real quotation.
  async simulateFee(dto: FeeSimulateDto) {
    const stored = await this.configStore.get<{ tiers?: FeeTier[] } | FeeTier[]>('fee.tiers', { tiers: [] });
    const list = Array.isArray(stored) ? stored : stored?.tiers;
    const tier = Array.isArray(list) ? pickFeeTier(list, { categoryId: dto.categoryId ?? null, providerRole: dto.providerRole ?? null }) : null;
    let rule: FeeRule = DEFAULT_FEE_RULE;
    let source = 'default';
    if (tier) {
      rule = tierToRule(tier);
      source = 'tier';
    } else {
      const r = await this.configStore.get<{ bps: number; minMinor?: string | number; maxMinor?: string | number } | null>('fee.quotation', null);
      if (r) {
        rule = { bps: r.bps, minMinor: BigInt(r.minMinor ?? 0), maxMinor: r.maxMinor === undefined ? undefined : BigInt(r.maxMinor) };
        source = 'base';
      }
    }
    const subtotal = BigInt(dto.subtotalMinor);
    const fee = computeFee(subtotal, rule);
    return {
      source, // tier, base or default
      effectiveFrom: tier?.effectiveFrom ?? null,
      bps: rule.bps,
      minMinor: rule.minMinor.toString(),
      maxMinor: rule.maxMinor?.toString() ?? null,
      subtotalMinor: subtotal.toString(),
      feeMinor: fee.toString(),
      totalMinor: (subtotal + fee).toString(),
    };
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

  // FR-NOT-06: every message the platform sends, as it reads now, and whether an administrator has reworded it.
  async listTemplates() {
    const overrides = await this.configStore.get<TemplateOverrides>('notifications.templates', {});
    const out: { type: string; audience: string; locale: string; title: string; body: string; custom: boolean }[] = [];
    for (const [type, rule] of Object.entries(RULES)) {
      for (const [audience, copy] of Object.entries(rule.copy)) {
        for (const locale of ['en', 'zh'] as const) {
          const custom = (overrides[type] as any)?.[audience]?.[locale] as { title: string; body: string } | undefined;
          const base = (copy as any)[locale] as { title: string; body: string };
          out.push({ type, audience, locale, title: custom?.title ?? base.title, body: custom?.body ?? base.body, custom: !!custom });
        }
      }
    }
    return out;
  }

  async setTemplate(actor: Actor, dto: TemplateDto) {
    const rule = RULES[dto.type];
    if (!rule || !(rule as any).copy[dto.audience]) throw new AppError('NOT_FOUND', 'That message does not exist.', 404);
    const all = JSON.parse(JSON.stringify(await this.configStore.get<TemplateOverrides>('notifications.templates', {}))) as any;
    all[dto.type] ??= {};
    all[dto.type][dto.audience] ??= {};
    if (dto.reset) {
      delete all[dto.type][dto.audience][dto.locale];
    } else {
      if (!dto.title?.trim() || !dto.body?.trim()) throw new AppError('VALIDATION_FAILED', 'Give the message a title and a body.', 400, [{ field: 'title', issue: 'required' }]);
      all[dto.type][dto.audience][dto.locale] = { title: dto.title.trim(), body: dto.body.trim() };
    }
    await this.setConfig(actor, 'notifications.templates', all);
    return { ok: true };
  }

  // FR-ADM-09, FR-AUD-05: how long records are kept is a setting (`retention`, default seven years, pending legal
  // confirmation). Nothing is deleted automatically: this shows what has passed its period, for a person to decide on.
  async retentionReport() {
    const c = await this.configStore.get<{ auditYears?: number; transactionYears?: number }>('retention', { auditYears: 7, transactionYears: 7 });
    const auditYears = c.auditYears ?? 7;
    const transactionYears = c.transactionYears ?? 7;
    const before = (years: number) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - years); return d; };
    const [auditTotal, auditPast, ordersTotal, ordersPast, ledgerPast] = await Promise.all([
      this.prisma.auditLog.count(),
      this.prisma.auditLog.count({ where: { ts: { lt: before(auditYears) } } }),
      this.prisma.order.count(),
      this.prisma.order.count({ where: { status: { in: ['COMPLETED', 'CANCELLED', 'REFUNDED'] }, updatedAt: { lt: before(transactionYears) } } }),
      this.prisma.ledgerEntry.count({ where: { createdAt: { lt: before(transactionYears) } } }),
    ]);
    return {
      policy: { auditYears, transactionYears, deletesAutomatically: false, note: 'Default seven years, subject to legal confirmation. Change it with the config key "retention".' },
      audit: { total: auditTotal, pastRetention: auditPast },
      orders: { total: ordersTotal, finishedPastRetention: ordersPast },
      ledger: { pastRetention: ledgerPast },
    };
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
