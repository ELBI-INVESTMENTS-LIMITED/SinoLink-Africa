// Message templates (FR-NOT, EN and ZH). Pure so wording can be unit-tested; later they move to the
// admin-managed notification_template table without changing callers.
export type Locale = 'en' | 'zh';
export type OtpPurpose = 'VERIFY' | 'PASSWORD_RESET';

export interface Rendered {
  subject: string;
  text: string;
  html: string;
}

type Plain = Pick<Rendered, 'subject' | 'text'>;

const OTP: Record<OtpPurpose, Record<Locale, (code: string, minutes: number) => Plain>> = {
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

const escapeHtml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Branded wrapper in the platform's green and gold. Inline styles only, since mail clients ignore stylesheets.
function wrapHtml(subject: string, text: string, code: string): string {
  const [before, rest = ''] = text.split(code);
  // Drop the punctuation that followed the code in the plain-text sentence, and start the next sentence cleanly.
  const trimmed = rest.replace(/^[.。，,]\s*/, '');
  const after = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return `<!doctype html><html><body style="margin:0;background:#f4f6f3;font-family:Segoe UI,Arial,sans-serif;color:#10211c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#0b5d4b;padding:18px 24px;color:#ffffff;font-size:18px;font-weight:600">SinoLink<span style="color:#f2a900">Africa</span></td></tr>
<tr><td style="padding:28px 24px"><h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(subject)}</h1>
<p style="margin:0 0 20px;line-height:1.5">${escapeHtml(before)}</p>
<p style="margin:0 0 20px;text-align:center"><span style="display:inline-block;background:#fff6d6;border:1px solid #f2a900;border-radius:8px;padding:12px 22px;font-size:30px;letter-spacing:8px;font-weight:700;color:#0a3d33">${escapeHtml(code)}</span></p>
<p style="margin:0;line-height:1.5;color:#3e4a45">${escapeHtml(after.trim())}</p></td></tr>
<tr><td style="padding:14px 24px;background:#f4f6f3;color:#5b6b65;font-size:12px">Never share this code with anyone. SinoLinkAfrica staff will never ask for it.</td></tr>
</table></td></tr></table></body></html>`;
}

export function renderOtp(purpose: OtpPurpose, locale: Locale, code: string, minutes: number): Rendered {
  const msg = OTP[purpose][locale](code, minutes);
  return { ...msg, html: wrapHtml(msg.subject, msg.text, code) };
}
