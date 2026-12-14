import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { FakeIdentityVerifier } from './fake-identity-verifier';
import { IdentityVerifier } from './identity-verifier';
import { KycApprovedGuard } from './kyc-approved.guard';
import { KycAutoService } from './kyc-auto.service';
import { KycExpiryService } from './kyc-expiry.service';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';

@Module({
  imports: [AuthModule],
  controllers: [KycController],
  providers: [
    KycService,
    KycApprovedGuard,
    KycExpiryService,
    KycAutoService,
    // KYC_VENDOR=fake selects the stand-in. A real vendor adds its own class and name here; with none set there is no verifier.
    { provide: IdentityVerifier, inject: [ConfigService], useFactory: (c: ConfigService) => (c.get('KYC_VENDOR') === 'fake' ? new FakeIdentityVerifier(c) : null) },
  ],
  exports: [KycService, KycApprovedGuard],
})
export class KycModule {}
