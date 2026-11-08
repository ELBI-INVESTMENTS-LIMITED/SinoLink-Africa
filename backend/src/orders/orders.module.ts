import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DisputesAdminController } from '../disputes/disputes-admin.controller';
import { DisputesController } from '../disputes/disputes.controller';
import { DisputesService } from '../disputes/disputes.service';
import { KycModule } from '../kyc/kyc.module';
import { PaymentsModule } from '../payments/payments.module';
import { OrderJobs } from './order-jobs.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [AuthModule, KycModule, PaymentsModule],
  controllers: [OrdersController, DisputesController, DisputesAdminController],
  providers: [OrdersService, DisputesService, OrderJobs],
  exports: [OrdersService, DisputesService],
})
export class OrdersModule {}
