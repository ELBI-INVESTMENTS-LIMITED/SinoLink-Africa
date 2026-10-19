import { EventBus } from './event-bus';

describe('EventBus', () => {
  const ev = { id: '1', type: 'order.created', payload: {} };

  it('delivers to every handler of the type, in order', async () => {
    const bus = new EventBus();
    const seen: string[] = [];
    bus.on('order.created', () => void seen.push('a'));
    bus.on('order.created', async () => void seen.push('b'));
    bus.on('other', () => void seen.push('x'));
    await bus.dispatch(ev);
    expect(seen).toEqual(['a', 'b']);
  });

  it('ignores events with no handler', async () => {
    await expect(new EventBus().dispatch(ev)).resolves.toBeUndefined();
  });

  it('propagates handler failure so the relay can retry', async () => {
    const bus = new EventBus();
    bus.on('order.created', () => {
      throw new Error('boom');
    });
    await expect(bus.dispatch(ev)).rejects.toThrow('boom');
  });
});
