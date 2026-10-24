import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { JwtGuard } from '../auth/jwt.guard';
import { PrismaService } from '../prisma/prisma.module';
import { AppError } from '../common/app-error';
import { currentVersions, DOCUMENTS, LegalDocument, pendingDocuments } from './legal';

class AcceptDto {
  @IsIn(DOCUMENTS) document: LegalDocument;
  @IsString() version: string;
  @IsOptional() @IsString() device?: string;
}

@ApiTags('legal')
@Controller()
export class LegalController {
  constructor(private prisma: PrismaService) {}

  // Public: the sign-up screen shows which versions the person is agreeing to.
  @Get('legal/versions')
  versions() {
    return currentVersions();
  }

  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @Get('consents')
  async mine(@Req() req: any) {
    const accepted = await this.prisma.consentRecord.findMany({
      where: { userId: req.user.sub }, orderBy: { acceptedAt: 'desc' }, select: { document: true, version: true, acceptedAt: true },
    });
    return { accepted, current: currentVersions(), pending: pendingDocuments(accepted) };
  }

  // Used when a new version is published and the person is asked to accept again. Only the version in force can be accepted.
  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @Post('consents')
  @HttpCode(204)
  async accept(@Req() req: any, @Body() dto: AcceptDto) {
    if (dto.version !== currentVersions()[dto.document])
      throw new AppError('VERSION_NOT_CURRENT', 'That is not the current version. Reload and try again.', 409);
    await this.prisma.consentRecord.upsert({
      where: { userId_document_version: { userId: req.user.sub, document: dto.document, version: dto.version } },
      create: { userId: req.user.sub, document: dto.document, version: dto.version, ip: req.ip ?? null, device: dto.device ?? null },
      update: {}, // accepting twice changes nothing; the first record stands
    });
  }
}
