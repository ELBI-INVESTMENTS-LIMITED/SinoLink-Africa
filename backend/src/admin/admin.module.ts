import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { KycAdminService } from './kyc-admin.service';
import { MasterDataService } from './master-data.service';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [AdminController],
  providers: [AdminService, KycAdminService, MasterDataService],
})
export class AdminModule {}
