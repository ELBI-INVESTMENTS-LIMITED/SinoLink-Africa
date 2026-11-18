import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { PageQuery } from '../common/pagination';
import { TRANSLATION_TARGETS, TranslationService, TranslationTarget } from './translation.service';
import { MAX_ATTACHMENT_BYTES, MAX_MESSAGE_CHARS, MessagingService } from './messaging.service';

class OpenThreadDto {
  @IsUUID() requestId: string;
  @IsOptional() @IsUUID() providerId?: string; // buyers name the provider; providers are themselves
}

class SendDto {
  @IsString() @Length(0, MAX_MESSAGE_CHARS) body: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) attachmentKeys?: string[];
  @IsOptional() @IsString() attachmentKey?: string; // older app versions send one
}

class ReportDto {
  @IsString() @Length(5, 1000) reason: string;
  @IsOptional() @IsUUID() messageId?: string;
}

class TranslateDto {
  @IsIn([...TRANSLATION_TARGETS]) target: TranslationTarget;
}

class AttachmentDto {
  @IsIn(['image/jpeg', 'image/png', 'application/pdf']) contentType: string;
  @IsInt() @Min(1) @Max(MAX_ATTACHMENT_BYTES) sizeBytes: number;
}

@ApiTags('messages')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER')
@Controller('threads')
export class MessagingController {
  constructor(private messaging: MessagingService, private translation: TranslationService) {}

  @Post()
  @HttpCode(200)
  open(@Req() req: any, @Body() dto: OpenThreadDto) {
    return this.messaging.open(req.user.sub, req.user.role, dto.requestId, dto.providerId);
  }

  @Get()
  list(@Req() req: any) {
    return this.messaging.list(req.user.sub);
  }

  @Get(':id/messages')
  messages(@Req() req: any, @Param('id') id: string, @Query() q: PageQuery) {
    return this.messaging.messages(req.user.sub, id, q.limit ?? 30, q.cursor);
  }

  @Post(':id/messages')
  @Idempotent()
  send(@Req() req: any, @Param('id') id: string, @Body() dto: SendDto) {
    return this.messaging.send(req.user.sub, id, dto.body, dto.attachmentKeys ?? (dto.attachmentKey ? [dto.attachmentKey] : []));
  }

  @Post(':id/attachments/upload-url')
  attachment(@Req() req: any, @Param('id') id: string, @Body() dto: AttachmentDto) {
    return this.messaging.attachmentUpload(req.user.sub, id, dto.contentType, dto.sizeBytes);
  }

  @Get(':id/block')
  blockState(@Req() req: any, @Param('id') id: string) {
    return this.messaging.blockState(req.user.sub, id);
  }

  @Post(':id/block')
  @HttpCode(200)
  block(@Req() req: any, @Param('id') id: string) {
    return this.messaging.block(req.user.sub, id);
  }

  @Delete(':id/block')
  unblock(@Req() req: any, @Param('id') id: string) {
    return this.messaging.unblock(req.user.sub, id);
  }

  @Post(':id/report')
  @Idempotent()
  @HttpCode(200)
  report(@Req() req: any, @Param('id') id: string, @Body() dto: ReportDto) {
    return this.messaging.report(req.user.sub, id, dto.reason, dto.messageId);
  }

  // Machine translation of one message (FR-MSG-08); 503 TRANSLATION_UNAVAILABLE when no translator is configured.
  @Post(':id/messages/:messageId/translate')
  @HttpCode(200)
  translate(@Req() req: any, @Param('id') id: string, @Param('messageId') messageId: string, @Body() dto: TranslateDto) {
    return this.translation.translateMessage(req.user.sub, id, messageId, dto.target);
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(@Req() req: any, @Param('id') id: string) {
    await this.messaging.markRead(req.user.sub, id);
  }
}
