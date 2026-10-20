// Message templates (FR-NOT, EN and ZH). Pure so wording can be unit-tested; later they move to the
// admin-managed notification_template table without changing callers.
export type Locale = 'en' | 'zh';
export type OtpPurpose = 'VERIFY' | 'PASSWORD_RESET';

export interface Rendered {
  subject: string;
  text: string;
}

const OTP: Record<OtpPurpose, Record<Locale, (code: string, minutes: number) => Rendered>> = {
  VERIFY: {
    en: (code, m) => ({
      subject: 'Your SinoLinkAfrica verification code',
      text: `Your verification code is ${code}. It expires in ${m} minutes. If you did not request it, ignore this message.`,
    }),
    zh: (code, m) => ({
      subject: 'SinoLinkAfrica 验证码',
      text: `您的验证码是 ${code}，${m} 分钟内有效。如非本人操作，请忽略本消息。`,
    }),
  },
  PASSWORD_RESET: {
    en: (code, m) => ({
      subject: 'Reset your SinoLinkAfrica password',
      text: `Your password reset code is ${code}. It expires in ${m} minutes. If you did not ask to reset your password, ignore this message and your password stays the same.`,
    }),
    zh: (code, m) => ({
      subject: '重置您的 SinoLinkAfrica 密码',
      text: `您的密码重置验证码是 ${code}，${m} 分钟内有效。如非本人操作，请忽略本消息，您的密码不会改变。`,
    }),
  },
};

export function renderOtp(purpose: OtpPurpose, locale: Locale, code: string, minutes: number): Rendered {
  return OTP[purpose][locale](code, minutes);
}
