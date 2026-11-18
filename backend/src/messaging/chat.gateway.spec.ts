import { describe, expect, it, jest } from '@jest/globals';
import { ChatGateway } from './chat.gateway';

type Fn = (...a: any[]) => Promise<any>;

function setup(thread: any = { buyerId: 'b1', providerId: 'p1' }) {
  const prisma: any = { thread: { findUnique: jest.fn<Fn>().mockResolvedValue(thread) } };
  const gw = new ChatGateway({} as any, prisma);
  const emit = jest.fn();
  (gw as any).server = { to: jest.fn((room: string) => ({ emit: (...a: unknown[]) => emit(room, ...a) })) };
  const client = (userId?: string): any => ({ data: userId ? { userId } : {} });
  return { gw, emit, prisma, client };
}

describe('typing indicator', () => {
  it('tells only the other person in the thread', async () => {
    const { gw, emit, client } = setup();
    await gw.typing(client('b1'), { threadId: 't1' });
    expect(emit).toHaveBeenCalledWith('user:p1', 'typing', { threadId: 't1' });
    expect(emit).toHaveBeenCalledTimes(1);
  });
  it('works from the provider side too', async () => {
    const { gw, emit, client } = setup();
    await gw.typing(client('p1'), { threadId: 't1' });
    expect(emit).toHaveBeenCalledWith('user:b1', 'typing', { threadId: 't1' });
  });
  it('ignores someone who is not in the thread, an unknown thread, and a socket with no user', async () => {
    const a = setup();
    await a.gw.typing(a.client('stranger'), { threadId: 't1' });
    const b = setup(null);
    await b.gw.typing(b.client('b1'), { threadId: 'nope' });
    const c = setup();
    await c.gw.typing(c.client(), { threadId: 't1' });
    expect(a.emit).not.toHaveBeenCalled();
    expect(b.emit).not.toHaveBeenCalled();
    expect(c.emit).not.toHaveBeenCalled();
  });
  it('lets one socket send at most one a second', async () => {
    const { gw, emit, client } = setup();
    const sock = client('b1');
    await gw.typing(sock, { threadId: 't1' });
    await gw.typing(sock, { threadId: 't1' });
    expect(emit).toHaveBeenCalledTimes(1);
  });
});
