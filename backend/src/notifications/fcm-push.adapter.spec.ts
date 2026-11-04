import { jest } from '@jest/globals';
import { createPublicKey, createVerify, generateKeyPairSync } from 'crypto';
import { FcmPushAdapter, parseServiceAccount } from './fcm-push.adapter';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const account = { project_id: 'sinolink-test', client_email: 'push@sinolink-test.iam.gserviceaccount.com', private_key: privateKey };

type Call = { url: string; init: any };

function setup(replies: { ok: boolean; status: number; body: any }[], now = () => 1_000_000_000_000) {
  const calls: Call[] = [];
  const queue = [...replies];
  const http = jest.fn(async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    const r = queue.shift() ?? { ok: true, status: 200, body: {} };
    return { ok: r.ok, status: r.status, text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)), json: async () => r.body } as any;
  });
  const dead: string[] = [];
  const adapter = new FcmPushAdapter(account, async (t) => void dead.push(t), http as any, now);
  return { adapter, calls, dead };
}
const tokenReply = { ok: true, status: 200, body: { access_token: 'ya29.token', expires_in: 3600 } };
const msg = { token: 'device-token-abcdef', title: 'Order paid', body: 'The buyer has paid.', data: { type: 'payment.captured' } };

describe('reading the Firebase key', () => {
  const json = JSON.stringify({ ...account, type: 'service_account' });
  it('accepts the JSON as pasted', () => expect(parseServiceAccount(json)).toMatchObject({ project_id: 'sinolink-test' }));
  it('accepts it base64-encoded', () => expect(parseServiceAccount(Buffer.from(json).toString('base64'))).toMatchObject({ client_email: account.client_email }));
  it('treats anything else as not configured, so push falls back to the console', () => {
    expect(parseServiceAccount(undefined)).toBeNull();
    expect(parseServiceAccount('   ')).toBeNull();
    expect(parseServiceAccount('not json')).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ project_id: 'x' }))).toBeNull();
  });
});

describe('sending a push through Firebase', () => {
  it('signs a real RS256 token, exchanges it, then sends the message', async () => {
    const { adapter, calls } = setup([tokenReply, { ok: true, status: 200, body: {} }]);
    await adapter.send(msg);

    const assertion = new URLSearchParams(calls[0].init.body).get('assertion')!;
    const [h, c, s] = assertion.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(c, 'base64url').toString())).toMatchObject({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token' });
    expect(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(createPublicKey(publicKey), Buffer.from(s, 'base64url'))).toBe(true);

    expect(calls[1].url).toBe('https://fcm.googleapis.com/v1/projects/sinolink-test/messages:send');
    expect(calls[1].init.headers.authorization).toBe('Bearer ya29.token');
    expect(JSON.parse(calls[1].init.body)).toEqual({
      message: { token: msg.token, notification: { title: msg.title, body: msg.body }, data: { type: 'payment.captured' }, android: { priority: 'HIGH' } },
    });
  });

  it('reuses the access token until shortly before it expires', async () => {
    let t = 1_000_000_000_000;
    const { adapter, calls } = setup([tokenReply, { ok: true, status: 200, body: {} }, { ok: true, status: 200, body: {} }, tokenReply, { ok: true, status: 200, body: {} }], () => t);
    await adapter.send(msg);
    await adapter.send(msg);
    expect(calls.filter((c) => c.url.includes('oauth2')).length).toBe(1);
    t += 3_600_000; // an hour later
    await adapter.send(msg);
    expect(calls.filter((c) => c.url.includes('oauth2')).length).toBe(2);
  });

  it('forgets a token Firebase no longer knows, and does not make the queue retry it', async () => {
    const { adapter, dead } = setup([tokenReply, { ok: false, status: 404, body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } } }]);
    await expect(adapter.send(msg)).resolves.toBeUndefined();
    expect(dead).toEqual([msg.token]);
  });

  it('fails loudly on other errors so the queue retries them', async () => {
    const { adapter, dead } = setup([tokenReply, { ok: false, status: 503, body: 'unavailable' }]);
    await expect(adapter.send(msg)).rejects.toThrow(/503/);
    expect(dead).toEqual([]);
  });

  it('fails when Google refuses the sign-in', async () => {
    await expect(setup([{ ok: false, status: 400, body: 'invalid_grant' }]).adapter.send(msg)).rejects.toThrow(/sign-in failed/);
  });

  it('drops a rejected access token so the next attempt signs in again', async () => {
    const { adapter, calls } = setup([tokenReply, { ok: false, status: 401, body: 'expired' }, tokenReply, { ok: true, status: 200, body: {} }]);
    await expect(adapter.send(msg)).rejects.toThrow(/401/);
    await adapter.send(msg);
    expect(calls.filter((c) => c.url.includes('oauth2')).length).toBe(2);
  });
});
