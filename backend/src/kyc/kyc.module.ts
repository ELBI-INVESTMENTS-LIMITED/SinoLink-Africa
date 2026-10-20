import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KycApprovedGuard } from './kyc-approved.guard';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';

@Module({
  imports: [AuthModule],
  controllers: [KycController],
  providers: [KycService, KycApprovedGuard],
  exports: [KycService, KycApprovedGuard],
})
export class KycModule {}
