import { Global, Injectable, Logger, Module } from '@nestjs/common';

// Adapter interface (FR-EXT-02): SMS/email providers are selected later (OI-06) and plug in behind this.
export abstract class OtpSender {
  abstract send(channel: 'email' | 'phone', destination: string, code: string): Promise<void>;
}

@Injectable()
export class ConsoleOtpSender extends OtpSender {
  private readonly log = new Logger('OtpSender');
  async send(channel: 'email' | 'phone', destination: string, code: string) {
    this.log.warn(`[DEV ONLY] OTP for ${channel} ${destination}: ${code}`);
  }
}

@Global()
@Module({
  providers: [{ provide: OtpSender, useClass: ConsoleOtpSender }],
  exports: [OtpSender],
})
export class NotificationsModule {}
