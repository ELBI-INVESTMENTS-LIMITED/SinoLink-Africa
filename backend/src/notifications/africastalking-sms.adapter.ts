import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SmsAdapter } from './adapters';

// Africa's Talking, the East Africa SMS aggregator named as the reference in OI-06. Plain HTTPS, so no SDK.
// AT_USERNAME "sandbox" (or AT_SANDBOX=true) uses their free test environment, which delivers to the simulator only.
// Never logs message bodies: they carry one-time codes.
@Injectable()
export class AfricasTalkingSmsAdapter extends SmsAdapter {
  private readonly log = new Logger('Sms');
  private readonly username: string;
  private readonly key: string;
  private readonly from?: string;
  private readonly url: string;

  constructor(config: ConfigService) {
    super();
    this.username = config.getOrThrow<string>('AT_USERNAME');
    this.key = config.getOrThrow<string>('AT_API_KEY');
    this.from = config.get<string>('AT_SENDER_ID') || undefined; // an approved alphanumeric sender; optional
    const sandbox = String(config.get('AT_SANDBOX') ?? '').toLowerCase() === 'true' || this.username === 'sandbox';
    this.url = `https://api${sandbox ? '.sandbox' : ''}.africastalking.com/version1/messaging`;
  }

  async send(msg: { to: string; text: string }) {
    const body = new URLSearchParams({ username: this.username, to: msg.to, message: msg.text });
    if (this.from) body.set('from', this.from);
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { apiKey: this.key, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10_000), // a slow provider must never hold an API request open
    });
    if (!res.ok) throw new Error(`Africa's Talking responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json().catch(() => null)) as { SMSMessageData?: { Recipients?: { statusCode: number; status: string }[]; Message?: string } } | null;
    const r = json?.SMSMessageData?.Recipients?.[0];
    // 100 processed, 101 sent, 102 queued are all accepted; anything else (invalid number, no balance, blocked) is a failure.
    if (!r || ![100, 101, 102].includes(r.statusCode)) {
      throw new Error(`Africa's Talking did not accept the message: ${r ? `${r.statusCode} ${r.status}` : json?.SMSMessageData?.Message ?? 'no recipient in reply'}`);
    }
    this.log.log(`sent an SMS to ${msg.to} (${r.status})`);
  }
}
