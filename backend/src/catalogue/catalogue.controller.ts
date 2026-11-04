import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested,
} from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { KycApprovedGuard } from '../kyc/kyc-approved.guard';
import { AVAILABILITY, ListingStatus } from './listing-state';
import { CatalogueService, MAX_LISTING_IMAGE_BYTES } from './catalogue.service';

class SpecDto {
  @IsString() @Length(1, 60) name: string;
  @IsString() @Length(1, 200) value: string;
}

class TierDto {
  @IsInt() @Min(1) @Max(100_000_000) minQty: number;
  @Matches(/^\d{1,15}$/) unitPriceMinor: string;
}

class ListingDto {
  @IsString() @Length(3, 120) title: string;
  @IsString() @Length(10, 4000) description: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsString() @Length(3, 3) currency: string;
  @IsInt() @Min(1) @Max(100_000_000) minOrderQty: number;
  @IsIn([...AVAILABILITY]) availability: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => SpecDto) specifications?: SpecDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(5) @ValidateNested({ each: true }) @Type(() => TierDto) priceTiers?: TierDto[];
}

class ImageUploadDto {
  @IsIn(['image/jpeg', 'image/png']) contentType: string;
  @IsInt() @Min(1) @Max(MAX_LISTING_IMAGE_BYTES) sizeBytes: number;
}

class ImageConfirmDto {
  @IsString() @IsNotEmpty() key: string;
}

class SearchQuery {
  @IsOptional() @IsString() @Length(0, 100) q?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000) offset?: number;
}

class AdminListQuery {
  @IsOptional() @IsIn(['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'HIDDEN', 'REJECTED']) status?: ListingStatus;
}

class DecisionDto {
  @IsIn(['APPROVE', 'REJECT', 'HIDE', 'RESTORE']) decision: 'APPROVE' | 'REJECT' | 'HIDE' | 'RESTORE';
  @IsString() @Length(5, 500) reason: string; // mandatory, like every other administrator decision (FR-CAT-02)
}

// Buyers browse published listings (FR-CAT-03); suppliers may also ask whether the catalogue is on.
@ApiTags('catalogue')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('catalogue')
export class CatalogueController {
  constructor(private catalogue: CatalogueService) {}

  @Get('status')
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'SUPPLIER')
  async status() {
    return { enabled: await this.catalogue.enabled() };
  }

  @Get()
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  search(@Query() q: SearchQuery) {
    return this.catalogue.search(q.q, q.categoryId, q.offset ?? 0);
  }

  @Get(':id')
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  detail(@Param('id') id: string) {
    return this.catalogue.detail(id);
  }
}

// A supplier's own listings (FR-CAT-01, FR-CAT-05). Approved suppliers only (BRL-02).
@ApiTags('listings')
@ApiBearerAuth()
@UseGuards(JwtGuard, KycApprovedGuard)
@Roles('SUPPLIER')
@Controller('listings')
export class ListingsController {
  constructor(private catalogue: CatalogueService) {}

  @Post()
  @Idempotent()
  create(@Req() req: any, @Body() dto: ListingDto) {
    return this.catalogue.create(req.user.sub, dto);
  }

  @Get('mine')
  mine(@Req() req: any) {
    return this.catalogue.mine(req.user.sub);
  }

  @Get(':id')
  get(@Req() req: any, @Param('id') id: string) {
    return this.catalogue.getMine(req.user.sub, id);
  }

  @Put(':id')
  update(@Req() req: any, @Param('id') id: string, @Body() dto: ListingDto) {
    return this.catalogue.update(req.user.sub, id, dto);
  }

  @Post(':id/submit')
  @Idempotent()
  @HttpCode(200)
  submit(@Req() req: any, @Param('id') id: string) {
    return this.catalogue.submit(req.user.sub, id);
  }

  @Post(':id/hide')
  @Idempotent()
  @HttpCode(200)
  hide(@Req() req: any, @Param('id') id: string) {
    return this.catalogue.hide(req.user.sub, id);
  }

  @Post(':id/revise')
  @Idempotent()
  @HttpCode(200)
  revise(@Req() req: any, @Param('id') id: string) {
    return this.catalogue.revise(req.user.sub, id);
  }

  @Post(':id/images/upload-url')
  imageUpload(@Req() req: any, @Param('id') id: string, @Body() dto: ImageUploadDto) {
    return this.catalogue.imageUpload(req.user.sub, id, dto.contentType, dto.sizeBytes);
  }

  @Post(':id/images')
  imageConfirm(@Req() req: any, @Param('id') id: string, @Body() dto: ImageConfirmDto) {
    return this.catalogue.confirmImage(req.user.sub, id, dto.key);
  }

  @Delete(':id/images/:imageId')
  @HttpCode(204)
  async imageRemove(@Req() req: any, @Param('id') id: string, @Param('imageId') imageId: string) {
    await this.catalogue.removeImage(req.user.sub, id, imageId);
  }
}

// Moderation queue (FR-CAT-02).
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
@Controller('admin/listings')
export class AdminListingsController {
  constructor(private catalogue: CatalogueService) {}

  @Get()
  list(@Query() q: AdminListQuery) {
    return this.catalogue.adminList(q.status ?? 'PENDING_REVIEW');
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.catalogue.adminGet(id);
  }

  @Post(':id/decision')
  @Idempotent()
  @HttpCode(200)
  decide(@Req() req: any, @Param('id') id: string, @Body() dto: DecisionDto) {
    const actor = { id: req.user.sub, role: req.user.role, ip: req.ip, correlationId: req.correlationId ?? req.headers['x-correlation-id'] ?? null };
    return this.catalogue.decide(actor, id, dto.decision, dto.reason);
  }
}
