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
@Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
@Controller('admin/ai')
export class AiController {
  constructor(private ai: AiService) {}

  @Post('dispute-summary/:disputeId')
  @HttpCode(200)
  summary(@Req() req: any, @Param('disputeId') id: string) {
    return this.ai.summariseDispute({ id: req.user.sub, role: req.user.role }, id);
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
