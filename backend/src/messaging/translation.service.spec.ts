import { jest } from '@jest/globals';
import { TranslationService } from './translation.service';

type Fn = (...a: any[]) => any;

function setup(thread: any = { buyerId: 'b1', providerId: 'p1' }, message: any = { id: 'm1', body: '你好' }) {
  const prisma: any = { thread: { findUnique: jest.fn<Fn>().mockResolvedValue(thread) }, message: { findFirst: jest.fn<Fn>().mockResolvedValue(message) } };
  return { svc: new TranslationService(prisma), prisma };
}

describe('TranslationService', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.TRANSLATE_URL;
  });

  it('says translation is unavailable until a translator is configured', async () => {
    await expect(setup().svc.translateMessage('b1', 't1', 'm1', 'en')).rejects.toMatchObject({ code: 'TRANSLATION_UNAVAILABLE' });
  });
  it('translates a message for a member of the thread', async () => {
    process.env.TRANSLATE_URL = 'http://translator.test/translate';
    const fetchMock = jest.fn<Fn>().mockResolvedValue({ ok: true, json: async () => ({ translatedText: 'Hello' }) });
    globalThis.fetch = fetchMock as any;
    expect(await setup().svc.translateMessage('b1', 't1', 'm1', 'en')).toEqual({ text: 'Hello', target: 'en' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ q: '你好', target: 'en', source: 'auto' });
  });
  it('refuses someone who is not in the conversation', async () => {
    process.env.TRANSLATE_URL = 'http://translator.test/translate';
    await expect(setup().svc.translateMessage('x9', 't1', 'm1', 'en')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('reports unavailable when the translator fails', async () => {
    process.env.TRANSLATE_URL = 'http://translator.test/translate';
    globalThis.fetch = jest.fn<Fn>().mockResolvedValue({ ok: false }) as any;
    await expect(setup().svc.translateMessage('b1', 't1', 'm1', 'en')).rejects.toMatchObject({ code: 'TRANSLATION_UNAVAILABLE' });
  });
});
