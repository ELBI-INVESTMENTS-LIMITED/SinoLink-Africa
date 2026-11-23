import { CATEGORIES, DEFAULT_CHANNELS, enabledChannels, EVENT_TYPES, MAX_ATTEMPTS, nextAttemptAt, recipientsFor, renderEvent, RULES } from './event-notifications';

describe('event routing', () => {
  it('tells both sides when payment lands, with different wording', () => {
    const r = recipientsFor('payment.captured', { buyerId: 'b', providerId: 'p' });
    expect(r).toEqual([{ userId: 'b', audience: 'BUYER' }, { userId: 'p', audience: 'PROVIDER' }]);
    expect(renderEvent('payment.captured', 'BUYER', 'en')!.body).not.toBe(renderEvent('payment.captured', 'PROVIDER', 'en')!.body);
  });
  it('tells only the recipient of a message', () => {
    expect(recipientsFor('message.sent', { senderId: 's', recipientId: 'r' })).toEqual([{ userId: 'r', audience: 'USER' }]);
  });
  it('never names someone twice and skips missing ids', () => {
    expect(recipientsFor('order.cancelled', { buyerId: 'x', providerId: 'x' })).toHaveLength(1);
    expect(recipientsFor('order.created', { providerId: undefined })).toEqual([]);
  });
  it('gives a verified buyer wording that does not talk about receiving requests (FR-KYC-09)', () => {
    expect(recipientsFor('kyc.approved', { userId: 'u', buyer: true })).toEqual([{ userId: 'u', audience: 'BUYER' }]);
    expect(recipientsFor('kyc.approved', { userId: 'u' })).toEqual([{ userId: 'u', audience: 'USER' }]);
    expect(renderEvent('kyc.approved', 'BUYER', 'en')!.body).not.toMatch(/receive requests/i);
    expect(renderEvent('kyc.approved', 'USER', 'en')!.body).toMatch(/receive requests/i);
  });
  it('ignores events it has no rule for', () => {
    expect(recipientsFor('config.changed', { key: 'k' })).toEqual([]);
    expect(renderEvent('config.changed', 'USER', 'en')).toBeNull();
  });
});

describe('copy', () => {
  it('has English and Chinese text for every audience of every event', () => {
    for (const type of EVENT_TYPES)
      for (const [aud, copy] of Object.entries(RULES[type].copy))
        for (const loc of ['en', 'zh'] as const) {
          expect(copy![loc].title.length).toBeGreaterThan(0);
          expect(copy![loc].body.length).toBeGreaterThan(0);
          expect(renderEvent(type, aud as any, loc)).not.toBeNull();
        }
  });
  it('every recipient the rule can name has copy written for them', () => {
    const sample = { buyerId: 'b', providerId: 'p', userId: 'u', recipientId: 'r', revieweeId: 'v' };
    for (const type of EVENT_TYPES)
      for (const r of recipientsFor(type, sample)) expect(renderEvent(type, r.audience, 'en')).not.toBeNull();
  });
  it('notification text carries no personal data or amounts', () => {
    for (const type of EVENT_TYPES)
      for (const copy of Object.values(RULES[type].copy)) expect(JSON.stringify(copy)).not.toMatch(/\d{3,}|@/);
  });
});

describe('channel preferences', () => {
  it('follows the defaults until the user chooses', () => {
    expect(enabledChannels('ORDERS', [])).toEqual(['EMAIL', 'PUSH']);
    expect(enabledChannels('MESSAGES', [])).toEqual(['PUSH']);
  });
  it('lets the user turn defaults off and extra channels on', () => {
    const saved = [{ category: 'ORDERS', channel: 'EMAIL', enabled: false }, { category: 'ORDERS', channel: 'SMS', enabled: true }];
    expect(enabledChannels('ORDERS', saved)).toEqual(['SMS', 'PUSH']);
  });
  it('one category choice does not leak into another', () => {
    expect(enabledChannels('PAYMENTS', [{ category: 'ORDERS', channel: 'EMAIL', enabled: false }])).toEqual(DEFAULT_CHANNELS.PAYMENTS.length === 2 ? ['EMAIL', 'PUSH'] : []);
  });
  it('covers every category', () => {
    for (const c of CATEGORIES) expect(DEFAULT_CHANNELS[c]).toBeDefined();
  });
});

describe('retry schedule', () => {
  const now = new Date('2026-10-01T00:00:00Z');
  it('backs off and then gives up', () => {
    expect(nextAttemptAt(1, now)!.getTime() - now.getTime()).toBe(60_000);
    expect(nextAttemptAt(2, now)!.getTime() - now.getTime()).toBe(300_000);
    expect(nextAttemptAt(4, now)!.getTime() - now.getTime()).toBe(7_200_000);
    expect(nextAttemptAt(MAX_ATTEMPTS, now)).toBeNull();
  });
});

describe('reworded messages (FR-NOT-06)', () => {
  it('uses an administrator\'s wording for that audience and language, and the original everywhere else', () => {
    const overrides = { 'order.shipped': { BUYER: { en: { title: 'On its way', body: 'Your parcel left the warehouse.' } } } };
    expect(renderEvent('order.shipped', 'BUYER', 'en', overrides)).toMatchObject({ title: 'On its way', body: 'Your parcel left the warehouse.' });
    expect(renderEvent('order.shipped', 'BUYER', 'zh', overrides)).toEqual(renderEvent('order.shipped', 'BUYER', 'zh'));
    expect(renderEvent('order.shipped', 'BUYER', 'en')!.title).not.toBe('On its way');
  });
  it('ignores a half-filled override', () => {
    const half = { 'order.shipped': { BUYER: { en: { title: 'Only a title', body: '' } } } };
    expect(renderEvent('order.shipped', 'BUYER', 'en', half)).toEqual(renderEvent('order.shipped', 'BUYER', 'en'));
  });
});
