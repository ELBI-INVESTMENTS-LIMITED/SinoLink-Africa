import { acceptsQuotations, canEdit, isSafeLink, nextStatus } from './request-state';

describe('request state machine', () => {
  it('follows the allowed paths', () => {
    expect(nextStatus('DRAFT', 'PUBLISH')).toBe('OPEN');
    expect(nextStatus('OPEN', 'ACCEPT')).toBe('ACCEPTED');
    expect(nextStatus('OPEN', 'EXPIRE')).toBe('EXPIRED');
    expect(nextStatus('OPEN', 'CANCEL')).toBe('CANCELLED');
    expect(nextStatus('DRAFT', 'CANCEL')).toBe('CANCELLED');
  });
  it('treats ACCEPTED, EXPIRED and CANCELLED as terminal', () => {
    for (const s of ['ACCEPTED', 'EXPIRED', 'CANCELLED'] as const)
      for (const a of ['PUBLISH', 'ACCEPT', 'EXPIRE', 'CANCEL'] as const) expect(() => nextStatus(s, a)).toThrow();
  });
  it('does not allow accepting or expiring a draft', () => {
    expect(() => nextStatus('DRAFT', 'ACCEPT')).toThrow();
    expect(() => nextStatus('DRAFT', 'EXPIRE')).toThrow();
  });
  it('edits only drafts and quotes only open requests', () => {
    expect(canEdit('DRAFT')).toBe(true);
    expect(canEdit('OPEN')).toBe(false);
    expect(acceptsQuotations('OPEN')).toBe(true);
    expect(acceptsQuotations('DRAFT')).toBe(false);
  });
  it('accepts only http and https links', () => {
    expect(isSafeLink('https://item.taobao.com/x')).toBe(true);
    expect(isSafeLink('http://a.cn')).toBe(true);
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'intent://x', 'not a url', '']) expect(isSafeLink(bad)).toBe(false);
  });
});
