import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EscrowService } from './escrow.service';
import { PaymentGateway, StubPaymentGateway } from './gateway';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PayoutsAdminController } from './payouts-admin.controller';
import { PayoutsService } from './payouts.service';

@Module({
  imports: [AuthModule],
  controllers: [PaymentsController, PayoutsAdminController],
  providers: [{ provide: PaymentGateway, useClass: StubPaymentGateway }, EscrowService, PaymentsService, PayoutsService],
  exports: [PaymentsService, EscrowService, PaymentGateway],
})
export class PaymentsModule {}
