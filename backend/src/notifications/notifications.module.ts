import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Locale, OtpPurpose, renderOtp } from './templates';
import { SmtpEmailAdapter } from './smtp-email.adapter';
import { BrevoEmailAdapter } from './brevo-email.adapter';
import { FcmPushAdapter, parseServiceAccount } from './fcm-push.adapter';
import { PrismaService } from '../prisma/prisma.module';
import { EmailAdapter, PushAdapter, SmsAdapter } from './adapters';
import { AppError } from '../common/app-error';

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

@Injectable()
export class TwilioSmsAdapter extends SmsAdapter {
  constructor(private config: ConfigService) { super(); }
  async send(m: { to: string; text: string }) {
    const sid = this.config.get<string>('TWILIO_ACCOUNT_SID');
    const token = this.config.get<string>('TWILIO_AUTH_TOKEN');
    const from = this.config.get<string>('TWILIO_FROM_NUMBER');
    if (!sid || !token || !from) throw new AppError('SMS_PROVIDER_NOT_CONFIGURED', 'SMS provider is not configured.', 503);
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: m.to, From: from, Body: m.text }),
    });
    if (!response.ok) throw new AppError('SMS_PROVIDER_FAILED', 'SMS delivery failed.', 502);
  }
}

// @Injectable()
// export class FcmPushAdapter extends PushAdapter {
//   constructor(private config: ConfigService) { super(); }
//   async send(m: { token: string; title: string; body: string; data?: Record<string, string> }) {
//     const key = this.config.get<string>('FCM_SERVER_KEY');
//     if (!key) throw new AppError('PUSH_PROVIDER_NOT_CONFIGURED', 'Push provider is not configured.', 503);
//     const response = await fetch('https://fcm.googleapis.com/fcm/send', {
//       method: 'POST',
//       headers: { authorization: `key=${key}`, 'content-type': 'application/json' },
//       body: JSON.stringify({ to: m.token, notification: { title: m.title, body: m.body }, data: m.data ?? {} }),
//     });
//     if (!response.ok) throw new AppError('PUSH_PROVIDER_FAILED', 'Push delivery failed.', 502);
//   }
// }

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
        if (process.env.NODE_ENV === 'production' && !smtp) {
          throw new Error('SMTP_USER and SMTP_PASS are required unless BREVO_API_KEY is configured');
        }

        log.log(
          smtp
            ? `using SMTP (${c.get('SMTP_HOST') ?? 'smtp.gmail.com'})`
            : 'no email settings: using console stub',
        );

        return smtp ? new SmtpEmailAdapter(c) : new ConsoleEmailAdapter();
      },
    },
    {
      provide: SmsAdapter,
      inject: [ConfigService],
      useFactory: (c: ConfigService): SmsAdapter => {
        const provider = c.get('SMS_PROVIDER') ?? 'console';

        if (process.env.NODE_ENV === 'production' && provider !== 'twilio') {
          throw new Error('SMS_PROVIDER must be twilio in production');
        }

        return provider === 'twilio'
          ? new TwilioSmsAdapter(c)
          : new ConsoleSmsAdapter();
      },
    },
    {
      provide: PushAdapter,
      inject: [ConfigService, PrismaService],
      useFactory: (c: ConfigService, prisma: PrismaService): PushAdapter => {
        const log = new Logger('Push');
        const account = parseServiceAccount(
          c.get('FIREBASE_SERVICE_ACCOUNT_JSON'),
        );

        if (!account) {
          if (process.env.NODE_ENV === 'production') {
            throw new Error(
              'FIREBASE_SERVICE_ACCOUNT_JSON must contain valid credentials in production',
            );
          }

          log.log('No valid Firebase service account: using console stub');
          return new ConsolePushAdapter();
        }

        log.log(`using Firebase Cloud Messaging (${account.project_id})`);

        return new FcmPushAdapter(
          account,
          async (token) => {
            await prisma.deviceToken.deleteMany({ where: { token } });
          },
        );
      },
    },
    NotificationService,
    { provide: OtpSender, useClass: NotificationOtpSender },
  ],
  exports: [OtpSender, NotificationService, EmailAdapter, SmsAdapter, PushAdapter],
})
export class NotificationsModule {}
