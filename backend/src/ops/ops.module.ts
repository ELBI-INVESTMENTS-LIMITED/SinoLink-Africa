import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OpsController } from './ops.controller';
import { OpsJobs } from './ops-jobs.service';
import { OpsService } from './ops.service';

@Module({
  imports: [AuthModule],
  controllers: [OpsController],
  providers: [OpsService, OpsJobs],
  exports: [OpsService],
})
export class OpsModule {}
