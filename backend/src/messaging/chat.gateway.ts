import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.module';
import { AuthUser } from '../auth/jwt.guard';

// Real-time delivery (FR-MSG). Sending goes through REST so it is authorised, validated and idempotent in one place;
// the socket only pushes. Each user joins a private room, so the Redis adapter can fan out across API instances.
@WebSocketGateway({ path: '/ws', cors: { origin: false } })
export class ChatGateway implements OnGatewayConnection {
  private readonly log = new Logger('Chat');
  @WebSocketServer() server: Server;

  constructor(private jwt: JwtService, private prisma: PrismaService) {}

  async handleConnection(client: Socket) {
    try {
      const token = (client.handshake.auth?.token as string | undefined) ?? /^Bearer (.+)$/.exec(client.handshake.headers.authorization ?? '')?.[1];
      if (!token) throw new Error('no token');
      const p = await this.jwt.verifyAsync<AuthUser>(token);
      if (!p.sid) throw new Error('not an access token');
      const s = await this.prisma.session.findUnique({ where: { id: p.sid }, include: { user: { select: { status: true } } } });
      if (!s || s.revokedAt || s.user.status !== 'ACTIVE') throw new Error('session ended');
      await client.join(`user:${p.sub}`);
    } catch (e) {
      this.log.debug(`rejected socket: ${(e as Error).message}`);
      client.disconnect(true);
    }
  }

  emitToUser(userId: string, event: string, payload: unknown) {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }
}
