// Pure request lifecycle (FR-REQ). No framework imports so it can be tested exhaustively.
export type RequestStatus = 'DRAFT' | 'OPEN' | 'ACCEPTED' | 'EXPIRED' | 'CANCELLED';
export type RequestAction = 'PUBLISH' | 'ACCEPT' | 'EXPIRE' | 'CANCEL';

const TRANSITIONS: Record<RequestStatus, Partial<Record<RequestAction, RequestStatus>>> = {
  DRAFT: { PUBLISH: 'OPEN', CANCEL: 'CANCELLED' },
  OPEN: { ACCEPT: 'ACCEPTED', EXPIRE: 'EXPIRED', CANCEL: 'CANCELLED' },
  ACCEPTED: {},
  EXPIRED: {},
  CANCELLED: {},
};

export function nextStatus(current: RequestStatus, action: RequestAction): RequestStatus {
  const next = TRANSITIONS[current][action];
  if (!next) throw new Error(`Cannot ${action} a request in status ${current}`);
  return next;
}

export const canEdit = (s: RequestStatus) => s === 'DRAFT';
export const acceptsQuotations = (s: RequestStatus) => s === 'OPEN';

export const MAX_IMAGES = 5;
export const MAX_LINKS = 3;

// Only plain web links are kept; anything else (javascript:, file:, intent:) is refused.
export function isSafeLink(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === 'http:' || u.protocol === 'https:') && raw.length <= 2000;
  } catch {
    return false;
  }
}
