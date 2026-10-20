import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';
import { EmailAdapter } from './adapters';

// Generic SMTP sender (Gmail today; Workspace, Zoho or any SMTP relay by changing the settings).
// Never logs message bodies: they carry one-time codes.
@Injectable()
export class SmtpEmailAdapter extends EmailAdapter {
  private readonly log = new Logger('Email');
  private readonly transport: Transporter;
  private readonly from: string;

  constructor(config: ConfigService) {
    super();
    const user = config.getOrThrow<string>('SMTP_USER');
    const port = Number(config.get('SMTP_PORT') ?? 465);
    this.from = config.get('EMAIL_FROM') ?? `SinoLinkAfrica <${user}>`;
    this.transport = createTransport({
      host: config.get('SMTP_HOST') ?? 'smtp.gmail.com',
      port,
      secure: port === 465, // implicit TLS on 465, STARTTLS otherwise
      auth: { user, pass: config.getOrThrow<string>('SMTP_PASS') },
      // A slow mail server must never hold an API request open.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }

  async send(msg: { to: string; subject: string; text: string; html?: string }) {
    const info = await this.transport.sendMail({ from: this.from, ...msg });
    this.log.log(`sent "${msg.subject}" to ${msg.to} (${info.messageId})`);
  }

  // For the test-send command: confirms host, port and credentials without sending anything.
  verify() {
    return this.transport.verify();
  }
}
