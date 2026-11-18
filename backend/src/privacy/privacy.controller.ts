import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { PrivacyService } from './privacy.service';

class DeleteAccountDto {
  @IsString() @Length(1, 200) password: string;
}

@ApiTags('privacy')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER', 'LOGISTICS')
@Controller('privacy')
export class PrivacyController {
  constructor(private privacy: PrivacyService) {}

  @Get('export')
  export(@Req() req: any) {
    return this.privacy.export(req.user.sub);
  }

  @Post('delete-account')
  @HttpCode(200)
  deleteAccount(@Req() req: any, @Body() dto: DeleteAccountDto) {
    return this.privacy.deleteAccount(req.user.sub, dto.password);
  }
}
