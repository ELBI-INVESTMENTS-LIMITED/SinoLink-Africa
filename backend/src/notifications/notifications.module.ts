import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Locale, OtpPurpose, renderOtp } from './templates';

// Channel adapters (FR-EXT-02). Providers are chosen later (OI-06); each plugs in behind one of these.
export abstract class EmailAdapter {
  abstract send(msg: { to: string; subject: string; text: string }): Promise<void>;
}
export abstract class SmsAdapter {
  abstract send(msg: { to: string; text: string }): Promise<void>;
}
export abstract class PushAdapter {
  abstract send(msg: { token: string; title: string; body: string; data?: Record<string, string> }): Promise<void>;
}

// Dev stubs log instead of sending. Message bodies can contain codes, so they are never used in production.
@Injectable()
export class ConsoleEmailAdapter extends EmailAdapter {
  private readonly log = new Logger('Email');
  async send(m: { to: string; subject: string; text: string }) {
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
      ? this.email.send({ to: destination, subject: msg.subject, text: msg.text })
      : this.sms.send({ to: destination, text: msg.text });
  }
}

// Kept as the auth module's seam so it never depends on channels directly.
export abstract class OtpSender {
  abstract send(channel: 'email' | 'phone', destination: string, code: string, purpose?: OtpPurpose): Promise<void>;
}

@Injectable()
export class NotificationOtpSender extends OtpSender {
  constructor(private notifications: NotificationService) {
    super();
  }
  send(channel: 'email' | 'phone', destination: string, code: string, purpose: OtpPurpose = 'VERIFY') {
    return this.notifications.sendOtp(channel, destination, code, purpose);
  }
}

@Global()
@Module({
  providers: [
    { provide: EmailAdapter, useClass: ConsoleEmailAdapter },
    { provide: SmsAdapter, useClass: ConsoleSmsAdapter },
    { provide: PushAdapter, useClass: ConsolePushAdapter },
    NotificationService,
    { provide: OtpSender, useClass: NotificationOtpSender },
  ],
  exports: [OtpSender, NotificationService, EmailAdapter, SmsAdapter, PushAdapter],
})
export class NotificationsModule {}
