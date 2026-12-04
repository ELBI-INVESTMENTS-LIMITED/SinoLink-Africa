import { Global, Module, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

// The address without its password, for logs.
function where(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}:${u.port || '6379'}`;
  } catch {
    return 'an address that is not a valid URL';
  }
}

@Injectable()
export class RedisService extends Redis implements OnModuleDestroy {
  private readonly log = new Logger('Redis');
  private lastWarned = 0;

  constructor(config: ConfigService) {
    const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
    super(url, { lazyConnect: false, maxRetriesPerRequest: 2 });
    // Without a listener a connection problem is thrown and stops the whole API. Log it (at most every 30 s) and keep
    // retrying: requests that need Redis fail on their own, everything else keeps working.
    this.on('error', (e: Error) => {
      if (Date.now() - this.lastWarned < 30_000) return;
      this.lastWarned = Date.now();
      this.log.warn(`cannot use Redis at ${where(url)}: ${e.message || e.name}`);
    });
  }

  async onModuleDestroy() {
    await this.quit().catch(() => this.disconnect());
  }
}

@Global()
@Module({ providers: [RedisService], exports: [RedisService] })
export class RedisModule {}
