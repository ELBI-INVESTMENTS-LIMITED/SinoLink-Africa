import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OrdersService } from './orders.service';

const INTERVAL_MS = 15 * 60_000;

// Background timer for the auto-complete rule; the same guard as the outbox relay keeps tests quiet.
@Injectable()
export class OrderJobs implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('OrderJobs');
  private timer?: NodeJS.Timeout;

  constructor(private orders: OrdersService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    this.timer = setInterval(() => {
      void this.orders.autoCompleteDue().catch((e) => this.log.error(e));
      void this.orders.cancelUnpaidDue().catch((e) => this.log.error(e));
    }, INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
