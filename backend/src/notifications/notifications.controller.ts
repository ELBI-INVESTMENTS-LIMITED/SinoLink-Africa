import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { PageQuery } from '../common/pagination';
import { Category, Channel } from './event-notifications';
import { NotificationCentre } from './notification-centre.service';

class NotificationsQuery extends PageQuery {
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() unread?: boolean;
}

class PreferenceDto {
  @IsIn(['ORDERS', 'PAYMENTS', 'QUOTES', 'MESSAGES', 'ACCOUNT']) category: Category;
  @IsIn(['EMAIL', 'SMS', 'PUSH']) channel: Channel;
  @IsBoolean() enabled: boolean;
}

class RemoveDeviceDto {
  @IsString() @Length(20, 4096) token: string;
}

class DeviceDto {
  @IsString() @Length(20, 4096) token: string;
  @IsIn(['android', 'ios', 'web']) platform: string;
}

// The in-app notification centre, preferences and push registration for people using the mobile app.
@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER', 'LOGISTICS')
@Controller()
export class NotificationsController {
  constructor(private centre: NotificationCentre) {}

  @Get('notifications')
  list(@Req() req: any, @Query() q: NotificationsQuery) {
    return this.centre.list(req.user.sub, q.limit ?? 20, q.cursor, q.unread);
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  async readAll(@Req() req: any) {
    await this.centre.markAllRead(req.user.sub);
  }

  @Post('notifications/:id/read')
  @HttpCode(204)
  async read(@Req() req: any, @Param('id') id: string) {
    await this.centre.markRead(req.user.sub, id);
  }

  @Get('notification-preferences')
  preferences(@Req() req: any) {
    return this.centre.preferences(req.user.sub);
  }

  @Put('notification-preferences')
  setPreference(@Req() req: any, @Body() dto: PreferenceDto) {
    return this.centre.setPreference(req.user.sub, dto.category, dto.channel, dto.enabled);
  }

  @Post('devices')
  @HttpCode(204)
  async register(@Req() req: any, @Body() dto: DeviceDto) {
    await this.centre.registerDevice(req.user.sub, dto.token, dto.platform);
  }

  @Delete('devices')
  @HttpCode(204)
  async remove(@Req() req: any, @Body() dto: RemoveDeviceDto) {
    await this.centre.removeDevice(req.user.sub, dto.token);
  }
}
