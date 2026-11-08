import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, IsBoolean } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { KycApprovedGuard } from '../kyc/kyc-approved.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { PageQuery } from '../common/pagination';
import { QuotationsService } from '../quotations/quotations.service';
import { MAX_LINKS } from './request-state';
import { MAX_REQUEST_IMAGE_BYTES, RequestsService, TRADE_TERMS } from './requests.service';
import { RequestStatus } from './request-state';

class RequestDto {
  @IsString() @Length(3, 120) title: string;
  @IsString() @Length(10, 4000) description: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsInt() @Min(1) @Max(1_000_000) quantity: number;
  @IsOptional() @Matches(/^\d{1,15}$/) targetBudgetMinor?: string;
  @IsString() @Length(3, 3) currency: string;
  @IsString() @Length(2, 2) destinationCountry: string;
  @IsOptional() @IsString() @Length(1, 80) destinationCity?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) requiredBy?: string;
  @IsOptional() @IsString() @Length(1, 2000) qualityRequirements?: string;
  @IsOptional() @Matches(/^\d{1,15}$/) targetUnitPriceMinor?: string;
  @IsOptional() @IsString() @Length(1, 1000) packagingRequirements?: string;
  @IsOptional() @IsIn([...TRADE_TERMS]) tradeTerms?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LINKS) @IsString({ each: true }) links?: string[];
  @IsOptional() @IsUUID() listingId?: string; // set when the buyer started from a catalogue listing (FR-CAT-04)
}

class InviteDto {
  @IsUUID() providerId: string;
}

class ListQuery extends PageQuery {
  @IsOptional() @IsIn(['DRAFT', 'OPEN', 'ACCEPTED', 'EXPIRED', 'CANCELLED']) status?: RequestStatus;
}

class InboxQuery extends PageQuery {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() @Length(2, 2) destinationCountry?: string;
  @IsOptional() @IsInt() @Min(1) quantityMin?: number;
  @IsOptional() @IsInt() @Min(1) quantityMax?: number;
  @IsOptional() @IsInt() @Min(0) @Max(365) maxAgeDays?: number;
  @IsOptional() @IsBoolean() unread?: boolean;
}

class ImageUploadDto {
  @IsIn(['image/jpeg', 'image/png']) contentType: string;
  @IsInt() @Min(1) @Max(MAX_REQUEST_IMAGE_BYTES) sizeBytes: number;
}

class ImageConfirmDto {
  @IsString() @IsNotEmpty() key: string;
}

// Buyer side of sourcing requests (FR-REQ).
@ApiTags('requests')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
@Controller('requests')
export class RequestsController {
  constructor(private requests: RequestsService, private quotations: QuotationsService) {}

  @Post()
  create(@Req() req: any, @Body() dto: RequestDto) {
    return this.requests.create(req.user.sub, req.user.role, dto);
  }

  @Get()
  list(@Req() req: any, @Query() q: ListQuery) {
    return this.requests.list(req.user.sub, q.limit ?? 20, q.cursor, q.status);
  }

  @Get(':id')
  get(@Req() req: any, @Param('id') id: string) {
    return this.requests.get(req.user.sub, id);
  }

  @Put(':id')
  update(@Req() req: any, @Param('id') id: string, @Body() dto: RequestDto) {
    return this.requests.update(req.user.sub, req.user.role, id, dto);
  }

  @Post(':id/images/upload-url')
  imageUrl(@Req() req: any, @Param('id') id: string, @Body() dto: ImageUploadDto) {
    return this.requests.requestImageUpload(req.user.sub, id, dto.contentType, dto.sizeBytes);
  }

  @Post(':id/images')
  confirmImage(@Req() req: any, @Param('id') id: string, @Body() dto: ImageConfirmDto) {
    return this.requests.confirmImage(req.user.sub, id, dto.key);
  }

  @Delete(':id/images/:imageId')
  @HttpCode(204)
  async removeImage(@Req() req: any, @Param('id') id: string, @Param('imageId') imageId: string) {
    await this.requests.removeImage(req.user.sub, id, imageId);
  }

  @Post(':id/publish')
  @Idempotent()
  @HttpCode(200)
  publish(@Req() req: any, @Param('id') id: string) {
    return this.requests.publish(req.user.sub, id);
  }

  @Post(':id/invite')
  @Idempotent()
  @HttpCode(200)
  invite(@Req() req: any, @Param('id') id: string, @Body() dto: InviteDto) {
    return this.requests.invite(req.user.sub, id, dto.providerId);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Req() req: any, @Param('id') id: string) {
    return this.requests.cancel(req.user.sub, id);
  }

