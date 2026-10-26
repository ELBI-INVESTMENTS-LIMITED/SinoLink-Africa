import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { AppError } from '../common/app-error';
import { PaymentsService } from './payments.service';

// Called by the gateway, not by users: authenticated by the signature over the raw body, not by a session.
@ApiExcludeController()
@Controller('payments')
export class PaymentsController {
  constructor(private payments: PaymentsService) {}

  @Post('webhook')
  @HttpCode(200)
  webhook(@Req() req: { rawBody?: Buffer }, @Headers('x-signature') signature?: string) {
    if (!req.rawBody) throw new AppError('VALIDATION_FAILED', 'Missing request body.', 400);
    return this.payments.handleWebhook(req.rawBody, signature);
  }
}
