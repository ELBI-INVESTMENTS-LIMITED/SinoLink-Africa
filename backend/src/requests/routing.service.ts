
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigStore } from '../config/config-store.module';
import { EventBus } from '../events/event-bus';
import { PrismaService } from '../prisma/prisma.module';
import { RequestsService } from './requests.service';

export const DEFAULT_MAX_PROVIDERS = 10;
const EXPIRY_INTERVAL_MS = 60_000;

@Injectable()
export class RoutingService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Routing');
  private timer?: NodeJS.Timeout;

  constructor(
    private prisma: PrismaService,
    private bus: EventBus,
    private config: ConfigStore,
    private requests: RequestsService,
  ) {}

  onModuleInit() {
    this.bus.on('request.published', async (e) =>
      void (await this.route((e.payload as { requestId: string }).requestId)),
    );

    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;

    this.timer = setInterval(
      () => void this.requests.expireDue().catch((e) => this.log.error(e)),
      EXPIRY_INTERVAL_MS,
    );
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // Idempotent: duplicate events are absorbed by the unique request/provider key.
  async route(requestId: string): Promise<number> {
    const req = await this.prisma.sourcingRequest.findUnique({
      where: { id: requestId },
    });

    if (!req || req.status !== 'OPEN') return 0;

    const routing = await this.config.get<{
      max?: number;
      retailMax?: number;
      wholesaleMax?: number;
    }>(
      'routing.maxProviders',
      { max: DEFAULT_MAX_PROVIDERS },
    );

    // Configuration can lower the limits, but cannot exceed the business caps.
    const wholesale = req.quantity >= 100;
    const hardCap = wholesale ? 10 : 5;
    const configuredLimit = wholesale
      ? routing.wholesaleMax ?? routing.max ?? DEFAULT_MAX_PROVIDERS
      : routing.retailMax ?? Math.min(routing.max ?? DEFAULT_MAX_PROVIDERS, 5);

    const max = Number.isFinite(configuredLimit)
      ? Math.min(hardCap, Math.max(0, Math.floor(configuredLimit)))
      : hardCap;

    if (max === 0) return 0;

    // KycCase has no direct User relation, so resolve the latest case per user.
    const kycCases = await this.prisma.kycCase.findMany({
      orderBy: [{ userId: 'asc' }, { version: 'desc' }],
      include: {
        documents: {
          select: { expiryDate: true },
        },
      },
    });

    const latestByUser = new Map<string, (typeof kycCases)[number]>();

    for (const kyc of kycCases) {
      if (!latestByUser.has(kyc.userId)) {
        latestByUser.set(kyc.userId, kyc);
      }
    }

    const now = new Date();

    const approved = [...latestByUser.values()]
      .filter(
        (kyc) =>
          kyc.status === 'APPROVED' &&
          kyc.documents.every(
            (document) => !document.expiryDate || document.expiryDate > now,
          ),
      )
      .map((kyc) => kyc.userId);

    // Both roles must match the request category.
    // Suppliers must additionally cover the destination country.
    const candidates = await this.prisma.user.findMany({
      where: {
        id: { in: approved },
        status: 'ACTIVE',
        role: { in: ['AGENT', 'SUPPLIER'] },
        profile: {
          is: {
            availability: 'AVAILABLE',
            ...(req.categoryId
              ? {
                  categories: {
                    some: { categoryId: req.categoryId },
                  },
                }
              : {}),
          },
        },
        OR: [
          { role: 'AGENT' },
          {
            role: 'SUPPLIER',
            profile: {
              is: {
                deliveryCountries: {
                  has: req.destinationCountry,
                },
              },
            },
          },
        ],
      },
      select: {
        id: true,
      },
    });

    // A request started from a listing should reach that listing's supplier (FR-CAT-04).
    let preferredSupplierId: string | undefined;

    if (req.listingId) {
      const listing = await this.prisma.listing.findUnique({
        where: { id: req.listingId },
        select: { supplierId: true },
      });

      if (listing && approved.includes(listing.supplierId)) {
        const supplier = await this.prisma.user.findFirst({
          where: {
            id: listing.supplierId,
            status: 'ACTIVE',
          },
          select: { id: true },
        });

        if (supplier) {
          preferredSupplierId = supplier.id;
        }
      }
    }

    const providerIds = candidates.map((provider) => provider.id);

    // Reputation.score is the Bayesian average multiplied by 100.
    const reputations = providerIds.length
      ? await this.prisma.reputation.findMany({
          where: { userId: { in: providerIds } },
          select: { userId: true, score: true },
        })
      : [];

    const reputationByUser = new Map(
      reputations.map((item) => [item.userId, item.score]),
    );

    // Retrieve historical routing and quotation timestamps.
    const [recipientHistory, quotationHistory] = providerIds.length
      ? await Promise.all([
          this.prisma.requestRecipient.findMany({
            where: { providerId: { in: providerIds } },
            select: {
              providerId: true,
              requestId: true,
              routedAt: true,
            },
          }),
          this.prisma.quotation.findMany({
            where: { providerId: { in: providerIds } },
            select: {
              providerId: true,
              requestId: true,
              createdAt: true,
            },
          }),
        ])
      : [[], []];

    const quotationByRequest = new Map(
      quotationHistory.map((quotation) => [
        `${quotation.providerId}:${quotation.requestId}`,
        quotation.createdAt,
      ]),
    );

    const responseTotals = new Map<
      string,
      { totalMs: number; count: number }
    >();

    for (const recipient of recipientHistory) {
      const quotationDate = quotationByRequest.get(
        `${recipient.providerId}:${recipient.requestId}`,
      );

      if (!quotationDate) continue;

      const responseMs =
        new Date(quotationDate).getTime() -
        new Date(recipient.routedAt).getTime();

      if (!Number.isFinite(responseMs) || responseMs < 0) continue;

      const current = responseTotals.get(recipient.providerId) ?? {
        totalMs: 0,
        count: 0,
      };

      current.totalMs += responseMs;
      current.count += 1;

      responseTotals.set(recipient.providerId, current);
    }

    const averageResponseTime = new Map<string, number>();

    for (const [providerId, value] of responseTotals) {
      averageResponseTime.set(
        providerId,
        value.totalMs / value.count,
      );
    }

    // Higher reputation first, then faster average response time.
    const ranked = [...candidates].sort((a, b) => {
      const ratingA = reputationByUser.get(a.id) ?? 0;
      const ratingB = reputationByUser.get(b.id) ?? 0;

      if (ratingA !== ratingB) return ratingB - ratingA;

      const responseA =
        averageResponseTime.get(a.id) ?? Number.POSITIVE_INFINITY;
      const responseB =
        averageResponseTime.get(b.id) ?? Number.POSITIVE_INFINITY;

      if (responseA !== responseB) return responseA - responseB;

      return a.id.localeCompare(b.id);
    });

    // Prioritize the listing's supplier, then fill remaining places by ranking.
    const chosen = preferredSupplierId
      ? [
          { id: preferredSupplierId },
          ...ranked.filter((provider) => provider.id !== preferredSupplierId),
        ].slice(0, max)
      : ranked.slice(0, max);

    const result = await this.prisma.requestRecipient.createMany({
      data: chosen.map((provider) => ({
        requestId,
        providerId: provider.id,
      })),
      skipDuplicates: true,
    });

    this.log.log(`request ${requestId} routed to ${result.count} providers`);

    return result.count;
  }
}
