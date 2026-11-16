import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KycModule } from '../kyc/kyc.module';
import { QuotationReminders } from '../quotations/quotation-reminders.service';
import { QuotationsService } from '../quotations/quotations.service';
import { InboxController, QuotationsController, RequestsController } from './requests.controller';
import { RequestsService } from './requests.service';
import { RoutingService } from './routing.service';

@Module({
  imports: [AuthModule, KycModule],
  controllers: [RequestsController, InboxController, QuotationsController],
  providers: [RequestsService, QuotationsService, RoutingService, QuotationReminders],
  exports: [RequestsService, QuotationsService],
})
export class RequestsModule {}
