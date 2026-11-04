import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Locale, OtpPurpose, renderOtp } from './templates';
import { SmtpEmailAdapter } from './smtp-email.adapter';
import { BrevoEmailAdapter } from './brevo-email.adapter';
import { FcmPushAdapter, parseServiceAccount } from './fcm-push.adapter';
import { PrismaService } from '../prisma/prisma.module';
import { EmailAdapter, PushAdapter, SmsAdapter } from './adapters';

export { EmailAdapter, PushAdapter, SmsAdapter };

// Dev stubs log instead of sending. Message bodies can contain codes, so they are never used in production.
@Injectable()
export class ConsoleEmailAdapter extends EmailAdapter {
  private readonly log = new Logger('Email');
  async send(m: { to: string; subject: string; text: string; html?: string }) {
    this.log.warn(`[DEV ONLY] to=${m.to} subject="${m.subject}" body="${m.text}"`);
  }
}
@Injectable()
export class ConsoleSmsAdapter extends SmsAdapter {
  private readonly log = new Logger('Sms');
  async send(m: { to: string; text: string }) {
    this.log.warn(`[DEV ONLY] to=${m.to} body="${m.text}"`);
  }
}
@Injectable()
export class ConsolePushAdapter extends PushAdapter {
  private readonly log = new Logger('Push');
  async send(m: { token: string; title: string; body: string }) {
    this.log.warn(`[DEV ONLY] token=${m.token.slice(0, 8)}… title="${m.title}"`);
  }
}

// Application-facing API: callers say what happened, not which provider carries it.
@Injectable()
export class NotificationService {
  constructor(private email: EmailAdapter, private sms: SmsAdapter, private config: ConfigService) {}

  sendOtp(channel: 'email' | 'phone', destination: string, code: string, purpose: OtpPurpose = 'VERIFY', locale: Locale = 'en') {
    const minutes = Number(this.config.get('OTP_TTL_MINUTES') ?? 10);
    const msg = renderOtp(purpose, locale, code, minutes);
    return channel === 'email'
      ? this.email.send({ to: destination, subject: msg.subject, text: msg.text, html: msg.html })
      : this.sms.send({ to: destination, text: msg.text });
  }
}

// Kept as the auth module's seam so it never depends on channels directly.
export abstract class OtpSender {
  abstract send(channel: 'email' | 'phone', destination: string, code: string, purpose?: OtpPurpose): Promise<void>;
}

@Injectable()
export class NotificationOtpSender extends OtpSender {
  private readonly log = new Logger('OtpSender');

  constructor(private notifications: NotificationService) {
    super();
  }
  // The code is already stored, so a delivery failure must not fail the request (or reveal whether an account exists).
  async send(channel: 'email' | 'phone', destination: string, code: string, purpose: OtpPurpose = 'VERIFY') {
    try {
      await this.notifications.sendOtp(channel, destination, code, purpose);
    } catch (e) {
      this.log.error(`${channel} delivery to ${destination} failed: ${(e as Error).message}`);
    }
  }
}

@Global()
@Module({
  providers: [
    {
      provide: EmailAdapter,
      inject: [ConfigService],
      // Brevo (HTTPS) when BREVO_API_KEY is set, else SMTP when credentials are set, else the dev console stub.
      useFactory: (c: ConfigService): EmailAdapter => {
        const log = new Logger('Email');
        if (c.get('BREVO_API_KEY')) {
          log.log('using Brevo API');
          return new BrevoEmailAdapter(c);
        }
        const smtp = !!c.get('SMTP_USER') && !!c.get('SMTP_PASS');
        log.log(smtp ? `using SMTP (${c.get('SMTP_HOST') ?? 'smtp.gmail.com'})` : 'no email settings: using console stub');
        return smtp ? new SmtpEmailAdapter(c) : new ConsoleEmailAdapter();
      },
    },
    { provide: SmsAdapter, useClass: ConsoleSmsAdapter },
    {
      provide: PushAdapter,
      inject: [ConfigService, PrismaService],
      // Firebase when a service-account key is set, otherwise the dev console stub (nothing is sent anywhere).
      useFactory: (c: ConfigService, prisma: PrismaService): PushAdapter => {
        const log = new Logger('Push');
        const account = parseServiceAccount(c.get('FIREBASE_SERVICE_ACCOUNT_JSON'));
        if (!account) {
          log.log(c.get('FIREBASE_SERVICE_ACCOUNT_JSON') ? 'FIREBASE_SERVICE_ACCOUNT_JSON is set but unreadable: using console stub' : 'no Firebase key: using console stub');
          return new ConsolePushAdapter();
        }
        log.log(`using Firebase Cloud Messaging (${account.project_id})`);
        return new FcmPushAdapter(account, async (token) => void (await prisma.deviceToken.deleteMany({ where: { token } })));
      },
    },
    NotificationService,
    { provide: OtpSender, useClass: NotificationOtpSender },
  ],
  exports: [OtpSender, NotificationService, EmailAdapter, SmsAdapter, PushAdapter],
})
export class NotificationsModule {}
