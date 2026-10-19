import { Global, Module } from '@nestjs/common';
import { EventBus } from './event-bus';
import { OutboxRelay } from './outbox-relay.service';
import { OutboxService } from './outbox.service';

@Global()
@Module({ providers: [EventBus, OutboxService, OutboxRelay], exports: [EventBus, OutboxService] })
export class EventsModule {}
