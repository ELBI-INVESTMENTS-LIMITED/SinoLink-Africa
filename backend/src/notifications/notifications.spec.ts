import { jest } from '@jest/globals';
import { NotificationService } from './notifications.module';
import { renderOtp } from './templates';

type Fn = (...a: any[]) => Promise<void>;

describe('templates', () => {
  it('renders distinct EN and ZH text per purpose with the code and expiry', () => {
    const reset = renderOtp('PASSWORD_RESET', 'en', '123456', 10);
    const verify = renderOtp('VERIFY', 'en', '123456', 10);
    expect(reset.text).toContain('123456');
    expect(reset.text).toContain('10 minutes');
    expect(reset.subject).not.toEqual(verify.subject);
    expect(renderOtp('VERIFY', 'zh', '654321', 5).text).toMatch(/654321.*5 分钟/);
  });
});

describe('NotificationService.sendOtp', () => {
  const mk = () => {
    const email = { send: jest.fn<Fn>() };
    const sms = { send: jest.fn<Fn>() };
    const config = { get: () => '15' };
    return { email, sms, svc: new NotificationService(email as any, sms as any, config as any) };
  };

  it('routes email destinations to the email adapter only', async () => {
    const { svc, email, sms } = mk();
    await svc.sendOtp('email', 'a@b.co', '111111', 'PASSWORD_RESET');
    expect(email.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@b.co', text: expect.stringContaining('15 minutes') }));
    expect(sms.send).not.toHaveBeenCalled();
  });

  it('routes phone destinations to the SMS adapter only', async () => {
    const { svc, email, sms } = mk();
    await svc.sendOtp('phone', '+256700000000', '222222');
    expect(sms.send).toHaveBeenCalledWith(expect.objectContaining({ to: '+256700000000' }));
    expect(email.send).not.toHaveBeenCalled();
  });
});
