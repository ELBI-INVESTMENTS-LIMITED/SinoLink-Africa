import { AuditPayload, computeHash, GENESIS_HASH, verifyChain } from './hash-chain';
import { mask } from './audit.service';

const payload = (n: number, extra: Partial<AuditPayload> = {}): AuditPayload => ({
  ts: `2026-10-17T10:00:0${n}.000Z`,
  actorId: 'u1',
  actorRole: 'ADMIN_SUPER',
  action: 'user.suspend',
  entityType: 'user',
  entityId: `e${n}`,
  before: null,
  after: { status: 'SUSPENDED' },
  ip: null,
  device: null,
  correlationId: 'c1',
  ...extra,
});

function build(n: number) {
  const rows: { id: string; prevHash: string; hash: string; payload: AuditPayload }[] = [];
  let prev = GENESIS_HASH;
  for (let i = 0; i < n; i++) {
    const p = payload(i);
    const hash = computeHash(prev, p);
    rows.push({ id: `r${i}`, prevHash: prev, hash, payload: p });
    prev = hash;
  }
  return rows;
}

describe('audit hash chain', () => {
  it('is independent of key order', () => {
    const a = payload(1);
    const b = Object.fromEntries(Object.entries(a).reverse()) as unknown as AuditPayload;
    expect(computeHash(GENESIS_HASH, a)).toBe(computeHash(GENESIS_HASH, b));
  });

  it('accepts an intact chain', () => {
    expect(verifyChain(build(5))).toBeNull();
  });

  it('detects a modified record', () => {
    const rows = build(5);
    rows[2].payload = { ...rows[2].payload, after: { status: 'ACTIVE' } };
    expect(verifyChain(rows)).toBe('r2');
  });

  it('detects a removed record', () => {
    const rows = build(5);
    rows.splice(2, 1);
    expect(verifyChain(rows)).toBe('r3');
  });
});

describe('audit masking', () => {
  it('hides credentials at any depth but keeps other values', () => {
    expect(mask({ email: 'a@b.c', passwordHash: 'x', nested: { refreshToken: 'y', ok: 1 }, list: [{ otpCode: '1' }] })).toEqual({
      email: 'a@b.c',
      passwordHash: '***',
      nested: { refreshToken: '***', ok: 1 },
      list: [{ otpCode: '***' }],
    });
  });
});
