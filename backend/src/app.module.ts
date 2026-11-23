import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { KycModule } from './kyc/kyc.module';
import { ProfilesModule } from './profiles/profiles.module';
import { RequestsModule } from './requests/requests.module';
import { MessagingModule } from './messaging/messaging.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { ReviewsModule } from './reviews/reviews.module';
import { ReportsModule } from './reports/reports.module';
import { LegalModule } from './legal/legal.module';
import { LogisticsModule } from './logistics/logistics.module';
import { OrdersModule } from './orders/orders.module';
import { PaymentsModule } from './payments/payments.module';
import { OpsModule } from './ops/ops.module';
import { AiModule } from './ai/ai.module';
import { PrivacyModule } from './privacy/privacy.module';
import { StorageModule } from './storage/storage.module';
import { ConfigStoreModule } from './config/config-store.module';
import { IdempotencyInterceptor } from './common/idempotency.interceptor';
import { AdminModule } from './admin/admin.module';
import { AuditModule } from './audit/audit.module';
import { EventsModule } from './events/events.module';
import { NotificationsModule } from './notifications/notifications.module';
import { NotificationCentreModule } from './notifications/notification-centre.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Per-client request budget. Tunable per environment so load tests can measure the app, not the limiter.
    ThrottlerModule.forRoot([{ ttl: Number(process.env.THROTTLE_TTL_MS ?? 60_000), limit: Number(process.env.THROTTLE_LIMIT ?? 120) }]),
    PrismaModule,
    RedisModule,
    ConfigStoreModule,
    AuditModule,
    EventsModule,
    NotificationsModule,
    NotificationCentreModule,
    HealthModule,
    AuthModule,
    StorageModule,
    KycModule,
    ProfilesModule,
    RequestsModule,
    MessagingModule,
    CatalogueModule,
    PaymentsModule,
    OrdersModule,
    LogisticsModule,
    ReviewsModule,
    ReportsModule,
    LegalModule,
    AdminModule,
    OpsModule,
    AiModule,
    PrivacyModule,
  ],
  providers: [{ provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor }],
})
export class AppModule {}
