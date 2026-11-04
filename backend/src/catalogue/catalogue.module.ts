import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KycModule } from '../kyc/kyc.module';
import { AdminListingsController, CatalogueController, ListingsController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';

@Module({
  imports: [AuthModule, KycModule],
  controllers: [CatalogueController, ListingsController, AdminListingsController],
  providers: [CatalogueService],
  exports: [CatalogueService],
})
export class CatalogueModule {}
