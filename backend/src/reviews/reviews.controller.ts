import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBooleanString, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { PageQuery } from '../common/pagination';
import { ReviewsService } from './reviews.service';

class ReviewDto {
  @IsInt() @Min(1) @Max(5) rating: number;
  @IsOptional() @IsString() @Length(0, 1000) comment?: string;
  @IsOptional() @IsInt() @Min(1) @Max(5) logisticsRating?: number; // buyers only, when a logistics partner was used (FR-LOG-07)
}

class ReplyDto {
  @IsString() @Length(2, 1000) reply: string;
}

class LogisticsRatingDto {
  @IsInt() @Min(1) @Max(5) rating: number;
}

class RemoveReviewDto {
  @IsString() @Length(5, 500) reason: string;
}

class AdminReviewsQuery extends PageQuery {
  @IsOptional() @IsBooleanString() hidden?: string;
}

// FR-REV-04: administrators see recent reviews and remove ones that break policy, with a reason.
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('admin/reviews')
export class ReviewsAdminController {
  constructor(private reviews: ReviewsService) {}

  @Get()
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  list(@Query() q: AdminReviewsQuery) {
    return this.reviews.adminList(q.limit ?? 20, q.cursor, q.hidden === 'true');
  }

  @Post(':id/remove')
  @HttpCode(200)
  @Roles('ADMIN_SUPER', 'ADMIN_SUPPORT')
  remove(@Req() req: any, @Param('id') id: string, @Body() dto: RemoveReviewDto) {
    return this.reviews.hide(req.user.sub, req.user.role, id, dto.reason);
  }
}

@ApiTags('reviews')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER')
@Controller()
export class ReviewsController {
  constructor(private reviews: ReviewsService) {}

  @Post('orders/:id/review')
  @Idempotent()
  create(@Req() req: any, @Param('id') id: string, @Body() dto: ReviewDto) {
    return this.reviews.create(req.user.sub, id, dto.rating, dto.comment, dto.logisticsRating);
  }

  @Post('orders/:id/review/logistics')
  @Idempotent()
  @Roles('BUYER_INDIVIDUAL', 'BUYER_BUSINESS')
  rateLogistics(@Req() req: any, @Param('id') id: string, @Body() dto: LogisticsRatingDto) {
    return this.reviews.createLogistics(req.user.sub, id, dto.rating);
  }

  @Get('orders/:id/review')
  forOrder(@Req() req: any, @Param('id') id: string) {
    return this.reviews.forOrder(req.user.sub, id);
  }

  @Post('reviews/:id/reply')
  @HttpCode(200)
  @Roles('AGENT', 'SUPPLIER')
  reply(@Req() req: any, @Param('id') id: string, @Body() dto: ReplyDto) {
    return this.reviews.reply(req.user.sub, id, dto.reply);
  }

  @Get('providers/:id/reviews')
  forProvider(@Param('id') id: string, @Query() q: PageQuery) {
    return this.reviews.forProvider(id, q.limit ?? 20, q.cursor);
  }
}
