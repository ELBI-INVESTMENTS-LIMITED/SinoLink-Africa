import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { PageQuery } from '../common/pagination';
import { OpsService } from './ops.service';

class OpsListQuery extends PageQuery {
  @IsOptional() @IsIn(['OPEN', 'RESOLVED']) status?: 'OPEN' | 'RESOLVED';
}

class ResolveDto {
  @IsString() @Length(5, 500) note: string;
}

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('ADMIN_SUPER', 'ADMIN_FINANCE')
@Controller('admin/exceptions')
export class OpsController {
  constructor(private ops: OpsService) {}

  @Get()
  list(@Query() q: OpsListQuery) {
    return this.ops.list(q.status ?? 'OPEN', q.limit ?? 20, q.cursor);
  }

  @Post(':id/resolve')
  @Idempotent()
  @HttpCode(200)
  resolve(@Req() req: any, @Param('id') id: string, @Body() dto: ResolveDto) {
    return this.ops.resolve(req.user.sub, req.user.role, id, dto.note);
  }
}
