import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsIn, IsISO8601, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { MAX_EVIDENCE_BYTES } from '../orders/orders.service';
import { SHIPMENT_MODES, TRACKING_STATUSES, TrackingStatus } from '../orders/shipment-state';
import { LogisticsService } from './logistics.service';

class ShipmentRequestDto {
  @IsString() @Length(2, 2) originCountry: string;
  @IsString() @Length(2, 2) destinationCountry: string;
  @IsOptional() @IsIn(SHIPMENT_MODES) mode?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100000) packages?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) weightKg?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(1_000_000) volumeCbm?: number;
  @IsOptional() @IsDateString() readyDate?: string;
  @IsOptional() @IsString() @Length(0, 1000) notes?: string;
}

class AcceptDto {
  @IsUUID() quoteId: string;
}

class ShipmentQuoteDto {
  @Matches(/^\d{1,15}$/) amountMinor: string;
  @IsString() @Length(3, 3) currency: string;
  @IsInt() @Min(1) @Max(365) transitDays: number;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}

class JobTrackingDto {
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

// Shipment requests, partner quotes and assignment (FR-LOG-04). Providers ask for a carrier; logistics partners quote
// and, once assigned, post the shipment's updates. Each handler checks the caller's side again in the service.
@ApiTags('logistics')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class LogisticsController {
  constructor(private logistics: LogisticsService) {}

  // ---- Provider (agent or supplier) ----

  @Post('orders/:orderId/shipment-request')
  @Roles('AGENT', 'SUPPLIER')
  @Idempotent()
  request(@Req() req: any, @Param('orderId') orderId: string, @Body() dto: ShipmentRequestDto) {
    return this.logistics.createRequest(req.user.sub, orderId, dto);
  }

  @Get('orders/:orderId/shipment-request')
  @Roles('AGENT', 'SUPPLIER')
  forOrder(@Req() req: any, @Param('orderId') orderId: string) {
    return this.logistics.requestForOrder(req.user.sub, orderId);
  }

  @Post('shipment-requests/:id/accept')
  @Roles('AGENT', 'SUPPLIER')
  @Idempotent()
  @HttpCode(200)
  accept(@Req() req: any, @Param('id') id: string, @Body() dto: AcceptDto) {
    return this.logistics.accept(req.user.sub, id, dto.quoteId);
  }

  @Post('shipment-requests/:id/cancel')
  @Roles('AGENT', 'SUPPLIER')
  @HttpCode(200)
  cancel(@Req() req: any, @Param('id') id: string) {
    return this.logistics.cancel(req.user.sub, id);
  }

  // ---- Logistics partner ----

  @Get('logistics/requests')
  @Roles('LOGISTICS')
  open(@Req() req: any) {
    return this.logistics.listOpen(req.user.sub);
  }

  @Get('logistics/requests/:id')
  @Roles('LOGISTICS')
  one(@Req() req: any, @Param('id') id: string) {
    return this.logistics.get(req.user.sub, id);
  }

  @Post('logistics/requests/:id/quote')
  @Roles('LOGISTICS')
  @Idempotent()
  @HttpCode(200)
  quote(@Req() req: any, @Param('id') id: string, @Body() dto: ShipmentQuoteDto) {
    return this.logistics.quote(req.user.sub, id, dto);
  }

  @Post('logistics/requests/:id/quote/withdraw')
  @Roles('LOGISTICS')
  @HttpCode(200)
  withdraw(@Req() req: any, @Param('id') id: string) {
    return this.logistics.withdraw(req.user.sub, id);
  }

  @Get('logistics/earnings')
  @Roles('LOGISTICS')
  earnings(@Req() req: any) {
    return this.logistics.earnings(req.user.sub);
  }

  @Get('logistics/jobs')
  @Roles('LOGISTICS')
  jobs(@Req() req: any) {
    return this.logistics.jobs(req.user.sub);
  }

  @Get('logistics/jobs/:orderId')
  @Roles('LOGISTICS')
  job(@Req() req: any, @Param('orderId') orderId: string) {
    return this.logistics.jobFor(req.user.sub, orderId);
  }

  @Post('logistics/jobs/:orderId/tracking')
  @Roles('LOGISTICS')
  @HttpCode(204)
  async tracking(@Req() req: any, @Param('orderId') orderId: string, @Body() dto: JobTrackingDto) {
    await this.logistics.addTracking(req.user.sub, orderId, dto);
  }

  @Post('logistics/jobs/:orderId/evidence/upload-url')
  @Roles('LOGISTICS')
  evidenceUrl(@Req() req: any, @Param('orderId') orderId: string, @Body() dto: EvidenceUploadDto) {
    return this.logistics.evidenceUpload(req.user.sub, orderId, dto.contentType, dto.sizeBytes);
  }
}
