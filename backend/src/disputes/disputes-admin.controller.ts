import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { PageQuery } from '../common/pagination';
import { DisputeOutcome, DisputesService } from './disputes.service';

class DisputeListQuery extends PageQuery {
  @IsOptional() @IsIn(['OPEN', 'RESOLVED']) status?: 'OPEN' | 'RESOLVED';
}

class DecisionDto {
  @IsIn(['RELEASE', 'REFUND']) outcome: DisputeOutcome;
  @IsString() @Length(10, 2000) note: string;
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

  @Post('disputes/:id/decision')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  decide(@Req() req: any, @Param('id') id: string, @Body() dto: DecisionDto) {
    return this.disputes.decide(req.user.sub, req.user.role, id, dto.outcome, dto.note);
  }

  @Post('release-requests/:id/approve')
  @Roles('ADMIN_SUPER', 'ADMIN_FINANCE')
  @HttpCode(200)
  approve(@Req() req: any, @Param('id') id: string) {
    return this.disputes.approve(req.user.sub, req.user.role, id);
  }
}
