import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { MessageReportsService } from './message-reports.service';

class ReportsQuery {
  @IsOptional() @IsIn(['OPEN', 'REVIEWED']) status?: 'OPEN' | 'REVIEWED';
}

class ReviewDto {
  @IsString() @Length(5, 500) note: string; // a reason is mandatory, like every other admin decision
}

class IdParam {
  @IsUUID() id: string;
}

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
@Controller('admin/message-reports')
export class MessageReportsController {
  constructor(private reports: MessageReportsService) {}

  @Get()
  list(@Query() q: ReportsQuery) {
    return this.reports.list(q.status ?? 'OPEN');
  }

  @Post(':id/review')
  @Idempotent()
  @HttpCode(200)
  review(@Req() req: any, @Param() p: IdParam, @Body() dto: ReviewDto) {
    const actor = { id: req.user.sub, role: req.user.role, ip: req.ip, correlationId: req.correlationId ?? req.headers['x-correlation-id'] ?? null };
    return this.reports.review(actor, p.id, dto.note);
  }
}
