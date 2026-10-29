import { Body, Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { DisputesService } from './disputes.service';

class RespondDto {
  @IsString() @Length(10, 2000) body: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) photoKeys?: string[];
}

class EvidenceUploadDto {
  @IsIn(['image/jpeg', 'image/png']) contentType: string;
  @IsInt() @Min(1) @Max(5 * 1024 * 1024) sizeBytes: number;
}

// The two parties of an order answering a dispute (FR-DSP-01). Admin decisions live in DisputesAdminController.
@ApiTags('disputes')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER')
@Controller('disputes')
export class DisputesController {
  constructor(private disputes: DisputesService) {}

  @Post(':id/respond')
  @Idempotent()
  respond(@Req() req: any, @Param('id') id: string, @Body() dto: RespondDto) {
    return this.disputes.respond(req.user.sub, id, dto.body, dto.photoKeys);
  }

  @Post(':id/evidence/upload-url')
  evidenceUrl(@Req() req: any, @Param('id') id: string, @Body() dto: EvidenceUploadDto) {
    return this.disputes.evidenceUpload(req.user.sub, id, dto.contentType, dto.sizeBytes);
  }
}
