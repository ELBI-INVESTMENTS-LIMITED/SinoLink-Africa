import { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { ServerOptions } from 'socket.io';
import { RedisService } from '../redis/redis.module';

// Fans socket events out through Redis so a message sent on one API instance reaches sockets on another.
export class RedisIoAdapter extends IoAdapter {
  private adapter: ReturnType<typeof createAdapter>;

  constructor(app: INestApplication) {
    super(app);
    const pub = app.get(RedisService);
    this.adapter = createAdapter(pub, pub.duplicate());
  }

  createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, options);
    server.adapter(this.adapter);
    return server;
  }
}
