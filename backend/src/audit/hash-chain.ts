import { createHash } from 'crypto';

export interface AuditPayload {
  ts: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  device: string | null;
  correlationId: string | null;
}

export const GENESIS_HASH = '0'.repeat(64);

// Key-sorted JSON so the same record always hashes identically.
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

export function computeHash(prevHash: string, payload: AuditPayload): string {
  return createHash('sha256').update(prevHash).update(canonical(payload)).digest('hex');
}

// Returns the id of the first record whose hash or link is broken, or null if intact.
export function verifyChain(rows: { id: string; prevHash: string; hash: string; payload: AuditPayload }[]): string | null {
  let prev = rows.length ? rows[0].prevHash : GENESIS_HASH;
  for (const r of rows) {
    if (r.prevHash !== prev || computeHash(r.prevHash, r.payload) !== r.hash) return r.id;
    prev = r.hash;
  }
  return null;
}
