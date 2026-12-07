import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsISO8601, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { PageQuery } from '../common/pagination';
import { DISPUTE_CATEGORIES, DisputeCategory, DisputesService } from '../disputes/disputes.service';
import { FULFILMENT_STAGES, FulfilmentStage } from './order-state';
import { MAX_EVIDENCE_BYTES, OrdersService } from './orders.service';
import { SHIPMENT_MODES, ShipmentMode, TRACKING_STATUSES, TrackingStatus } from './shipment-state';

class PayDto {
  @IsUUID() addressId: string;
  @IsOptional() @IsIn(['MTN_MOMO', 'AIRTEL_MONEY', 'MPESA', 'CARD', 'BANK_TRANSFER']) method?: string;
  @IsOptional() @Matches(/^\+\d{8,15}$/, { message: 'Enter the Mobile Money number with its country code, like +256700000000.' }) phone?: string;
}

class GroupDto {
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(10) @IsString({ each: true }) orderIds: string[];
}

class StageDto {
  @IsIn(FULFILMENT_STAGES) stage: FulfilmentStage;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
  @IsOptional() @IsString() evidenceKey?: string;
}

class ShipDto {
  @IsOptional() @IsString() @Length(1, 80) carrier?: string;
  @IsOptional() @IsString() @Length(3, 80) trackingNumber?: string;
  @IsOptional() @IsString() evidenceKey?: string;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
  @IsOptional() @IsIn(SHIPMENT_MODES) mode?: ShipmentMode;
  @IsOptional() @IsInt() @Min(1) @Max(100000) packages?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) weightKg?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(1_000_000) volumeCbm?: number;
  @IsOptional() @IsDateString() etd?: string;
  @IsOptional() @IsDateString() eta?: string;
}

class TrackingDto {
  @IsString() @Length(2, 300) note: string;
  @IsOptional() @IsString() @Length(1, 100) location?: string;
  @IsOptional() @IsIn(TRACKING_STATUSES) status?: TrackingStatus;
  @IsOptional() @IsString() evidenceKey?: string;
  @IsOptional() @IsISO8601() occurredAt?: string;
}

class EvidenceUploadDto {
  @IsIn(['image/jpeg', 'image/png']) contentType: string;
  @IsInt() @Min(1) @Max(MAX_EVIDENCE_BYTES) sizeBytes: number;
}

class DeliverDto {
  @IsOptional() @IsString() @Length(6, 6) code?: string;
}

class ReasonDto {
  @IsString() @Length(10, 2000) reason: string;
  @IsOptional() @IsIn(DISPUTE_CATEGORIES) category?: DisputeCategory;
}

class CancelDto {
  @IsOptional() @IsString() @Length(0, 500) reason?: string;
}

// Orders as buyers and sourcing providers see them (FR-ORD). Participation is checked per order in the service.
@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER')
@Controller('orders')
export class OrdersController {
  constructor(private orders: OrdersService, private disputes: DisputesService) {}

  @Get()
  list(@Req() req: any, @Query() q: PageQuery) {
    return this.orders.list(req.user.sub, q.limit ?? 20, q.cursor);
  }

  // Declared before :id so "summary" is not read as an order id.
  @Get('summary')
  summary(@Req() req: any) {
    return this.orders.summary(req.user.sub, req.user.role);
  }

  @Get(':id')
  get(@Req() req: any, @Param('id') id: string) {
    return this.orders.get(req.user.sub, id);
  }

  @Get(':id/receipt')
  async receipt(@Req() req: any, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const { pdf, filename } = await this.orders.receipt(req.user.sub, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(pdf);
  }

  @Post(':id/pay')
  @Idempotent()
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  @HttpCode(200)
  pay(@Req() req: any, @Param('id') id: string, @Body() dto: PayDto) {
    return this.orders.pay(req.user.sub, id, dto.addressId, { method: dto.method, phone: dto.phone });
  }

  @Get(':id/delivery-code')
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  code(@Req() req: any, @Param('id') id: string) {
    return this.orders.deliveryCodeFor(req.user.sub, id);
  }

  @Post(':id/evidence/upload-url')
  @Roles('AGENT', 'SUPPLIER')
  evidenceUrl(@Req() req: any, @Param('id') id: string, @Body() dto: EvidenceUploadDto) {
    return this.orders.evidenceUpload(req.user.sub, id, dto.contentType, dto.sizeBytes);
  }

  // FR-ORD-02, FR-ORD-05: record that the goods were purchased, then inspected, with a note or photo as evidence.
  @Post('group')
  @Idempotent()
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  @HttpCode(200)
  group(@Req() req: any, @Body() dto: GroupDto) {
    return this.orders.group(req.user.sub, dto.orderIds);
  }

  @Post(':id/ungroup')
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  @HttpCode(200)
  ungroup(@Req() req: any, @Param('id') id: string) {
    return this.orders.ungroup(req.user.sub, id);
  }

  @Post(':id/stage')
  @Idempotent()
  @Roles('AGENT', 'SUPPLIER')
  @HttpCode(200)
  stage(@Req() req: any, @Param('id') id: string, @Body() dto: StageDto) {
    return this.orders.markStage(req.user.sub, id, dto.stage, dto);
  }

  @Post(':id/ship')
  @Idempotent()
  @Roles('AGENT', 'SUPPLIER')
  @HttpCode(200)
  ship(@Req() req: any, @Param('id') id: string, @Body() dto: ShipDto) {
    return this.orders.ship(req.user.sub, id, dto);
  }

  @Post(':id/tracking')
  @Roles('AGENT', 'SUPPLIER')
  @HttpCode(204)
  async tracking(@Req() req: any, @Param('id') id: string, @Body() dto: TrackingDto) {
    await this.orders.addTracking(req.user.sub, id, dto);
  }

  @Post(':id/deliver')
  @Idempotent()
  @HttpCode(200)
  deliver(@Req() req: any, @Param('id') id: string, @Body() dto: DeliverDto) {
    return this.orders.deliver(req.user.sub, id, dto.code);
  }

  @Post(':id/complete')
  @Idempotent()
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  @HttpCode(200)
  complete(@Req() req: any, @Param('id') id: string) {
    return this.orders.complete(req.user.sub, id);
  }

  @Get(':id/cancel-preview')
  cancelPreview(@Req() req: any, @Param('id') id: string) {
    return this.orders.cancelPreview(req.user.sub, id);
  }

  @Post(':id/cancel')
  @Idempotent()
  @HttpCode(200)
  cancel(@Req() req: any, @Param('id') id: string, @Body() dto: CancelDto) {
    return this.orders.cancel(req.user.sub, id, dto.reason);
  }

  @Get(':id/dispute')
  disputeOf(@Req() req: any, @Param('id') id: string) {
    return this.disputes.forOrder(req.user.sub, id);
  }

  @Post(':id/dispute')
  @Idempotent()
  dispute(@Req() req: any, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.disputes.open(req.user.sub, id, dto.reason, dto.category);
  }
}
