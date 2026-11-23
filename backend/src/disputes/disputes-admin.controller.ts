import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { PageQuery } from '../common/pagination';
import { DisputeOutcome, DisputesService } from './disputes.service';

class DisputeListQuery extends PageQuery {
  @IsOptional() @IsIn(['OPEN', 'RESOLVED']) status?: 'OPEN' | 'RESOLVED';
}

class DecisionDto {
  @IsIn(['RELEASE', 'REFUND', 'SPLIT']) outcome: DisputeOutcome;
  @IsString() @Length(10, 2000) note: string;
  // For SPLIT: the buyer's share of what is left in escrow, 1 to 99.
  @IsOptional() @IsInt() @Min(1) @Max(99) buyerPercent?: number;
}

class InfoRequestDto {
  @IsString() @Length(5, 1000) note: string;
}

class ThreadAccessDto {
  @IsString() @Length(5, 500) reason: string;
}

// Dispute workspace (FR-DSP, FR-ADM). Support proposes an outcome; a different finance admin approves it (dual control).
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('admin')
export class DisputesAdminController {
  constructor(private disputes: DisputesService) {}

  @Get('disputes')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE')
  list(@Query() q: DisputeListQuery) {
    return this.disputes.list(q.status, q.limit ?? 20, q.cursor);
  }

  @Get('disputes/:id')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE')
  get(@Param('id') id: string) {
    return this.disputes.get(id);
  }

  // FR-MSG-05: reading the conversation needs a stated reason, which lands in the audit log.
  @Post('disputes/:id/messages')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  @HttpCode(200)
  messages(@Req() req: any, @Param('id') id: string, @Body() dto: ThreadAccessDto) {
    return this.disputes.threadMessages(req.user.sub, req.user.role, id, dto.reason, { ip: req.ip, correlationId: req.correlationId });
  }

  @Post('disputes/:id/decision')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  decide(@Req() req: any, @Param('id') id: string, @Body() dto: DecisionDto) {
    return this.disputes.decide(req.user.sub, req.user.role, id, dto.outcome, dto.note, dto.buyerPercent);
  }

  @Post('disputes/:id/request-info')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  @HttpCode(200)
  requestInfo(@Req() req: any, @Param('id') id: string, @Body() dto: InfoRequestDto) {
    return this.disputes.requestInfo(req.user.sub, req.user.role, id, dto.note);
  }

  @Post('disputes/:id/close')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  @HttpCode(200)
  close(@Req() req: any, @Param('id') id: string) {
    return this.disputes.close(req.user.sub, req.user.role, id);
  }

  @Post('release-requests/:id/approve')
  @Roles('ADMIN_SUPER', 'ADMIN_FINANCE')
  @HttpCode(200)
  approve(@Req() req: any, @Param('id') id: string) {
    return this.disputes.approve(req.user.sub, req.user.role, id);
  }
}
