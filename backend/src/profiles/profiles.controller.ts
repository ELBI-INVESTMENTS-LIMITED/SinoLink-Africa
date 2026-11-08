import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { BUYER_TYPES, BuyerType, MAX_AVATAR_BYTES, ProfilesService } from './profiles.service';

class LaneProfileFields {
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) serviceLanes?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(['AIR', 'SEA', 'ROAD'], { each: true }) transportModes?: string[];
  @IsOptional() @IsString() @Length(0, 120) contactPerson?: string;
  @IsOptional() @IsString() @Length(0, 300) transitTimes?: string;
}

class ProfileDto extends LaneProfileFields {
  @IsString() @Length(2, 80) displayName: string;
  @IsOptional() @IsString() @Length(2, 120) businessName?: string;
  @IsOptional() @Matches(/^[A-Za-z0-9][A-Za-z0-9 \-/.]{3,29}$/, { message: 'taxId must be 4 to 30 letters, digits, spaces, dashes, dots or slashes' }) taxId?: string;
  @IsOptional() @IsString() @Length(2, 100) licenceReference?: string;

    @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @Matches(/^[A-Za-z]{2}$/, {
    each: true,
    message: 'deliveryCountries must contain two-letter country codes',
  })
  deliveryCountries?: string[];
  @IsString() @Length(2, 2) countryCode: string;
  @IsOptional() @IsString() @Length(1, 80) city?: string;
  @IsOptional() @IsString() @Length(0, 1000) bio?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) languages?: string[];
  @IsOptional() @IsIn(['en', 'zh']) locale?: 'en' | 'zh';
}

export class BuyerTypeDto {
  @IsIn([...BUYER_TYPES]) type: BuyerType;
  @IsOptional() @IsString() @Length(2, 120) businessName?: string;
}

class AvailabilityDto {
  @IsIn(['AVAILABLE', 'BUSY', 'AWAY']) availability: 'AVAILABLE' | 'BUSY' | 'AWAY';
}

class CategoriesDto {
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) categoryIds: string[];
}

class AvatarUploadDto {
  @IsIn(['image/jpeg', 'image/png']) contentType: string;
  @IsInt() @Min(1) @Max(MAX_AVATAR_BYTES) sizeBytes: number;
}

class AvatarConfirmDto {
  @IsString() @IsNotEmpty() key: string;
}

class AddressDto {
  @IsString() @Length(1, 40) label: string;
  @IsString() @Length(2, 80) recipient: string;
  @IsOptional() @IsString() @Length(5, 20) phone?: string;
  @IsString() @Length(2, 120) line1: string;
  @IsOptional() @IsString() @Length(0, 120) line2?: string;
  @IsString() @Length(1, 80) city: string;
  @IsOptional() @IsString() @Length(0, 80) region?: string;
  @IsOptional() @IsString() @Length(0, 20) postalCode?: string;
  @IsString() @Length(2, 2) countryCode: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

@ApiTags('profiles')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class ProfilesController {
  constructor(private profiles: ProfilesService) {}

  @Get('categories')
  categories() {
    return this.profiles.categories();
  }

  @Get('countries')
  countries() {
    return this.profiles.countries();
  }

  @Get('currencies')
  currencies() {
    return this.profiles.currencies();
  }

  @Get('profile')
  me(@Req() req: any) {
    return this.profiles.me(req.user.sub);
  }

  @Put('profile')
  save(@Req() req: any, @Body() dto: ProfileDto) {
    return this.profiles.upsert(req.user.sub, req.user.role, dto);
  }

  @Put('profile/buyer-type')
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  setBuyerType(@Req() req: any, @Body() dto: BuyerTypeDto) {
    return this.profiles.setBuyerType(req.user.sub, dto.type, { businessName: dto.businessName });
  }

  @Put('profile/availability')
  @Roles('AGENT', 'SUPPLIER', 'LOGISTICS')
  availability(@Req() req: any, @Body() dto: AvailabilityDto) {
    return this.profiles.setAvailability(req.user.sub, req.user.role, dto.availability);
  }

  @Put('profile/categories')
  @Roles('AGENT', 'SUPPLIER')
  saveCategories(@Req() req: any, @Body() dto: CategoriesDto) {
    return this.profiles.setCategories(req.user.sub, req.user.role, dto.categoryIds);
  }

  @Post('profile/avatar/upload-url')
  avatarUrl(@Req() req: any, @Body() dto: AvatarUploadDto) {
    return this.profiles.requestAvatarUpload(req.user.sub, dto.contentType, dto.sizeBytes);
  }

  @Post('profile/avatar')
  @HttpCode(200)
  avatar(@Req() req: any, @Body() dto: AvatarConfirmDto) {
    return this.profiles.confirmAvatar(req.user.sub, dto.key);
  }

  @Get('providers/:id')
  provider(@Param('id') id: string) {
    return this.profiles.publicProvider(id);
  }

  @Get('addresses')
  addresses(@Req() req: any) {
    return this.profiles.listAddresses(req.user.sub);
  }

  @Post('addresses')
  addAddress(@Req() req: any, @Body() dto: AddressDto) {
    return this.profiles.addAddress(req.user.sub, dto);
  }

  @Put('addresses/:id')
  updateAddress(@Req() req: any, @Param('id') id: string, @Body() dto: AddressDto) {
    return this.profiles.updateAddress(req.user.sub, id, dto);
  }

  @Delete('addresses/:id')
  @HttpCode(204)
  async deleteAddress(@Req() req: any, @Param('id') id: string) {
    await this.profiles.deleteAddress(req.user.sub, id);
  }
}
