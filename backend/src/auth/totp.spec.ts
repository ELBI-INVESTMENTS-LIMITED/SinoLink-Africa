import { base32Decode, base32Encode, decryptSecret, encryptSecret, generateSecret, hotp, verifyTotp } from './totp';

// RFC 6238 appendix B, SHA-1 secret "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('totp', () => {
  it('matches the RFC 6238 test vectors (last 6 digits)', () => {
    const secret = Buffer.from('12345678901234567890');
    expect(hotp(secret, Math.floor(59 / 30))).toBe('287082');
    expect(hotp(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(hotp(secret, Math.floor(2000000000 / 30))).toBe('279037');
  });

  it('round-trips base32', () => {
    const s = generateSecret();
    expect(base32Encode(base32Decode(s))).toBe(s);
  });

  it('accepts the current and adjacent steps, rejects others and malformed codes', () => {
    const now = 1111111109 * 1000;
    expect(verifyTotp(RFC_SECRET, '081804', now)).toBe(Math.floor(1111111109 / 30));
    expect(verifyTotp(RFC_SECRET, '081804', now + 30_000)).not.toBeNull(); // one step late
    expect(verifyTotp(RFC_SECRET, '081804', now + 90_000)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', now)).toBeNull();
  });

  it('encrypts secrets reversibly and fails with the wrong key', () => {
    const enc = encryptSecret('JBSWY3DPEHPK3PXP', 'master');
    expect(enc).not.toContain('JBSWY3DP');
    expect(decryptSecret(enc, 'master')).toBe('JBSWY3DPEHPK3PXP');
    expect(() => decryptSecret(enc, 'other')).toThrow();
    const [iv, tag, body] = enc.split('.');
    const shortTag = Buffer.from(tag, 'base64').subarray(0, 4).toString('base64');
    expect(() => decryptSecret([iv, shortTag, body].join('.'), 'master')).toThrow('Malformed');
  });
});