  @Get(':id/quotations')
  compare(@Req() req: any, @Param('id') id: string) {
    return this.quotations.compare(req.user.sub, id);
  }
}

class QuotationDto {
  @IsString() @Length(3, 3) currency: string;
  @Matches(/^\d{1,15}$/) itemMinor: string;
  @Matches(/^\d{1,15}$/) shippingMinor: string;
  @Matches(/^\d{1,15}$/) otherMinor: string;
  @IsOptional() @Matches(/^\d{1,15}$/) sourcingFeeMinor?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sourcingFeeBps?: number;
  @IsOptional() @Matches(/^\d{1,15}$/) inspectionFeeMinor?: string;
  @IsOptional() @Matches(/^\d{1,15}$/) handlingMinor?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(3) otherLines?: { label: string; amountMinor: string }[];
  @IsInt() @Min(0) @Max(180) leadTimeDays: number;
  @IsString() validUntil: string;
  @IsOptional() @IsString() @Length(0, 1000) note?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) attachmentKeys?: string[];
}

class QuotationAttachmentDto {
  @IsIn(['image/jpeg', 'image/png', 'application/pdf']) contentType: string;
  @IsInt() @Min(1) @Max(10 * 1024 * 1024) sizeBytes: number;
}

// Provider side: the inbox and quotation submission. Submission needs an approved KYC case (BRL-02).
@ApiTags('inbox')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('AGENT', 'SUPPLIER')
@Controller('inbox')
export class InboxController {
  constructor(private requests: RequestsService, private quotations: QuotationsService) {}

  @Get()
  list(@Req() req: any, @Query() q: InboxQuery) {
    return this.requests.inbox(req.user.sub, q);
  }

  @Get(':requestId')
  item(@Req() req: any, @Param('requestId') id: string) {
    return this.requests.inboxItem(req.user.sub, id);
  }

  @Post(':requestId/decline')
  @HttpCode(204)
  async decline(@Req() req: any, @Param('requestId') id: string) {
    await this.requests.decline(req.user.sub, id);
  }

  @Post(':requestId/quotation')
  @Idempotent()
  @UseGuards(KycApprovedGuard)
  submit(@Req() req: any, @Param('requestId') id: string, @Body() dto: QuotationDto) {
    return this.quotations.submit(req.user.sub, id, dto);
  }

  @Post(':requestId/quotation/preview')
  @UseGuards(KycApprovedGuard)
  preview(@Req() req: any, @Param('requestId') id: string, @Body() dto: QuotationDto) {
    return this.quotations.preview(req.user.sub, id, dto);
  }

  @Post(':requestId/quotation/attachments/upload-url')
  @UseGuards(KycApprovedGuard)
  attachment(@Req() req: any, @Param('requestId') id: string, @Body() dto: QuotationAttachmentDto) {
    return this.quotations.attachmentUpload(req.user.sub, id, dto.contentType, dto.sizeBytes);
  }
}

class AcceptDto {
  @IsInt() @Min(1) version: number;
}

// A buyer's comment when turning a quotation down or asking for changes (FR-QUO-05). A comment is required.
class FeedbackDto {
  @IsInt() @Min(1) version: number;
  @IsString() @Length(3, 1000) comment: string;
}

@ApiTags('quotations')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('quotations')
export class QuotationsController {
  constructor(private quotations: QuotationsService) {}

  @Get('mine')
  @Roles('AGENT', 'SUPPLIER')
  mine(@Req() req: any) {
    return this.quotations.mine(req.user.sub);
  }

  @Post(':id/withdraw')
  @Roles('AGENT', 'SUPPLIER')
  @HttpCode(204)
  async withdraw(@Req() req: any, @Param('id') id: string) {
    await this.quotations.withdraw(req.user.sub, id);
  }

  @Post(':id/reject')
  @Idempotent()
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  @HttpCode(200)
  reject(@Req() req: any, @Param('id') id: string, @Body() dto: FeedbackDto) {
    return this.quotations.reject(req.user.sub, id, dto.version, dto.comment);
  }

  @Post(':id/request-changes')
  @Idempotent()
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  @HttpCode(200)
  requestChanges(@Req() req: any, @Param('id') id: string, @Body() dto: FeedbackDto) {
    return this.quotations.requestChanges(req.user.sub, id, dto.version, dto.comment);
  }

  @Post(':id/accept')
  @Idempotent()
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  @HttpCode(200)
  accept(@Req() req: any, @Param('id') id: string, @Body() dto: AcceptDto) {
    return this.quotations.accept(req.user.sub, id, dto.version);
  }
}
