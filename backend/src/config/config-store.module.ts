import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module';
import { RedisService } from '../redis/redis.module';

const CACHE_TTL_SECONDS = 60; // backstop if an invalidation is missed on another instance
const NOT_SET = '__unset__';

// Runtime configuration and feature flags (FR-EXT-03, SDD 9.3). Reads go through Redis; writes invalidate it.
@Injectable()
export class ConfigStore {
  private readonly log = new Logger('ConfigStore');

  constructor(private prisma: PrismaService, private redis: RedisService) {}

  private ck = (key: string) => `cfg:${key}`;

  async get<T = Record<string, unknown>>(key: string, fallback: T): Promise<T> {
    try {
      const hit = await this.redis.get(this.ck(key));
      if (hit !== null) return hit === NOT_SET ? fallback : (JSON.parse(hit) as T);
    } catch (e) {
      this.log.warn(`cache read failed for ${key}: ${(e as Error).message}`); // fall through to the database
    }
    // Only settings whose effective date has arrived apply.
    const row = await this.prisma.configSetting.findFirst({ where: { key, effectiveFrom: { lte: new Date() } } });
    try {
      await this.redis.set(this.ck(key), row ? JSON.stringify(row.value) : NOT_SET, 'EX', CACHE_TTL_SECONDS);
    } catch (e) {
      this.log.warn(`cache write failed for ${key}: ${(e as Error).message}`);
    }
    return row ? (row.value as T) : fallback;
  }

  // Feature flags are ordinary settings named `flag.<name>` with value { enabled: boolean }.
  async isEnabled(flag: string, fallback = false): Promise<boolean> {
    const v = await this.get<{ enabled?: boolean }>(`flag.${flag}`, { enabled: fallback });
    return v.enabled === true;
  }

  async invalidate(key: string) {
    try {
      await this.redis.del(this.ck(key));
    } catch (e) {
      this.log.warn(`cache invalidation failed for ${key}: ${(e as Error).message}`);
    }
  }
}

@Global()
@Module({ providers: [ConfigStore], exports: [ConfigStore] })
export class ConfigStoreModule {}
