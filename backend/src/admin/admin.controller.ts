import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { ProfilesService } from '../profiles/profiles.service';
import { BuyerTypeDto } from '../profiles/profiles.controller';
import { Actor, AdminService } from './admin.service';
import { KycAdminService } from './kyc-admin.service';
import { isResource, MasterDataService } from './master-data.service';
import { KycDecisionDto, KycListQuery } from './kyc.dto';
import { TemplateDto, ActivityListQuery, ALL_ADMIN_ROLES, AuditQuery, CreateAdminDto, FeeSimulateDto, OrderListQuery, ResetMfaDto, SetConfigDto, SetRoleDto, SetStatusDto, UserListQuery } from './admin.dto';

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
  constructor(private admin: AdminService, private kyc: KycAdminService, private master: MasterDataService, private profiles: ProfilesService) {}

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

  @Get('orders')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_ANALYST')
  orders(@Query() q: OrderListQuery) {
    return this.admin.listOrders(q);
  }

  @Get('requests')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_ANALYST')
  requests(@Query() q: ActivityListQuery) {
    return this.admin.listRequests(q);
  }

  @Get('quotations')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_ANALYST')
  quotations(@Query() q: ActivityListQuery) {
    return this.admin.listQuotations(q);
  }

  @Get('shipments')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_ANALYST')
  shipments(@Query() q: ActivityListQuery) {
    return this.admin.listShipments(q);
  }

  @Get('orders/:id')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_ANALYST')
  order(@Param('id') id: string) {
    return this.admin.getOrder(id);
  }

  @Post('users/:id/status')
  @HttpCode(200)
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  setStatus(@Req() req: any, @Param('id') id: string, @Body() dto: SetStatusDto) {
    return this.admin.setStatus(actor(req), id, dto);
  }

  @Post('users/:id/role')
  @HttpCode(200)
  @Roles('ADMIN_SUPER')
  setRole(@Req() req: any, @Param('id') id: string, @Body() dto: SetRoleDto) {
    return this.admin.setRole(actor(req), id, dto);
  }

  @Post('users/:id/reset-mfa')
  @HttpCode(200)
  @Roles('ADMIN_SUPER')
  resetMfa(@Req() req: any, @Param('id') id: string, @Body() dto: ResetMfaDto) {
    return this.admin.resetMfa(actor(req), id, dto.reason);
  }

  @Post('fees/simulate')
  @HttpCode(200)
  @Roles('ADMIN_SUPER', 'ADMIN_FINANCE')
  simulateFee(@Body() dto: FeeSimulateDto) {
    return this.admin.simulateFee(dto);
  }

  // FR-PRF-02: after a first order only an administrator can change a buyer's type.
  @Put('users/:id/buyer-type')
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  setBuyerType(@Req() req: any, @Param('id') id: string, @Body() dto: BuyerTypeDto) {
    return this.profiles.setBuyerType(id, dto.type, { businessName: dto.businessName, admin: actor(req) });
  }

  @Post('admins')
  @Idempotent()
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

  @Get('retention')
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  retention() {
    return this.admin.retentionReport();
  }

  @Get('notification-templates')
  @Roles('ADMIN_SUPER')
  templates() {
    return this.admin.listTemplates();
  }

  @Put('notification-templates')
  @Roles('ADMIN_SUPER')
  setTemplate(@Req() req: any, @Body() dto: TemplateDto) {
    return this.admin.setTemplate(actor(req), dto);
  }

  @Put('config/:key')
  @Roles('ADMIN_SUPER')
  setConfig(@Req() req: any, @Param('key') key: string, @Body() dto: SetConfigDto) {
    return this.admin.setConfig(actor(req), key, dto.value);
  }

  // ---- KYC review (FR-KYC-04) ----
  @Get('kyc/cases')
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  kycCases(@Query() q: KycListQuery) {
    return this.kyc.list(q);
  }

  @Get('kyc/cases/:id')
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  kycCase(@Param('id') id: string) {
    return this.kyc.get(id);
  }

  @Get('kyc/cases/:id/documents/:docId')
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  kycDocument(@Req() req: any, @Param('id') id: string, @Param('docId') docId: string) {
    return this.kyc.viewDocument(actor(req), id, docId);
  }

  @Post('kyc/cases/:id/claim')
  @HttpCode(200)
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  kycClaim(@Req() req: any, @Param('id') id: string) {
    return this.kyc.claim(actor(req), id);
  }

  @Post('kyc/cases/:id/decision')
  @HttpCode(200)
  @Roles('ADMIN_SUPER', 'ADMIN_COMPLIANCE')
  kycDecision(@Req() req: any, @Param('id') id: string, @Body() dto: KycDecisionDto) {
    return this.kyc.decide(actor(req), id, dto);
  }

  // ---- Master data (FR-ADM-06) ----
  @Get('master/:resource')
  @Roles(...ALL_ADMIN_ROLES)
  masterList(@Param('resource') r: string) {
    if (!isResource(r)) throw new NotFoundException();
    return this.master.list(r);
  }

  @Post('master/:resource')
  @Roles('ADMIN_SUPER')
  masterCreate(@Req() req: any, @Param('resource') r: string, @Body() body: Record<string, unknown>) {
    if (!isResource(r)) throw new NotFoundException();
    return this.master.create(actor(req), r, body);
  }

  @Put('master/:resource/:id')
  @Roles('ADMIN_SUPER')
  masterUpdate(@Req() req: any, @Param('resource') r: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    if (!isResource(r)) throw new NotFoundException();
    return this.master.update(actor(req), r, id, body);
  }
}
