import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KycApprovedGuard } from './kyc-approved.guard';
import { KycExpiryService } from './kyc-expiry.service';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';

@Module({
  imports: [AuthModule],
  controllers: [KycController],
  providers: [KycService, KycApprovedGuard, KycExpiryService],
  exports: [KycService, KycApprovedGuard],
})
export class KycModule {}
