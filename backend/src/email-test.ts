import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { SmtpEmailAdapter } from './notifications/smtp-email.adapter';
import { renderOtp } from './notifications/templates';

// Checks the SMTP settings and sends one real message.
// Usage: npm run build && npm run email:test -- you@example.com
async function main() {
  const to = process.argv[2];
  if (!to) throw new Error('Usage: npm run email:test -- recipient@example.com');
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) throw new Error('Set SMTP_USER and SMTP_PASS in backend/.env first.');

  const adapter = new SmtpEmailAdapter(new ConfigService(process.env));
  await adapter.verify(); // fails fast on a wrong host, port or password
  console.log('SMTP login OK.');
  const msg = renderOtp('VERIFY', 'en', '123456', 10);
  await adapter.send({ to, subject: `[Test] ${msg.subject}`, text: msg.text, html: msg.html });
  console.log(`Test email sent to ${to}. Check the inbox (and spam).`);
}

main().catch((e) => {
  console.error('Failed:', e.message);
  process.exit(1);
});
