import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { JwtGuard, Roles } from '../auth/jwt.guard';
import { Idempotent } from '../common/idempotency.interceptor';
import { PageQuery } from '../common/pagination';
import { ReviewsService } from './reviews.service';

class ReviewDto {
  @IsInt() @Min(1) @Max(5) rating: number;
  @IsOptional() @IsString() @Length(0, 1000) comment?: string;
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
    return this.reviews.create(req.user.sub, id, dto.rating, dto.comment);
  }

  @Get('orders/:id/review')
  forOrder(@Req() req: any, @Param('id') id: string) {
    return this.reviews.forOrder(req.user.sub, id);
  }

  @Get('providers/:id/reviews')
  forProvider(@Param('id') id: string, @Query() q: PageQuery) {
    return this.reviews.forProvider(id, q.limit ?? 20, q.cursor);
  }
}
