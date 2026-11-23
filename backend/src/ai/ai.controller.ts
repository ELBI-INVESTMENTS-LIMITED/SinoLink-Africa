import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Length } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { AiService } from './ai.service';

class DecideDto {
  @IsBoolean() accept: boolean;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}

class ForEntityQuery {
  @IsString() entityType: string;
  @IsString() entityId: string;
}

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE')
@Controller('admin/ai')
export class AiController {
  constructor(private ai: AiService) {}

  @Post('dispute-summary/:disputeId')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  @HttpCode(200)
  summary(@Req() req: any, @Param('disputeId') id: string) {
    return this.ai.summariseDispute({ id: req.user.sub, role: req.user.role }, id);
  }

  @Post('kyc-prescreen/:caseId')
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  @HttpCode(200)
  prescreen(@Req() req: any, @Param('caseId') id: string) {
    return this.ai.prescreenKyc({ id: req.user.sub, role: req.user.role }, id);
  }

  @Post('request-category/:requestId')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  @HttpCode(200)
  category(@Req() req: any, @Param('requestId') id: string) {
    return this.ai.categoriseRequest({ id: req.user.sub, role: req.user.role }, id);
  }

  @Get('suggestions')
  list(@Query() q: ForEntityQuery) {
    return this.ai.forEntity(q.entityType, q.entityId);
  }

  @Post('suggestions/:id/decide')
  @HttpCode(200)
  decide(@Req() req: any, @Param('id') id: string, @Body() dto: DecideDto) {
    return this.ai.decide({ id: req.user.sub, role: req.user.role }, id, dto.accept, dto.note);
  }
}
