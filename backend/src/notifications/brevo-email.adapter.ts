import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailAdapter } from './adapters';

// Sends through Brevo's HTTPS API. Hosts such as Render's free plan block outbound SMTP,
// so this is the sender to use there. Never logs message bodies: they carry one-time codes.
@Injectable()
export class BrevoEmailAdapter extends EmailAdapter {
  private readonly log = new Logger('Email');
  private readonly key: string;
  private readonly sender: { name: string; email: string };

  constructor(config: ConfigService) {
    super();
    this.key = config.getOrThrow<string>('BREVO_API_KEY');
    const from = config.getOrThrow<string>('EMAIL_FROM'); // must be a sender verified in Brevo
    const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
    this.sender = m ? { name: m[1].replace(/^"|"$/g, '') || 'SinoLinkAfrica', email: m[2] } : { name: 'SinoLinkAfrica', email: from.trim() };
  }

  async send(msg: { to: string; subject: string; text: string; html?: string }) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': this.key, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: this.sender, to: [{ email: msg.to }], subject: msg.subject, textContent: msg.text, htmlContent: msg.html }),
      signal: AbortSignal.timeout(10_000), // a slow provider must never hold an API request open
    });
    if (!res.ok) throw new Error(`Brevo responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
    this.log.log(`sent "${msg.subject}" to ${msg.to}`);
  }
}
