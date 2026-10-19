import { Injectable, Logger } from '@nestjs/common';

export interface DomainEvent {
  id: string;
  type: string;
  payload: unknown;
}

export type EventHandler = (event: DomainEvent) => Promise<void> | void;

// In-process dispatcher. Handlers must be idempotent: the relay delivers at least once.
@Injectable()
export class EventBus {
  private readonly log = new Logger(EventBus.name);
  private readonly handlers = new Map<string, EventHandler[]>();

  on(type: string, handler: EventHandler) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }

  // Throws if any handler fails so the relay retries the event.
  async dispatch(event: DomainEvent) {
    const list = this.handlers.get(event.type) ?? [];
    if (!list.length) this.log.debug(`no handler for ${event.type}`);
    for (const h of list) await h(event);
  }
}
