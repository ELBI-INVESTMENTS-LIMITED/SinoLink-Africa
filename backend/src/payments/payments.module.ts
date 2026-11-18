import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OpsModule } from '../ops/ops.module';
import { EscrowService } from './escrow.service';
import { PaymentGateway, StubPaymentGateway } from './gateway';
import { PaymentJobs } from './payment-jobs.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PayoutsAdminController } from './payouts-admin.controller';
import { PayoutsService } from './payouts.service';

@Module({
  imports: [AuthModule, OpsModule],
  controllers: [PaymentsController, PayoutsAdminController],
  providers: [{ provide: PaymentGateway, useClass: StubPaymentGateway }, EscrowService, PaymentsService, PayoutsService, PaymentJobs],
  exports: [PaymentsService, EscrowService, PaymentGateway],
})
export class PaymentsModule {}
