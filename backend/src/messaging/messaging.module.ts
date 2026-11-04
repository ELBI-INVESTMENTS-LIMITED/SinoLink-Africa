import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChatGateway } from './chat.gateway';
import { MessageReportsController } from './message-reports.controller';
import { MessageReportsService } from './message-reports.service';
import { MessagingController } from './messaging.controller';
import { MessagingService } from './messaging.service';

@Module({
  imports: [AuthModule],
  controllers: [MessagingController, MessageReportsController],
  providers: [MessagingService, MessageReportsService, ChatGateway],
  exports: [MessagingService],
})
export class MessagingModule {}
