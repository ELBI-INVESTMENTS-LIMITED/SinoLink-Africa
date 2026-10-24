import { Module } from '@nestjs/common';
import { EscrowService } from './escrow.service';
import { PaymentGateway, StubPaymentGateway } from './gateway';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  controllers: [PaymentsController],
  providers: [{ provide: PaymentGateway, useClass: StubPaymentGateway }, EscrowService, PaymentsService],
  exports: [PaymentsService, EscrowService, PaymentGateway],
})
export class PaymentsModule {}
