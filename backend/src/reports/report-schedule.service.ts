import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ConfigStore } from '../config/config-store.module';
import { EmailAdapter } from '../notifications/adapters';
import { PrismaService } from '../prisma/prisma.module';
import { reportById } from './report-definitions';
import { ReportResult } from './report-format';
import { ReportsService } from './reports.service';

const HOUR_MS = 3_600_000;
const EVERY: Record<string, number> = { DAILY: 24 * HOUR_MS - 5 * 60_000, WEEKLY: 7 * 24 * HOUR_MS - 5 * 60_000, MONTHLY: 30 * 24 * HOUR_MS - 5 * 60_000 };
const PREVIEW_ROWS = 25;

export interface ScheduleItem {
  reportId: string;
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
}

// FR-RPT-05: administrators can have a report emailed on a schedule. The schedule is the config key `reports.schedule`,
// { "items": [ { "reportId": "orders", "frequency": "WEEKLY" } ] }, and goes to every active administrator who is allowed
// to run that report. The email carries the first rows; the full report and its exports stay in the admin site.
@Injectable()
export class ReportScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('ReportScheduler');
  private timer?: NodeJS.Timeout;

  constructor(private prisma: PrismaService, private config: ConfigStore, private reports: ReportsService, private email: EmailAdapter, private audit: AuditService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    setTimeout(() => void this.tick().catch((e) => this.log.error(e)), 120_000);
    this.timer = setInterval(() => void this.tick().catch((e) => this.log.error(e)), HOUR_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // Sends every report that is due. Returns how many emails went out.
  async tick(now = new Date()): Promise<number> {
    const schedule = await this.config.get<{ items?: ScheduleItem[] }>('reports.schedule', { items: [] });
    const items = Array.isArray(schedule?.items) ? schedule.items : [];
    if (!items.length) return 0;
    const stateRow = await this.prisma.configSetting.findUnique({ where: { key: 'reports.lastSent' } });
    const last = ((stateRow?.value as Record<string, string> | null) ?? {}) as Record<string, string>;
    let sent = 0;
    for (const item of items) {
      const def = reportById(item.reportId);
      const gap = EVERY[item.frequency];
      if (!def || !gap) continue;
      const key = `${item.reportId}:${item.frequency}`;
      if (last[key] && now.getTime() - new Date(last[key]).getTime() < gap) continue;
      const admins = await this.prisma.user.findMany({ where: { status: 'ACTIVE', role: { in: def.roles as never[] }, email: { not: null } }, select: { id: true, email: true, role: true } });
      if (!admins.length) continue;
      const actor = { id: 'scheduler', role: def.roles[0] };
      const result = await this.reports.run(actor, item.reportId);
      for (const a of admins) {
        await this.email.send({ to: a.email!, subject: `${result.title} (${item.frequency.toLowerCase()} report)`, text: this.text(result, item.frequency) });
        sent++;
      }
      last[key] = now.toISOString();
      await this.prisma.configSetting.upsert({ where: { key: 'reports.lastSent' }, create: { key: 'reports.lastSent', value: last }, update: { value: last } });
      await this.audit.record({ actorId: 'scheduler', actorRole: 'SYSTEM', action: 'REPORT_EMAILED', entityType: 'Report', entityId: item.reportId, after: { frequency: item.frequency, recipients: admins.length, rows: result.rows.length } });
    }
    return sent;
  }

  text(r: ReportResult, frequency: string): string {
    const cols = r.columns;
    const head = cols.map((c) => c.label).join(' | ');
    const rows = r.rows.slice(0, PREVIEW_ROWS).map((row) => cols.map((c) => String((row as Record<string, unknown>)[c.key] ?? '')).join(' | '));
    return [
      `${r.title}: ${frequency.toLowerCase()} report, generated ${r.generatedAt.slice(0, 16).replace('T', ' ')} UTC.`,
      r.period ? `Period: ${r.period.from} to ${r.period.to}.` : '',
      '',
      head,
      ...rows,
      '',
      r.rows.length > PREVIEW_ROWS ? `Showing ${PREVIEW_ROWS} of ${r.rows.length} rows. Open the Reports page in the admin site for the rest and for downloads.` : `${r.rows.length} rows.`,
      'This message holds business data. Do not forward it.',
    ].filter((l, i) => l !== '' || i > 0).join('\n');
  }
}
