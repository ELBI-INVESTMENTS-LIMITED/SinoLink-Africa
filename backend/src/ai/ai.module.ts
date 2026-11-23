import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AiAdvisor, HttpAdvisor, RuleAdvisor } from './advisor';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';

@Module({
  imports: [AuthModule],
  controllers: [AiController],
  providers: [RuleAdvisor, { provide: AiAdvisor, useClass: HttpAdvisor }, AiService],
  exports: [AiService],
})
export class AiModule {}
