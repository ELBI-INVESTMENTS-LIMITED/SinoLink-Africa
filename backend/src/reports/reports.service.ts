import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.module';
import { reportById, reportsFor } from './report-definitions';
import { MAX_ROWS, minorToDecimal, ReportResult, toCsv, toPdf, toXlsx } from './report-format';
import { parsePeriod } from './report-period';

export type ReportFormat = 'json' | 'csv' | 'xlsx' | 'pdf';

export interface Exported {
  body: Buffer | string;
  contentType: string;
  filename: string;
}

const TYPES: Record<Exclude<ReportFormat, 'json'>, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  list(role: string) {
    return reportsFor(role).map(({ id, title, description, dated }) => ({ id, title, description, dated }));
  }

  async run(actor: { id: string; role: string; ip?: string | null }, id: string, from?: string, to?: string): Promise<ReportResult> {
    const def = reportById(id);
    // A report the role may not run looks the same as one that does not exist.
    if (!def || !def.roles.includes(actor.role)) throw new AppError('NOT_FOUND', 'Report not found.', 404);
    const period = parsePeriod(from, to);
    const exps = new Map((await this.prisma.currency.findMany({ select: { code: true, minorUnit: true } })).map((c) => [c.code, c.minorUnit]));
    const money = (minor: unknown, currency: string) => minorToDecimal(String(minor ?? 0).split('.')[0], exps.get(currency) ?? 2);

    if (id === 'audit') await this.audit.flush(); // entries not yet chained belong in the export too
    const { rows, note } = await def.run({ db: this.prisma, period, money });
    const truncated = rows.length > MAX_ROWS;
    return {
      title: def.title,
      generatedAt: new Date().toISOString(),
      period: def.dated ? { from: period.from, to: period.to } : null,
      columns: def.columns,
      rows: truncated ? rows.slice(0, MAX_ROWS) : rows,
      note: truncated ? `Only the first ${MAX_ROWS} rows are shown. Narrow the period to see the rest.` : note,
      truncated,
    };
  }

  // Downloads leave the system, so each one is recorded: who took which data, for which period, in which format.
  async export(actor: { id: string; role: string; ip?: string | null }, id: string, format: Exclude<ReportFormat, 'json'>, from?: string, to?: string): Promise<Exported> {
    const result = await this.run(actor, id, from, to);
    await this.audit.record({
      actorId: actor.id, actorRole: actor.role, action: 'REPORT_EXPORTED', entityType: 'Report', entityId: id,
      after: { format, period: result.period, rows: result.rows.length }, ip: actor.ip ?? null,
    });
    const body = format === 'csv' ? toCsv(result) : format === 'xlsx' ? await toXlsx(result) : await toPdf(result);
    const stem = result.period ? `${id}-${result.period.from}_${result.period.to}` : `${id}-${result.generatedAt.slice(0, 10)}`;
    return { body, contentType: TYPES[format], filename: `${stem}.${format}` };
  }
}
