import { Controller, Get, Param, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import type { Response } from 'express';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { ReportFormat, ReportsService } from './reports.service';

class ReportQuery {
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
  @IsOptional() @IsIn(['json', 'csv', 'xlsx', 'pdf']) format?: ReportFormat;
}

// Reports and exports (FR-RPT). Each report lists the roles that may run it; the service enforces that per report.
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST')
@Controller('admin/reports')
export class ReportsController {
  constructor(private reports: ReportsService) {}

  @Get()
  list(@Req() req: any) {
    return this.reports.list(req.user.role);
  }

  @Get(':id')
  async run(@Req() req: any, @Param('id') id: string, @Query() q: ReportQuery, @Res({ passthrough: true }) res: Response) {
    const actor = { id: req.user.sub, role: req.user.role, ip: req.ip };
    res.setHeader('Cache-Control', 'no-store');
    if (!q.format || q.format === 'json') return this.reports.run(actor, id, q.from, q.to);
    const file = await this.reports.export(actor, id, q.format, q.from, q.to);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return new StreamableFile(Buffer.isBuffer(file.body) ? file.body : Buffer.from(file.body, 'utf8'));
  }
}
