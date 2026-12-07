import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { PageQuery } from '../common/pagination';
import { PayoutsService } from './payouts.service';

class PayoutListQuery extends PageQuery {
  @IsOptional() @IsIn(['PENDING', 'PAID']) status?: 'PENDING' | 'PAID';
}

class PaidDto {
  @IsString() @Length(3, 120) reference: string;
}

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('ADMIN_SUPER', 'ADMIN_FINANCE')
@Controller('admin/payouts')
export class PayoutsAdminController {
  constructor(private payouts: PayoutsService) {}

  @Get()
  list(@Query() q: PayoutListQuery) {
    return this.payouts.list(q.status, q.limit ?? 20, q.cursor);
  }

  @Post(':id/approve')
  @Idempotent()
  @HttpCode(200)
  approve(@Req() req: any, @Param('id') id: string) {
    return this.payouts.approve(req.user.sub, req.user.role, id);
  }

  @Post(':id/paid')
  @Idempotent()
  @HttpCode(200)
  paid(@Req() req: any, @Param('id') id: string, @Body() dto: PaidDto) {
    return this.payouts.markPaid(req.user.sub, req.user.role, id, dto.reference);
  }
}
