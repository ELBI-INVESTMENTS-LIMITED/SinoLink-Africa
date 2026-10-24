import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeliveryWorker } from './delivery-worker.service';
import { NotificationCentre } from './notification-centre.service';
import { NotificationsController } from './notifications.controller';

@Module({
  imports: [AuthModule],
  controllers: [NotificationsController],
  providers: [NotificationCentre, DeliveryWorker],
  exports: [NotificationCentre],
})
export class NotificationCentreModule {}
