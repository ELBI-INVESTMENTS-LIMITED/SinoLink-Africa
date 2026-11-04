import { Logger } from '@nestjs/common';
import { createSign } from 'crypto';
import { PushAdapter } from './adapters';

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

/**
 * Reads the Firebase service-account key from the environment. Accepts the JSON as pasted, or base64 of it (some hosts
 * mangle newlines in long values). Returns null when nothing usable is set, so push falls back to the console stub.
 */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  const text = raw?.trim();
  if (!text) return null;
  const attempts = [text, Buffer.from(text, 'base64').toString('utf8')];
  for (const t of attempts) {
    try {
      const j = JSON.parse(t) as Partial<ServiceAccount>;
      if (j.project_id && j.client_email && j.private_key) return { project_id: j.project_id, client_email: j.client_email, private_key: j.private_key };
    } catch {
      // try the next form
    }
  }
  return null;
}

const b64url = (v: Buffer | string) => Buffer.from(v).toString('base64url');

/**
 * Sends push notifications through Firebase Cloud Messaging (HTTP v1). No SDK: a service-account JWT is exchanged for a
 * short-lived access token, then each message is one HTTPS call. A token Firebase says no longer exists is removed
 * through `onDeadToken` and is not retried.
 */
export class FcmPushAdapter extends PushAdapter {
  private readonly log = new Logger('Push');
  private cached?: { token: string; expiresAt: number };

  constructor(
    private readonly account: ServiceAccount,
    private readonly onDeadToken: (token: string) => Promise<void>,
    private readonly http: typeof fetch = fetch,
    private readonly now: () => number = () => Date.now(),
  ) {
    super();
  }

  private async accessToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt - 60_000 > this.now()) return this.cached.token;
    const iat = Math.floor(this.now() / 1000);
    const claims = { iss: this.account.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 };
    const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(this.account.private_key);
    const res = await this.http(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(signature)}` }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Firebase sign-in failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as { access_token: string; expires_in?: number };
    this.cached = { token: j.access_token, expiresAt: this.now() + (j.expires_in ?? 3600) * 1000 };
    return j.access_token;
  }

  async send(m: { token: string; title: string; body: string; data?: Record<string, string> }) {
    const res = await this.http(`https://fcm.googleapis.com/v1/projects/${this.account.project_id}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token: m.token, notification: { title: m.title, body: m.body }, ...(m.data ? { data: m.data } : {}), android: { priority: 'HIGH' } } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return;
    const text = await res.text();
    // The app was uninstalled or the token expired: forget it rather than retry something that can never work.
    if (res.status === 404 || /UNREGISTERED|registration token is not a valid/i.test(text)) {
      this.log.log(`removing a token Firebase no longer knows (${m.token.slice(0, 8)}…)`);
      await this.onDeadToken(m.token);
      return;
    }
    // A stale cached access token is the one failure worth a fresh attempt before giving up.
    if (res.status === 401) this.cached = undefined;
    throw new Error(`Firebase responded ${res.status}: ${text.slice(0, 200)}`);
  }
}
