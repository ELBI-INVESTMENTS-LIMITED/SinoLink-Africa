import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.module';
import { OpsService } from './ops.service';

const DAY_MS = 24 * 3_600_000;
const FX_BASE = 'USD';
const AUDIT_WINDOW = 50_000;

// What a rate source answers: rates per one unit of the base currency, like open.er-api.com's `/v6/latest/USD`.
interface RateFeed {
  rates?: Record<string, number>;
}

// Daily housekeeping from SRS 8.5: refresh the exchange rates, and check that the audit chain is unbroken.
@Injectable()
export class OpsJobs implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('OpsJobs');
  private timer?: NodeJS.Timeout;

  constructor(private prisma: PrismaService, private config: ConfigService, private audit: AuditService, private ops: OpsService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    const run = () => {
      void this.refreshRates().catch((e) => this.log.error(`rate refresh failed: ${(e as Error).message}`));
      void this.verifyAuditChain().catch((e) => this.log.error(`audit check failed: ${(e as Error).message}`));
    };
    setTimeout(run, 60_000); // not during start-up
    this.timer = setInterval(run, DAY_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // Pulls today's rates from FX_RATES_URL (an HTTPS JSON feed with a `rates` object per one USD) and stores the rate
  // between every pair of active currencies, through USD. A rate an administrator already entered for the same day
  // is never overwritten. Without FX_RATES_URL nothing happens and administrators keep entering rates by hand.
  async refreshRates(now = new Date(), fetcher: typeof fetch = fetch): Promise<number> {
    const url = this.config.get<string>('FX_RATES_URL');
    if (!url) return 0;
    const res = await fetcher(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`rate feed answered ${res.status}`);
    const feed = (await res.json()) as RateFeed;
    const perUsd = feed.rates ?? {};
    const active = (await this.prisma.currency.findMany({ where: { active: true }, select: { code: true } })).map((c) => c.code);
    const usable = active.filter((c) => c === FX_BASE || (Number.isFinite(perUsd[c]) && perUsd[c] > 0));
    const asOf = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const unit = (c: string) => (c === FX_BASE ? 1 : perUsd[c]);
    const data = [];
    for (const base of usable)
      for (const quote of usable) {
        if (base === quote) continue;
        const rate = unit(quote) / unit(base);
        if (rate > 0 && Number.isFinite(rate)) data.push({ base, quote, rate: rate.toFixed(10), asOf, source: 'AUTO' });
      }
    const out = await this.prisma.fxRate.createMany({ data, skipDuplicates: true });
    this.log.log(`exchange rates: ${out.count} new for ${asOf.toISOString().slice(0, 10)}`);
    return out.count;
  }

  // Walks the hash chain from its first entry. A break is raised once for operations to investigate (SDD 5.1.3).
  async verifyAuditChain(): Promise<string | null> {
    await this.audit.flush();
    const first = await this.prisma.auditLog.findFirst({ orderBy: { seq: 'asc' }, select: { seq: true } });
    if (!first) return null;
    const brokenAt = await this.audit.verify(first.seq, AUDIT_WINDOW);
    if (brokenAt) {
      this.log.error(`audit chain broken at ${brokenAt}`);
      await this.ops.raise('AUDIT_CHAIN_BROKEN', brokenAt, `The audit log hash chain does not verify at record ${brokenAt}. Records may have been altered or removed.`);
    }
    return brokenAt;
  }
}
