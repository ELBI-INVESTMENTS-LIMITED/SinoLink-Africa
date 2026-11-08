import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EscrowService } from './escrow.service';
import { HttpPaymentGateway, PaymentGateway, StubPaymentGateway } from './gateway';
import { ConfigService } from '@nestjs/config';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PayoutsAdminController } from './payouts-admin.controller';
import { PayoutsService } from './payouts.service';

@Module({
  imports: [AuthModule],
  controllers: [PaymentsController, PayoutsAdminController],
  providers: [{
    provide: PaymentGateway,
    inject: [ConfigService],
    useFactory: (config: ConfigService) => {
      const provider = config.get('PAYMENT_GATEWAY') ?? 'stub';
      if (process.env.NODE_ENV === 'production' && provider !== 'http') throw new Error('PAYMENT_GATEWAY must be set to http in production');
      return provider === 'http' ? new HttpPaymentGateway(config) : new StubPaymentGateway(config);
    },
  }, EscrowService, PaymentsService, PayoutsService],
  exports: [PaymentsService, EscrowService, PaymentGateway],
})
export class PaymentsModule {}
