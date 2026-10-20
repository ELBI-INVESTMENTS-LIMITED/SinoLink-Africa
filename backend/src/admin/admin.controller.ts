import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Actor, AdminService } from './admin.service';
import { ALL_ADMIN_ROLES, AuditQuery, CreateAdminDto, SetConfigDto, SetStatusDto, UserListQuery } from './admin.dto';

const actor = (req: any): Actor => ({
  id: req.user.sub,
  role: req.user.role,
  ip: req.ip,
  correlationId: req.correlationId ?? req.headers['x-correlation-id'] ?? null,
});

// Role matrix follows SRS FR-ADM-07. JwtGuard re-checks the live role and account status on every call.
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('admin')
export class AdminController {
  constructor(private admin: AdminService) {}

  @Get('metrics')
  @Roles(...ALL_ADMIN_ROLES)
  metrics() {
    return this.admin.metrics();
  }

  @Get('users')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST')
  users(@Query() q: UserListQuery) {
    return this.admin.listUsers(q);
  }

  @Get('users/:id')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST')
  user(@Param('id') id: string) {
    return this.admin.getUser(id);
  }

  @Post('users/:id/status')
  @HttpCode(200)
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  setStatus(@Req() req: any, @Param('id') id: string, @Body() dto: SetStatusDto) {
    return this.admin.setStatus(actor(req), id, dto);
  }

  @Post('admins')
  @Roles('ADMIN_SUPER')
  createAdmin(@Req() req: any, @Body() dto: CreateAdminDto) {
    return this.admin.createAdmin(actor(req), dto);
  }

  @Get('audit')
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  audit(@Query() q: AuditQuery) {
    return this.admin.searchAudit(q);
  }

  @Get('audit/verify')
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  verify() {
    return this.admin.verifyAudit();
  }

  @Get('config')
  @Roles('ADMIN_SUPER')
  config() {
    return this.admin.listConfig();
  }

  @Put('config/:key')
  @Roles('ADMIN_SUPER')
  setConfig(@Req() req: any, @Param('key') key: string, @Body() dto: SetConfigDto) {
    return this.admin.setConfig(actor(req), key, dto.value);
  }
}
