import { IsBoolean, IsEmail, IsIn, IsObject, IsOptional, IsString, Length, Matches, MinLength } from 'class-validator';
import { PageQuery } from '../common/pagination';

export const ADMIN_ROLES = ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST'] as const;
export const ALL_ADMIN_ROLES: string[] = [...ADMIN_ROLES];

export class UserListQuery extends PageQuery {
  @IsOptional() @IsString() q?: string; // email or phone fragment
  @IsOptional() @IsString() role?: string;
  @IsOptional() @IsIn(['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']) status?: string;
}

export class OrderListQuery extends PageQuery {
  @IsOptional() @IsString() q?: string; // order id fragment
  @IsOptional() @IsIn(['AWAITING_PAYMENT', 'PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'DISPUTED', 'CANCELLED', 'REFUNDED']) status?: string;
}

// FR-ADM-03: read-only lists of requests, quotations and shipments, filtered by status.
export class ActivityListQuery extends PageQuery {
  @IsOptional() @IsString() status?: string;
}

// FR-NOT-06: reword one message, or put the original back.
export class TemplateDto {
  @IsString() type: string;
  @IsIn(['BUYER', 'PROVIDER', 'USER']) audience: 'BUYER' | 'PROVIDER' | 'USER';
  @IsIn(['en', 'zh']) locale: 'en' | 'zh';
  @IsOptional() @IsString() @Length(1, 120) title?: string;
  @IsOptional() @IsString() @Length(1, 500) body?: string;
  @IsOptional() @IsBoolean() reset?: boolean;
}

export class SetStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']) status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  @IsString() @Length(5, 500) reason: string; // mandatory (FR-ADM-02)
}

export class SetRoleDto {
  @IsIn(ADMIN_ROLES) role: (typeof ADMIN_ROLES)[number];
  @IsString() @Length(5, 500) reason: string;
}

// An administrator who lost their authenticator is let back in by a Super Administrator, who must say why.
export class ResetMfaDto {
  @IsString() @Length(5, 500) reason: string;
}

// Try a platform fee on a sample amount before changing a rule.
export class FeeSimulateDto {
  @Matches(/^\d{1,15}$/) subtotalMinor: string; // minor units of the quotation currency
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsString() providerRole?: string;
}

export class CreateAdminDto {
  @IsEmail() email: string;
  @IsIn(ADMIN_ROLES) role: (typeof ADMIN_ROLES)[number];
  @IsString() @MinLength(12) password: string;
}

export class AuditQuery {
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsString() entityType?: string;
  @IsOptional() @IsString() actorId?: string;
  @IsOptional() @IsString() cursor?: string; // seq of the last row seen
  @IsOptional() @IsString() limit?: string;
}

export class SetConfigDto {
  @IsObject() value: Record<string, unknown>;
}
