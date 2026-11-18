import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigStore } from '../config/config-store.module';
import { EventBus } from '../events/event-bus';
import { PrismaService } from '../prisma/prisma.module';
import { RequestsService } from './requests.service';

export const DEFAULT_MAX_PROVIDERS = 10;
const EXPIRY_INTERVAL_MS = 60_000;

// Routing worker (FR-REQ): a published request is offered to verified, active providers who are not away.
// Also owns the expiry timer, since both are background work on requests.
@Injectable()
export class RoutingService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Routing');
  private timer?: NodeJS.Timeout;

  constructor(private prisma: PrismaService, private bus: EventBus, private config: ConfigStore, private requests: RequestsService) {}

  onModuleInit() {
    this.bus.on('request.published', async (e) => void (await this.route((e.payload as { requestId: string }).requestId)));
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    this.timer = setInterval(() => void this.requests.expireDue().catch((e) => this.log.error(e)), EXPIRY_INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // Idempotent: the relay may deliver twice, and the unique (request, provider) key absorbs it.
  async route(requestId: string): Promise<number> {
    const req = await this.prisma.sourcingRequest.findUnique({ where: { id: requestId } });
    if (!req || req.status !== 'OPEN') return 0;
    const { max } = await this.config.get<{ max: number }>('routing.maxProviders', { max: DEFAULT_MAX_PROVIDERS });

    // KycCase carries no relation to User, so the approved set is resolved first.
    const approved = (await this.prisma.kycCase.findMany({ where: { status: 'APPROVED' }, select: { userId: true }, distinct: ['userId'] })).map((c) => c.userId);
    const candidates = await this.prisma.user.findMany({
      where: {
        id: { in: approved },
        status: 'ACTIVE',
        role: { in: ['AGENT', 'SUPPLIER'] },
        profile: { is: { availability: { not: 'AWAY' } } },
      },
      select: { id: true, profile: { select: { availability: true, categoryIds: true, destinationCountries: true } } },
    });
    // FR-REQ routing: a provider who named the categories they source only sees requests in those (or their parent
    // groups); one who named none still gets everything, so a new provider is not starved.
    const wanted = new Set<string>();
    if (req.categoryId) {
      wanted.add(req.categoryId);
      const cat = await this.prisma.category.findUnique({ where: { id: req.categoryId }, select: { parentId: true } });
      if (cat?.parentId) wanted.add(cat.parentId);
    }
    // FR-REQ routing: and one who named the countries they ship to is skipped for other destinations.
    const matching = candidates
      .filter((p) => !wanted.size || !p.profile?.categoryIds?.length || p.profile.categoryIds.some((c) => wanted.has(c)))
      .filter((p) => !p.profile?.destinationCountries?.length || p.profile.destinationCountries.includes(req.destinationCountry));
    const rep = new Map((await this.prisma.reputation.findMany({ where: { userId: { in: matching.map((p) => p.id) } }, select: { userId: true, score: true } })).map((r) => [r.userId, r.score]));
    // Available providers first, then the better rated (score is the rating x100), with a small random nudge so work
    // still spreads between providers with similar ratings.
    const rank = (p: (typeof candidates)[number]) => (p.profile?.availability === 'AVAILABLE' ? 0 : 10) - (rep.get(p.id) ?? 0) / 100 + Math.random() * 0.9;
    const chosen = matching.sort((a, b) => rank(a) - rank(b)).slice(0, max);

    // A request started from a listing always reaches that listing's supplier (FR-CAT-04), if they are approved and active.
    if (req.listingId) {
      const listing = await this.prisma.listing.findUnique({ where: { id: req.listingId }, select: { supplierId: true } });
      if (listing && approved.includes(listing.supplierId) && !chosen.some((p) => p.id === listing.supplierId)) {
        const supplier = await this.prisma.user.findFirst({ where: { id: listing.supplierId, status: 'ACTIVE' }, select: { id: true } });
        if (supplier) chosen.push({ id: supplier.id, profile: null });
      }
    }

    const res = await this.prisma.requestRecipient.createMany({
      data: chosen.map((p) => ({ requestId, providerId: p.id })),
      skipDuplicates: true,
    });
    this.log.log(`request ${requestId} routed to ${res.count} providers`);
    return res.count;
  }
}
