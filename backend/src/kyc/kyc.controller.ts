import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { KycService, MAX_DOC_BYTES } from './kyc.service';

class UploadUrlDto {
  @IsString() docType: string;
  @IsIn(['image/jpeg', 'image/png', 'application/pdf']) contentType: string;
  @IsInt() @Min(1) @Max(MAX_DOC_BYTES) sizeBytes: number;
  @IsOptional() @IsISO8601() expiryDate?: string;
}

// Provider-facing KYC (FR-KYC-01..03). Buyers verify through the lighter FR-KYC-09 path, not this one.
@ApiTags('kyc')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('AGENT', 'SUPPLIER', 'LOGISTICS')
@Controller('kyc')
export class KycController {
  constructor(private kyc: KycService) {}

  @Get('checklist')
  checklist(@Req() req: any, @Query('country') country?: string) {
    return this.kyc.checklist(req.user.sub, country);
  }

  @Get('case')
  myCase(@Req() req: any) {
    return this.kyc.myCase(req.user.sub);
  }

  @Post('case/documents/upload-url')
  uploadUrl(@Req() req: any, @Body() dto: UploadUrlDto) {
    return this.kyc.requestUpload(req.user.sub, dto);
  }

  @Post('case/submit')
  @HttpCode(200)
  submit(@Req() req: any) {
    return this.kyc.submit(req.user.sub);
  }
}
