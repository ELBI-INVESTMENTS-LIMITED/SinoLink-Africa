import { jest } from '@jest/globals';
import { AfricasTalkingSmsAdapter } from './africastalking-sms.adapter';

const cfg = (o: Record<string, string>) =>
  ({
    get: (k: string) => o[k],
    getOrThrow: (k: string) => {
      if (!o[k]) throw new Error(`missing ${k}`);
      return o[k];
    },
  }) as any;
const reply = (statusCode: number, status = 'Success') => ({ ok: true, status: 200, json: async () => ({ SMSMessageData: { Recipients: [{ statusCode, status }] } }), text: async () => '' });

describe('AfricasTalkingSmsAdapter', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('posts the message to the live endpoint with the key in a header', async () => {
    const f = jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(reply(101));
    global.fetch = f as any;
    await new AfricasTalkingSmsAdapter(cfg({ AT_USERNAME: 'sinolink', AT_API_KEY: 'k1', AT_SENDER_ID: 'SinoLink' })).send({ to: '+256700000000', text: 'Code 123456' });
    const [url, init] = f.mock.calls[0] as [string, any];
    expect(url).toBe('https://api.africastalking.com/version1/messaging');
    expect(init.headers.apiKey).toBe('k1');
    expect(init.body.get('to')).toBe('+256700000000');
    expect(init.body.get('from')).toBe('SinoLink');
    expect(init.body.get('message')).toBe('Code 123456');
  });

  it('uses the sandbox endpoint for the sandbox username or AT_SANDBOX', async () => {
    const f = jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(reply(101));
    global.fetch = f as any;
    await new AfricasTalkingSmsAdapter(cfg({ AT_USERNAME: 'sandbox', AT_API_KEY: 'k' })).send({ to: '+256700000000', text: 'x' });
    await new AfricasTalkingSmsAdapter(cfg({ AT_USERNAME: 'sinolink', AT_API_KEY: 'k', AT_SANDBOX: 'true' })).send({ to: '+256700000000', text: 'x' });
    expect((f.mock.calls[0] as any[])[0]).toContain('api.sandbox.africastalking.com');
    expect((f.mock.calls[1] as any[])[0]).toContain('api.sandbox.africastalking.com');
  });

  it('leaves the sender out when none is set', async () => {
    const f = jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(reply(100));
    global.fetch = f as any;
    await new AfricasTalkingSmsAdapter(cfg({ AT_USERNAME: 'u', AT_API_KEY: 'k' })).send({ to: '+256700000000', text: 'x' });
    expect(((f.mock.calls[0] as any[])[1] as any).body.has('from')).toBe(false);
  });

  it('fails when the provider rejects the number, so the problem is logged', async () => {
    global.fetch = jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(reply(403, 'InvalidPhoneNumber')) as any;
    await expect(new AfricasTalkingSmsAdapter(cfg({ AT_USERNAME: 'u', AT_API_KEY: 'k' })).send({ to: '+1', text: 'x' })).rejects.toThrow(/403 InvalidPhoneNumber/);
  });

  it('fails on an HTTP error without echoing the message text', async () => {
    global.fetch = jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue({ ok: false, status: 401, text: async () => 'The supplied authentication is invalid' }) as any;
    const err = (await new AfricasTalkingSmsAdapter(cfg({ AT_USERNAME: 'u', AT_API_KEY: 'bad' })).send({ to: '+256700000000', text: 'Code 999999' }).catch((e) => e)) as Error;
    expect(err.message).toContain('401');
    expect(err.message).not.toContain('999999');
  });

  it('refuses to start without a username and key', () => {
    expect(() => new AfricasTalkingSmsAdapter(cfg({ AT_USERNAME: 'u' }))).toThrow(/AT_API_KEY/);
  });
});
