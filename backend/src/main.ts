import 'reflect-metadata';
import './common/bigint-json';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ErrorFilter } from './common/error.filter';
import { RedisIoAdapter } from './messaging/redis-io.adapter';
import { correlationMiddleware } from './common/correlation.middleware';

// A command that was waiting on Redis when the connection dropped is rejected with this error. If nobody awaits that
// command (the socket adapter, for one), Node ends the whole process. Redis is only a helper here, so say so in the log
// and keep serving; anything else still stops the process as before.
process.on('unhandledRejection', (reason) => {
  const name = (reason as Error | undefined)?.name;
  if (name === 'MaxRetriesPerRequestError' || name === 'ReplyError' || name === 'ConnectionError') {
    console.warn(`[Redis] ignored a failed command while Redis is unreachable: ${(reason as Error).message}`);
    return;
  }
  throw reason;
});

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Behind a load balancer every request arrives from the balancer's address, so rate limits and audit IPs would be
  // wrong (all users sharing one budget). TRUST_PROXY is the number of proxies in front, for example 1.
  const proxies = Number(process.env.TRUST_PROXY ?? 0);
  if (proxies > 0) app.set('trust proxy', proxies);
  app.use(helmet());
  app.use(correlationMiddleware);
  app.useGlobalFilters(new ErrorFilter());
  app.useWebSocketAdapter(new RedisIoAdapter(app));
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('SinoLinkAfrica API').setVersion('1.0').addBearerAuth().build(),
  );
  SwaggerModule.setup('api/docs', app, doc);
  await app.init();
  // Requests outside /api/v1 never reach Nest's router and would get Express's HTML "Cannot GET" page. Answer them
  // in the same JSON shape as every other error, so clients and scanners only ever see one format.
  app.getHttpAdapter().getInstance().use((req: { headers: Record<string, string | string[] | undefined> }, res: { status(code: number): { json(body: unknown): void } }) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.', status: 404, details: [], correlation_id: String(req.headers['x-correlation-id'] ?? ''), retryable: false } });
  });
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
